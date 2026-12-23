"""The search for a free copy of a paper, against made-up services."""

import asyncio
from contextlib import nullcontext

import fitz
import httpx
import pytest

from src.core import pace
from src.services import citation_indexes
from src.services import pdf_retrieval_service as service
from src.services.pdf_retrieval_service import (
    PdfCandidate,
    PdfQuery,
    PdfRetrievalService,
    as_header,
    excludes_programs,
    extract_arxiv_id,
    order_candidates,
)

TITLE = "Cooperative Perception for Connected Vehicles"
REPOSITORY = "https://repo.example.org/paper.pdf"


def pdf_of(title: str) -> bytes:
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((50, 60), title, fontsize=16)
    page.insert_text((50, 90), "Abstract. Cars that share what they see can see around corners.")
    return doc.tobytes()


PDF = pdf_of(TITLE)


def page_naming(pdf_url: str) -> bytes:
    return f'<html><head><meta name="citation_pdf_url" content="{pdf_url}"></head></html>'.encode()


def feed(title: str, number: str) -> bytes:
    return (
        '<feed xmlns="http://www.w3.org/2005/Atom"><entry>'
        f"<id>http://arxiv.org/abs/{number}</id><title>{title}</title></entry></feed>"
    ).encode()


@pytest.fixture(autouse=True)
def settings(monkeypatch):
    """No key and no address of a real .env, no pauses, and which site was slowed down how."""
    paced: list[str] = []

    def no_pause(name, rate=None):
        paced.append(name)
        return nullcontext()

    monkeypatch.setattr(citation_indexes, "limiter", no_pause)
    monkeypatch.setattr(service, "limiter", no_pause)
    monkeypatch.setattr(service, "site_limiter", no_pause)
    monkeypatch.setattr(service, "SEMANTIC_SCHOLAR_WAIT", 0)

    def use(**keys):
        for name in (
            "oa_contact_email",
            "openalex_api_key",
            "semantic_scholar_api_key",
            "elsevier_api_key",
            "elsevier_inst_token",
        ):
            monkeypatch.setattr(service.settings, name, keys.get(name, ""))

    use()
    use.paced = paced
    return use


class Internet:
    """Answers by the start of an address; everything else is not there."""

    def __init__(self, answers: dict):
        # arXiv answers a search it has nothing for as well
        self.answers = {"https://export.arxiv.org/api/query": feed("Something", "1"), **answers}
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        for start, answer in self.answers.items():
            if str(request.url).startswith(start):
                if callable(answer):
                    answer = answer(request)
                if isinstance(answer, httpx.Response):
                    return answer
                if isinstance(answer, bytes):
                    return httpx.Response(200, content=answer)
                return httpx.Response(200, json=answer)
        return httpx.Response(404)

    @property
    def hosts(self) -> set[str]:
        return {r.url.host for r in self.requests}


async def look_for(internet: Internet, **record):
    transport = httpx.MockTransport(internet)
    async with httpx.AsyncClient(transport=transport) as client:
        return await PdfRetrievalService(client).retrieve(PdfQuery(**{"title": TITLE, **record}))


def openalex(**work) -> dict:
    """OpenAlex's answer to a DOI."""
    return {"https://api.openalex.org/works/doi:": {"id": "https://openalex.org/W7", **work}}


def location(url: str | None, page: str | None = None, repository=False, is_oa=True) -> dict:
    return {
        "is_oa": is_oa,
        "pdf_url": url,
        "landing_page_url": page,
        "license": "cc-by",
        "source": {"type": "repository" if repository else "journal"},
    }


# ---------------------------------------------------------------------- arXiv


@pytest.mark.parametrize(
    ("values", "number"),
    [
        (("10.48550/arXiv.2301.04567",), "2301.04567"),
        ((None, "https://arxiv.org/abs/2301.04567v2"), "2301.04567v2"),
        (("https://arxiv.org/abs/cs/0112017",), "cs/0112017"),
        (("10.1145/3597503.3623301",), None),
    ],
)
def test_the_number_of_an_arxiv_paper(values, number):
    assert extract_arxiv_id(*values) == number


