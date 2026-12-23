"""The internet of the test mode: an OpenAlex that knows free copies of some papers, and a
site with web pages.

What OpenAlex has depends on the title: "(free copy)" is found, "(another paper)" leads to the
PDF of something else, "(free at ACM)" to a copy that only a person can get, "(used up)" to a
service whose free calls are spent. Every other paper is not free.

The site `blog.example.org` has a page at every address, about what the address says:
`/hybrid-planning-notes` is an article of that name. `/report/...` is the page of a report
that names its PDF, `/files/....pdf` a PDF, `/scripted/...` a page that scripts would fill
in, and `/private/...` is what its robots.txt asks programs not to read.
"""

from __future__ import annotations

import fitz
import httpx

HOST = "repository.example.org"
PAGES = "blog.example.org"


def _pdf(title: str) -> bytes:
    doc = fitz.open()
    page = doc.new_page()
    page.insert_textbox((50, 40, 545, 110), title, fontsize=16)
    page.insert_textbox(
        (50, 120, 545, 200),
        "Abstract. We combine a symbolic planner with a language model and evaluate the agent "
        "in simulation, on tasks that take many steps.",
        fontsize=10,
    )
    return doc.tobytes()


def _title(words: str) -> str:
    return " ".join(word.capitalize() for word in words.split())


def _article(title: str) -> str:
    return f"""<!doctype html><html lang="en"><head><title>{title} | The Example Blog</title>
<meta property="og:title" content="{title}">
<meta property="og:site_name" content="The Example Blog">
<meta name="author" content="Ada Example">
<meta property="article:published_time" content="2025-03-14T09:30:00+01:00">
<meta name="description" content="Notes on {title.lower()}, from a team that tried it.">
</head><body><nav><a href="/">Home</a> <a href="/archive">Archive</a></nav>
<article><h1>{title}</h1>
<p>For six months we ran a planner built on a language model on a warehouse robot. The planner
decomposes a long task into subgoals and hands each subgoal to a classical PDDL solver, which
returns a plan that the robot carries out step by step without asking the model again.</p>
<p>The hybrid approach kept the plans valid over horizons of more than fifty steps, where the
language model alone lost track after about fifteen steps and began to repeat earlier actions.</p>
<h2>What failed</h2>
<p>Replanning was slow: every failed action triggered a full call to the model. A hierarchical
task network would have localised the repair to the subtask that failed. These are our notes
on {title.lower()}.</p></article>
<footer>Subscribe to our newsletter. Copyright The Example Blog.</footer></body></html>"""


def _report_page(title: str, slug: str) -> str:
    return f"""<html><head><title>{title} - The Example Blog</title>
<meta name="citation_title" content="{title}">
<meta name="citation_author" content="Example, Ada">
<meta name="citation_publication_date" content="2024/05/17">
<meta name="citation_technical_report_institution" content="Example Institute">
<meta name="citation_pdf_url" content="https://{HOST}/{slug}.pdf">
</head><body><h1>{title}</h1><p>A technical report. Download it as a PDF.</p></body></html>"""


def _page(url: httpx.URL) -> httpx.Response:
    """What blog.example.org has at an address."""
    path = url.path.strip("/")
    html = {"content-type": "text/html; charset=utf-8"}
    if path == "robots.txt":
        return httpx.Response(200, text="User-agent: *\nDisallow: /private/\n")
    if path.startswith("files/") and path.endswith(".pdf"):
        words = path.removeprefix("files/").removesuffix(".pdf").replace("-", " ")
        return httpx.Response(
            200, content=_pdf(_title(words)), headers={"content-type": "application/pdf"}
        )
    if path.startswith("report/"):
        slug = path.removeprefix("report/")
        return httpx.Response(
            200, text=_report_page(_title(slug.replace("-", " ")), slug), headers=html
        )
    if path.startswith("scripted/"):
        return httpx.Response(
            200,
            text="<html><body><div id='app'></div><script>render()</script></body></html>",
            headers=html,
        )
    if path.startswith("gone/"):
        return httpx.Response(404, text="Not found")
    return httpx.Response(
        200, text=_article(_title(path.replace("-", " ") or "home")), headers=html
    )


def _answer(request: httpx.Request) -> httpx.Response:
    url = request.url
    if url.host == PAGES:
        return _page(url)
    if url.host == HOST and url.path == "/robots.txt":
        return httpx.Response(404, text="Not found")
    if url.host == HOST:
        words = url.path.strip("/").removesuffix(".pdf").replace("-", " ")
        if "another paper" in words:
            words = "Traffic Lights That Learn from Each Other"
        return httpx.Response(200, content=_pdf(words))
    if url.host == "export.arxiv.org":
        return httpx.Response(200, text="<feed></feed>")
    # The title in lower case and without its punctuation
    words = url.params.get("search")
    if url.host != "api.openalex.org" or not words:
        return httpx.Response(404, json={})
    if "used up" in words:
        return httpx.Response(429, json={"error": "daily budget used up"})
    copy = None
    if "free copy" in words or "another paper" in words:
        copy = {"pdf_url": f"https://{HOST}/{words.replace(' ', '-')}.pdf", "license": "cc-by"}
    elif "free at acm" in words:
        copy = {"pdf_url": "https://dl.acm.org/doi/pdf/10.1145/1234567.1234568"}
    work = {"id": "https://openalex.org/W1", "title": words, "best_oa_location": copy}
    return httpx.Response(200, json={"results": [work]})


def made_up_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(_answer))
