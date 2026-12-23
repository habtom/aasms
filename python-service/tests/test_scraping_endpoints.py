"""The endpoints for web pages, with the made-up internet of the test mode."""

from contextlib import nullcontext

import fitz
import pytest
from fastapi.testclient import TestClient

from src.core.config import settings
from src.core.fake_provider import FakeProvider
from src.main import app
from src.services import page_authors, web_scraper

client = TestClient(app)


@pytest.fixture(autouse=True)
def test_mode(monkeypatch):
    monkeypatch.setattr(settings, "e2e_test_mode", True)
    monkeypatch.setattr(web_scraper, "site_limiter", lambda host: nullcontext())
    web_scraper.forget()
    yield
    web_scraper.forget()


def test_a_page_comes_with_what_it_says_of_itself_and_its_text():
    reply = client.post(
        "/api/scrape-url", json={"url": "https://blog.example.org/hybrid-planning-notes"}
    )
    assert reply.status_code == 200
    page = reply.json()
    assert page["read"] is True and page["kind"] == "page"
    assert page["title"] == "Hybrid Planning Notes"
    assert page["authors"] == ["Ada Example"]
    assert page["published"] == "2025-03-14"
    assert page["site"] == "The Example Blog"
    assert page["description"] == "Notes on hybrid planning notes, from a team that tried it."
    assert page["found"]["title"] == "the tags for social sites"
    assert "classical PDDL solver" in page["text"]
    assert "Subscribe to our newsletter" not in page["text"]
    assert page["words"] > 100 and page["pdf"] is None and page["notes"] == []
    assert page["thin"] is False
    assert "<script" not in page["html"] and "PDDL solver" in page["html"]


def test_a_page_that_names_its_pdf_comes_as_the_pdf():
    address = "https://blog.example.org/report/plans-of-agents"
    page = client.post("/api/scrape-url", json={"url": address}).json()
    assert page["kind"] == "pdf"
    assert page["title"] == "Plans Of Agents"
    assert page["authors"] == ["Example, Ada"]
    assert page["published"] == "2024-05-17"
    assert page["site"] == "Example Institute"
    assert page["pdf"]["address"] == "https://repository.example.org/plans-of-agents.pdf"
    assert page["pdf"]["pages"] == 1 and page["pdf"]["bytes"] > 500

    file = client.post("/api/scrape-url/pdf", json={"url": address})
    assert file.status_code == 200
    assert file.headers["content-type"] == "application/pdf"
    assert file.headers["x-pdf-source-url"] == "https://repository.example.org/plans-of-agents.pdf"
    with fitz.open(stream=file.content, filetype="pdf") as doc:
        assert "plans of agents" in doc[0].get_text()


def test_an_address_of_a_pdf_comes_as_the_pdf():
    address = "https://blog.example.org/files/plans-of-agents.pdf"
    page = client.post("/api/scrape-url", json={"url": address}).json()
    assert page["kind"] == "pdf" and page["title"] == "Plans Of Agents"
    assert page["pdf"]["address"] == address


@pytest.mark.parametrize(
    ("address", "code", "words"),
    [
        ("https://blog.example.org/private/draft", "robots", "asks programs not to read"),
        ("https://blog.example.org/gone/page", "missing", "no page at this address"),
        ("https://dl.acm.org/doi/10.1145/1.2", "publisher", "ACM does not let programs"),
        ("http://localhost:3000/studies", "internal", "private network"),
        ("not an address", "address", "begins with http"),
    ],
)
def test_a_page_that_is_not_read_says_why(address, code, words):
    reply = client.post("/api/scrape-url", json={"url": address})
    assert reply.status_code == 200
    page = reply.json()
    assert page["read"] is False and page["asked"] == address
    assert page["code"] == code and words in page["reason"]
    assert page["text"] == "" and page["pdf"] is None

    file = client.post("/api/scrape-url/pdf", json={"url": address})
    assert file.status_code == 404 and words in file.json()["reason"]


def test_a_page_has_no_pdf_to_hand_out():
    reply = client.post("/api/scrape-url/pdf", json={"url": "https://blog.example.org/some-notes"})
    assert reply.status_code == 404
    assert "names no PDF" in reply.json()["reason"]


def test_a_page_that_scripts_fill_in_says_that_a_program_finds_no_text():
    page = client.post(
        "/api/scrape-url", json={"url": "https://blog.example.org/scripted/x"}
    ).json()
    assert page["read"] is True and page["words"] == 0 and page["thin"] is True
    assert "Chrome extension" in page["notes"][0]


# ---------------------------------------------------------------------- who wrote a page

TEXT = (
    "Hybrid Planning Notes\nBy Jane Q. Doe and Arun Patel\n"
    "For six months we ran a planner built on a language model on a warehouse robot, and "
    "these are the notes we took along the way, with thanks to Li Wei for the robot."
)


def answering(**answer) -> FakeProvider:
    provider = FakeProvider()
    provider.set_responses([answer])
    return provider


def ask(monkeypatch, provider, text=TEXT):
    monkeypatch.setattr(page_authors, "get_llm_provider", lambda: provider)
    reply = client.post(
        "/api/extract-authors",
        json={
            "url": "https://blog.example.org/x",
            "title": "Hybrid Planning Notes",
            "page_content": text,
        },
    )
    assert reply.status_code == 200
    return reply.json()


def test_the_authors_of_a_page_are_those_a_model_finds_in_its_text(monkeypatch):
    assert ask(monkeypatch, FakeProvider()) == {
        "authors": ["Jane Q. Doe", "Arun Patel"],
        "confidence": "high",
    }


def test_a_name_that_is_not_in_the_text_is_left_out(monkeypatch):
    made_up = answering(authors=["Jane Q. Doe", "Grace Hopper"], stated=True)
    assert ask(monkeypatch, made_up) == {"authors": ["Jane Q. Doe"], "confidence": "low"}


def test_a_page_that_does_not_say_who_wrote_it_has_no_authors(monkeypatch):
    unsure = answering(authors=["Li Wei"], stated=False)
    assert ask(monkeypatch, unsure) == {"authors": [], "confidence": "low"}


def test_a_text_of_a_few_words_is_not_given_to_a_model(monkeypatch):
    never = answering(authors=["By"], stated=True)
    assert ask(monkeypatch, never, text="By Jane Doe") == {"authors": [], "confidence": "low"}
    assert never.call_count == 0


def test_no_model_to_ask_means_no_authors(monkeypatch):
    def none():
        raise ValueError("No LLM provider is configured")

    monkeypatch.setattr(page_authors, "get_llm_provider", none)
    reply = client.post(
        "/api/extract-authors",
        json={"url": "https://blog.example.org/x", "title": "T", "page_content": TEXT},
    )
    assert reply.json() == {"authors": [], "confidence": "low"}


def test_the_question_shows_the_beginning_and_the_end_of_a_long_page():
    long = "START " + "word " * 3000 + "END"
    prompt = page_authors.build_authors_prompt(long, "A title", "https://x.example.org/p")
    assert "START" in prompt and prompt.rstrip().count("END") == 1
    assert "The end of the page" in prompt
    assert len(prompt) < 10_500
    short = page_authors.build_authors_prompt(TEXT, "", "https://x.example.org/p")
    assert "The end of the page" not in short and "Title: not known" in short