@pytest.mark.asyncio
async def test_an_arxiv_paper_costs_one_request_to_the_site_for_programs(settings):
    internet = Internet({"https://export.arxiv.org/pdf/2301.04567": PDF})
    result = await look_for(internet, doi="10.48550/arXiv.2301.04567")

    assert (result.found, result.provider, result.content) == (True, "arxiv", PDF)
    assert [str(r.url) for r in internet.requests] == ["https://export.arxiv.org/pdf/2301.04567"]
    # A person gets the usual address
    assert result.source_url == "https://arxiv.org/pdf/2301.04567"
    assert settings.paced == ["export.arxiv.org"]


@pytest.mark.asyncio
async def test_arxiv_copies_that_others_list_come_from_the_same_site():
    internet = Internet(
        {
            **openalex(best_oa_location=location(None, "http://arxiv.org/abs/2301.04567")),
            "https://export.arxiv.org/pdf/2301.04567": PDF,
        }
    )
    result = await look_for(internet, doi="10.1109/x.2023.1")

    assert (result.provider, result.source_url) == ("openalex", "https://arxiv.org/pdf/2301.04567")
    assert "arxiv.org" not in internet.hosts


@pytest.mark.asyncio
async def test_a_paper_is_found_on_arxiv_by_its_title():
    internet = Internet(
        {
            "https://export.arxiv.org/api/query": feed(TITLE, "2301.04567v1"),
            "https://export.arxiv.org/pdf/2301.04567v1": PDF,
        }
    )
    assert (await look_for(internet, doi="10.1109/x.2023.1")).provider == "arxiv"

    other = Internet({"https://export.arxiv.org/api/query": feed("Another title", "2301.1")})
    assert (await look_for(other)).found is False


@pytest.mark.asyncio
async def test_a_busy_arxiv_is_a_reason_to_ask_again():
    internet = Internet({"https://export.arxiv.org/": httpx.Response(503)})
    result = await look_for(internet, doi="10.48550/arXiv.2301.04567")

    assert result.later is True
    assert "arXiv is busy" in result.reason
    assert result.open_access_urls == ["https://arxiv.org/pdf/2301.04567"]


# ------------------------------------------------------------------ Unpaywall


@pytest.mark.asyncio
async def test_the_open_copy_that_unpaywall_lists(settings):
    settings(oa_contact_email="me@example.org")
    best = {"url_for_pdf": REPOSITORY, "license": "cc-by"}
    internet = Internet(
        {"https://api.unpaywall.org/v2/": {"best_oa_location": best}, REPOSITORY: PDF}
    )
    result = await look_for(internet, doi="10.1000/x")

    assert (result.provider, result.license, result.source_url) == (
        "unpaywall",
        "cc-by",
        REPOSITORY,
    )
    first = internet.requests[0]
    assert first.url.params["email"] == "me@example.org"
    assert "mailto:me@example.org" in first.headers["User-Agent"]


@pytest.mark.asyncio
async def test_unpaywall_is_not_asked_without_an_address():
    internet = Internet({})
    result = await look_for(internet, doi="10.1000/x")
    assert "api.unpaywall.org" not in internet.hosts
    assert "unpaywall" not in result.providers_tried


@pytest.mark.asyncio
async def test_the_page_of_a_repository_leads_to_its_pdf(settings):
    settings(oa_contact_email="me@example.org")
    item = {"url_for_landing_page": "https://repo.example.org/1", "host_type": "repository"}
    internet = Internet(
        {
            "https://api.unpaywall.org/v2/": {"oa_locations": [item]},
            "https://repo.example.org/1": page_naming(REPOSITORY),
            REPOSITORY: PDF,
        }
    )
    result = await look_for(internet, doi="10.1000/x")
    # Where the file came from, not the page before it
    assert result.source_url == REPOSITORY


# ------------------------------------------------------------------- OpenAlex


@pytest.mark.asyncio
async def test_openalex_finds_a_paper_by_its_title_but_not_another_one():
    def hits(title):
        copy = {"pdf_url": REPOSITORY, "license": "cc-by"}
        results = [{"title": "Compilers"}, {"title": title, "best_oa_location": copy}]
        return Internet({"https://api.openalex.org/works?": {"results": results}, REPOSITORY: PDF})

    assert (await look_for(hits(TITLE.upper()))).provider == "openalex"

    other = hits("An unrelated study on the same roads")
    assert (await look_for(other)).found is False
    assert "repo.example.org" not in other.hosts


