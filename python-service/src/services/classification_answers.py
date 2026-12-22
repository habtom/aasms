"""One model's answers to the questions of a classification: their form, reading and checks.

As in the screening (screening_answers.py), every answer rests on words copied from the
paper, which are looked up in its text. An answer that cannot be read is a failed answer,
never a silent "not applicable".
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from src.services.screening_answers import quote_found

ASSIGNED = "assigned"
NONE_FITS = "none fits"
NOT_APPLICABLE = "not applicable"
UNCLEAR = "unclear"
FAILED = "failed"

FACET_ANSWERS = (ASSIGNED, NONE_FITS, NOT_APPLICABLE, UNCLEAR)
CONDITION_ANSWERS = ("yes", "no", UNCLEAR)

# Evidence first, then the reasoning, then the answer: see ANSWER_SCHEMA of the screening
CLASSIFICATION_SCHEMA: dict[str, Any] = {
    "answers": [
        {
            "id": "string",
            "quote": "string",
            "reasoning": "string",
            "answer": {
                "type": "string",
                "enum": [*FACET_ANSWERS, "yes", "no"],
            },
            "categories": ["string"],
            "keywords": [{"keyword": "string", "quote": "string"}],
            "suggestion": "string",
            "confidence": "number",
        }
    ]
}

MAX_KEYWORDS = 12


@dataclass
class Keyword:
    keyword: str
    quote: str = ""
    quote_found: bool | None = None


@dataclass
class FacetAnswer:
    """What one model said on one facet or condition."""

    answer: str
    # Ids of the study's categories, in the order of the facet
    categories: list[str] = field(default_factory=list)
    keywords: list[Keyword] = field(default_factory=list)
    quote: str = ""
    quote_found: bool | None = None
    reasoning: str = ""
    suggestion: str = ""
    confidence: float = 0.0
    error: str | None = None
    # The model answered, but not in the form asked for: asking once more may help
    malformed: bool = False

    @classmethod
    def failure(cls, error: str, malformed: bool = False) -> FacetAnswer:
        return cls(FAILED, error=error, malformed=malformed)


def _plain(text: Any) -> str:
    return " ".join(str(text or "").split())


def _confidence(value: Any) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0.5
    return min(1.0, max(0.0, number / 100 if number > 1 else number))


def _category_ids(names: Any, question_id: str, facet: dict[str, Any]) -> tuple[list[str], list]:
    """The study's categories a model named by id ("F2.1") or by name, and what was neither."""
    by_word: dict[str, str] = {}
    for number, category in enumerate(facet["categories"], start=1):
        for word in (f"{question_id}.{number}", category["name"]):
            by_word.setdefault(_plain(word).casefold(), category["id"])
    found, unknown = [], []
    for name in names if isinstance(names, list) else [names]:
        text = _plain(name)
        if not text:
            continue
        # Also "F2.1 Knowledge graphs"
        match = by_word.get(text.casefold()) or by_word.get(text.split(" ")[0].casefold())
        (found if match else unknown).append(match or text)
    order = [category["id"] for category in facet["categories"]]
    return sorted(set(found), key=order.index), unknown


def _keywords(value: Any, source_content: dict[str, Any]) -> list[Keyword]:
    keywords: list[Keyword] = []
    seen: set[str] = set()
    for item in value if isinstance(value, list) else []:
        word = _plain(item.get("keyword") if isinstance(item, dict) else item).strip(" .,;\"'")
        if not word or word.casefold() in seen or len(word) > 120:
            continue
        seen.add(word.casefold())
        quote = _plain(item.get("quote")) if isinstance(item, dict) else ""
        quote = quote.strip('"\u201c\u201d')
        keywords.append(Keyword(word, quote, quote_found(quote, source_content)))
    return keywords[:MAX_KEYWORDS]


def read_facet_answer(
    reply: Any, question_id: str, question: dict[str, Any], source_content: dict[str, Any]
) -> FacetAnswer:
    """Read the answer to one question."""
    if not isinstance(reply, dict):
        return FacetAnswer.failure(f"malformed answer: {str(reply)[:200]}", malformed=True)
    word = _plain(reply.get("answer")).strip(".\"'").lower().replace("_", " ")
    allowed = CONDITION_ANSWERS if question["kind"] == "condition" else FACET_ANSWERS
    if word not in allowed:
        return FacetAnswer.failure(
            f"malformed answer '{word[:60]}', expected {', '.join(allowed)}", malformed=True
        )

    quote = _plain(reply.get("quote")).strip('"\u201c\u201d')
    answer = FacetAnswer(
        answer=word,
        quote=quote,
        quote_found=quote_found(quote, source_content),
        reasoning=_plain(reply.get("reasoning")),
        confidence=_confidence(reply.get("confidence", 0.5)),
    )
    if question["kind"] == "condition":
        return answer

    if question["kind"] == "keywords":
        answer.keywords = _keywords(reply.get("keywords"), source_content)
        if word == ASSIGNED and not answer.keywords:
            return FacetAnswer.failure("'assigned', but without keywords", malformed=True)
        if word == NONE_FITS:  # there are no categories to miss
            answer.answer = ASSIGNED if answer.keywords else NOT_APPLICABLE
        if answer.keywords:
            answer.answer = ASSIGNED
            if not answer.quote:
                first = next((k for k in answer.keywords if k.quote_found), answer.keywords[0])
                answer.quote, answer.quote_found = first.quote, first.quote_found
        return answer

    categories, unknown = _category_ids(reply.get("categories") or [], question_id, question)
    answer.suggestion = _plain(reply.get("suggestion"))[:120]
    if word == ASSIGNED:
        if not categories:
            named = ", ".join(str(u) for u in unknown) or "none"
            return FacetAnswer.failure(
                f"'assigned', but to no category of the facet ({named[:120]})", malformed=True
            )
        if len(categories) > 1 and not question.get("multiple"):
            # One category is asked for: naming several leaves the choice open
            names = [c["name"] for c in question["categories"] if c["id"] in categories]
            answer.answer = UNCLEAR
            answer.reasoning = f"Several fit: {', '.join(names)}. {answer.reasoning}".strip()
            return answer
        answer.categories = categories
        answer.suggestion = ""
    return answer


def replies_by_id(result: Any, ids: list[str]) -> dict[str, dict]:
    """The replies to the questions asked, by their id; the first counts when one repeats."""
    replies: dict[str, dict] = {}
    answers = result.get("answers") if isinstance(result, dict) else None
    known = {i.casefold(): i for i in ids}
    for reply in answers if isinstance(answers, list) else []:
        if not isinstance(reply, dict):
            continue
        key = known.get(_plain(reply.get("id")).rstrip(".").casefold())
        if key and key not in replies:
            replies[key] = reply
    return replies
