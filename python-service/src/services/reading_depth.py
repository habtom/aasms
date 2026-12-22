"""How much of a paper a question is answered from.

Petersen et al. (2008) classify papers from their abstracts and read the introduction and
the conclusion as well where the abstract says too little, rather than every paper in full.
The depths here follow that: each one adds to the text of the one before.
"""

from __future__ import annotations

import re
from typing import Any

# From the shortest to the longest
DEPTHS = ("abstract", "introduction", "full")

INTRODUCTION_MAX_CHARS = 9_000
CONCLUSION_MAX_CHARS = 6_000

_NUMBER = r"(?:(?:\d{1,2}|[IVX]{1,5})\s*[.:)]?\s+)?"
_INTRODUCTION = re.compile(rf"^[ \t]*{_NUMBER}introduction\b[^\n]{{0,40}}$", re.I | re.M)
_CONCLUSION = re.compile(
    rf"^[ \t]*{_NUMBER}(?:(?:discussion|summary)\s*(?:and|&|,)\s*)?"
    r"(?:conclusions?|concluding remarks)\b[^\n]{0,60}$",
    re.I | re.M,
)
# What follows a conclusion
_BACK_MATTER = re.compile(
    rf"^[ \t]*{_NUMBER}(?:references|bibliography|acknowledge?ments?|appendi(?:x|ces)|"
    r"author contributions?|funding|declarations?|data availability|conflicts? of interest)\b"
    r"[^\n]{0,60}$",
    re.I | re.M,
)
# The section after the introduction: "2 Related work", "II. BACKGROUND", or a usual name
_NEXT_SECTION = re.compile(
    r"^[ \t]*(?:(?:2|II)\s*[.:)]?\s+[A-Z][^\n]{2,70}|"
    r"(?:related works?|background|preliminaries|problem (?:statement|formulation)|"
    r"literature review|methodology|methods?|materials and methods)[ \t]*)$",
    re.M | re.I,
)


def introduction_and_conclusion(text: str) -> tuple[str, str]:
    """The two sections of a paper's text; empty where they cannot be told."""
    if not text:
        return "", ""

    start = _INTRODUCTION.search(text)
    introduction = ""
    begin = start.end() if start else 0
    if start:
        following = _NEXT_SECTION.search(text, begin + 300)
        end = following.start() if following else len(text)
        introduction = text[begin : min(end, begin + INTRODUCTION_MAX_CHARS)].strip()

    # The last heading of that name: the first may be a line of the outline
    conclusion = ""
    headings = [m for m in _CONCLUSION.finditer(text, begin) if m.start() > len(text) * 0.3]
    if headings:
        head = headings[-1]
        after = _BACK_MATTER.search(text, head.end())
        end = after.start() if after else len(text)
        conclusion = text[head.end() : min(end, head.end() + CONCLUSION_MAX_CHARS)].strip()
    return introduction, conclusion


def _excerpt(text: str) -> str:
    """Introduction and conclusion, or the beginning and the end of the paper's own text."""
    introduction, conclusion = introduction_and_conclusion(text)
    if not introduction:
        introduction = text[:INTRODUCTION_MAX_CHARS].strip()
    if not conclusion:
        ends = [m.start() for m in _BACK_MATTER.finditer(text) if m.start() > len(text) * 0.4]
        end = ends[0] if ends else len(text)
        if end > INTRODUCTION_MAX_CHARS:
            conclusion = text[max(INTRODUCTION_MAX_CHARS, end - 4_000) : end].strip()
    return f"Introduction:\n{introduction}" + (
        f"\n\nConclusion:\n{conclusion}" if conclusion else ""
    )


def content_at(depth: str, source_content: dict[str, Any]) -> dict[str, Any]:
    """The paper as it is shown at a depth."""
    text = source_content.get("content_excerpt") or ""
    if depth == "abstract":
        text = ""
    elif depth == "introduction":
        text = _excerpt(text) if text else ""
    return {**source_content, "content_excerpt": text}


def depths_for(wanted: str, source_content: dict[str, Any]) -> list[str]:
    """The depths to go through, one after the other, for a paper.

    "adaptive" starts at the abstract and goes deeper only for what stays open; the other
    values name one depth. A paper without text stays at its abstract, and one without an
    abstract starts at its text.
    """
    has_text = bool((source_content.get("content_excerpt") or "").strip())
    has_abstract = bool((source_content.get("abstract") or "").strip())
    if not has_text:
        return ["abstract"]
    if wanted == "adaptive":
        return list(DEPTHS if has_abstract else DEPTHS[1:])
    if wanted == "abstract" and not has_abstract:
        return ["introduction"]
    return [wanted if wanted in DEPTHS else "full"]
