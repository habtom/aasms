"""What a web page says about itself, and its text. No model is asked, and nothing is fetched.

A page describes itself for search engines and reference managers in tags: the ones Google
Scholar reads (`citation_title`), Dublin Core, schema.org as JSON-LD, and those of social
sites (`og:title`). They are read in that order, which goes from what libraries write for
papers to what any blog has. What no tag says is taken from the page as readers see it.

The text is the main part of the page: the article without menus, banners, comments and
footers. It is what the full-text screening and the classification read.
"""

from __future__ import annotations

import json
import re
import warnings
from dataclasses import dataclass, field
from datetime import date
from typing import Any
from urllib.parse import unquote, urljoin, urlparse

from bs4 import BeautifulSoup, Tag
from bs4.dammit import UnicodeDammit

with warnings.catch_warnings():
    # It offers to download through a proxy, which this service never asks it to do
    warnings.simplefilter("ignore")
    import trafilatura

# Longest text of a page that is kept, in characters
MAX_TEXT_CHARS = 2_000_000
# A page with less text than this has no main part to speak of: a login wall, a page that
# scripts fill in, a list of links
FEW_WORDS = 60
# A page that a library or repository writes about a paper holds its abstract, not its text.
# With fewer words than this, such a page is taken for that and not for the paper
ARTICLE_WORDS = 1500

# schema.org types that stand for the thing a page is about, the more specific first
_ARTICLES = (
    "scholarlyarticle",
    "techarticle",
    "report",
    "thesis",
    "blogposting",
    "newsarticle",
    "socialmediaposting",
    "article",
    "book",
    "chapter",
    "softwaresourcecode",
    "softwareapplication",
    "dataset",
    "creativework",
    "webpage",
)

# What a stored page may hold: text and its structure, no script, style, form or frame
_KEPT_TAGS = {
    "a",
    "abbr",
    "b",
    "blockquote",
    "br",
    "caption",
    "cite",
    "code",
    "dd",
    "del",
    "div",
    "dl",
    "dt",
    "em",
    "figcaption",
    "figure",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "hr",
    "i",
    "ins",
    "li",
    "ol",
    "p",
    "pre",
    "q",
    "s",
    "section",
    "small",
    "span",
    "strong",
    "sub",
    "sup",
    "table",
    "tbody",
    "td",
    "tfoot",
    "th",
    "thead",
    "tr",
    "u",
    "ul",
}
_DROPPED_WITH_CONTENT = {
    "script",
    "style",
    "noscript",
    "template",
    "iframe",
    "object",
    "embed",
    "form",
    "svg",
    "math",
    "head",
    "title",
    "select",
    "textarea",
    "button",
}


@dataclass
class PageFacts:
    """What a page says about itself. `found` says where each fact stands."""

    title: str = ""
    authors: list[str] = field(default_factory=list)
    published: str = ""
    site: str = ""
    description: str = ""
    doi: str = ""
    keywords: list[str] = field(default_factory=list)
    language: str = ""
    # The PDF that the page names for search engines, or shows in itself
    pdf_url: str = ""
    # The page carries the tags that libraries and repositories write for a paper
    about_a_paper: bool = False
    found: dict[str, str] = field(default_factory=dict)

    def take(self, name: str, value: Any, where: str) -> None:
        """Keeps a fact unless an earlier, better place has said it."""
        if value and not getattr(self, name):
            setattr(self, name, value)
            self.found[name] = where


@dataclass
class PageText:
    text: str
    # The same as clean HTML, to show the page as it read
    html: str
    words: int
    # The page has no main part that could be told from the rest: this is all of it
    whole_page: bool = False


def decode(content: bytes, declared: str | None = None) -> str:
    """The page as text, by the encoding its sender or the page itself names."""
    known = [declared] if declared else []
    return UnicodeDammit(content, known_definite_encodings=known).unicode_markup or ""


