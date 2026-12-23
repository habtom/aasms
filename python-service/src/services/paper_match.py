"""Which paper a PDF is, from its first pages. No model is asked.

A DOI printed on the first page names the paper, and so does its title. Titles are compared
by their letters and digits alone, because line breaks, hyphens and small capitals differ
between a record and a page. A similar title or the name of the file is only a hint, which a
person confirms.
"""

from __future__ import annotations

import html
import re
import unicodedata
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from difflib import SequenceMatcher
from pathlib import PurePath

import fitz  # PyMuPDF

# Shorter titles ("Planning") stand on the pages of many papers
ENOUGH_LETTERS = 20
# A title this close to the PDF's own is most likely the same one, reworded or misspelled
SIMILAR = 0.85

_DOI = re.compile(r"10\.\d{4,9}/[-._;()/:<>\w]+", re.ASCII)
_DOI_PREFIX = re.compile(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", re.IGNORECASE)
_BROKEN_DOI = re.compile(r"(10\.\d{4,9}/\S*)[ \t]*\n\s*(\S+)")
_ARXIV_DOI = "10.48550/arxiv."
# DOIs of data sets, code and preprints, which a paper names next to its own
_NOT_ITS_OWN = (_ARXIV_DOI, "10.5281/", "10.6084/", "10.17605/", "10.7910/", "10.36227/")
_MARKUP = re.compile(r"<[^<>]{1,60}>|\\[a-zA-Z]+|[{}$]")
_COPY_NUMBER = re.compile(r"\s*\(\d+\)$")


class UnreadablePdf(Exception):
    """The file cannot be opened; the message says why, for a person."""


@dataclass(frozen=True)
class FirstPages:
    """What a PDF says of itself."""

    pages: int
    # The text of the first page and of the second
    texts: tuple[str, ...]
    # The texts set in the largest letters on the first page: the title is among them
    headings: tuple[str, ...]
    file_name: str = ""

    @property
    def has_text(self) -> bool:
        """False for a scan, whose pages are pictures."""
        return sum(ch.isalpha() for text in self.texts for ch in text) >= 60


@dataclass(frozen=True)
class Paper:
    id: str
    title: str
    doi: str | None = None


@dataclass(frozen=True)
class Match:
    paper: Paper
    # "doi", "title", "similar" (a similar title) or "file" (the name of the file)
    by: str
    # False when a person should look before the PDF is taken for this paper's
    sure: bool
    note: str | None = None


def letters(text: str) -> str:
    """The letters and digits of a text, in lower case and without accents."""
    plain = unicodedata.normalize("NFKD", text).casefold()
    return "".join(ch for ch in plain if ch.isalnum())


def title_letters(title: str) -> str:
    """The same for the title of a record, which may hold HTML or LaTeX."""
    return letters(_MARKUP.sub(" ", html.unescape(title or "")))


def bare_doi(value: str | None) -> str | None:
    bare = _DOI_PREFIX.sub("", (value or "").strip()).lower()
    return bare if re.match(r"10\.\d{4,9}/\S+$", bare) else None


def dois_in(text: str) -> list[str]:
    """The DOIs in a text, in lower case and in their order."""
    found: list[str] = []
    for hit in _DOI.finditer(text):
        doi = hit.group().lower().rstrip(".,;:<>")
        # "(doi: 10.1000/x)" ends with a bracket that is not part of the DOI
        while doi.endswith(")") and doi.count("(") < doi.count(")"):
            doi = doi[:-1].rstrip(".,;:<>")
        if doi not in found:
            found.append(doi)
    return found


def looks_like_pdf(content: bytes) -> bool:
    """Whether the file starts as a PDF does, perhaps after a few other bytes."""
    return b"%PDF-" in content[:1024]


def read_first_pages(content: bytes, file_name: str = "") -> FirstPages:
    # The library opens other kinds of files as well, such as the page of a sign-in
    if not looks_like_pdf(content):
        raise UnreadablePdf("The file is not a PDF.")
    try:
        with fitz.open(stream=content, filetype="pdf") as doc:
            if doc.needs_pass:
                raise UnreadablePdf("The PDF is locked with a password.")
            if len(doc) == 0:
                raise UnreadablePdf("The PDF has no pages.")
            first = [doc.load_page(i) for i in range(min(2, len(doc)))]
            return FirstPages(
                pages=len(doc),
                texts=tuple(page.get_text("text") for page in first),
                headings=_headings(first[0], (doc.metadata or {}).get("title") or ""),
                file_name=file_name,
            )
    except UnreadablePdf:
        raise
    except Exception as e:  # PyMuPDF has an error of its own for each way a file is broken
        raise UnreadablePdf("The file is damaged.") from e


def _headings(page: fitz.Page, title_of_the_file: str) -> tuple[str, ...]:
    """The texts of the page in its largest letters, then the title the file carries."""
    by_size: dict[int, list[str]] = {}
    # Without the pictures, which would be read as well
    for block in page.get_text("dict", flags=fitz.TEXT_PRESERVE_WHITESPACE)["blocks"]:
        for line in block.get("lines", []):
            # arXiv prints the number of a paper along the margin, in large letters
            if abs(line["dir"][0]) < 0.9:
                continue
            for span in line["spans"]:
                by_size.setdefault(round(span["size"]), []).append(span["text"])
    largest = [" ".join(" ".join(by_size[s]).split()) for s in sorted(by_size, reverse=True)]
    texts = [text for text in largest if letters(text)][:4] + [title_of_the_file.strip()]
    return tuple(text for text in texts if 0 < len(text) <= 400)


def match(first: FirstPages, papers: Sequence[Paper]) -> Match | None:
    """The one of these papers that the PDF is, or None when it looks like none of them."""
    return (
        _by_page(first, papers)
        or _by_similar_title(first, papers)
        or _by_file_name(first.file_name, papers)
    )


def is_paper(first: FirstPages, title: str, doi: str | None) -> bool | None:
    """Whether the PDF is this paper. None when its pages hold no text to tell by."""
    if not first.has_text:
        return None
    found = match(first, [Paper("", title, doi)])
    return found is not None and found.by != "file"


def _by_page(first: FirstPages, papers: Sequence[Paper]) -> Match | None:
    for number, text in enumerate(first.texts):
        named = _named_by_doi(text, papers)
        titled = _titled(text, first.headings if number == 0 else (), papers)
        if not named and not titled:
            continue
        # A page further in may name another paper that this one cites
        note = None if number == 0 else "Found on the second page only."
        both = [paper for paper in named if paper in titled]
        if len(both) == 1:
            return Match(both[0], "doi", number == 0, note)
        if named and not titled:
            if len(named) > 1:
                note = "It names several papers of the study."
            return Match(named[0], "doi", note is None, note)
        if named:
            note = "It names the DOI of another paper of the study."
        elif len(titled) > 1:
            note = "The titles of several papers of the study are on it."
        else:
            note = note or _other_version(text, titled[0])
        return Match(titled[0], "title", note is None, note)
    return None


def _named_by_doi(text: str, papers: Iterable[Paper]) -> list[Paper]:
    """The papers whose DOI stands in the text, in the order of the text."""
    known = {doi: paper for paper in papers if (doi := bare_doi(paper.doi))}
    named = [known[doi] for doi in dois_in(text) if doi in known]
    if named or not known:
        return named
    # A DOI broken at the end of a line goes on with the first word of the next one. If it
    # was not broken, that word stands behind it now
    for long in dois_in(_BROKEN_DOI.sub(r"\1\2", text)):
        fits = [
            doi
            for doi in known
            if long.startswith(doi) and not (doi[-1:].isdigit() and long[len(doi) :][:1].isdigit())
        ]
        if fits:
            return [known[max(fits, key=len)]]
    return []


def _titled(text: str, headings: Iterable[str], papers: Iterable[Paper]) -> list[Paper]:
    """The papers whose title stands in the text; one that is a heading comes first."""
    page = letters(text)
    large = {letters(heading) for heading in headings}
    hits: list[tuple[bool, int, int, Paper]] = []
    for paper in papers:
        title = title_letters(paper.title)
        if not title:
            continue
        at = page.find(title) if len(title) >= ENOUGH_LETTERS else -1
        if title in large:
            hits.append((False, max(at, 0), at + len(title), paper))
        elif at >= 0:
            hits.append((True, at, at + len(title), paper))
    # "Hierarchical Planning" also stands in "Hierarchical Planning for Robots"
    kept = [
        hit
        for hit in hits
        if not any(
            other is not hit
            and other[1] <= hit[1]
            and hit[2] <= other[2]
            and other[2] - other[1] > hit[2] - hit[1]
            for other in hits
        )
    ]
    kept.sort(key=lambda hit: hit[:3])
    if kept and not kept[0][0]:
        # One title is the heading: the others are only mentioned
        kept = [hit for hit in kept if not hit[0]]
    return [hit[3] for hit in kept]


def _other_version(text: str, paper: Paper) -> str | None:
    """Says so when the title fits, but the page names a DOI that is not the record's."""
    own = bare_doi(paper.doi)
    others = [doi for doi in dois_in(text) if not doi.startswith(_NOT_ITS_OWN)]
    if not own or own.startswith(_ARXIV_DOI) or len(others) != 1 or others[0] == own:
        return None
    return f"The title fits, but the PDF names another DOI ({others[0]}): perhaps another version."


def _by_similar_title(first: FirstPages, papers: Iterable[Paper]) -> Match | None:
    titles = [(paper, title_letters(paper.title)) for paper in papers]
    best: tuple[float, Paper, str] | None = None
    for heading in first.headings:
        own = letters(heading)
        if len(own) < ENOUGH_LETTERS:
            continue
        compare = SequenceMatcher(None, autojunk=False)
        compare.set_seq2(own)
        for paper, title in titles:
            compare.set_seq1(title)
            # The two quick ones are upper bounds and spare most of the work
            if min(compare.real_quick_ratio(), compare.quick_ratio()) < SIMILAR:
                continue
            ratio = compare.ratio()
            if ratio >= SIMILAR and (best is None or ratio > best[0]):
                best = (ratio, paper, heading)
    if best is None:
        return None
    return Match(best[1], "similar", False, f"The PDF is titled “{best[2]}”.")


def _by_file_name(file_name: str, papers: Iterable[Paper]) -> Match | None:
    """Publishers name a file after the end of the DOI or the title, Zotero after the title."""
    stem = _COPY_NUMBER.sub("", PurePath(file_name).stem).strip()
    whole = letters(stem)
    without_version = letters(re.sub(r"v\d+$", "", stem))
    # "Miller et al. - 2023 - The beginning of the title"
    last_part = letters(stem.rsplit(" - ", 1)[-1])
    for paper in papers:
        ending = letters((bare_doi(paper.doi) or "").partition("/")[2]).removeprefix("arxiv")
        if len(ending) >= 6 and ending in (whole, without_version):
            return Match(paper, "file", False, "Only the name of the file fits.")
        title = title_letters(paper.title)
        if len(title) >= ENOUGH_LETTERS and any(
            title.startswith(part) or part.startswith(title)
            for part in (whole, last_part)
            if len(part) >= ENOUGH_LETTERS
        ):
            return Match(paper, "file", False, "Only the name of the file fits.")
    return None
