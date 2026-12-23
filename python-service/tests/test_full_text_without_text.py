"""The full-text screening asks no model about a PDF that holds no text.

Asked all the same, the models would judge title and abstract, and their answer would be
stored as the verdict on the full text.
"""

import json
from unittest.mock import patch

import fitz
import pytest
from fastapi.testclient import TestClient

from src.api.routers import analysis
from src.core.fake_provider import FakeProvider
from src.main import app
from src.services.pdf_text import is_scan, text_of_pdf, why_unreadable

client = TestClient(app)

FIRST = (
    "Hybrid Planning for Long Tasks\nWe combine a symbolic planner with a language model. "
    "The planner decomposes a long task into subgoals and checks every plan."
)
SECOND = "Related work. Hierarchical task networks localise the repair to the subtask that failed."
# What a library prints on every page that it hands out
STAMP = (
    "Authorized licensed use limited to: Some University. Downloaded on December 24,2026 at "
    "00:20:00 UTC from IEEE Xplore.  Restrictions apply."
)
# What a repository puts in front of a paper
COVER = (
    "See discussions, stats, and author profiles for this publication.\nPlanning for Robots\n"
    "Conference Paper, June 1988\nAll content following this page was uploaded by an author "
    "on 12 May 2014. The user has requested enhancement of the downloaded file."
)
PAYLOAD = {
    "source_id": "s1",
    "source_content": {"title": "A paper", "abstract": "An abstract about planning."},
    "study_parameters": {"research_questions": ["RQ1"], "inclusion_criteria": ["IC1"]},
}


def pdf(*pages: str, stamp: str = "", password: str | None = None) -> bytes:
    doc = fitz.open()
    for number, text in enumerate(pages, 1):
        page = doc.new_page()
        # A scanned page is a picture; a grey box stands for it
        page.draw_rect(fitz.Rect(50, 40, 545, 800), fill=(0.9, 0.9, 0.9))
        if text:
            page.insert_textbox((60, 50, 535, 790), text, fontsize=11)
        if stamp:
            page.insert_textbox((30, 805, 565, 840), f"{stamp} {number}", fontsize=7)
    if password:
        return doc.tobytes(encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw="owner", user_pw=password)
    return doc.tobytes()


class Asked(FakeProvider):
    """A stand-in for a model that keeps everything it is given."""

    def __init__(self):
        super().__init__()
        self.given: list[str] = []

    async def generate_structured_output(self, prompt, *args, **kwargs):
        self.given += [str(part) for part in (prompt, *args, *kwargs.values()) if part]
        return await super().generate_structured_output(prompt, *args, **kwargs)


def screen(content: bytes, name: str = "paper.pdf"):
    """The answer of the endpoint, and the models that stood ready to be asked."""
    providers = [Asked(), Asked()]
    with (
        patch("src.api.routers.analysis.get_llm_provider", return_value=providers[0]),
        patch("src.services.inclusion_evaluation_service.voting_available", return_value=True),
        patch(
            "src.services.inclusion_evaluation_service.get_voting_providers",
            return_value=providers,
        ),
    ):
        response = client.post(
            "/api/analyze-inclusion/file",
            data={"payload": json.dumps(PAYLOAD)},
            files={"file": (name, content, "application/pdf")},
        )
    return response, providers


SCANS = {
    "pictures of pages": pdf("", "", ""),
    "with a page number on each": pdf("1", "2", "3"),
    "with the stamp of a library on each": pdf(*[""] * 8, stamp=STAMP),
    "behind the cover sheet of a repository": pdf(COVER, *[""] * 8),
    "a single picture": pdf(""),
}
PAPERS = {
    "text on every page": pdf(FIRST, SECOND),
    "a page that is a picture": pdf(FIRST, "", SECOND),
    "the stamp of a library on every page": pdf(FIRST, SECOND, stamp=STAMP),
    # The figures of an appendix, one to a page, after a page full of text
    "many figures": pdf(f"{SECOND} " * 36, *[""] * 9),
    "slides, a few words on each": pdf(
        *(
            f"Step {name}: the planner hands subgoal {name} to the language model"
            for name in "ABCDEF"
        )
    ),
    "one page": pdf(FIRST),
}


