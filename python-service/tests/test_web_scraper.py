"""Reading the one web page a person names: what is asked of a site, and what is refused."""

from contextlib import nullcontext

import fitz
import httpx
import pytest

from src.services import web_scraper
from src.services.web_scraper import PageNotRead, PageReader, Robots

ARTICLE = """<html lang="en"><head><title>{title} | Notes</title>
<meta name="author" content="Jane Doe"><meta property="og:site_name" content="Notes">
<meta property="article:published_time" content="2025-03-14T09:30:00Z">{more}</head>
<body><nav>Home Archive</nav><article><h1>{title}</h1>
<p>For six months we ran a planner built on a language model on a warehouse robot. The planner
decomposes a long task into subgoals and hands each subgoal to a classical PDDL solver, which
returns a plan that the robot carries out step by step without asking the model again.</p>
<p>The hybrid approach kept the plans valid over horizons of more than fifty steps, where the
language model alone lost track after about fifteen steps and began to repeat earlier actions.</p>
</article><footer>Imprint</footer></body></html>"""


def article(title="Hybrid Planning Notes", more=""):
    return httpx.Response(
        200,
        text=ARTICLE.format(title=title, more=more),
        headers={"content-type": "text/html; charset=utf-8"},
    )


def pdf(title="Hybrid Planning Notes", kind="application/pdf"):
    doc = fitz.open()
    page = doc.new_page()
    page.insert_textbox((50, 40, 545, 110), title, fontsize=16)
    page.insert_textbox(
        (50, 120, 545, 220),
        "Abstract. We combine a symbolic planner with a language model and evaluate the agent "
        "in simulation, on tasks that take many steps. doi:10.5555/example.42",
        fontsize=10,
    )
    return httpx.Response(200, content=doc.tobytes(), headers={"content-type": kind})


class Web:
    """A made-up internet: what each address answers, and what was asked of it."""

    def __init__(self, pages):
        self.pages = pages
        self.asked: list[str] = []
        self.agents: list[str] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.asked.append(str(request.url))
        self.agents.append(request.headers.get("user-agent", ""))
        answer = self.pages.get(str(request.url))
        if answer is None and request.url.path == "/robots.txt":
            return httpx.Response(404)
        if isinstance(answer, Exception):
            raise answer
        return answer if answer is not None else httpx.Response(404)

    def without_robots(self) -> list[str]:
        return [url for url in self.asked if not url.endswith("/robots.txt")]


NAMES = {"inside.example.org": ["10.0.0.7"], "nowhere.example.org": []}


async def look_up(host: str) -> list[str]:
    if host == "unknown.example.org":
        raise OSError("no such name")
    return NAMES.get(host, ["93.184.216.34"])


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    """No pauses between requests, and nothing remembered from another test."""
    monkeypatch.setattr(web_scraper, "site_limiter", lambda host: nullcontext())
    web_scraper.forget()
    yield
    web_scraper.forget()


async def read(web: Web, url: str, **options):
    async with httpx.AsyncClient(transport=httpx.MockTransport(web)) as client:
        return await PageReader(client, resolve=look_up, **options).read(url)


async def refused(web: Web, url: str) -> PageNotRead:
    with pytest.raises(PageNotRead) as told:
        await read(web, url)
    return told.value


# ---------------------------------------------------------------------- a page


@pytest.mark.asyncio
async def test_a_page_is_read_with_what_it_says_of_itself_and_its_text():
    web = Web({"https://notes.example.org/hybrid": article()})
    page = await read(web, " https://notes.example.org/hybrid ")
    assert page.kind == "page"
    assert page.asked == page.url == "https://notes.example.org/hybrid"
    assert page.facts.title == "Hybrid Planning Notes"
    assert page.facts.authors == ["Jane Doe"]
    assert page.facts.published == "2025-03-14"
    assert page.facts.site == "Notes"
    assert "classical PDDL solver" in page.text and "Imprint" not in page.text
    assert page.words > 60 and not page.notes and page.pdf is None
    # robots.txt first, then the page; both say what is asking
    assert web.asked == ["https://notes.example.org/robots.txt", "https://notes.example.org/hybrid"]
    assert all(agent.startswith("SMS-Assistant/") for agent in web.agents)


