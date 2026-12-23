"""Reads the one web page that a person names, as far as a program may read it.

One page for one address: no link in the page is followed. The page is asked for the way a
polite program asks:

- it says what is asking and whom to write to (the same words as the search for PDFs);
- it reads the site's `robots.txt` first and keeps to it (RFC 9309);
- it never opens the sites of publishers that let no program in (`BY_HAND`), not at a
  redirect either;
- it never opens an address inside a private network or on this computer, so that the tool
  cannot be used to look around a server's own network;
- it keeps to the pace of `core/pace.py`, and to a size and a time.

What a program cannot read, a person can: the Chrome extension reads the page as the
browser shows it, with the person's own access. Every refusal here says so.
"""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import re
import socket
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from urllib.parse import urlsplit, urlunsplit

import httpx

from src.core.config import settings
from src.core.pace import site_limiter
from src.services.paper_match import (
    UnreadablePdf,
    dois_in,
    is_paper,
    looks_like_pdf,
    read_first_pages,
)
from src.services.pdf_retrieval_service import (
    PdfCandidate,
    excludes_programs,
    for_programs,
    request_headers,
)
from src.services.web_page import (
    ARTICLE_WORDS,
    FEW_WORDS,
    PageFacts,
    decode,
    page_facts,
    page_text,
)

logger = logging.getLogger(__name__)

# The name this tool goes by in a robots.txt
AGENT = "SMS-Assistant"
MAX_PAGE_BYTES = 5 * 1024 * 1024
MAX_ROBOTS_BYTES = 500_000
MAX_REDIRECTS = 8
# How long what a site allows is remembered, and how long a page that was read
ROBOTS_SECONDS = 3600
RECENT_SECONDS = 900
RECENT_BYTES = 150 * 1024 * 1024

BY_EXTENSION = (
    "Open the page in your browser and add it with the Chrome extension, which reads it as "
    "you see it."
)

Resolve = Callable[[str], Awaitable[list[str]]]


class PageNotRead(Exception):
    """Why a page was not read, in words for a person. `code` names the kind of reason."""

    def __init__(self, code: str, reason: str):
        super().__init__(reason)
        self.code = code
        self.reason = reason


# ---------------------------------------------------------------------- robots.txt


@dataclass(frozen=True)
class Robots:
    """What a site's robots.txt lets this tool read: (allowed, pattern) of its group."""

    rules: tuple[tuple[bool, str], ...] = ()

    @classmethod
    def parse(cls, text: str, agent: str = AGENT) -> Robots:
        """The rules of the group that names this tool, else of the group for everyone."""
        groups: list[tuple[list[str], list[tuple[bool, str]]]] = []
        names: list[str] = []
        rules: list[tuple[bool, str]] = []
        in_rules = False
        for raw in text.splitlines():
            line = raw.split("#", 1)[0].strip()
            key, colon, value = line.partition(":")
            key, value = key.strip().lower(), value.strip()
            if not colon:
                continue
            if key == "user-agent":
                # A new group begins where a name follows rules
                if in_rules:
                    groups.append((names, rules))
                    names, rules, in_rules = [], [], False
                names.append(value.split("/")[0].strip().lower())
            elif key in ("allow", "disallow") and names:
                in_rules = True
                # "Disallow:" with nothing after it forbids nothing
                if value:
                    rules.append((key == "allow", value))
        if names:
            groups.append((names, rules))
        mine = [rule for who, found in groups if agent.lower() in who for rule in found]
        if not any(agent.lower() in who for who, _ in groups):
            mine = [rule for who, found in groups if "*" in who for rule in found]
        return cls(tuple(mine))

    def allows(self, path: str) -> bool:
        """The longest rule that fits decides; of two equally long ones, the one that allows."""
        if path == "/robots.txt":
            return True
        best: tuple[int, bool] | None = None
        for allowed, pattern in self.rules:
            if not _fits(pattern, path):
                continue
            weight = (len(pattern), allowed)
            if best is None or weight > best:
                best = weight
        return True if best is None else best[1]


def _fits(pattern: str, path: str) -> bool:
    """Whether a path begins as a rule says: * stands for anything, $ for the end."""
    end = pattern.endswith("$")
    parts = (pattern[:-1] if end else pattern).split("*")
    expression = ".*".join(re.escape(part) for part in parts) + ("$" if end else "")
    return re.match(expression, path) is not None


# ---------------------------------------------------------------------- what was read


@dataclass
class Fetched:
    url: str
    content: bytes
    kind: str
    charset: str | None