def _clean(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def iso_date(value: Any) -> str:
    """A date as YYYY-MM-DD, YYYY-MM or YYYY; empty when the words name none."""
    text = _clean(value)
    full = re.search(r"\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)", text)
    if full:
        year, month, day = (int(part) for part in full.groups())
        try:
            return date(year, month, day).isoformat()
        except ValueError:
            return ""
    month_only = re.fullmatch(r"(\d{4})[-/](\d{1,2})", text)
    if month_only and 1 <= int(month_only.group(2)) <= 12:
        return f"{month_only.group(1)}-{int(month_only.group(2)):02d}"
    return text if re.fullmatch(r"(1[89]|20)\d{2}", text) else ""


def bare_doi(value: Any) -> str:
    found = re.search(r"\b(10\.\d{4,9}/[^\s\"<>]+)", _clean(value))
    return found.group(1).rstrip(".,;)") if found else ""


def _names(value: Any) -> list[str]:
    """People as a page lists them: one tag each, or several in one tag."""
    names: list[str] = []
    for entry in value if isinstance(value, list) else [value]:
        if isinstance(entry, dict):
            entry = entry.get("name") or ""
        if isinstance(entry, list):
            names += _names(entry)
            continue
        text = _clean(entry)
        # An address of a profile is no name
        if not text or re.match(r"https?://", text):
            continue
        for part in text.split(";"):
            names += _several(_clean(part))
    seen: set[str] = set()
    return [n for n in names if n and not (n.lower() in seen or seen.add(n.lower()))]


def _full_name(text: str) -> bool:
    """Two or more words that begin with a capital: "Jane Doe", not "Doe" or "London"."""
    return len(re.findall(r"(?<![\w.])[^\W\d_a-z][\w.'’-]*", text)) >= 2


def _several(text: str) -> list[str]:
    """ "Jane Doe, Arun Patel and Li Wei" as three people.

    "Doe, Jane" is one person and "Research and Development Team" one team, so a comma or
    an "and" divides only where a full name stands on each side of it.
    """
    for divider in (r"\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*", r"\s+and\s+|\s*&\s*"):
        parts = [part for part in re.split(divider, text) if part]
        if len(parts) > 1 and all(_full_name(part) for part in parts):
            return parts
    return [text]


def _words_list(value: Any) -> list[str]:
    entries = value if isinstance(value, list) else re.split(r"[;,]", str(value or ""))
    words = [_clean(entry) for entry in entries]
    seen: set[str] = set()
    return [w for w in words if w and not (w.lower() in seen or seen.add(w.lower()))]


def _metas(soup: BeautifulSoup) -> dict[str, list[str]]:
    """Every <meta> by its name in lower case; a name may come several times."""
    metas: dict[str, list[str]] = {}
    for tag in soup.find_all("meta"):
        name = tag.get("name") or tag.get("property") or tag.get("itemprop")
        content = _clean(tag.get("content"))
        if name and content:
            metas.setdefault(str(name).strip().lower(), []).append(content)
    return metas


def _linked_data(soup: BeautifulSoup) -> dict[str, Any]:
    """The schema.org description of what the page is about, if it carries one."""
    nodes: list[dict[str, Any]] = []

    def collect(value: Any) -> None:
        if isinstance(value, list):
            for entry in value:
                collect(entry)
        elif isinstance(value, dict):
            nodes.append(value)
            collect(value.get("@graph"))

    for script in soup.find_all("script", attrs={"type": re.compile("ld\\+json", re.I)}):
        try:
            collect(json.loads(script.string or script.get_text() or ""))
        except (ValueError, TypeError):
            continue

    def rank(node: dict[str, Any]) -> int:
        kinds = node.get("@type")
        kinds = kinds if isinstance(kinds, list) else [kinds]
        places = [_ARTICLES.index(k.lower()) for k in kinds if str(k).lower() in _ARTICLES]
        return min(places, default=len(_ARTICLES))

    described = [node for node in nodes if rank(node) < len(_ARTICLES)]
    return min(described, key=rank) if described else {}


def _embedded_pdf(soup: BeautifulSoup, url: str) -> str:
    """A PDF that the page shows in itself: in a frame, or handed to a viewer."""
    for tag in soup.find_all(["embed", "object", "iframe"]):
        address = _clean(tag.get("src") or tag.get("data"))
        kind = _clean(tag.get("type")).lower()
        if not address:
            continue
        # A viewer gets the file in its address: viewer.html?file=/papers/a.pdf
        in_viewer = re.search(r"[?&]file=([^&#]+\.pdf)", address, re.I)
        if in_viewer:
            return urljoin(url, unquote(in_viewer.group(1)))
        if kind == "application/pdf" or re.search(r"\.pdf($|[?#])", address, re.I):
            return urljoin(url, address)
    return ""


def page_facts(html: str, url: str) -> PageFacts:
    """What the page says of itself in its tags."""
    soup = BeautifulSoup(html[:3_000_000], "lxml")
    metas = _metas(soup)
    facts = PageFacts()

    def first(*names: str) -> str:
        return next((metas[name][0] for name in names if metas.get(name)), "")

    def every(*names: str) -> list[str]:
        return next((metas[name] for name in names if metas.get(name)), [])

    # What libraries and repositories write for Google Scholar
    where = "the tags for Google Scholar"
    facts.take("title", first("citation_title"), where)
    facts.take("authors", _names(every("citation_author", "citation_authors")), where)
    facts.take(
        "published",
        iso_date(first("citation_publication_date", "citation_date", "citation_online_date")),
        where,
    )
    facts.take(
        "site",
        first(
            "citation_journal_title",
            "citation_conference_title",
            "citation_technical_report_institution",
            "citation_dissertation_institution",
            "citation_publisher",
        ),
        where,
    )
    facts.take("description", first("citation_abstract"), where)
    facts.take("doi", bare_doi(first("citation_doi")), where)
    facts.take("keywords", _words_list(every("citation_keywords")), where)
    pdf = first("citation_pdf_url")
    if pdf.startswith(("http://", "https://", "/")):
        facts.take("pdf_url", urljoin(url, pdf), where)
    facts.about_a_paper = bool(facts.title and facts.found.get("title") == where)

    where = "Dublin Core tags"
    facts.take("title", first("dc.title", "dcterms.title"), where)
    facts.take("authors", _names(every("dc.creator", "dcterms.creator")), where)
    facts.take("published", iso_date(first("dc.date", "dcterms.issued", "dcterms.date")), where)
    facts.take("description", first("dc.description", "dcterms.abstract"), where)
    facts.take("doi", bare_doi(" ".join(every("dc.identifier", "dcterms.identifier"))), where)
    facts.take("site", first("dc.publisher", "dcterms.publisher"), where)

    where = "the page's description for search engines (schema.org)"
    data = _linked_data(soup)
    if data:
        publisher = data.get("publisher")
        facts.take("title", _clean(data.get("headline") or data.get("name")), where)
        facts.take("authors", _names(data.get("author") or data.get("creator") or []), where)
        facts.take(
            "published", iso_date(data.get("datePublished") or data.get("dateCreated")), where
        )
        facts.take(
            "site",
            _clean(publisher.get("name") if isinstance(publisher, dict) else publisher),
            where,
        )
        facts.take("description", _clean(data.get("abstract") or data.get("description")), where)
        facts.take("keywords", _words_list(data.get("keywords") or []), where)
        same = data.get("sameAs")
        facts.take("doi", bare_doi(f"{data.get('identifier') or ''} {same or ''}"), where)

    where = "the tags for social sites"
    facts.take("title", first("og:title", "twitter:title"), where)
    facts.take("authors", _names(every("article:author", "author", "parsely-author")), where)
    facts.take(
        "published",
        iso_date(first("article:published_time", "og:article:published_time", "date", "pubdate")),
        where,
    )
    facts.take("site", first("og:site_name", "application-name"), where)
    facts.take("description", first("og:description", "description", "twitter:description"), where)
    facts.take("keywords", _words_list(first("keywords", "news_keywords")), where)

    link = soup.find("link", attrs={"rel": "alternate", "type": "application/pdf"})
    if isinstance(link, Tag) and link.get("href"):
        facts.take("pdf_url", urljoin(url, str(link["href"])), "a link of the page")
    facts.take("pdf_url", _embedded_pdf(soup, url), "a PDF shown in the page")

    root = soup.find("html")
    if isinstance(root, Tag):
        facts.language = _clean(root.get("lang"))[:12]

    # What no tag says: as the page shows it
    where = "the page itself"
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        seen = trafilatura.extract_metadata(html, default_url=url)
    if seen is not None:
        facts.take("title", _clean(seen.title), where)
        facts.take("authors", _names(seen.author or ""), where)
        facts.take("published", iso_date(seen.date), where)
        facts.take("site", _clean(seen.sitename), where)
        facts.take("description", _clean(seen.description), where)
    heading = soup.find("h1")
    facts.take("title", _clean(heading.get_text(" ")) if heading else "", where)
    facts.take("title", _clean(soup.title.get_text(" ")) if soup.title else "", where)
    facts.take("site", (urlparse(url).hostname or "").removeprefix("www."), "its address")
    return facts


def clean_html(html: str) -> str:
    """HTML with nothing in it that runs or loads: text and its structure only."""
    soup = BeautifulSoup(html, "lxml")
    body = soup.body or soup
    for tag in body.find_all(True):
        if tag.decomposed:
            continue
        name = (tag.name or "").lower()
        if name in _DROPPED_WITH_CONTENT:
            tag.decompose()
        elif name not in _KEPT_TAGS:
            tag.unwrap()
        else:
            address = str(tag.get("href") or "").strip()
            spans = {k: tag[k] for k in ("colspan", "rowspan") if str(tag.get(k, "")).isdigit()}
            tag.attrs = spans
            if name == "a" and address.lower().startswith(("http://", "https://")):
                tag.attrs = {"href": address, "rel": "noopener noreferrer nofollow"}
    return "".join(str(child) for child in body.contents).strip()


def _all_of_it(html: str) -> str:
    """Every word of the page a reader sees, for a page without a main part."""
    soup = BeautifulSoup(html, "lxml")
    for tag in soup.find_all(list(_DROPPED_WITH_CONTENT | {"nav", "header", "footer", "aside"})):
        tag.decompose()
    body = soup.body or soup
    lines = (_clean(line) for line in body.get_text("\n").split("\n"))
    return "\n".join(line for line in lines if line)


def page_text(html: str, url: str) -> PageText:
    """The main part of the page as text and as clean HTML."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        options = {"url": url, "include_comments": False, "include_tables": True}
        text = trafilatura.extract(html, output_format="txt", **options) or ""
        marked = trafilatura.extract(html, output_format="html", **options) or ""
    whole = False
    if len(text.split()) < FEW_WORDS:
        everything = _all_of_it(html)
        # Only when the page has more than the part that was found
        if len(everything.split()) > len(text.split()):
            text, marked, whole = everything, "", True
    text = text.strip()[:MAX_TEXT_CHARS]
    if not marked:
        marked = "".join(f"<p>{_escape(line)}</p>" for line in text.split("\n") if line)
    return PageText(text=text, html=clean_html(marked), words=len(text.split()), whole_page=whole)


def _escape(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def names_in_text(names: list[str], text: str) -> list[str]:
    """Of the names a model gave, those that stand in the text as they were given."""
    letters = re.sub(r"\s+", " ", text).casefold()
    return [name for name in names if _clean(name) and _clean(name).casefold() in letters]