@pytest.mark.asyncio
async def test_a_page_read_a_moment_ago_is_not_asked_for_again():
    web = Web({"https://notes.example.org/hybrid": article()})
    first = await read(web, "https://notes.example.org/hybrid")
    again = await read(web, "https://notes.example.org/hybrid")
    assert again is first
    assert len(web.without_robots()) == 1


@pytest.mark.asyncio
async def test_a_redirect_is_followed_and_the_page_is_known_by_where_it_is():
    web = Web(
        {
            "http://notes.example.org/h": httpx.Response(
                301, headers={"location": "https://notes.example.org/hybrid"}
            ),
            "https://notes.example.org/hybrid": article(),
        }
    )
    page = await read(web, "http://notes.example.org/h")
    assert page.asked == "http://notes.example.org/h"
    assert page.url == "https://notes.example.org/hybrid"


@pytest.mark.asyncio
async def test_a_page_with_hardly_any_text_says_so():
    web = Web(
        {
            "https://app.example.org/p/1": httpx.Response(
                200,
                text="<html><body><div id='app'></div><script>render()</script></body></html>",
                headers={"content-type": "text/html"},
            )
        }
    )
    page = await read(web, "https://app.example.org/p/1")
    assert page.kind == "page" and page.words == 0
    assert "only 0 words" in page.notes[0] and "Chrome extension" in page.notes[0]


@pytest.mark.asyncio
async def test_a_file_of_plain_text_is_all_text():
    web = Web(
        {
            "https://code.example.org/raw/README.md": httpx.Response(
                200,
                text="# A planner\n\nUse <plan> to plan & act.\n",
                headers={"content-type": "text/plain; charset=utf-8"},
            )
        }
    )
    page = await read(web, "https://code.example.org/raw/README.md")
    assert page.kind == "page"
    assert page.facts.title == "README.md"
    assert "Use <plan> to plan & act." in page.text


# ---------------------------------------------------------------------- a PDF


@pytest.mark.asyncio
async def test_an_address_that_holds_a_pdf_gives_the_pdf():
    web = Web({"https://files.example.org/report": pdf(kind="application/octet-stream")})
    found = await read(web, "https://files.example.org/report")
    assert found.kind == "pdf" and found.pdf_pages == 1
    assert found.pdf and found.pdf[:5] == b"%PDF-"
    assert found.pdf_from == "https://files.example.org/report"
    assert found.facts.title == "Hybrid Planning Notes"
    assert found.facts.doi == "10.5555/example.42"
    assert found.text == ""


@pytest.mark.asyncio
async def test_the_pdf_that_a_page_names_is_taken_when_it_is_the_page_s_paper():
    names = '<meta name="citation_pdf_url" content="https://files.example.org/hybrid.pdf">'
    web = Web(
        {
            "https://notes.example.org/hybrid": article(more=names),
            "https://files.example.org/hybrid.pdf": pdf(),
            # Its robots.txt is not asked for, as with a copy that an index names
            "https://files.example.org/robots.txt": httpx.Response(
                200, text="User-agent: *\nDisallow: /"
            ),
        }
    )
    found = await read(web, "https://notes.example.org/hybrid")
    assert found.kind == "pdf"
    assert found.pdf_from == "https://files.example.org/hybrid.pdf"
    assert found.facts.title == "Hybrid Planning Notes"
    assert found.facts.authors == ["Jane Doe"]
    assert not found.notes
    assert "https://files.example.org/robots.txt" not in web.asked


