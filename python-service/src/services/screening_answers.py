"""One model's answer to one screening question: its format, how it is read and checked.

A model answers "yes", "no" or "unclear", as a person does on a screening sheet, and
copies the words of the paper its answer rests on. The quote is looked up in the text the
model was given: a quote that is not there shows that the answer may rest on something the
paper does not say.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Any

ANSWERS = ("yes", "no", "unclear")

# The evidence comes first, then the answer: models write the fields in this order (see
# _to_gemini_schema). The explanation follows the answer. The models think before they write,
# and the newer Claude models decline to write their reasoning down before an answer
# ("reasoning_extraction"), but explain an answer they gave.
ANSWER_SCHEMA: dict[str, Any] = {
    "quote": "string",
    "answer": {"type": "string", "enum": list(ANSWERS)},
    "explanation": "string",
    "confidence": "number",
}

# The same for all criteria at once, matched by id
ALL_ANSWERS_SCHEMA: dict[str, Any] = {"evaluations": [{"id": "string", **ANSWER_SCHEMA}]}

# Fields of a paper a quote may come from
_QUOTABLE = (
    "title",
    "abstract",
    "keywords",
    "venue",
    "publication_date",
    "content_excerpt",
    "content",
)
# A text longer than this many words is only searched for the exact words of a quote
_NEAR_MATCH_MAX_WORDS = 3000


@dataclass
class Answer:
    """What a model answered, or why its reply cannot be used."""

    # True: yes; False: no; None: unclear, or no usable answer (then error says why)
    decision: bool | None
    confidence: float = 0.0
    reasoning: str = ""
    quote: str = ""
    # Whether the quote is in the paper's text; None without a quote
    quote_found: bool | None = None
    error: str | None = None


def answer_word(decision: bool | None) -> str:
    """The word for a stored decision: yes, no or unclear."""
    if decision is None:
        return "unclear"
    return "yes" if decision else "no"


def _words(text: Any) -> list[str]:
    """The words of a text, without case, accents, punctuation and typographic variants."""
    normal = unicodedata.normalize("NFKD", str(text or "")).casefold().replace("\u00ad", "")
    return re.findall(r"[^\W_]+", "".join(c for c in normal if not unicodedata.combining(c)))


def _contains(part: list[str], text: list[str]) -> bool:
    joined = f" {' '.join(text)} "
    if f" {' '.join(part)} " in joined:
        return True
    # A word more or less, or a corrected typing error, is still the paper's sentence
    if len(part) < 6 or len(text) > _NEAR_MATCH_MAX_WORDS:
        return False
    matcher = SequenceMatcher(None, part, text, autojunk=False)
    longest = matcher.find_longest_match(0, len(part), 0, len(text))
    if longest.size < 3:
        return False
    start = max(0, longest.b - longest.a - 2)
    window = text[start : start + len(part) + 4]
    same = sum(
        m.size for m in SequenceMatcher(None, part, window, autojunk=False).get_matching_blocks()
    )
    return same / len(part) >= 0.85


def quote_found(quote: str, source_content: dict[str, Any]) -> bool | None:
    """Whether the quote stands in the paper's text; None without a quote.

    Case, punctuation and typographic variants do not matter. A quote with an ellipsis is
    found when each of its parts is.
    """
    parts = [_words(part) for part in re.split(r"\.{3,}|\u2026|\[\s*\]", quote or "")]
    parts = [part for part in parts if part]
    if not parts:
        return None
    texts = [_words(source_content.get(field)) for field in _QUOTABLE]
    return all(any(_contains(part, text) for text in texts if text) for part in parts)


def read_answer(reply: Any, source_content: dict[str, Any] | None = None) -> Answer:
    """Read one answer. A reply that is not one is a failed vote, never a silent "no"."""
    if not isinstance(reply, dict):
        return Answer(None, error=f"malformed answer: {str(reply)[:200]}")
    word = str(reply.get("answer") or "").strip().strip(".\"'").lower()
    if word not in ANSWERS:
        return Answer(
            None, error=f"malformed answer, no 'answer' of yes, no or unclear: {str(reply)[:200]}"
        )
    try:
        confidence = float(reply.get("confidence", 0.5))
    except (TypeError, ValueError):
        return Answer(None, error=f"malformed answer, no numeric 'confidence': {str(reply)[:200]}")
    if confidence > 1:  # some models answer in percent
        confidence = confidence / 100
    quote = str(reply.get("quote") or "").strip().strip('"\u201c\u201d').strip()
    return Answer(
        decision={"yes": True, "no": False, "unclear": None}[word],
        confidence=min(1.0, max(0.0, confidence)),
        reasoning=str(reply.get("explanation") or "").strip(),
        quote=quote,
        quote_found=quote_found(quote, source_content) if source_content is not None else None,
    )
