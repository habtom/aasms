"""References and citations of a paper, for snowballing after Wohlin (2014).

Backward snowballing goes through the reference list of an included paper, forward
snowballing through the papers that cite it. Two indexes are asked and their answers put
together, because each misses papers that the other has. When one of them does not answer,
the other's list is still returned, with a note that something may be missing.
"""

from __future__ import annotations

import asyncio
import time
import zlib
from dataclasses import asdict, fields
from typing import Any

import httpx

from src.core.config import settings
from src.services.citation_indexes import (
    MAX_LISTED,
    Found,
    IndexUnavailable,
    OpenAlex,
    Record,
    SemanticScholar,
    title_words,
)

# A title shorter than this may belong to many papers ("Introduction", "Editorial")
_TELLING_TITLE = 20
_PREPRINT_DOIS = ("10.48550/", "10.1101/", "10.21203/", "10.2139/", "10.20944/", "10.36227/")


class CitationsUnavailable(Exception):
    """No index answered."""


def is_preprint(record: Record) -> bool:
    return (record.doi or "").startswith(_PREPRINT_DOIS) or record.type == "preprint"


def _same_work(a: Record, b: Record) -> bool:
    """The same paper in two lists: by DOI, or by title when the DOIs do not contradict it.

    A preprint and its published version count as one paper.
    """
    if a.doi and a.doi == b.doi:
        return True
    if title_words(a.title) != title_words(b.title) or len(title_words(a.title)) < _TELLING_TITLE:
        return False
    if a.doi and b.doi and not (is_preprint(a) or is_preprint(b)):
        return False
    return a.year is None or b.year is None or abs(a.year - b.year) <= 2


def _fill(into: Record, other: Record) -> None:
    """Completes a record with what another index knows of the same paper."""
    # The published version names the paper better than its preprint
    if is_preprint(into) and not is_preprint(other) and other.doi:
        for name in ("doi", "url", "venue", "year", "publication_date", "type"):
            if getattr(other, name):
                setattr(into, name, getattr(other, name))
    for f in fields(Record):
        if not getattr(into, f.name) and getattr(other, f.name):
            setattr(into, f.name, getattr(other, f.name))


def merged(*lists: list[Record]) -> list[Record]:
    """One list without repetitions, each paper as complete as the indexes make it."""
    result: list[Record] = []
    by_doi: dict[str, Record] = {}
    by_title: dict[str, list[Record]] = {}
    for record in (r for records in lists for r in records):
        known = by_doi.get(record.doi or "")
        if known is None:
            namesakes = by_title.get(title_words(record.title), [])
            known = next((r for r in namesakes if _same_work(r, record)), None)
        if known is None:
            known = record
            result.append(record)
            by_title.setdefault(title_words(record.title), []).append(record)
        else:
            _fill(known, record)
        for doi in {record.doi, known.doi} - {None}:
            by_doi.setdefault(doi, known)
    return result


class CitationService:
    """Asks both indexes. The httpx client is injected so that tests can answer for them."""

    def __init__(self, client: httpx.AsyncClient):
        self.indexes: dict[str, OpenAlex | SemanticScholar] = {
            "openalex": OpenAlex(client),
            "semantic_scholar": SemanticScholar(client),
        }

    async def look_up(
        self,
        doi: str | None,
        title: str | None,
        backward: bool = True,
        forward: bool = True,
        years: tuple[int | None, int | None] = (None, None),
    ) -> dict[str, Any]:
        """What a paper cites and what cites it.

        years: the first and last year of papers that cite it. The reference list always
        comes in full.
        """
        answers = await asyncio.gather(
            *(
                self._ask(index, doi, title, backward, forward, years)
                for index in self.indexes.values()
            )
        )
        if all(a["error"] for a in answers):
            raise CitationsUnavailable(" ".join(a["error"] for a in answers))
        services = {
            name: {
                "found": asdict(answer["found"]) if answer["found"] else None,
                "references": len(answer["references"]),
                "citations": len(answer["citations"]),
                "error": answer["error"],
            }
            for name, answer in zip(self.indexes, answers, strict=True)
        }
        references = merged(*(a["references"] for a in answers))
        citations = merged(*(a["citations"] for a in answers))
        return {
            "references": [asdict(r) for r in references],
            "citations": [asdict(r) for r in citations],
            "services": services,
            "problems": self._problems(answers, backward, forward, bool(references)),
        }

    @staticmethod
    async def _ask(
        index: OpenAlex | SemanticScholar,
        doi: str | None,
        title: str | None,
        backward: bool,
        forward: bool,
        years: tuple[int | None, int | None],
    ) -> dict[str, Any]:
        answer: dict[str, Any] = {"found": None, "references": [], "citations": [], "error": None}
        try:
            found: Found | None = await index.find(doi, title)
            answer["found"] = found
            if found and backward:
                answer["references"] = await index.references(found)
            if found and forward:
                answer["citations"] = await index.citations(found, years)
        except IndexUnavailable as e:
            answer["error"] = str(e)
        return answer

    @staticmethod
    def _problems(
        answers: list[dict[str, Any]], backward: bool, forward: bool, any_reference: bool
    ) -> list[str]:
        """What a person should know: where the lists may not be complete."""
        problems = [a["error"] for a in answers if a["error"]]
        found = [a["found"] for a in answers if a["found"]]
        if not found:
            return problems or ["Neither index knows this paper."]
        if backward and not any_reference:
            problems.append("No index has its reference list. Go through it by hand.")
        if forward and any((f.citations or 0) > MAX_LISTED for f in found):
            most = max(f.citations or 0 for f in found)
            problems.append(
                f"It is cited {most:,} times. The {MAX_LISTED:,} most cited of these papers "
                "were taken; narrow the years to see them all."
            )
        return problems


