"""What a paper cites and what cites it, from OpenAlex and Semantic Scholar."""

import json
from urllib.parse import unquote

import httpx
import pytest
from fastapi.testclient import TestClient

from src.core import pace
from src.core.config import settings
from src.main import app
from src.services import citation_indexes, citation_service
from src.services.citation_indexes import Record, abstract_text, bare_doi
from src.services.citation_service import (
    CitationService,
    CitationsUnavailable,
    check_indexes,
    merged,
)

DOI = "10.1145/2601248.2601268"
TITLE = "Guidelines for snowballing in systematic literature studies"


@pytest.fixture(autouse=True)
def no_waiting(monkeypatch):
    monkeypatch.setattr(citation_indexes, "FIRST_WAIT", 0.0)
    monkeypatch.setitem(pace._RATES, "semantic-scholar", (100, 1))
    monkeypatch.setattr(settings, "openalex_api_key", "oa-key")
    monkeypatch.setattr(settings, "semantic_scholar_api_key", "")


def work(number: int, title: str, **more) -> dict:
    """A work as OpenAlex lists it."""
    return {
        "id": f"https://openalex.org/W{number}",
        "doi": f"https://doi.org/10.1000/{number}",
        "title": title,
        "publication_year": 2020,
        "publication_date": "2020-05-01",
        "type": "article",
        "language": "en",
        "cited_by_count": 5,
        "is_retracted": False,
        "authorships": [{"author": {"display_name": "Ada Lovelace"}}],
        "primary_location": {
            "landing_page_url": "https://example.org",
            "source": {"display_name": "Journal of Plans"},
        },
        "abstract_inverted_index": {"We": [0], "plan": [1, 3], "a": [2]},
        **more,
    }


def paper(title: str, contexts=None, **more) -> dict:
    """A paper as Semantic Scholar lists it."""
    return {
        "paperId": more.pop("paperId", "s2-" + title[:5]),
        "title": title,
        "authors": [{"name": "A. Lovelace"}],
        "year": 2020,
        "publicationDate": None,
        "venue": "J. Plans",
        "externalIds": {},
        "abstract": None,
        "url": "https://www.semanticscholar.org/paper/x",
        "publicationTypes": ["JournalArticle", "Conference"],
        "citationCount": 4,
        **more,
    }


class Web:
    """Answers for both services from a table, and keeps the calls."""

    def __init__(self, openalex=None, semantic_scholar=None):
        self.answers = {"api.openalex.org": openalex, "api.semanticscholar.org": semantic_scholar}
        self.calls: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        answer = self.answers[request.url.host]
        reply = answer(request) if answer else httpx.Response(404)
        return reply if isinstance(reply, httpx.Response) else httpx.Response(200, json=reply)

    def client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(self))

    def to(self, host: str) -> list[httpx.Request]:
        return [c for c in self.calls if host in c.url.host]


async def look_up(web: Web, doi=DOI, title=TITLE, **options):
    async with web.client() as client:
        return await CitationService(client).look_up(doi, title, **options)


def openalex(references=(), citations=()):
    """A well-behaved OpenAlex that knows the paper as W1."""

    def answer(request: httpx.Request):
        if request.url.path == f"/works/doi:{DOI}":
            return {
                "id": "https://openalex.org/W1",
                "doi": f"https://doi.org/{DOI}",
                "title": TITLE,
                "referenced_works_count": len(references),
                "cited_by_count": len(citations),
            }
        condition = request.url.params.get("filter", "")
        listed = references if condition.startswith("cited_by:W1") else citations
        page = int(request.url.params.get("page", 1))
        return {"meta": {}, "results": list(listed)[(page - 1) * 100 : page * 100]}

    return answer


def semantic_scholar(references=None, citations=None):
    def answer(request: httpx.Request):
        path = unquote(request.url.path)
        if path.endswith(f"/paper/DOI:{DOI}"):
            return {"paperId": "abc", "title": TITLE, "referenceCount": 2, "citationCount": 1}
        name, rows = (
            ("citedPaper", references)
            if path.endswith("/references")
            else ("citingPaper", citations)
        )
        if rows is None:
            return {"data": None}
        return {
            "offset": 0,
            "data": [{"contexts": contexts, name: row} for row, contexts in rows],
        }

    return answer