@pytest.mark.asyncio
async def test_a_named_pdf_of_another_paper_is_left_and_the_page_is_kept():
    names = '<meta name="citation_pdf_url" content="https://files.example.org/other.pdf">'
    web = Web(
        {
            "https://notes.example.org/hybrid": article(more=names),
            "https://files.example.org/other.pdf": pdf("Traffic Lights That Learn from Each Other"),
        }
    )
    found = await read(web, "https://notes.example.org/hybrid")
    assert found.kind == "page" and found.pdf is None
    assert "begins with other words" in found.notes[0]
    assert "classical PDDL solver" in found.text


@pytest.mark.asyncio
async def test_a_named_pdf_at_a_publisher_that_lets_no_program_in_is_never_asked_for():
    names = '<meta name="citation_pdf_url" content="https://dl.acm.org/doi/pdf/10.1145/1.2">'
    web = Web({"https://notes.example.org/hybrid": article(more=names)})
    found = await read(web, "https://notes.example.org/hybrid")
    assert found.kind == "page"
    assert "ACM does not let programs" in found.notes[0]
    assert "attach it with the Chrome extension" in found.notes[0]
    assert not any("acm.org" in url for url in web.asked)


@pytest.mark.asyncio
async def test_a_named_pdf_at_arxiv_is_fetched_where_arxiv_wants_programs():
    names = '<meta name="citation_pdf_url" content="https://arxiv.org/pdf/2401.01234v2">'
    web = Web(
        {
            "https://notes.example.org/hybrid": article(more=names),
            "https://export.arxiv.org/pdf/2401.01234v2": pdf(),
        }
    )
    found = await read(web, "https://notes.example.org/hybrid")
    assert found.kind == "pdf"
    assert found.pdf_from == "https://arxiv.org/pdf/2401.01234v2"
    assert "https://arxiv.org/pdf/2401.01234v2" not in web.asked


# ---------------------------------------------------------------------- what is refused


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url",
    [
        "https://dl.acm.org/doi/10.1145/1234567.1234568",
        "https://ieeexplore.ieee.org/document/1234567",
        "https://www.sciencedirect.com/science/article/pii/S0000000000000000",
        "https://onlinelibrary.wiley.com/doi/10.1002/abc.123",
        "https://doi.org/10.1145/1234567.1234568",
    ],
)
async def test_publishers_that_let_no_program_in_are_never_asked(url):
    web = Web({})
    told = await refused(web, url)
    assert told.code == "publisher"
    assert "does not let programs read its site" in told.reason
    assert "Chrome extension" in told.reason
    assert web.asked == []


@pytest.mark.asyncio
async def test_a_redirect_to_such_a_publisher_ends_there():
    web = Web(
        {
            "https://short.example.org/x": httpx.Response(
                302, headers={"location": "https://dl.acm.org/doi/10.1145/1.2"}
            )
        }
    )
    told = await refused(web, "https://short.example.org/x")
    assert told.code == "publisher"
    assert not any("acm.org" in url for url in web.asked)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1:8000/api/test-llm",
        "http://localhost:3000/",
        "http://10.1.2.3/",
        "http://192.168.1.1/admin",
        "http://169.254.169.254/latest/meta-data/",
        "http://[::1]:5432/",
        "http://[::ffff:10.0.0.1]/",
        "http://db.internal/",
        "https://inside.example.org/wiki",
        "https://nowhere.example.org/",
    ],
)
async def test_this_computer_and_private_networks_are_never_asked(url):
    web = Web({})
    told = await refused(web, url)
    assert told.code == "internal"
    assert web.asked == []


@pytest.mark.asyncio
async def test_a_redirect_into_a_private_network_ends_there():
    web = Web(
        {
            "https://notes.example.org/go": httpx.Response(
                302, headers={"location": "http://169.254.169.254/latest/meta-data/"}
            )
        }
    )
    told = await refused(web, "https://notes.example.org/go")
    assert told.code == "internal"
    assert not any("169.254" in url for url in web.asked)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url", ["ftp://files.example.org/a.pdf", "file:///etc/passwd", "notes.example.org/x", ""]
)
async def test_only_addresses_of_the_web_are_read(url):
    told = await refused(Web({}), url)
    assert told.code == "address"


