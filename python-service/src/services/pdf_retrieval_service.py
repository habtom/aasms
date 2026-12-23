"""A free copy of a paper's PDF, from services that hand them out to programs.

They are asked in this order, until one has the paper:

1. arXiv, when the DOI or the address is one of arXiv's
2. Elsevier's API, for Elsevier's DOIs (needs ``elsevier_api_key``)
3. the open copies that Unpaywall lists (needs ``oa_contact_email``)
4. the open copies that OpenAlex lists, then the copy that OpenAlex keeps itself
   (needs ``openalex_api_key``)
5. the open copy that Semantic Scholar lists
6. arXiv, by the title
7. the paper's own page, for a record without a DOI: what a DOI leads to is the business of
   the indexes, which know whether that copy is open

Some publishers exclude programs, or serve them only through an interface of their own
(``BY_HAND``). Their sites are never asked, not even when an index lists a copy there or
another address leads there: a person gets the link instead. Nothing here goes around a
paywall, a sign-in or a check for robots.

A PDF counts only when the title or the DOI of the paper stands on its first pages.
"""

from __future__ import annotations

import asyncio
import logging
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field, replace
from urllib.parse import quote, urlparse

import httpx
from bs4 import BeautifulSoup

from src.core.config import settings
from src.core.pace import limiter, site_limiter
from src.services.citation_indexes import IndexUnavailable, OpenAlex, bare_doi, same_title
from src.services.paper_match import UnreadablePdf, is_paper, looks_like_pdf, read_first_pages

logger = logging.getLogger(__name__)

# Publishers that do not let programs download from their sites, by the end of the host.
# ACM: libraries.acm.org/digital-library/policies. IEEE: the terms of use of Xplore.
# Elsevier and Wiley: only through their interfaces for text and data mining.
BY_HAND = {
    "acm.org": "ACM",
    "ieee.org": "IEEE",
    "computer.org": "IEEE",
    "sciencedirect.com": "Elsevier",
    "elsevier.com": "Elsevier",
    "wiley.com": "Wiley",
}
# The same publishers by their DOIs, to spare the way over doi.org
BY_HAND_DOIS = {
    "10.1145": "ACM",
    "10.5555": "ACM",
    "10.1109": "IEEE",
    "10.23919": "IEEE",
    "10.1016": "Elsevier",
    "10.1002": "Wiley",
    "10.1111": "Wiley",
}
ELSEVIER_API = "api.elsevier.com"
OPENALEX_FILES = "content.openalex.org"
# arXiv's second site, which is there for programs
ARXIV_FILES = "export.arxiv.org"

ELSEVIER_DOIS = ("10.1016", "10.1006", "10.1053", "10.1067", "10.1078", "10.1157")
ELSEVIER_SITES = ("sciencedirect.com", "elsevier.com")

# Indexes and social sites: their pages of a paper never hold its PDF
INDEX_SITES = (
    "scopus.com",
    "webofscience.com",
    "engineeringvillage.com",
    "dimensions.ai",
    "lens.org",
    "semanticscholar.org",
    "researchgate.net",
    "academia.edu",
)

_ARXIV_NEW_ID = re.compile(r"(?:arxiv[.:/ ]|abs/|pdf/)(\d{4}\.\d{4,5})(v\d+)?", re.IGNORECASE)
_ARXIV_OLD_ID = re.compile(r"(?:abs/|pdf/)([a-z\-]+(?:\.[A-Z]{2})?/\d{7})(v\d+)?", re.IGNORECASE)

MAX_REDIRECTS = 10
# How often Semantic Scholar is asked again when it is busy, and the wait before
SEMANTIC_SCHOLAR_TRIES = 2
SEMANTIC_SCHOLAR_WAIT = 2.0

NAMES = {
    "arxiv": "arXiv",
    "unpaywall": "Unpaywall",
    "openalex": "OpenAlex",
    "semantic-scholar": "Semantic Scholar",
    "scopus": "Scopus",
    "elsevier": "Elsevier",
    "own-page": "the paper's own page",
}
# It is busy so often, and knows so little that the others do not, that its silence is no
# reason to ask again
MINOR = "semantic-scholar"


class NoAnswer(Exception):
    """A service that may have the paper gives no answer now; says why, for a person."""


