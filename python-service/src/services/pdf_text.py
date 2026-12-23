"""The text of a PDF, page by page, for the search in the texts. No model is asked.

The text is tidied for reading and searching: a word that a line break divides is joined
again, lines flow into paragraphs, a ligature is its letters, and characters that are no
text are left out.
"""

from __future__ import annotations

import asyncio
import re
import unicodedata
from collections.abc import Iterator
from dataclasses import dataclass

import fitz

from src.services.paper_match import UnreadablePdf, looks_like_pdf

# A book has some hundred pages. The limits are for a file that is no paper at all: what
# lies beyond them is not read, and the answer says so
MAX_PAGES = 5000
MAX_CHARS = 20_000_000
# With fewer letters than this on a page, on average, the pages are pictures
LETTERS_PER_PAGE = 40
# After so many pages the other requests of the service get their turn
PAGES_PER_TURN = 10

# Control characters, and characters that take no room: where a word may be divided (soft
# hyphen) or must not be (word joiner), and the like
_NO_TEXT = re.compile(
    r"[\x00-\x08\x0e-\x1f\x7f-\x84\x86-\x9f\u00ad\u200b-\u200d\u2060\ufeff\ufffe\uffff]"
)
_LETTERS = "A-Za-zÀ-ÖØ-öø-ÿ"
_SMALL = "a-zß-öø-ÿ"
# A line that ends inside a word: a hyphen, the line break, and small letters go on
_DIVIDED = re.compile(
    rf"([{_LETTERS}]*[{_SMALL}])([-\u00ad\u2010])[ \t]*\n\s*([{_SMALL}][{_LETTERS}]*)"
)
_WORD = re.compile(rf"[{_SMALL}]+")
# Two words with a hyphen between them on one line, as in "long-horizon"
_COMPOUND = re.compile(rf"([{_SMALL}]+)-(?=([{_SMALL}]+))")


@dataclass(frozen=True)
class PdfText:
    pages: list[str]
    # The pages are pictures of text: there is nothing to search
    scan: bool
    pages_in_file: int
    # False when the file is longer than is read: `pages` then holds its beginning
    complete: bool


def tidy_pages(pages: list[str]) -> list[str]:
    """The pages as they read: words joined across line breaks, one space between words.

    A hyphen at the end of a line may divide a word ("plan-" / "ning") or belong to it
    ("long-" / "horizon"). The document itself tells which: the hyphen stays when the two
    halves stand elsewhere with a hyphen between them and nowhere as one word.
    """
    # "ﬁ" is "fi", a no-break space is a space
    pages = [unicodedata.normalize("NFKC", page) for page in pages]
    words: set[str] = set()
    compounds: set[tuple[str, str]] = set()
    for page in pages:
        # Without the divided words themselves, which are the question
        undivided = _DIVIDED.sub(" ", page).lower()
        words.update(_WORD.findall(undivided))
        compounds.update(_COMPOUND.findall(undivided))

    def joined(found: re.Match[str]) -> str:
        left, hyphen, right = found.groups()
        halves = (left.lower(), right.lower())
        is_compound = hyphen != "\u00ad" and halves in compounds and "".join(halves) not in words
        return f"{left}-{right}" if is_compound else left + right

    return [
        re.sub(r"\s+", " ", _NO_TEXT.sub("", _DIVIDED.sub(joined, page))).strip() for page in pages
    ]


def tidy(text: str) -> str:
    """One text as it reads; see tidy_pages."""
    return tidy_pages([text])[0]


@dataclass
class _Reading:
    """What is known of a file while its pages are read."""

    pages_in_file: int = 0
    complete: bool = True


def _pages(content: bytes, reading: _Reading) -> Iterator[str]:
    """One page after the other, as the file has it. Raises UnreadablePdf with the reason."""
    if not looks_like_pdf(content):
        raise UnreadablePdf("The file is not a PDF.")
    try:
        with fitz.open(stream=content, filetype="pdf") as doc:
            if doc.needs_pass:
                raise UnreadablePdf("The PDF is locked with a password.")
            if len(doc) == 0:
                raise UnreadablePdf("The PDF has no pages.")
            reading.pages_in_file = len(doc)
            room = MAX_CHARS
            for number in range(len(doc)):
                if number >= MAX_PAGES or room <= 0:
                    reading.complete = False
                    return
                text = doc.load_page(number).get_text("text")
                if len(text) > room:
                    text, reading.complete = text[:room], False
                room -= len(text)
                yield text
    except UnreadablePdf:
        raise
    except Exception as e:  # PyMuPDF has an error of its own for each way a file is broken
        raise UnreadablePdf("The file is damaged.") from e


def _read(raw: list[str], reading: _Reading) -> PdfText:
    pages = tidy_pages(raw)
    letters = sum(ch.isalpha() for page in pages for ch in page)
    return PdfText(
        pages=pages,
        scan=letters < LETTERS_PER_PAGE * len(pages),
        pages_in_file=reading.pages_in_file,
        complete=reading.complete,
    )


def text_of_pdf(content: bytes) -> PdfText:
    """Every page of a PDF as text. Raises UnreadablePdf with the reason, for a person."""
    reading = _Reading()
    return _read(list(_pages(content, reading)), reading)


async def text_of_pdf_in_turns(content: bytes) -> PdfText:
    """The same, giving way to the other requests of the service every few pages.

    Reading a book takes seconds, and a screening that runs meanwhile must not wait for it.
    """
    reading = _Reading()
    raw: list[str] = []
    for page in _pages(content, reading):
        raw.append(page)
        if len(raw) % PAGES_PER_TURN == 0:
            await asyncio.sleep(0)
    return _read(raw, reading)