# ---- Without the network: tests, and trying the app out --------------------------------


def _made_up(title: str, year: int, **more: Any) -> dict[str, Any]:
    slug = title_words(title).replace(" ", "-")[:60]
    record = Record(
        title=title,
        authors=["Ada Example", "Ben Sample"],
        year=year,
        publication_date=f"{year}-06-01",
        venue="Journal of Made-up Results",
        doi=f"10.5555/{slug}",
        abstract=f"{title}: a paper that the test mode made up. It plans over many steps.",
        url=f"https://doi.org/10.5555/{slug}",
        type="article",
        language="en",
        cited_by=3,
        openalex_id=f"W{zlib.crc32(slug.encode())}",
    )
    return {**asdict(record), **more}


def made_up_look_up(title: str | None, backward: bool, forward: bool) -> dict[str, Any]:
    """Answers of the test mode: two rounds of snowballing find papers, the third none."""
    name = (title or "A paper").strip()
    derived = name.startswith(("Foundations of ", "Building on "))
    core = name.split(" of ", 1)[-1] if name.startswith("Foundations of ") else name
    core = core.removeprefix("Building on ")
    references = [_made_up("Common Ground of Planning Agents", 2015)]
    citations: list[dict[str, Any]] = []
    if not derived and name != "Common Ground of Planning Agents":
        references += [
            _made_up(
                f"Foundations of {name}",
                2018,
                contexts=[f"We build on the foundations of {name} [3]."],
            ),
            _made_up(f"Grundlagen: {name}", 2012, language="de", abstract=None),
        ]
        citations = [_made_up(f"Building on {name}", 2024)]
    elif derived:
        references.append(_made_up(core, 2024))
    return {
        "references": references if backward else [],
        "citations": citations if forward else [],
        "services": {
            "openalex": {
                "found": {
                    "id": "W0",
                    "title": name,
                    "by": "title",
                    "references": 3,
                    "citations": 1,
                },
                "references": len(references) if backward else 0,
                "citations": len(citations) if forward else 0,
                "error": None,
            },
            "semantic_scholar": {"found": None, "references": 0, "citations": 0, "error": None},
        },
        "problems": [],
    }


# ---- The setup check --------------------------------------------------------------------

# A paper that both indexes know: the guidelines this service follows
KNOWN_DOI = "10.1145/2601248.2601268"
KNOWN_TITLE = (
    "Guidelines for snowballing in systematic literature studies and a replication in "
    "software engineering"
)


async def check_indexes(client: httpx.AsyncClient) -> list[dict[str, Any]]:
    """One small call to each index: whether it answers, how fast, and with a key or not."""
    keys = {
        "openalex": bool(settings.openalex_api_key),
        "semantic_scholar": bool(settings.semantic_scholar_api_key),
    }

    async def check(name: str, index: OpenAlex | SemanticScholar) -> dict[str, Any]:
        start = time.perf_counter()
        error = None
        found = None
        try:
            found = await index.find(KNOWN_DOI, KNOWN_TITLE)
            if not found:
                error = f"{index.name}: it answered, but does not know a paper it should know."
        except IndexUnavailable as e:
            error = str(e)
        return {
            "id": name,
            "name": index.name,
            "key": keys[name],
            "ok": error is None,
            "error": error,
            "references": found.references if found else None,
            "citations": found.citations if found else None,
            "seconds": round(time.perf_counter() - start, 2),
        }

    return list(
        await asyncio.gather(
            *(check(name, index) for name, index in CitationService(client).indexes.items())
        )
    )