@pytest.mark.parametrize("content", SCANS.values(), ids=SCANS)
def test_no_model_is_asked_about_a_scan(content):
    response, providers = screen(content)
    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "no_text", "reason": "scan"}}
    assert [provider.call_count for provider in providers] == [0, 0]
    # The search in the texts says the same of the file
    assert text_of_pdf(content).scan


@pytest.mark.parametrize("content", PAPERS.values(), ids=PAPERS)
def test_a_paper_with_text_is_screened(content):
    response, providers = screen(content)
    assert response.status_code == 200
    assert all(provider.call_count > 0 for provider in providers)
    assert not text_of_pdf(content).scan


@pytest.mark.parametrize(
    ("content", "reason"),
    [
        (pdf(FIRST, SECOND, password="secret"), "The PDF is locked with a password."),
        (b"%PDF-1.7 broken", "The file is damaged."),
    ],
    ids=["locked", "damaged"],
)
def test_nor_about_a_file_that_cannot_be_read(content, reason):
    response, providers = screen(content)
    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "no_text", "reason": reason}}
    assert [provider.call_count for provider in providers] == [0, 0]


def test_the_models_are_given_the_text_of_the_pages():
    response, providers = screen(pdf(FIRST, SECOND))
    body = response.json()
    assert body["recommendation"] == "include"
    assert len(body["inclusionCriteria"][0]["votingDetails"]["votes"]) == 2
    for provider in providers:
        assert any("symbolic planner" in part for part in provider.given)
        assert any("localise the repair" in part for part in provider.given)


def test_a_long_file_is_judged_by_the_pages_that_are_read(monkeypatch):
    # Text at the beginning, which is all that is read: it is screened, whatever comes after
    monkeypatch.setattr(analysis, "PDF_MAX_PAGES", 2)
    response, _ = screen(pdf(FIRST, SECOND, *[""] * 8))
    assert response.status_code == 200
    # Pictures at the beginning: the models would be given none of the text that follows
    content = pdf("", "", *[f"{SECOND} {letter * 9}" for letter in "abcdefgh"])
    response, providers = screen(content)
    assert response.json()["detail"] == {
        "code": "no_text",
        "reason": "The first 2 of its 10 pages are pictures, and the screening reads no further.",
    }
    assert [provider.call_count for provider in providers] == [0, 0]
    # The search reads the whole file, and finds its text
    assert not text_of_pdf(content).scan


@pytest.mark.parametrize(
    ("content", "read"),
    [
        (SCANS["with the stamp of a library on each"], None),
        (SCANS["pictures of pages"], None),
        (PAPERS["the stamp of a library on every page"], "symbolic planner"),
    ],
    ids=["a stamped scan", "a scan", "a stamped paper"],
)
def test_the_classification_reads_a_scan_as_its_abstract(content, read):
    """It goes on from what there is: a scan is a paper whose text is not known."""
    given = {}

    def classify(payload, source_content):
        given.update(source_content)
        return {"ok": True}

    with patch("src.api.routers.analysis._run_classification", side_effect=classify):
        response = client.post(
            "/api/classify/file",
            data={"payload": json.dumps({"sourceContent": PAYLOAD["source_content"]})},
            files={"file": ("paper.pdf", content, "application/pdf")},
        )
    assert response.status_code == 200
    assert given["abstract"] == "An abstract about planning."
    assert (read in given["content_excerpt"]) if read else given["content_excerpt"] == ""


def test_an_empty_upload_and_another_kind_of_file_are_refused():
    response, providers = screen(b"")
    assert response.status_code == 400
    assert response.json()["detail"] == "Empty PDF file uploaded"
    response, _ = screen(pdf(FIRST), name="paper.docx")
    assert response.status_code == 400
    assert providers[0].call_count == 0


def test_a_text_that_comes_letter_by_letter_is_a_text():
    # One letter to a line, the same letters on every page: that is no stamp
    pages = ["\n".join("the planner decomposes a long task into subgoals and repairs them")] * 4
    assert not is_scan(pages)
    assert is_scan(["Downloaded on 24 December from a library\n"] * 4)
    assert not is_scan([])


def test_why_a_file_cannot_be_read():
    assert why_unreadable(b"<html>Sign in</html>") == "The file is not a PDF."
    assert why_unreadable(pdf(FIRST, password="secret")) == "The PDF is locked with a password."
    # A file that opens after all: the parsing failed for a reason of its own
    assert why_unreadable(pdf(FIRST)) == "The file is damaged."
