"""The endpoints for PDFs, with the made-up internet of the test mode."""

import json

import fitz
import pytest
from fastapi.testclient import TestClient

from src.core.config import settings
from src.main import app
from src.services import citation_indexes

client = TestClient(app)


@pytest.fixture(autouse=True)
def test_mode(monkeypatch):
    monkeypatch.setattr(settings, "e2e_test_mode", True)
    monkeypatch.setattr(settings, "openalex_api_key", "")
    monkeypatch.setattr(citation_indexes, "FIRST_WAIT", 0)


def text_of(content: bytes) -> str:
    with fitz.open(stream=content, filetype="pdf") as doc:
        return doc[0].get_text()


def test_a_free_copy_comes_with_where_it_is_from():
    reply = client.post("/api/retrieve-pdf", json={"title": "Plans of Agents (free copy)"})
    assert reply.status_code == 200
    assert reply.headers["content-type"] == "application/pdf"
    assert "plans of agents free copy" in text_of(reply.content)
    assert reply.headers["x-pdf-provider"] == "openalex"
    assert reply.headers["x-pdf-source-url"].startswith("https://repository.example.org/")
    assert reply.headers["x-pdf-license"] == "cc-by"


@pytest.mark.parametrize(
    ("title", "reason", "later", "links"),
    [
        ("Plans of Agents", "No free copy found (OpenAlex", False, 0),
        ("Plans of Agents (free at ACM)", "Free to read at ACM", False, 1),
        ("Plans of Agents (another paper)", "neither the title nor the DOI", False, 1),
        ("Plans of Agents (used up)", "today's free calls are used up", True, 0),
    ],
)
def test_without_one_it_says_why(title, reason, later, links):
    reply = client.post("/api/retrieve-pdf", json={"title": title})
    assert reply.status_code == 404
    said = reply.json()
    assert reason in said["reason"]
    assert (said["later"], len(said["open_access_urls"])) == (later, links)


def paper(title: str) -> bytes:
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((50, 60), title, fontsize=16)
    page.insert_text((50, 90), "Abstract. An agent plans many steps ahead and acts upon it.")
    return doc.tobytes()


STUDY = [
    {"id": "a", "title": "Long-Horizon Planning of Web Agents", "doi": "10.1145/1.2"},
    {"id": "b", "title": "Another Paper of the Study", "doi": None},
]


def ask(content: bytes, papers=STUDY, name="paper.pdf"):
    listed = papers if isinstance(papers, str) else json.dumps(papers)
    return client.post(
        "/api/match-pdf",
        files={
            "file": (name, content, "application/pdf"),
            "papers": ("papers", listed, "application/json"),
        },
    )


def test_a_pdf_is_matched_with_a_paper():
    reply = ask(paper("Long-Horizon Planning of Web Agents"))
    assert reply.json() == {
        "paper_id": "a",
        "by": "title",
        "sure": True,
        "note": None,
        "heading": "Long-Horizon Planning of Web Agents",
        "pages": 1,
        "has_text": True,
    }


def test_a_pdf_that_is_none_of_them_says_what_it_is():
    found = ask(paper("Traffic Lights")).json()
    assert (found["paper_id"], found["sure"], found["heading"]) == (None, False, "Traffic Lights")


def test_a_study_of_many_papers():
    many = [{"id": str(i), "title": f"Paper {i} " + "on planning " * 8} for i in range(12_000)]
    found = ask(paper(STUDY[0]["title"]), papers=[*many, STUDY[0]]).json()
    assert (found["paper_id"], found["sure"]) == ("a", True)


def test_a_file_that_is_no_pdf_and_a_list_that_is_none_are_refused():
    reply = ask(b"<html>Please sign in</html>")
    assert (reply.status_code, reply.json()["detail"]) == (400, "The file is not a PDF.")
    assert ask(paper("X"), papers="not a list").status_code == 422