@pytest.mark.asyncio
async def test_only_open_copies_are_opened():
    """OpenAlex also lists the PDF of a subscribed journal, which a network with a
    subscription would hand out."""
    closed = location("https://journal.example.org/closed.pdf", is_oa=False)
    internet = Internet(openalex(locations=[closed], primary_location=closed))
    result = await look_for(internet, doi="10.1000/x")

    assert "journal.example.org" not in internet.hosts
    assert result.open_access_urls == []


@pytest.mark.asyncio
async def test_repositories_come_before_publishers():
    journal = location("https://journal.example.org/1.pdf")
    archive = location(REPOSITORY, repository=True)
    internet = Internet({**openalex(locations=[journal, archive]), REPOSITORY: PDF})
    assert (await look_for(internet, doi="10.1000/x")).source_url == REPOSITORY
    assert "journal.example.org" not in internet.hosts


@pytest.mark.asyncio
async def test_openalex_own_copy_is_the_last_resort(settings):
    settings(openalex_api_key="secret-key")
    journal = location("https://journal.example.org/1.pdf")
    internet = Internet(
        {
            **openalex(best_oa_location=journal, has_content={"pdf": True}),
            "https://journal.example.org/": httpx.Response(403),
            "https://content.openalex.org/works/W7.pdf": PDF,
        }
    )
    result = await look_for(internet, doi="10.1000/x")

    assert (result.found, result.provider, result.license) == (True, "openalex", "cc-by")
    assert internet.requests[-1].url.params["api_key"] == "secret-key"
    # The key is not stored with the paper
    assert result.source_url == "https://content.openalex.org/works/W7.pdf"


@pytest.mark.parametrize(
    ("key", "answer", "reason"),
    [
        ("", httpx.Response(401), "wants a key"),
        ("wrong", httpx.Response(401), "does not accept the key"),
        ("right", httpx.Response(429), "used up"),
    ],
)
@pytest.mark.asyncio
async def test_what_keeps_openalex_from_handing_out_its_copy(settings, key, answer, reason):
    settings(openalex_api_key=key)
    internet = Internet(
        {**openalex(has_content={"pdf": True}), "https://content.openalex.org/": answer}
    )
    result = await look_for(internet, doi="10.1000/x")

    assert result.found is False
    assert reason in result.reason
    assert "No free copy" not in result.reason
    # Once that is solved it is worth asking again. A person has no use for the link
    assert result.later is True
    assert result.open_access_urls == []
    assert ("content.openalex.org" in internet.hosts) is bool(key)


@pytest.mark.asyncio
async def test_openalex_without_calls_left_is_a_reason_to_ask_again():
    spent = httpx.Response(429, json={"error": "daily budget used up"})
    result = await look_for(Internet({"https://api.openalex.org/": spent}), doi="10.1000/x")
    assert result.later is True
    assert "free calls are used up" in result.reason
    assert "openalex" not in result.providers_tried


# ----------------------------------------------------------- Semantic Scholar


@pytest.mark.asyncio
async def test_semantic_scholar_names_an_open_copy_or_the_arxiv_number():
    base = "https://api.semanticscholar.org/graph/v1/paper/DOI:"
    named = {"title": TITLE, "openAccessPdf": {"url": REPOSITORY}}
    result = await look_for(Internet({base: named, REPOSITORY: PDF}), doi="10.1000/x")
    assert (result.provider, result.source_url) == ("semantic-scholar", REPOSITORY)

    named = {"title": TITLE, "openAccessPdf": {"url": ""}, "externalIds": {"ArXiv": "2301.04567"}}
    internet = Internet({base: named, "https://export.arxiv.org/pdf/2301.04567": PDF})
    assert (await look_for(internet, doi="10.1000/x")).provider == "arxiv"


@pytest.mark.asyncio
async def test_semantic_scholar_is_asked_again_once_when_it_is_busy(settings):
    settings(semantic_scholar_api_key="secret-key")
    calls: list[httpx.Request] = []

    def busy_at_first(request):
        calls.append(request)
        if len(calls) == 1:
            return httpx.Response(429)
        return {"title": TITLE, "openAccessPdf": {"url": REPOSITORY}}

    base = "https://api.semanticscholar.org/graph/v1/paper/"
    result = await look_for(Internet({base: busy_at_first, REPOSITORY: PDF}), doi="10.1000/x")
    assert result.found is True
    assert [r.headers["x-api-key"] for r in calls] == ["secret-key"] * 2