# --- One list from two indexes ---


@pytest.mark.asyncio
async def test_both_lists_are_put_together_without_repetitions():
    web = Web(
        openalex(
            references=[work(2, "Hierarchical Task Networks"), work(3, "Language Agents at Work")],
            citations=[work(4, "A Mapping Study of Planning Agents")],
        ),
        semantic_scholar(
            references=[
                # The same paper under its title, and with the sentence that cites it
                (paper("Hierarchical task networks."), ["Plans are made of tasks [2]."]),
                # A reference the index could not link to a paper
                (paper("A Manual Nobody Indexed", paperId=None, authors=[]), []),
            ],
            citations=[(paper("Snowballing in Robotics Research"), ["We follow Wohlin [7]."])],
        ),
    )
    found = await look_up(web)
    assert [r["title"] for r in found["references"]] == [
        "Hierarchical Task Networks",
        "Language Agents at Work",
        "A Manual Nobody Indexed",
    ]
    first = found["references"][0]
    assert first["doi"] == "10.1000/2" and first["abstract"] == "We plan a plan"
    assert first["venue"] == "Journal of Plans" and first["authors"] == ["Ada Lovelace"]
    assert first["contexts"] == ["Plans are made of tasks [2]."]
    assert first["openalex_id"] == "W2" and first["semantic_scholar_id"]
    assert len(found["citations"]) == 2
    assert found["services"]["openalex"]["found"]["by"] == "doi"
    assert found["services"]["openalex"]["references"] == 2
    assert found["problems"] == []


@pytest.mark.asyncio
async def test_long_lists_are_read_to_the_end_and_the_years_are_asked_for():
    citing = [work(i, f"Citing paper number {i}") for i in range(10, 240)]
    web = Web(openalex(citations=citing), semantic_scholar([], []))
    found = await look_up(web, backward=False, years=(2019, None))
    assert len(found["citations"]) == 230 and found["references"] == []
    asked = [c.url.params["filter"] for c in web.to("openalex") if "filter" in c.url.params]
    assert asked == ["cites:W1,publication_year:2019-2999"] * 3
    assert all(c.url.params["api_key"] == "oa-key" for c in web.to("openalex"))
    assert not [c for c in web.to("semanticscholar") if c.url.path.endswith("/references")]


@pytest.mark.asyncio
async def test_a_paper_without_a_doi_is_found_by_its_title():
    def by_title(request: httpx.Request):
        if "search" in request.url.params:
            assert (
                request.url.params["search"] == "guidelines for snowballing in systematic studies"
            )
            return {
                "results": [
                    work(8, "Guidelines for something else"),
                    work(9, "Guidelines for Snowballing, in Systematic Studies"),
                ]
            }
        cited = request.url.params["filter"] == "cited_by:W9"
        return {"results": [work(2, "A cited paper")] if cited else []}

    found = await look_up(
        Web(by_title), doi=None, title="Guidelines for snowballing in systematic studies"
    )
    assert found["services"]["openalex"]["found"]["id"] == "W9"
    assert found["services"]["openalex"]["found"]["by"] == "title"
    assert len(found["references"]) == 1


@pytest.mark.asyncio
async def test_what_may_be_missing_is_said():
    # Neither has the reference list: one has none, the other may not show it
    found = await look_up(Web(openalex(), semantic_scholar(None, [])))
    assert "Go through it by hand" in found["problems"][0]

    found = await look_up(Web())
    assert found["problems"] == ["Neither index knows this paper."]


# --- When a service is busy, down, or refuses ---


@pytest.mark.asyncio
async def test_a_busy_service_is_asked_again():
    refusals = iter([429, 503])

    def busy(request: httpx.Request):
        status = next(refusals, None)
        if status:
            return httpx.Response(status, headers={"Retry-After": "0"}, json={})
        return openalex([work(2, "A cited paper")])(request)

    found = await look_up(Web(busy))
    assert len(found["references"]) == 1 and found["problems"] == []


@pytest.mark.asyncio
async def test_one_index_down_leaves_the_list_of_the_other_and_a_note():
    down = Web(openalex([work(2, "A cited paper")]), lambda _: httpx.Response(429, json={}))
    found = await look_up(down)
    assert len(found["references"]) == 1
    assert found["problems"] == [
        "Semantic Scholar: it refused the call with HTTP 429, 5 times in a row."
    ]