@dataclass(frozen=True)
class PdfQuery:
    """What the record says of the paper."""

    doi: str | None = None
    title: str | None = None
    authors: tuple[str, ...] = ()
    year: int | None = None
    url: str | None = None

    @property
    def clean_doi(self) -> str | None:
        return bare_doi(self.doi)

    @property
    def clean_title(self) -> str | None:
        return (self.title or "").strip() or None


@dataclass(frozen=True)
class PdfCandidate:
    """An address that may hold the PDF, and who named it."""

    url: str
    provider: str
    license: str | None = None
    # "pdf" for the file, "landing" for a page that leads to it
    kind: str = "pdf"
    # Whether somebody says that this copy is free to read, so that a person can use the link
    is_open: bool = True
    # A repository serves its files to programs, a publisher often does not
    is_repository: bool = False
    # What proves who is asking. Kept apart from the address, which is logged and stored
    headers: dict[str, str] = field(default_factory=dict)
    params: dict[str, str] = field(default_factory=dict)
    # The address for a person, where it is another one; "" when there is none
    public_url: str | None = None
    # Why it cannot be had as things are, for a person
    blocked: str | None = None

    @property
    def link(self) -> str:
        return self.url if self.public_url is None else self.public_url


@dataclass(frozen=True)
class DownloadedPdf:
    content: bytes
    # Where the file came from in the end
    url: str


@dataclass
class PdfRetrievalResult:
    found: bool = False
    provider: str | None = None
    source_url: str | None = None
    license: str | None = None
    content: bytes | None = None
    # Why there is no PDF, for a person
    reason: str | None = None
    # The services that answered
    providers_tried: list[str] = field(default_factory=list)
    # Whether it is worth asking again later: a service that may have it gave no answer
    later: bool = False
    # Free copies that only a person can get
    open_access_urls: list[str] = field(default_factory=list)


def request_headers(accept: str = "application/json", contact: str | None = None) -> dict[str, str]:
    """Every request says what is asking, and whom to write to about it."""
    address = settings.oa_contact_email.strip() if contact is None else contact
    contact_words = f"; mailto:{address}" if address else ""
    return {
        "User-Agent": f"SMS-Assistant/0.1 (systematic mapping study tool{contact_words})",
        "Accept": accept,
    }


def _on(url: str, sites) -> str | None:
    """The one of these sites that the address is on."""
    host = _host(url)
    return next((s for s in sites if host == s or host.endswith(f".{s}")), None)


def excludes_programs(url: str) -> str | None:
    """The publisher of this address, if it does not let programs download from its site."""
    if _on(url, (ELSEVIER_API,)):
        return None
    if site := _on(url, BY_HAND):
        return BY_HAND[site]
    if _on(url, ("doi.org",)):
        return BY_HAND_DOIS.get(urlparse(url).path.lstrip("/").partition("/")[0])
    return None


def _host(url: str) -> str:
    return (urlparse(url).hostname or "").lower()


def extract_arxiv_id(*values: str | None) -> str | None:
    """The arXiv number in any of these, for example a DOI and an address."""
    for value in values:
        for pattern in (_ARXIV_NEW_ID, _ARXIV_OLD_ID):
            if value and (hit := pattern.search(value)):
                return hit.group(1) + (hit.group(2) or "")
    return None


def arxiv_candidate(number: str) -> PdfCandidate:
    return PdfCandidate(
        url=f"https://{ARXIV_FILES}/pdf/{number}",
        provider="arxiv",
        license="arXiv (see paper)",
        is_repository=True,
        public_url=f"https://arxiv.org/pdf/{number}",
    )


def for_programs(candidate: PdfCandidate) -> PdfCandidate:
    """The same copy where programs should get it: arXiv's, whoever has named it."""
    number = extract_arxiv_id(candidate.url) if _on(candidate.url, ("arxiv.org",)) else None
    if not number:
        return candidate
    at_arxiv = arxiv_candidate(number)
    return replace(candidate, url=at_arxiv.url, public_url=at_arxiv.public_url, kind="pdf")


def order_candidates(candidates: list[PdfCandidate]) -> list[PdfCandidate]:
    """The copies most likely to be had first: of repositories, and files before pages."""
    return sorted(candidates, key=lambda c: (not c.is_repository, c.kind != "pdf"))


def as_header(value: str | None) -> str:
    """The value as a header may hold it: an address may have letters that headers do not."""
    return quote(value or "", safe="!#$%&'()*+,/:;=?@[]~ -._")