@pytest.mark.asyncio
async def test_a_busy_semantic_scholar_alone_is_no_reason_to_ask_again():
    base = "https://api.semanticscholar.org/"
    result = await look_for(Internet({base: httpx.Response(429)}), doi="10.1000/x")
    assert result.later is False
    assert "too busy" in result.reason


# ------------------------------------------------------------------- Elsevier


@pytest.mark.asyncio
async def test_elsevier_hands_out_open_articles_with_a_key(settings):
    settings(elsevier_api_key="els-key", elsevier_inst_token="inst-token")
    internet = Internet({"https://api.elsevier.com/content/article/doi/": PDF})
    result = await look_for(internet, doi="10.1016/j.trc.2023.104123")

    assert (result.found, result.provider) == (True, "elsevier")
    sent = internet.requests[0].headers
    assert (sent["X-ELS-APIKey"], sent["X-ELS-Insttoken"], sent["Accept"]) == (
        "els-key",
        "inst-token",
        "application/pdf",
    )
    # The address for a reader, not the one that needs the key
    assert result.source_url == "https://doi.org/10.1016/j.trc.2023.104123"


@pytest.mark.asyncio
async def test_the_first_page_alone_is_not_taken_for_the_paper(settings):
    settings(elsevier_api_key="els-key")
    warning = "WARNING - Response limited to first page because requestor not entitled to resource"
    preview = httpx.Response(200, content=PDF, headers={"X-ELS-Status": warning})
    result = await look_for(
        Internet({"https://api.elsevier.com/content/article/doi/": preview}), doi="10.1016/j.x.1"
    )
    assert result.found is False
    assert result.open_access_urls == []


@pytest.mark.asyncio
async def test_elsevier_is_asked_about_its_own_papers_only(settings):
    settings(elsevier_api_key="els-key")
    internet = Internet({})
    result = await look_for(internet, doi="10.1109/TITS.2023.1")
    assert "api.elsevier.com" not in internet.hosts
    assert "elsevier" not in result.providers_tried


@pytest.mark.asyncio
async def test_a_redirect_takes_no_key_to_another_site(settings):
    settings(elsevier_api_key="els-key")
    away = httpx.Response(302, headers={"Location": "https://files.example.org/1.pdf"})
    internet = Internet({"https://api.elsevier.com/": away, "https://files.example.org/": PDF})
    assert (await look_for(internet, doi="10.1016/j.x.1")).found is True
    assert "X-ELS-APIKey" not in internet.requests[-1].headers


@pytest.mark.asyncio
async def test_scopus_fills_in_a_missing_doi(settings):
    settings(elsevier_api_key="els-key", oa_contact_email="me@example.org")
    entries = [
        {"dc:title": "Some other paper", "prism:doi": "10.1000/wrong"},
        {"dc:title": TITLE, "prism:doi": "10.1000/RIGHT"},
    ]
    internet = Internet(
        {
            "https://api.elsevier.com/content/search/scopus": {
                "search-results": {"entry": entries}
            },
            "https://api.unpaywall.org/v2/10.1000%2Fright": {
                "best_oa_location": {"url_for_pdf": REPOSITORY}
            },
            REPOSITORY: PDF,
        }
    )
    result = await look_for(internet)
    assert (result.found, result.providers_tried) == (True, ["scopus", "unpaywall"])


# -------------------------------------------------- publishers that exclude programs


@pytest.mark.parametrize(
    ("url", "publisher"),
    [
        ("https://dl.acm.org/doi/pdf/10.1145/1.2", "ACM"),
        ("https://ieeexplore.ieee.org/stamp/stamp.jsp?arnumber=7", "IEEE"),
        ("https://www.computer.org/csdl/1", "IEEE"),
        ("https://www.sciencedirect.com/science/article/pii/S1", "Elsevier"),
        ("https://linkinghub.elsevier.com/retrieve/pii/S1", "Elsevier"),
        ("https://onlinelibrary.wiley.com/doi/pdf/10.1002/x", "Wiley"),
        ("https://doi.org/10.1145/1.2", "ACM"),
        ("http://dx.doi.org/10.1109/x.1", "IEEE"),
        # Elsevier's interface is there for programs
        ("https://api.elsevier.com/content/article/doi/10.1016/x", None),
        ("https://doi.org/10.3390/x", None),
        ("https://notacm.org/1.pdf", None),
        ("https://arxiv.org/pdf/2301.04567", None),
    ],
)
def test_who_excludes_programs(url, publisher):
    assert excludes_programs(url) == publisher