@pytest.mark.asyncio
async def test_calls_that_would_be_refused_all_day_are_not_repeated(monkeypatch):
    def spent(_):
        return httpx.Response(429, json={"error": "Rate limit exceeded", "reason": "daily_budget"})

    monkeypatch.setattr(settings, "openalex_api_key", "")
    web = Web(spent)
    found = await look_up(web)
    assert len(web.to("openalex")) == 1
    assert "used up" in found["problems"][0] and "OPENALEX_API_KEY" in found["problems"][0]

    monkeypatch.setattr(settings, "openalex_api_key", "not-active")
    refused = Web(lambda _: httpx.Response(403, json={"error": "key_not_activated"}))
    found = await look_up(refused)
    assert "activated with the link" in found["problems"][0]


@pytest.mark.asyncio
async def test_no_index_at_all_is_an_error():
    broken = Web(lambda _: httpx.Response(500), lambda _: httpx.Response(500))
    with pytest.raises(CitationsUnavailable, match="OpenAlex.*Semantic Scholar"):
        await look_up(broken)


# --- Details ---


def test_a_preprint_and_its_published_version_are_one_paper():
    preprint = Record(
        "Planning With Large Models", year=2023, doi="10.48550/arxiv.2301.1", abstract="A"
    )
    published = Record("Planning with large models", year=2024, doi="10.1109/x.1", venue="ICRA")
    [one] = merged([preprint], [published])
    assert one.doi == "10.1109/x.1" and one.venue == "ICRA" and one.abstract == "A"
    # Two published papers of one title stay two: a conference paper and its journal version
    assert len(merged([published], [Record("Planning with large models", doi="10.1016/y")])) == 2
    # Short titles say too little
    assert len(merged([Record("Editorial", year=2020)], [Record("Editorial", year=2020)])) == 2


def test_an_abstract_is_put_together_from_its_index():
    assert (
        abstract_text({"Abstract:": [0], "plans": [2], "Agents": [1, 3]}) == "Agents plans Agents"
    )
    assert abstract_text(None) is None


def test_bare_doi():
    assert bare_doi(" https://doi.org/10.1145/ABC.1 ") == "10.1145/abc.1"
    assert bare_doi("nan") is None and bare_doi(None) is None


# --- The endpoints ---


def test_look_up_in_the_test_mode_ends_after_two_rounds(monkeypatch):
    monkeypatch.setattr(settings, "e2e_test_mode", True)
    client = TestClient(app)

    def titles(name: str) -> set[str]:
        reply = client.post("/api/citations/look-up", json={"title": name}).json()
        return {r["title"] for r in reply["references"] + reply["citations"]}

    first = titles("Planning Agents")
    assert {"Foundations of Planning Agents", "Building on Planning Agents"} <= first
    second = set().union(*(titles(name) for name in first))
    assert second <= first | {"Planning Agents"} | {
        t
        for t in second
        if t.startswith(("Foundations of Grundlagen", "Building on Grundlagen", "Grundlagen"))
    }
    assert client.post("/api/citations/look-up", json={}).status_code == 422
    assert client.post("/api/citations/check").json() == {"test_mode": True, "indexes": []}


def test_an_outage_is_reported_in_the_reply(monkeypatch):
    monkeypatch.setattr(settings, "e2e_test_mode", False)
    broken = Web(lambda _: httpx.Response(500), lambda _: httpx.Response(500))
    monkeypatch.setattr("src.api.routers.citations._client", broken.client)
    reply = TestClient(app).post("/api/citations/look-up", json={"doi": DOI})
    assert "OpenAlex" in json.loads(reply.text)["error"]


@pytest.mark.asyncio
async def test_the_setup_check_asks_for_a_paper_both_should_know():
    web = Web(openalex([work(2, "A cited paper")]), lambda _: httpx.Response(429, json={}))
    async with web.client() as client:
        one, other = await check_indexes(client)
    assert one["ok"] and one["key"] and one["references"] == 1
    assert not other["ok"] and not other["key"] and "429" in other["error"]
    assert citation_service.KNOWN_DOI == DOI