class PdfRetrievalService:
    """Asks the services one after the other. The client is passed in, for the tests."""

    def __init__(self, client: httpx.AsyncClient):
        self.client = client
        self.contact_email = settings.oa_contact_email.strip()
        self.openalex_key = settings.openalex_api_key.strip()
        self.semantic_scholar_key = settings.semantic_scholar_api_key.strip()
        self.elsevier_key = settings.elsevier_api_key.strip()
        self.elsevier_token = settings.elsevier_inst_token.strip()
        self.max_bytes = settings.pdf_retrieval_max_mb * 1024 * 1024

    async def retrieve(self, query: PdfQuery) -> PdfRetrievalResult:
        """The first PDF that is the paper, or why there is none.

        Each service's copies are tried before the next one is asked, so that a paper on
        arXiv costs one request and not six.
        """
        asked: list[str] = []
        unanswered: dict[str, str] = {}
        query = await self._with_doi(query, asked)
        tried: list[PdfCandidate] = []
        # Copies with other words on their first pages, or that do not open
        doubtful: list[PdfCandidate] = []

        for name, ask in self._services():
            try:
                candidates = await ask(query)
            except NoAnswer as e:
                unanswered[name] = str(e)
                continue
            except Exception as e:  # one service that fails must not end the search
                logger.warning("%s failed: %s", name, e)
                unanswered[name] = f"{NAMES[name]} did not answer."
                continue
            # None: nothing to ask this service about
            if candidates is None:
                continue
            if name not in asked:
                asked.append(name)

            for candidate in map(for_programs, candidates):
                if any(c.url == candidate.url for c in tried) or _on(candidate.url, INDEX_SITES):
                    continue
                tried.append(candidate)
                try:
                    pdf = await self.download_pdf(candidate)
                except NoAnswer as e:
                    unanswered[name] = str(e)
                    continue
                if pdf is None:
                    continue
                if not self._is_the_paper(pdf, query):
                    doubtful.append(candidate)
                    continue
                secret = bool(candidate.params or candidate.headers)
                return PdfRetrievalResult(
                    found=True,
                    provider=candidate.provider,
                    source_url=candidate.public_url or (candidate.url if secret else pdf.url),
                    license=candidate.license,
                    content=pdf.content,
                    providers_tried=asked,
                )

        open_copies = [c for c in tried if c.is_open and c.link]
        # Looked at by a person, one of these may be the paper after all
        links = [c.link for c in doubtful if c.link] + [c.link for c in open_copies]
        return PdfRetrievalResult(
            reason=why_not(open_copies, doubtful, asked, list(unanswered.values())),
            providers_tried=asked,
            later=any(name != MINOR for name in unanswered),
            open_access_urls=list(dict.fromkeys(links)),
        )

    def _services(self) -> list[tuple[str, Callable[[PdfQuery], Awaitable]]]:
        return [
            ("arxiv", self._from_arxiv_number),
            ("elsevier", self._from_elsevier),
            ("unpaywall", self._from_unpaywall),
            ("openalex", self._from_openalex),
            ("semantic-scholar", self._from_semantic_scholar),
            ("arxiv", self._from_arxiv_search),
            ("own-page", self._from_own_page),
        ]

    # ------------------------------------------------------------------ download

    async def download_pdf(self, candidate: PdfCandidate) -> DownloadedPdf | None:
        """The PDF behind an address; where that is a page, the PDF the page points to."""
        if candidate.blocked:
            raise NoAnswer(candidate.blocked)
        opened = await self._open(candidate.url, candidate.headers, candidate.params)
        if opened is None or looks_like_pdf(opened.content):
            return opened
        named = self._pdf_named_by(opened.content)
        if not named or named == candidate.url:
            return None
        opened = await self._open(named)
        return opened if opened and looks_like_pdf(opened.content) else None

    async def _open(
        self,
        url: str,
        headers: dict[str, str] | None = None,
        params: dict[str, str] | None = None,
    ) -> DownloadedPdf | None:
        """What is behind an address, or None.

        Redirects are followed one by one, so that none leads to a site that excludes
        programs, and none takes a key to another site.
        """
        start = url
        for _ in range(MAX_REDIRECTS):
            if publisher := excludes_programs(url):
                logger.info("%s leads to %s, which excludes programs", start, publisher)
                return None
            keys = headers if headers and _host(url) == _host(start) else {}
            request = self.client.build_request(
                "GET",
                url,
                params=params if params and url == start else None,
                headers={**self._headers("application/pdf,*/*"), **keys},
                timeout=settings.pdf_retrieval_timeout_seconds,
            )
            try:
                async with site_limiter(_host(url)):
                    response = await self.client.send(request, stream=True, follow_redirects=False)
                try:
                    if response.next_request is None:
                        return await self._content(response, url)
                    url = str(response.next_request.url)
                finally:
                    await response.aclose()
            except httpx.HTTPError as e:
                logger.info("%s could not be opened: %s", url, type(e).__name__)
                return None
        logger.info("%s leads on more than %s times", start, MAX_REDIRECTS)
        return None

    async def _content(self, response: httpx.Response, url: str) -> DownloadedPdf | None:
        status, host = response.status_code, _host(url)
        if host == OPENALEX_FILES and status in (401, 403):
            raise NoAnswer("OpenAlex does not accept the key in OPENALEX_API_KEY.")
        if host == OPENALEX_FILES and status in (402, 429):
            raise NoAnswer(
                "OpenAlex has a copy, but today's free downloads are used up. They start "
                "again after midnight UTC."
            )
        if host == ARXIV_FILES and (status == 429 or status >= 500):
            raise NoAnswer("arXiv is busy.")
        # For an article that is neither open nor subscribed to, Elsevier sends its first page
        # and says so in a header. It would pass for the paper
        if status >= 400 or "first page" in response.headers.get("X-ELS-Status", "").lower():
            logger.info("%s answered %s, without the paper", url, status)
            return None
        content = await self._read(response)
        return DownloadedPdf(content, url) if content else None

    async def _read(self, response: httpx.Response) -> bytes | None:
        content = bytearray()
        async for chunk in response.aiter_bytes():
            content += chunk
            if len(content) > self.max_bytes:
                logger.info("A file is larger than %s bytes: %s", self.max_bytes, response.url.host)
                return None
        return bytes(content)

    @staticmethod
    def _is_the_paper(pdf: DownloadedPdf, query: PdfQuery) -> bool:
        try:
            first = read_first_pages(pdf.content)
        except UnreadablePdf as e:
            logger.info("%s: %s", pdf.url, e)
            return False
        # A scan has no text to compare; the service named it for this paper
        return is_paper(first, query.title or "", query.doi) is not False

    @staticmethod
    def _pdf_named_by(page: bytes) -> str | None:
        """The PDF that a page of a paper names for search engines."""
        meta = BeautifulSoup(page[:500_000], "html.parser").find(
            "meta", attrs={"name": "citation_pdf_url"}
        )
        named = str(meta.get("content") or "").strip() if meta else ""
        return named if named.startswith(("http://", "https://")) else None

    # ------------------------------------------------------------------ services

    async def _from_arxiv_number(self, query: PdfQuery) -> list[PdfCandidate] | None:
        number = extract_arxiv_id(query.doi, query.url)
        return [arxiv_candidate(number)] if number else None

    async def _from_elsevier(self, query: PdfQuery) -> list[PdfCandidate] | None:
        """The PDF of an open article, or with a library's token of one it subscribes to."""
        doi = query.clean_doi
        if not self.elsevier_key or not doi:
            return None
        if not doi.startswith(ELSEVIER_DOIS) and not _on(query.url or "", ELSEVIER_SITES):
            return None
        return [
            PdfCandidate(
                url=f"https://{ELSEVIER_API}/content/article/doi/{quote(doi, safe='/')}",
                provider="elsevier",
                is_open=False,
                headers={**self._elsevier_keys(), "Accept": "application/pdf"},
                public_url=f"https://doi.org/{doi}",
            )
        ]

    async def _from_unpaywall(self, query: PdfQuery) -> list[PdfCandidate] | None:
        doi = query.clean_doi
        if not doi or not self.contact_email:
            return None
        async with limiter("unpaywall"):
            response = await self.client.get(
                f"https://api.unpaywall.org/v2/{quote(doi, safe='')}",
                params={"email": self.contact_email},
                headers=self._headers(),
                timeout=settings.pdf_retrieval_timeout_seconds,
            )
        if response.status_code == 429 or response.status_code >= 500:
            raise NoAnswer("Unpaywall did not answer.")
        if response.status_code != 200:
            return []

        payload = response.json()
        locations = [payload.get("best_oa_location"), *(payload.get("oa_locations") or [])]
        candidates: list[PdfCandidate] = []
        for location in locations:
            if not isinstance(location, dict):
                continue
            for url, kind in (
                (location.get("url_for_pdf"), "pdf"),
                (location.get("url_for_landing_page") or location.get("url"), "landing"),
            ):
                if url:
                    candidates.append(
                        PdfCandidate(
                            url=url,
                            provider="unpaywall",
                            license=location.get("license"),
                            kind=kind,
                            is_repository=location.get("host_type") == "repository",
                        )
                    )
        return order_candidates(candidates)

    async def _from_openalex(self, query: PdfQuery) -> list[PdfCandidate] | None:
        if not query.clean_doi and not query.clean_title:
            return None
        fields = "id,doi,title,best_oa_location,locations,open_access,has_content"
        try:
            work = await OpenAlex(self.client).work(query.clean_doi, query.clean_title, fields)
        except IndexUnavailable as e:
            raise NoAnswer(str(e)) from e
        if not work:
            return []

        candidates: list[PdfCandidate] = []
        best = work.get("best_oa_location")
        for location in [best, *(work.get("locations") or [])]:
            # The best open location is open by its name; the others say whether they are
            if not isinstance(location, dict) or not (location is best or location.get("is_oa")):
                continue
            for url, kind in (
                (location.get("pdf_url"), "pdf"),
                # A repository often lists only its page, which names the PDF
                (location.get("landing_page_url"), "landing"),
            ):
                if url:
                    candidates.append(
                        PdfCandidate(
                            url=url,
                            provider="openalex",
                            license=location.get("license"),
                            kind=kind,
                            is_repository=(location.get("source") or {}).get("type")
                            == "repository",
                        )
                    )
        if url := (work.get("open_access") or {}).get("oa_url"):
            candidates.append(PdfCandidate(url=url, provider="openalex", kind="landing"))
        return order_candidates(candidates) + self._openalex_copy(work)

    def _openalex_copy(self, work: dict) -> list[PdfCandidate]:
        """The copy in OpenAlex's own archive, last, because only 100 a day are free."""
        number = str(work.get("id") or "").rsplit("/", 1)[-1]
        if not (work.get("has_content") or {}).get("pdf") or not number:
            return []
        missing = "OpenAlex has a copy, for which it wants a key. It is free: OPENALEX_API_KEY."
        return [
            PdfCandidate(
                url=f"https://{OPENALEX_FILES}/works/{number}.pdf",
                provider="openalex",
                license=(work.get("best_oa_location") or {}).get("license"),
                params={"api_key": self.openalex_key},
                public_url="",
                blocked=None if self.openalex_key else missing,
            )
        ]

    async def _from_semantic_scholar(self, query: PdfQuery) -> list[PdfCandidate] | None:
        doi, title = query.clean_doi, query.clean_title
        if not doi and not title:
            return None
        fields = "title,openAccessPdf,externalIds"
        base = "https://api.semanticscholar.org/graph/v1/paper"
        paper = (
            await self._ask_semantic_scholar(f"{base}/DOI:{quote(doi)}", fields) if doi else None
        )
        if not paper and title:
            hits = await self._ask_semantic_scholar(
                f"{base}/search", fields, {"query": title, "limit": 5}
            )
            paper = next(
                (p for p in (hits or {}).get("data") or [] if same_title(title, p.get("title"))),
                None,
            )
        if not paper:
            return []
        number = (paper.get("externalIds") or {}).get("ArXiv")
        copies = [arxiv_candidate(number)] if number else []
        open_pdf = paper.get("openAccessPdf") or {}
        if url := open_pdf.get("url"):
            copies.append(
                PdfCandidate(url=url, provider="semantic-scholar", license=open_pdf.get("license"))
            )
        return copies

    async def _ask_semantic_scholar(
        self, url: str, fields: str, params: dict | None = None
    ) -> dict | None:
        headers = self._headers()
        if self.semantic_scholar_key:
            headers["x-api-key"] = self.semantic_scholar_key
        for attempt in range(SEMANTIC_SCHOLAR_TRIES):
            if attempt:
                await asyncio.sleep(SEMANTIC_SCHOLAR_WAIT)
            async with limiter("semantic-scholar"):
                response = await self.client.get(
                    url,
                    params={"fields": fields, **(params or {})},
                    headers=headers,
                    timeout=settings.pdf_retrieval_timeout_seconds,
                )
            if response.status_code == 200:
                return response.json()
            if response.status_code != 429 and response.status_code < 500:
                return None
        raise NoAnswer("Semantic Scholar was too busy to answer.")

    async def _from_arxiv_search(self, query: PdfQuery) -> list[PdfCandidate] | None:
        title = query.clean_title
        # A paper that names its arXiv number has been looked for already
        if not title or extract_arxiv_id(query.doi, query.url):
            return None
        words = title.replace('"', "")
        async with limiter("arxiv"):
            response = await self.client.get(
                f"https://{ARXIV_FILES}/api/query",
                params={"search_query": f'ti:"{words}"', "max_results": 5},
                headers=self._headers(),
                timeout=settings.pdf_retrieval_timeout_seconds,
            )
        if response.status_code != 200:
            raise NoAnswer("arXiv did not answer.")
        for entry in BeautifulSoup(response.text, "xml").find_all("entry"):
            hit, address = entry.find("title"), entry.find("id")
            number = extract_arxiv_id(address.get_text() if address else None)
            if number and same_title(title, hit.get_text() if hit else None):
                return [arxiv_candidate(number)]
        return []

    async def _from_own_page(self, query: PdfQuery) -> list[PdfCandidate] | None:
        """The page a record points to, such as one of OpenReview or a workshop."""
        url = (query.url or "").strip()
        if query.clean_doi or not url.startswith(("http://", "https://")) or _on(url, INDEX_SITES):
            return None
        return [PdfCandidate(url=url, provider="own-page", kind="landing", is_open=False)]

    async def _with_doi(self, query: PdfQuery, asked: list[str]) -> PdfQuery:
        """Looks a missing DOI up in Scopus, because every service finds more with one."""
        title = query.clean_title
        if query.clean_doi or not title or not self.elsevier_key:
            return query
        # Braces make Scopus take the title as it stands
        words = title.replace("{", " ").replace("}", " ").strip()
        try:
            async with limiter("elsevier"):
                response = await self.client.get(
                    f"https://{ELSEVIER_API}/content/search/scopus",
                    params={
                        "query": f"TITLE({{{words}}})",
                        "count": 5,
                        "field": "dc:title,prism:doi",
                    },
                    headers={**self._headers(), **self._elsevier_keys()},
                    timeout=settings.pdf_retrieval_timeout_seconds,
                )
            hits = response.json() if response.status_code == 200 else {}
        except (httpx.HTTPError, ValueError) as e:
            logger.warning("The look-up of a DOI in Scopus failed: %s", type(e).__name__)
            return query
        asked.append("scopus")
        for entry in (hits.get("search-results") or {}).get("entry") or []:
            if isinstance(entry, dict) and same_title(title, entry.get("dc:title")):
                return replace(query, doi=entry.get("prism:doi"))
        return query

    # ------------------------------------------------------------------ headers

    def _headers(self, accept: str = "application/json") -> dict[str, str]:
        return request_headers(accept, self.contact_email)

    def _elsevier_keys(self) -> dict[str, str]:
        keys = {"X-ELS-APIKey": self.elsevier_key}
        if self.elsevier_token:
            keys["X-ELS-Insttoken"] = self.elsevier_token
        return keys


def why_not(
    open_copies: list[PdfCandidate],
    doubtful: list[PdfCandidate],
    asked: list[str],
    unanswered: list[str],
) -> str:
    """Why there is no PDF, in a sentence or two for the person who goes on from here."""
    said: list[str] = []
    publisher = next((p for c in open_copies if (p := excludes_programs(c.url))), None)
    if doubtful:
        said.append(
            "A PDF was found, but neither the title nor the DOI of the paper is on its first pages."
        )
    elif publisher:
        said.append(f"Free to read at {publisher}, which does not let programs download it.")
    elif open_copies:
        host = urlparse(open_copies[0].link).hostname
        said.append(f"There is a free copy at {host}, but it could not be downloaded.")
    elif not unanswered:
        names = ", ".join(NAMES[name] for name in asked)
        said.append(f"No free copy found ({names})." if names else "No free copy found.")
    return " ".join(said + unanswered)