@pytest.mark.asyncio
async def test_a_name_that_no_site_answers_to_says_so():
    told = await refused(Web({}), "https://unknown.example.org/")
    assert told.code == "unreachable" and "Check its spelling" in told.reason


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("answer", "code", "words"),
    [
        (httpx.Response(404), "missing", "no page at this address"),
        (httpx.Response(410), "missing", "no page at this address"),
        (httpx.Response(403), "refused", "sign-in"),
        (httpx.Response(401), "refused", "Chrome extension"),
        (httpx.Response(429), "unreachable", "busy"),
        (httpx.Response(503), "unreachable", "error (503)"),
        (httpx.ConnectTimeout("slow"), "unreachable", "did not answer within"),
        (httpx.ConnectError("down"), "unreachable", "could not be reached"),
        (
            httpx.Response(200, content=b"\x89PNG....", headers={"content-type": "image/png"}),
            "not_a_page",
            "neither a web page nor a PDF (image/png)",
        ),
    ],
)
async def test_what_a_site_answers_is_said_in_words(answer, code, words):
    web = Web({"https://notes.example.org/x": answer})
    told = await refused(web, "https://notes.example.org/x")
    assert told.code == code and words in told.reason


@pytest.mark.asyncio
async def test_a_page_that_is_too_large_is_left(monkeypatch):
    monkeypatch.setattr(web_scraper, "MAX_PAGE_BYTES", 1000)
    web = Web({"https://notes.example.org/x": article(more="<!--" + "x" * 2000 + "-->")})
    told = await refused(web, "https://notes.example.org/x")
    assert told.code == "too_large"


@pytest.mark.asyncio
async def test_redirects_without_end_are_given_up():
    web = Web(
        {
            "https://notes.example.org/a": httpx.Response(
                302, headers={"location": "https://notes.example.org/a"}
            )
        }
    )
    told = await refused(web, "https://notes.example.org/a")
    assert told.code == "unreachable" and "leads on and on" in told.reason


# ---------------------------------------------------------------------- robots.txt


@pytest.mark.asyncio
async def test_a_page_that_robots_txt_closes_is_not_asked_for():
    web = Web(
        {
            "https://notes.example.org/robots.txt": httpx.Response(
                200, text="User-agent: *\nDisallow: /private/\n"
            ),
            "https://notes.example.org/private/draft": article(),
            "https://notes.example.org/hybrid": article(),
        }
    )
    told = await refused(web, "https://notes.example.org/private/draft")
    assert told.code == "robots"
    assert "asks programs not to read this page" in told.reason
    assert "https://notes.example.org/private/draft" not in web.asked
    # The same site's other pages are read, and its robots.txt is asked for once
    assert (await read(web, "https://notes.example.org/hybrid")).kind == "page"
    assert web.asked.count("https://notes.example.org/robots.txt") == 1


@pytest.mark.asyncio
async def test_a_site_that_cannot_say_what_it_allows_is_not_read():
    web = Web(
        {
            "https://notes.example.org/robots.txt": httpx.Response(503),
            "https://notes.example.org/hybrid": article(),
        }
    )
    told = await refused(web, "https://notes.example.org/hybrid")
    assert told.code == "unreachable"
    assert "did not say whether programs may read it" in told.reason
    assert web.without_robots() == []