@dataclass
class PageRead:
    """A page, or the PDF that an address holds or a page names."""

    # "page" or "pdf"
    kind: str
    # The address as it was given, and where it led
    asked: str
    url: str
    facts: PageFacts
    text: str = ""
    html: str = ""
    words: int = 0
    whole_page: bool = False
    pdf: bytes | None = None
    pdf_from: str = ""
    pdf_pages: int = 0
    # The page is about a paper and is not the paper: its text is not the paper's text
    record_only: bool = False
    # What a person should know before relying on it
    notes: list[str] = field(default_factory=list)


_recent: dict[str, tuple[float, PageRead]] = {}
_robots: dict[str, tuple[float, Robots]] = {}


def forget() -> None:
    """Forgets every page and robots.txt read so far; for the tests."""
    _recent.clear()
    _robots.clear()


def _remember(read: PageRead) -> None:
    now = time.monotonic()
    _recent[read.asked] = (now, read)
    for key in [k for k, (at, _) in _recent.items() if now - at > RECENT_SECONDS]:
        del _recent[key]
    # The oldest go first when PDFs take up too much room
    while sum(len(r.pdf or b"") for _, r in _recent.values()) > RECENT_BYTES and len(_recent) > 1:
        del _recent[min(_recent, key=lambda k: _recent[k][0])]


def recently_read(url: str) -> PageRead | None:
    found = _recent.get(url.strip())
    return found[1] if found and time.monotonic() - found[0] <= RECENT_SECONDS else None


async def _resolve(host: str) -> list[str]:
    """The addresses a name stands for."""
    loop = asyncio.get_running_loop()
    found = await loop.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    return [str(entry[4][0]) for entry in found]


def _origin(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}".lower()


def _path(url: str) -> str:
    parts = urlsplit(url)
    return urlunsplit(("", "", parts.path or "/", parts.query, ""))


