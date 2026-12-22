"""OpenAlex and Semantic Scholar: a paper, what it cites, and what cites it.

Neither index is complete. OpenAlex knows most papers and their abstracts; Semantic
Scholar also lists references it could not link to a paper, and gives the sentences in
which a paper is cited. Each client returns the same `Record`, so that the answers of both
can be put together (see citation_service.py).
"""

from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from typing import Any
from urllib.parse import quote

import httpx

from src.core.config import settings
from src.core.pace import limiter

logger = logging.getLogger(__name__)

# The most papers that are read of one list; a paper with more citations says so
MAX_LISTED = 5_000
# How often a call is tried again when the service is busy, and the first wait in seconds
TRIES = 5
FIRST_WAIT = 2.0
# Below this similarity a title-based hit is treated as a different paper
TITLE_MATCH = 0.9

_DOI_PREFIX = re.compile(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", re.I)
_DOI = re.compile(r"^10\.\d{4,9}/\S+$")
_NOT_A_WORD = re.compile(r"[^\w]+")


class IndexUnavailable(Exception):
    """The service gave no usable answer; the message says why, for a person."""


@dataclass
class Record:
    """A paper as an index describes it."""

    title: str
    authors: list[str] = field(default_factory=list)
    year: int | None = None
    publication_date: str | None = None
    venue: str | None = None
    doi: str | None = None
    abstract: str | None = None
    url: str | None = None
    type: str | None = None
    language: str | None = None
    retracted: bool = False
    cited_by: int | None = None
    openalex_id: str | None = None
    semantic_scholar_id: str | None = None
    # The sentences in which the paper is cited, or cites
    contexts: list[str] = field(default_factory=list)


@dataclass
class Found:
    """A paper found in an index, and how many references the index has of it."""

    id: str
    title: str
    # "doi" or "title"
    by: str
    references: int | None = None
    citations: int | None = None


def bare_doi(value: str | None) -> str | None:
    """The DOI in lower case and without its address, or None when it is not one."""
    bare = _DOI_PREFIX.sub("", (value or "").strip()).lower()
    return bare if _DOI.match(bare) else None


def title_words(title: str | None) -> str:
    """A title in lower case, words only, for comparing and for searching."""
    return _NOT_A_WORD.sub(" ", (title or "").lower()).strip()


def same_title(a: str | None, b: str | None) -> bool:
    left, right = title_words(a), title_words(b)
    if not left or not right:
        return False
    return left == right or SequenceMatcher(None, left, right).ratio() >= TITLE_MATCH


def _text(value: Any) -> str | None:
    text = re.sub(r"<[^>]{1,60}>", " ", str(value)) if value else ""
    return re.sub(r"\s+", " ", text).strip() or None


def _wait_asked_for(response: httpx.Response) -> float | None:
    try:
        return float(response.headers.get("Retry-After", ""))
    except ValueError:
        return None


class _Index:
    """What both clients share: polite calls that are repeated when the service is busy."""

    name = ""
    pace = ""

    def __init__(self, client: httpx.AsyncClient):
        self.client = client

    def _headers(self) -> dict[str, str]:
        contact = settings.oa_contact_email.strip()
        about = f"; mailto:{contact}" if contact else ""
        return {"User-Agent": f"SMS-Assistant/0.1 (systematic mapping study tool{about})"}

    def _used_up(self, response: httpx.Response) -> str | None:
        """Why a refused call would be refused again today, if it would."""
        return None

    async def _get(self, url: str, params: dict[str, Any]) -> dict[str, Any] | None:
        """The JSON of a call; None when there is no such paper."""
        said = "it did not answer"
        for attempt in range(TRIES):
            wait = FIRST_WAIT * 2**attempt
            try:
                async with limiter(self.pace):
                    response = await self.client.get(
                        url,
                        params=params,
                        headers=self._headers(),
                        timeout=settings.pdf_retrieval_timeout_seconds,
                    )
            except httpx.HTTPError as e:
                said = f"it could not be reached ({type(e).__name__})"
            else:
                if response.status_code == 200:
                    return response.json()
                if response.status_code == 404:
                    return None
                said = f"it refused the call with HTTP {response.status_code}"
                if used_up := self._used_up(response):
                    raise IndexUnavailable(used_up)
                if response.status_code != 429 and response.status_code < 500:
                    raise IndexUnavailable(f"{self.name}: {said}.")
                wait = min(60.0, _wait_asked_for(response) or wait)
            if attempt + 1 < TRIES:
                await asyncio.sleep(wait)
        raise IndexUnavailable(f"{self.name}: {said}, {TRIES} times in a row.")


class OpenAlex(_Index):
    """https://developers.openalex.org. Its data is free; a free key gives enough calls."""

    name = "OpenAlex"
    pace = "openalex"
    BASE = "https://api.openalex.org"
    PER_PAGE = 100
    FIELDS = (
        "id,doi,title,authorships,publication_year,publication_date,primary_location,type,"
        "language,abstract_inverted_index,cited_by_count,is_retracted"
    )

    def _with_key(self, params: dict[str, Any]) -> dict[str, Any]:
        if key := settings.openalex_api_key.strip():
            return {**params, "api_key": key}
        if contact := settings.oa_contact_email.strip():
            return {**params, "mailto": contact}
        return params

    def _used_up(self, response: httpx.Response) -> str | None:
        try:
            reason = str(response.json().get("reason") or response.json().get("error") or "")
        except ValueError:
            reason = ""
        if response.status_code == 429 and "daily" in reason:
            return "OpenAlex: today's free calls are used up; it goes on after midnight UTC." + (
                ""
                if settings.openalex_api_key
                else " A free key (OPENALEX_API_KEY) gives many times as many."
            )
        if response.status_code in (401, 403):
            return "OpenAlex: it does not accept the key in OPENALEX_API_KEY" + (
                ", which still has to be activated with the link sent by email."
                if "not_activated" in reason
                else "."
            )
        return None

    async def work(self, doi: str | None, title: str | None, fields: str) -> dict | None:
        """The work with this DOI, or else the one with this title."""
        params = self._with_key({"select": fields})
        if doi := bare_doi(doi):
            work = await self._get(f"{self.BASE}/works/doi:{quote(doi, safe='/')}", params)
            if work:
                return work
        words = title_words(title)
        if len(words) < 8:
            return None
        hits = await self._get(f"{self.BASE}/works", {**params, "search": words, "per_page": 10})
        for work in (hits or {}).get("results") or []:
            if same_title(title, work.get("title")):
                return work
        return None

    async def find(self, doi: str | None, title: str | None) -> Found | None:
        work = await self.work(doi, title, "id,doi,title,referenced_works_count,cited_by_count")
        if not work:
            return None
        by_doi = bare_doi(doi) is not None and bare_doi(work.get("doi")) == bare_doi(doi)
        return Found(
            id=str(work["id"]).rsplit("/", 1)[-1],
            title=work.get("title") or "",
            by="doi" if by_doi else "title",
            references=work.get("referenced_works_count"),
            citations=work.get("cited_by_count"),
        )

    async def references(self, found: Found) -> list[Record]:
        return await self._all(f"cited_by:{found.id}")

    async def citations(self, found: Found, years: tuple[int | None, int | None]) -> list[Record]:
        first, last = years
        bounds = f",publication_year:{first or 1000}-{last or 2999}" if first or last else ""
        return await self._all(f"cites:{found.id}{bounds}")

    async def _all(self, condition: str) -> list[Record]:
        works: list[dict] = []
        for page in range(1, MAX_LISTED // self.PER_PAGE + 1):
            reply = await self._get(
                f"{self.BASE}/works",
                self._with_key(
                    {
                        "filter": condition,
                        "select": self.FIELDS,
                        "per_page": self.PER_PAGE,
                        "page": page,
                        "sort": "cited_by_count:desc",
                    }
                ),
            )
            results = (reply or {}).get("results") or []
            works += results
            if len(results) < self.PER_PAGE:
                break
        return [record for work in works if (record := self.record(work))]

    @staticmethod
    def record(work: dict) -> Record | None:
        title = _text(work.get("title"))
        if not title:
            return None
        location = work.get("primary_location") or {}
        doi = bare_doi(work.get("doi"))
        return Record(
            title=title,
            authors=[
                name
                for a in work.get("authorships") or []
                if (name := _text((a.get("author") or {}).get("display_name")))
            ],
            year=work.get("publication_year"),
            publication_date=work.get("publication_date"),
            venue=_text((location.get("source") or {}).get("display_name")),
            doi=doi,
            abstract=abstract_text(work.get("abstract_inverted_index")),
            url=f"https://doi.org/{doi}" if doi else location.get("landing_page_url"),
            type=work.get("type"),
            language=work.get("language"),
            retracted=bool(work.get("is_retracted")),
            cited_by=work.get("cited_by_count"),
            openalex_id=str(work["id"]).rsplit("/", 1)[-1] if work.get("id") else None,
        )


def abstract_text(index: dict[str, list[int]] | None) -> str | None:
    """The abstract from OpenAlex's index of each word's positions."""
    places = [(at, word) for word, positions in (index or {}).items() for at in positions]
    text = _text(" ".join(word for _, word in sorted(places)))
    return re.sub(r"^abstract[:.\s]+", "", text, flags=re.I) if text else None


class SemanticScholar(_Index):
    """https://api.semanticscholar.org/api-docs. Without a key it is shared by everyone."""

    name = "Semantic Scholar"
    pace = "semantic-scholar"
    BASE = "https://api.semanticscholar.org/graph/v1/paper"
    PER_PAGE = 500
    FIELDS = (
        "title,authors,year,publicationDate,venue,externalIds,abstract,url,publicationTypes,"
        "citationCount"
    )
    TYPES = {
        "Conference": "conference paper",
        "JournalArticle": "article",
        "Review": "review",
        "Book": "book",
        "BookSection": "book-chapter",
        "Dataset": "dataset",
        "Editorial": "editorial",
        "LettersAndComments": "letter",
        "News": "news",
    }

    def _headers(self) -> dict[str, str]:
        headers = super()._headers()
        if key := settings.semantic_scholar_api_key.strip():
            headers["x-api-key"] = key
        return headers

    def _used_up(self, response: httpx.Response) -> str | None:
        if response.status_code in (401, 403) and settings.semantic_scholar_api_key:
            return "Semantic Scholar: it does not accept the key in SEMANTIC_SCHOLAR_API_KEY."
        return None

    async def find(self, doi: str | None, title: str | None) -> Found | None:
        fields = {"fields": "title,referenceCount,citationCount"}
        paper = None
        by = "doi"
        if doi := bare_doi(doi):
            arxiv = doi.removeprefix("10.48550/arxiv.")
            name = f"ARXIV:{arxiv}" if arxiv != doi else f"DOI:{doi}"
            paper = await self._get(f"{self.BASE}/{quote(name, safe=':/')}", fields)
        if not paper and len(title_words(title)) >= 8:
            by = "title"
            hits = await self._get(f"{self.BASE}/search/match", {**fields, "query": title})
            best = ((hits or {}).get("data") or [None])[0]
            paper = best if best and same_title(title, best.get("title")) else None
        if not paper or not paper.get("paperId"):
            return None
        return Found(
            id=paper["paperId"],
            title=paper.get("title") or "",
            by=by,
            references=paper.get("referenceCount"),
            citations=paper.get("citationCount"),
        )

    async def references(self, found: Found) -> list[Record]:
        return await self._all(found, "references", "citedPaper")

    async def citations(self, found: Found, years: tuple[int | None, int | None]) -> list[Record]:
        first, last = years
        return [
            record
            for record in await self._all(found, "citations", "citingPaper")
            if record.year is None
            or ((first or record.year) <= record.year <= (last or record.year))
        ]

    async def _all(self, found: Found, what: str, name: str) -> list[Record]:
        records: list[Record] = []
        offset = 0
        while offset < MAX_LISTED:
            reply = await self._get(
                f"{self.BASE}/{found.id}/{what}",
                {
                    "fields": f"contexts,{self.FIELDS}",
                    "limit": self.PER_PAGE,
                    "offset": offset,
                },
            )
            # Some publishers do not let it show a paper's references: data is null then
            for item in (reply or {}).get("data") or []:
                if record := self.record(item.get(name) or {}, item.get("contexts")):
                    records.append(record)
            following = (reply or {}).get("next")
            if not following or following <= offset:
                break
            offset = following
        return records

    @classmethod
    def record(cls, paper: dict, contexts: list[str] | None = None) -> Record | None:
        title = _text(paper.get("title"))
        if not title:
            return None
        ids = paper.get("externalIds") or {}
        doi = bare_doi(ids.get("DOI"))
        if not doi and ids.get("ArXiv"):
            doi = f"10.48550/arxiv.{str(ids['ArXiv']).lower()}"
        kinds = [cls.TYPES[t] for t in paper.get("publicationTypes") or [] if t in cls.TYPES]
        return Record(
            title=title,
            authors=[name for a in paper.get("authors") or [] if (name := _text(a.get("name")))],
            year=paper.get("year"),
            publication_date=paper.get("publicationDate"),
            venue=_text(paper.get("venue")),
            doi=doi,
            abstract=_text(paper.get("abstract")),
            url=f"https://doi.org/{doi}" if doi else paper.get("url"),
            # A conference paper is often marked as an article, too
            type="conference paper" if "conference paper" in kinds else next(iter(kinds), None),
            cited_by=paper.get("citationCount"),
            semantic_scholar_id=paper.get("paperId"),
            contexts=[text[:600] for c in contexts or [] if (text := _text(c))][:3],
        )