@pytest.mark.parametrize(
    ("robots", "path", "allowed"),
    [
        ("", "/anything", True),
        ("User-agent: *\nDisallow:", "/anything", True),
        ("User-agent: *\nDisallow: /", "/anything", False),
        ("User-agent: *\nDisallow: /", "/robots.txt", True),
        ("User-agent: *\nDisallow: /a\nAllow: /a/b", "/a/b/c", True),
        ("User-agent: *\nDisallow: /a\nAllow: /a/b", "/a/c", False),
        # Of two rules of the same length, the one that allows
        ("User-agent: *\nDisallow: /a\nAllow: /a", "/a", True),
        ("User-agent: *\nDisallow: /*.pdf$", "/files/a.pdf", False),
        ("User-agent: *\nDisallow: /*.pdf$", "/files/a.pdf?download=1", True),
        ("User-agent: *\nDisallow: /*?", "/post?id=1", False),
        ("User-agent: *\nDisallow: /*?", "/post", True),
        # The group that names this tool counts, and the one for everyone then does not
        (
            "User-agent: *\nDisallow: /\n\nUser-agent: SMS-Assistant\nDisallow: /drafts",
            "/post",
            True,
        ),
        (
            "User-agent: *\nDisallow: /\n\nUser-agent: sms-assistant\nDisallow: /drafts",
            "/drafts/1",
            False,
        ),
        ("User-agent: *\nAllow: /\n\nUser-agent: SMS-Assistant/0.1\nDisallow: /", "/post", False),
        # Several names for one group, comments, and other lines
        (
            "# hello\nUser-agent: a\nUser-agent: *\nCrawl-delay: 5\nDisallow: /x # no\nSitemap: /s",
            "/x/1",
            False,
        ),
        ("User-agent: OtherBot\nDisallow: /", "/post", True),
        # Rules before any name belong to nobody
        ("Disallow: /\nUser-agent: *\nDisallow: /x", "/post", True),
    ],
)
def test_robots_txt_is_read_as_its_standard_says(robots, path, allowed):
    assert Robots.parse(robots).allows(path) is allowed


# ---------------------------------------------------------------------- the page of a paper

RECORD = """<html><head><title>Hybrid Planning for Long Tasks - Repository</title>
<meta name="citation_title" content="Hybrid Planning for Long Tasks">
<meta name="citation_author" content="Doe, Jane">{more}</head><body>
<h1>Hybrid Planning for Long Tasks</h1><p>Abstract. We combine a symbolic planner with a
language model and evaluate the agent in simulation, on tasks that take many steps.</p>
{text}</body></html>"""


def record(more="", text=""):
    return httpx.Response(
        200, text=RECORD.format(more=more, text=text), headers={"content-type": "text/html"}
    )


@pytest.mark.asyncio
async def test_a_page_that_describes_a_paper_is_not_taken_for_the_paper():
    web = Web({"https://repo.example.org/items/42": record()})
    page = await read(web, "https://repo.example.org/items/42")
    assert page.kind == "page" and page.record_only
    assert page.facts.title == "Hybrid Planning for Long Tasks"
    assert "describes a paper and is not the paper itself" in page.notes[0]
    assert "Get the PDF instead" in page.notes[0]
    assert len(page.notes) == 1


@pytest.mark.asyncio
async def test_an_article_that_a_journal_shows_in_full_is_the_paper():
    body = "".join(
        f"<p>Section {n}. "
        + "The planner hands every subgoal to a solver and checks the plan. " * 30
        + "</p>"
        for n in range(8)
    )
    web = Web({"https://journal.example.org/a/1": record(text=f"<article>{body}</article>")})
    page = await read(web, "https://journal.example.org/a/1")
    assert page.kind == "page" and not page.record_only
    assert page.words >= 1500 and not page.notes


@pytest.mark.asyncio
async def test_the_page_of_a_paper_whose_pdf_is_taken_is_the_pdf():
    names = '<meta name="citation_pdf_url" content="https://repo.example.org/files/42.pdf">'
    web = Web(
        {
            "https://repo.example.org/items/42": record(more=names),
            "https://repo.example.org/files/42.pdf": pdf("Hybrid Planning for Long Tasks"),
        }
    )
    page = await read(web, "https://repo.example.org/items/42")
    assert page.kind == "pdf" and not page.record_only and not page.notes