class PageReader:
    """Reads pages through one client. The client and the look-up of names are passed in,
    for the tests and for the made-up internet of the test mode."""

    def __init__(
        self,
        client: httpx.AsyncClient,
        resolve: Resolve | None = _resolve,
    ):
        self.client = client
        # None: no address is looked up, as in the test mode, whose sites do not exist
        self.resolve = resolve
        self.max_pdf_bytes = settings.pdf_retrieval_max_mb * 1024 * 1024

    # ------------------------------------------------------------------ one page

    async def read(self, url: str) -> PageRead:
        """The page at an address, or the PDF there. Raises PageNotRead with the reason."""
        asked = url.strip()
        if known := recently_read(asked):
            return known
        fetched = await self._get(asked, self.max_pdf_bytes)
        if fetched.kind == "pdf":
            read = self._a_pdf(asked, fetched)
        else:
            if len(fetched.content) > MAX_PAGE_BYTES:
                raise PageNotRead("too_large", "The page is larger than 5 MB.")
            read = await self._a_page(asked, fetched)
        _remember(read)
        return read

    async def _a_page(self, asked: str, fetched: Fetched) -> PageRead:
        html = decode(fetched.content, fetched.charset)
        if fetched.kind == "text":
            # A file of plain text, such as a README: all of it is the text
            html = "<html><body>" + "".join(
                f"<p>{_escaped(line)}</p>" for line in html.splitlines() if line.strip()
            )
        facts = page_facts(html, fetched.url)
        if fetched.kind == "text":
            name = urlsplit(fetched.url).path.rstrip("/").rpartition("/")[2]
            facts.title, facts.found["title"] = name or facts.site, "its address"
        main = page_text(html, fetched.url)
        read = PageRead(
            kind="page",
            asked=asked,
            url=fetched.url,
            facts=facts,
            text=main.text,
            html=main.html,
            words=main.words,
            whole_page=main.whole_page,
        )
        if facts.pdf_url:
            await self._take_named_pdf(read)
        if read.kind == "page" and facts.about_a_paper and main.words < ARTICLE_WORDS:
            read.record_only = True
            read.notes.append(
                f"This page describes a paper and is not the paper itself: it has "
                f"{main.words} words, little more than an abstract. Its text is not stored "
                "as the text of the paper. Get the PDF instead: the Sources page looks for "
                "free copies, and the Chrome extension attaches a PDF that you have open."
            )
        elif read.kind == "page" and main.words < FEW_WORDS:
            read.notes.append(
                f"A program finds only {main.words} words of text on this page. It may be "
                f"built by scripts, or ask for a sign-in. {BY_EXTENSION}"
            )
        return read

    def _a_pdf(self, asked: str, fetched: Fetched) -> PageRead:
        try:
            first = read_first_pages(fetched.content)
        except UnreadablePdf as e:
            raise PageNotRead(
                "not_a_page", f"The address holds a PDF that cannot be read. {e}"
            ) from e
        facts = PageFacts()
        facts.take("title", next(iter(first.headings), ""), "the first page of the PDF")
        facts.take("doi", next(iter(dois_in(" ".join(first.texts))), ""), "the PDF")
        notes = []
        if not first.has_text:
            notes.append(
                "The PDF is a scan: its pages are pictures, so its title could not be read "
                "and its text cannot be screened or searched."
            )
        return PageRead(
            kind="pdf",
            asked=asked,
            url=fetched.url,
            facts=facts,
            pdf=fetched.content,
            pdf_from=fetched.url,
            pdf_pages=first.pages,
            notes=notes,
        )

    async def _take_named_pdf(self, read: PageRead) -> None:
        """Takes the PDF that the page names, if it is to be had and is the page's paper."""
        facts = read.facts
        named = for_programs(PdfCandidate(url=facts.pdf_url, provider="own-page"))
        try:
            # As the search for PDFs opens a copy that an index names: no robots.txt, but
            # never a publisher that lets no program in, and never a private network
            fetched = await self._get(named.url, self.max_pdf_bytes, robots=False)
            if fetched.kind != "pdf":
                raise PageNotRead("not_a_page", "The address it names holds no PDF.")
            first = read_first_pages(fetched.content)
        except PageNotRead as e:
            by_hand = (
                " Open the PDF in your browser and attach it with the Chrome extension."
                if e.code in ("publisher", "refused")
                else ""
            )
            read.notes.append(f"The page names its PDF, which was not taken. {e.reason}{by_hand}")
            return
        except UnreadablePdf as e:
            read.notes.append(f"The page names its PDF, which cannot be read. {e}")
            return
        if is_paper(first, facts.title, facts.doi or None) is False:
            read.notes.append(
                "The page names a PDF that begins with other words than the title of the "
                "page, so it was not taken. The text of the page is stored instead."
            )
            return
        read.kind = "pdf"
        read.pdf = fetched.content
        read.pdf_from = named.link
        read.pdf_pages = first.pages

    # ------------------------------------------------------------------ asking a site

    async def _get(self, url: str, max_bytes: int, robots: bool = True) -> Fetched:
        """What is behind an address. Every step of the way there is checked."""
        start = url
        for _ in range(MAX_REDIRECTS):
            await self._may_be_asked(url, robots)
            response = await self._send(url)
            try:
                if response.next_request is not None:
                    url = str(response.next_request.url)
                    continue
                _refused(response.status_code)
                content = await self._content(response, max_bytes)
                kind, charset = _kind(response.headers.get("content-type", ""), content)
                return Fetched(url=url, content=content, kind=kind, charset=charset)
            finally:
                await response.aclose()
        raise PageNotRead("unreachable", f"{start} leads on and on, to no page.")

    async def _send(self, url: str) -> httpx.Response:
        request = self.client.build_request(
            "GET",
            url,
            headers=request_headers(
                "text/html,application/xhtml+xml,application/pdf;q=0.9,text/plain;q=0.8,*/*;q=0.5"
            ),
            timeout=settings.pdf_retrieval_timeout_seconds,
        )
        host = urlsplit(url).hostname or ""
        try:
            async with site_limiter(host.lower()):
                return await self.client.send(request, stream=True, follow_redirects=False)
        except httpx.TimeoutException as e:
            seconds = int(settings.pdf_retrieval_timeout_seconds)
            raise PageNotRead(
                "unreachable", f"{host} did not answer within {seconds} seconds."
            ) from e
        except httpx.HTTPError as e:
            logger.info("%s could not be opened: %s", host, type(e).__name__)
            raise PageNotRead(
                "unreachable", f"{host} could not be reached. Check the address."
            ) from e

    async def _content(self, response: httpx.Response, max_bytes: int) -> bytes:
        content = bytearray()
        try:
            async for chunk in response.aiter_bytes():
                content += chunk
                if len(content) > max_bytes:
                    raise PageNotRead(
                        "too_large", f"The file is larger than {max_bytes // (1024 * 1024)} MB."
                    )
        except httpx.HTTPError as e:
            raise PageNotRead("unreachable", "The site stopped answering halfway.") from e
        return bytes(content)

    async def _may_be_asked(self, url: str, robots: bool) -> None:
        parts = urlsplit(url)
        host = (parts.hostname or "").lower()
        if parts.scheme not in ("http", "https") or not host:
            raise PageNotRead(
                "address", "This is no address of a web page. It begins with http:// or https://."
            )
        if publisher := excludes_programs(url):
            raise PageNotRead(
                "publisher", f"{publisher} does not let programs read its site. {BY_EXTENSION}"
            )
        await self._not_inside(host)
        if robots and not (await self._robots_of(url)).allows(_path(url)):
            raise PageNotRead(
                "robots",
                f"{host} asks programs not to read this page (its robots.txt). {BY_EXTENSION}",
            )

    async def _not_inside(self, host: str) -> None:
        """Refuses this computer and private networks, by name and by number."""
        inside = PageNotRead(
            "internal",
            "This address is inside a private network or on this computer, where the tool "
            f"does not read. {BY_EXTENSION}",
        )
        try:
            numbers = [ipaddress.ip_address(host.strip("[]"))]
        except ValueError:
            if host == "localhost" or host.endswith((".localhost", ".local", ".internal")):
                raise inside from None
            if self.resolve is None:
                return
            try:
                numbers = [ipaddress.ip_address(n.split("%")[0]) for n in await self.resolve(host)]
            except (OSError, ValueError) as e:
                raise PageNotRead(
                    "unreachable", f"No site answers to the name {host}. Check its spelling."
                ) from e
        # An IPv4 address may come dressed as an IPv6 one (::ffff:10.0.0.1)
        plain = [getattr(number, "ipv4_mapped", None) or number for number in numbers]
        if not plain or any(not number.is_global for number in plain):
            raise inside

    async def _robots_of(self, url: str) -> Robots:
        origin = _origin(url)
        known = _robots.get(origin)
        if known and time.monotonic() - known[0] <= ROBOTS_SECONDS:
            return known[1]
        address = f"{origin}/robots.txt"
        try:
            for _ in range(MAX_REDIRECTS):
                await self._may_be_asked(address, robots=False)
                response = await self._send(address)
                try:
                    if response.next_request is not None:
                        address = str(response.next_request.url)
                        continue
                    status = response.status_code
                    if 400 <= status < 500:
                        # No robots.txt: nothing is asked of programs (RFC 9309, 2.3.1.3)
                        rules = Robots()
                    elif status >= 500:
                        raise PageNotRead(
                            "unreachable", f"The site answered with an error ({status})."
                        )
                    else:
                        text = (await self._content(response, MAX_ROBOTS_BYTES)).decode(
                            "utf-8", "replace"
                        )
                        rules = Robots.parse(text)
                    break
                finally:
                    await response.aclose()
            else:
                rules = Robots()
        except PageNotRead as e:
            if e.code in ("publisher", "internal", "address"):
                raise
            # A site that cannot say what it allows is not read (RFC 9309, 2.3.1.4)
            host = urlsplit(url).hostname
            raise PageNotRead(
                "unreachable",
                f"{host} did not say whether programs may read it. {e.reason} Try again later.",
            ) from e
        _robots[origin] = (time.monotonic(), rules)
        return rules