@pytest.mark.parametrize(
    ("doi", "answers"),
    [
        # An index lists the copy at the publisher
        ("10.1145/1.2", openalex(best_oa_location=location("https://dl.acm.org/doi/pdf/1"))),
        # Its page, by the DOI
        ("10.1109/x.1", openalex(best_oa_location=location(None, "https://doi.org/10.1109/x.1"))),
        # Another address leads there, in one step or in two
        (
            "10.1000/x",
            {
                **openalex(best_oa_location=location("https://go.example.org/1")),
                "https://go.example.org/1": httpx.Response(302, headers={"Location": "/2"}),
                "https://go.example.org/2": httpx.Response(
                    301, headers={"Location": "https://ieeexplore.ieee.org/document/7"}
                ),
            },
        ),
        # A page names the PDF there
        (
            "10.1000/x",
            {
                **openalex(best_oa_location=location(None, "https://repo.example.org/1")),
                "https://repo.example.org/1": page_naming("https://dl.acm.org/doi/pdf/1"),
            },
        ),
    ],
)
@pytest.mark.asyncio
async def test_their_sites_are_never_asked(settings, doi, answers):
    settings(oa_contact_email="me@example.org", openalex_api_key="k", elsevier_api_key="k")
    internet = Internet(answers)
    result = await look_for(internet, doi=doi, url=f"https://doi.org/{doi}")

    assert result.found is False
    asked = [h for h in internet.hosts if h.endswith(("acm.org", "ieee.org"))]
    assert asked == []
    # A person gets the link
    assert len(result.open_access_urls) == 1


@pytest.mark.asyncio
async def test_a_person_learns_where_the_paper_is_free():
    internet = Internet(openalex(best_oa_location=location("https://dl.acm.org/doi/pdf/10.1145/1")))
    result = await look_for(internet, doi="10.1145/1")
    assert result.reason == "Free to read at ACM, which does not let programs download it."
    assert result.open_access_urls == ["https://dl.acm.org/doi/pdf/10.1145/1"]


# ------------------------------------------------------------ the paper's own page


@pytest.mark.asyncio
async def test_the_page_of_a_record_without_a_doi_is_opened():
    own = "https://workshop.example.org/7"
    internet = Internet({f"{own}.pdf": PDF, own: page_naming(f"{own}.pdf")})
    assert (await look_for(internet, url=own)).provider == "own-page"


@pytest.mark.asyncio
async def test_what_a_doi_leads_to_is_left_to_the_indexes():
    """A closed paper opens in a network with a subscription, which does not allow programs."""
    internet = Internet({"https://doi.org/": PDF, "https://link.example.org/": PDF})
    result = await look_for(internet, doi="10.1007/x", url="https://link.example.org/10.1007/x")
    assert result.found is False
    assert not internet.hosts & {"doi.org", "link.example.org"}


@pytest.mark.asyncio
async def test_the_pages_of_indexes_are_never_opened():
    scopus = location(None, "http://www.scopus.com/inward/record.url?scp=1", repository=True)
    internet = Internet(openalex(locations=[scopus]))
    result = await look_for(internet, doi="10.1000/x")
    assert "www.scopus.com" not in internet.hosts
    assert result.open_access_urls == []

    internet = Internet({})
    await look_for(internet, url="https://www.semanticscholar.org/paper/1")
    assert "www.semanticscholar.org" not in internet.hosts


# ------------------------------------------------------------------- the file


