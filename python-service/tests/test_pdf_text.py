"""The text of a PDF page by page, as the search in the texts reads it."""

import fitz
import pytest
from fastapi.testclient import TestClient

from src.main import app
from src.services import pdf_text
from src.services.paper_match import UnreadablePdf
from src.services.pdf_text import text_of_pdf, text_of_pdf_in_turns, tidy

client = TestClient(app)


def pdf(*pages: str) -> bytes:
    doc = fitz.open()
    for text in pages:
        page = doc.new_page()
        if text:
            page.insert_textbox((50, 40, 545, 800), text, fontsize=11)
    return doc.tobytes()


FIRST = (
    "Hybrid Planning for Long Tasks\nWe combine a symbolic planner with a language model. "
    "The planner decomposes a long task into subgoals and checks every plan."
)
SECOND = "Related work. Hierarchical task networks localise the repair to the subtask that failed."


@pytest.mark.parametrize(
    ("raw", "text"),
    [
        ("plan-\nning with mod-\n  els", "planning with models"),
        ("long-\nHorizon tasks", "long- Horizon tasks"),
        ("state-of-the-art  and\n\nmore", "state-of-the-art and more"),
        ("a\x00b\u00adc\x02d\u200be", "abcde"),
        ("plan\u00ad\nning ahead", "planning ahead"),
        # A ligature is its letters, a no-break space a space
        ("e\ufb03cient work\ufb02ow in\u00a0time", "efficient workflow in time"),
        ("  Zusammen-\nfassung der Über-\nsicht ", "Zusammenfassung der Übersicht"),
        ("", ""),
    ],
)
def test_text_is_tidied_as_it_reads(raw, text):
    assert tidy(raw) == text


@pytest.mark.parametrize(
    ("raw", "text"),
    [
        # The hyphen belongs to the word where the paper writes it so elsewhere
        (
            "Long-horizon tasks are hard. A long-\nhorizon task needs plan-\nning.",
            "Long-horizon tasks are hard. A long-horizon task needs planning.",
        ),
        # ... but not where the paper also writes the halves as one word
        (
            "Non-linear and nonlinear models. A non-\nlinear one.",
            "Non-linear and nonlinear models. A nonlinear one.",
        ),
        # Each pair of a longer compound is its own question
        (
            "The state-of-the-art planner. The state-of-the-\nart planner.",
            "The state-of-the-art planner. The state-of-the-art planner.",
        ),
        # A soft hyphen only ever says where a word may be divided
        ("Re-use it. They re\u00ad\nuse it.", "Re-use it. They reuse it."),
        ("Plan-\nning starts", "Planning starts"),
    ],
)
def test_a_hyphen_at_the_end_of_a_line_is_judged_by_the_document(raw, text):
    assert tidy(raw) == text


def test_another_page_tells_how_a_word_is_written():
    pages = pdf_text.tidy_pages(["We study long-horizon tasks.", "Such a long-\nhorizon task."])
    assert pages[1] == "Such a long-horizon task."
    assert pdf_text.tidy_pages(["Such a long-\nhorizon task."]) == ["Such a longhorizon task."]


def test_every_page_comes_with_its_text():
    read = text_of_pdf(pdf(FIRST, SECOND))
    assert len(read.pages) == 2 and not read.scan
    assert read.pages[0].startswith("Hybrid Planning for Long Tasks We combine")
    assert "decomposes a long task into subgoals" in read.pages[0]
    assert "Hierarchical task networks" in read.pages[1]
    assert "\n" not in read.pages[0]


def test_a_page_without_text_stays_in_its_place():
    read = text_of_pdf(pdf(FIRST, "", SECOND))
    assert [bool(page) for page in read.pages] == [True, False, True]
    assert not read.scan


def test_a_pdf_whose_pages_are_pictures_is_a_scan():
    read = text_of_pdf(pdf("", "", ""))
    assert read.pages == ["", "", ""] and read.scan
    assert read.pages_in_file == 3 and read.complete


def test_a_file_with_more_pages_than_are_read_says_so(monkeypatch):
    monkeypatch.setattr(pdf_text, "MAX_PAGES", 2)
    read = text_of_pdf(pdf(FIRST, SECOND, FIRST, SECOND))
    assert len(read.pages) == 2 and read.pages_in_file == 4
    assert not read.complete and not read.scan


def test_a_file_with_more_text_than_is_kept_says_so(monkeypatch):
    monkeypatch.setattr(pdf_text, "MAX_CHARS", 200)
    read = text_of_pdf(pdf(FIRST, SECOND, FIRST))
    assert not read.complete and read.pages_in_file == 3
    # The first page is whole, the second is cut where the room ends, the third is not read
    assert len(read.pages) == 2 and read.pages[0] == text_of_pdf(pdf(FIRST)).pages[0]
    assert 0 < len(read.pages[1]) < len(text_of_pdf(pdf(SECOND)).pages[0])


@pytest.mark.asyncio
async def test_reading_in_turns_gives_the_same(monkeypatch):
    monkeypatch.setattr(pdf_text, "PAGES_PER_TURN", 2)
    content = pdf(FIRST, SECOND, "", FIRST, SECOND)
    assert await text_of_pdf_in_turns(content) == text_of_pdf(content)
    with pytest.raises(UnreadablePdf, match="The file is not a PDF."):
        await text_of_pdf_in_turns(b"<html>Sign in</html>")


@pytest.mark.parametrize(
    ("content", "reason"),
    [
        (b"<html>Sign in</html>", "The file is not a PDF."),
        (b"%PDF-1.7 broken", "The file is damaged."),
    ],
)
def test_a_file_that_cannot_be_read_says_why(content, reason):
    with pytest.raises(UnreadablePdf, match=reason):
        text_of_pdf(content)


def test_the_endpoint_hands_out_the_pages():
    reply = client.post(
        "/api/pdf-pages", files={"file": ("paper.pdf", pdf(FIRST, SECOND), "application/pdf")}
    )
    assert reply.status_code == 200
    body = reply.json()
    assert body["scan"] is False and len(body["pages"]) == 2
    assert body["pages_in_file"] == 2 and body["complete"] is True
    assert "symbolic planner" in body["pages"][0]


def test_the_endpoint_says_why_a_file_cannot_be_read():
    reply = client.post(
        "/api/pdf-pages", files={"file": ("x.pdf", b"not a pdf", "application/pdf")}
    )
    assert reply.status_code == 422
    assert reply.json()["detail"] == "The file is not a PDF."
