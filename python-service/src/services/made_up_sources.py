"""The internet of the test mode: an OpenAlex that knows free copies of some papers.

What it has depends on the title: "(free copy)" is found, "(another paper)" leads to the PDF
of something else, "(free at ACM)" to a copy that only a person can get, "(used up)" to a
service whose free calls are spent. Every other paper is not free.
"""

from __future__ import annotations

import fitz
import httpx

HOST = "repository.example.org"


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


def _answer(request: httpx.Request) -> httpx.Response:
    url = request.url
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