@pytest.mark.asyncio
async def test_the_pdf_of_another_paper_is_not_taken():
    wrong, right = "https://a.example.org/1.pdf", "https://b.example.org/1.pdf"
    both = openalex(locations=[location(wrong), location(right)])
    another = pdf_of("Traffic Lights That Learn from Each Other")
    result = await look_for(Internet({**both, wrong: another, right: PDF}), doi="10.1000/x")
    assert result.source_url == right

    # With no other copy, a person looks at it
    result = await look_for(Internet({**both, wrong: another}), doi="10.1000/x")
    assert result.found is False
    assert "neither the title nor the DOI" in result.reason
    assert result.open_access_urls[0] == wrong


@pytest.mark.asyncio
async def test_a_scan_is_taken_because_nothing_speaks_against_it():
    doc = fitz.open()
    doc.new_page()
    internet = Internet(
        {**openalex(best_oa_location=location(REPOSITORY)), REPOSITORY: doc.tobytes()}
    )
    assert (await look_for(internet, doi="10.1000/x")).found is True


@pytest.mark.asyncio
async def test_a_page_instead_of_the_file_is_not_a_pdf():
    internet = Internet(
        {**openalex(best_oa_location=location(REPOSITORY)), REPOSITORY: b"<html>Sign in</html>"}
    )
    result = await look_for(internet, doi="10.1000/x")
    assert result.found is False
    assert result.reason == (
        "There is a free copy at repo.example.org, but it could not be downloaded."
    )
    assert result.open_access_urls == [REPOSITORY]


@pytest.mark.asyncio
async def test_a_file_that_is_too_large_is_left(monkeypatch):
    monkeypatch.setattr(service.settings, "pdf_retrieval_max_mb", 1)
    large = PDF + b"x" * (2 * 1024 * 1024)
    internet = Internet({**openalex(best_oa_location=location(REPOSITORY)), REPOSITORY: large})
    assert (await look_for(internet, doi="10.1000/x")).found is False


@pytest.mark.asyncio
async def test_addresses_that_lead_in_circles_are_given_up():
    around = httpx.Response(302, headers={"Location": REPOSITORY})
    internet = Internet({**openalex(best_oa_location=location(REPOSITORY)), REPOSITORY: around})
    assert (await look_for(internet, doi="10.1000/x")).found is False
    assert len(internet.requests) < 20


# ----------------------------------------------------------------- the search


@pytest.mark.asyncio
async def test_a_service_that_fails_does_not_end_the_search(settings):
    settings(oa_contact_email="me@example.org")

    def broken(request):
        raise httpx.ConnectError("no connection", request=request)

    answers = {"https://api.unpaywall.org/": broken, REPOSITORY: PDF}
    found = Internet({**answers, **openalex(open_access={"oa_url": REPOSITORY})})
    assert (await look_for(found, doi="10.1000/x")).provider == "openalex"

    result = await look_for(Internet(answers), doi="10.1000/x")
    assert result.reason == "Unpaywall did not answer."
    assert result.later is True


@pytest.mark.asyncio
async def test_a_paper_nobody_has():
    result = await look_for(Internet({}), doi="10.1000/x")
    assert result.reason == "No free copy found (OpenAlex, Semantic Scholar, arXiv)."
    assert (result.later, result.open_access_urls) == (False, [])
    nothing = await look_for(Internet({}), title=None)
    assert (nothing.reason, nothing.later) == ("No free copy found.", False)


def test_files_of_repositories_are_tried_first():
    journal = PdfCandidate("https://journal.example.org/1.pdf", "openalex")
    page = PdfCandidate(
        "https://repo.example.org/1", "openalex", kind="landing", is_repository=True
    )
    file = PdfCandidate(REPOSITORY, "openalex", is_repository=True)
    assert order_candidates([journal, page, file]) == [file, page, journal]


def test_a_site_shares_the_pace_of_its_interface():
    async def limiters():
        return (
            pace.site_limiter("export.arxiv.org") is pace.limiter("arxiv"),
            pace.site_limiter("a.example.org") is pace.site_limiter("a.example.org"),
            pace.site_limiter("a.example.org") is pace.site_limiter("b.example.org"),
        )

    assert asyncio.run(limiters()) == (True, True, False)


def test_an_address_fits_into_a_header():
    assert as_header("https://example.org/a b/Übung.pdf?x=1&y=%20") == (
        "https://example.org/a b/%C3%9Cbung.pdf?x=1&y=%20"
    )
    assert as_header(None) == ""