def _refused(status: int) -> None:
    if status < 400:
        return
    if status in (404, 410):
        raise PageNotRead("missing", f"There is no page at this address ({status}).")
    if status in (401, 402, 403, 407, 451):
        raise PageNotRead(
            "refused",
            f"The site asks for a sign-in or turns programs away ({status}). {BY_EXTENSION}",
        )
    if status == 429:
        raise PageNotRead("unreachable", "The site is busy (429). Try again in a while.")
    if status >= 500:
        raise PageNotRead("unreachable", f"The site answered with an error ({status}).")
    raise PageNotRead("refused", f"The site did not give the page ({status}).")


def _kind(content_type: str, content: bytes) -> tuple[str, str | None]:
    """Whether a file is a "page", plain "text" or a "pdf", and the encoding its sender names."""
    named, _, rest = content_type.partition(";")
    named = named.strip().lower()
    charset = re.search(r"charset=\"?([\w.:-]+)", rest, re.I)
    encoding = charset.group(1) if charset else None
    if looks_like_pdf(content):
        return "pdf", None
    start = content[:1024].lstrip().lower()
    if named in ("text/html", "application/xhtml+xml") or start.startswith(
        (b"<!doctype html", b"<html")
    ):
        return "page", encoding
    if named in ("text/plain", "text/markdown", "text/x-markdown"):
        return "text", encoding
    what = f" ({named})" if named else ""
    raise PageNotRead("not_a_page", f"The address holds neither a web page nor a PDF{what}.")


def _escaped(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
