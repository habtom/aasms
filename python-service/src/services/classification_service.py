"""Where a paper stands on the facets of the classification scheme.

One call per model asks for all facets of a paper at once. Each answer quotes the words it
rests on, and the quote is looked up in the text the model was given. Reading starts at the
abstract and goes on to the introduction and conclusion, and then to the full text, only
for the facets that stay open (see reading_depth.py). With several models, more than half of
the valid answers decide. Whatever stays open, fails, or rests on words that are not in the
paper is marked for a person.
"""

from __future__ import annotations

import logging
from collections import Counter
from statistics import mean
from typing import Any

from src.core.concurrency import together
from src.core.llm_provider import LLMProvider
from src.core.prompts import build_classification_prompt
from src.services import research_type
from src.services.classification_answers import (
    ASSIGNED,
    CLASSIFICATION_SCHEMA,
    FAILED,
    NONE_FITS,
    NOT_APPLICABLE,
    UNCLEAR,
    FacetAnswer,
    read_facet_answer,
    replies_by_id,
)
from src.services.provider_trouble import ProviderTrouble
from src.services.reading_depth import content_at, depths_for

logger = logging.getLogger(__name__)

# Questions in one call: with more of them, answers get shallow and replies long
MAX_QUESTIONS_PER_CALL = 12
# An answer less sure than this goes to a person
LOW_CONFIDENCE = 0.5

_BASIS = {"abstract": "ABSTRACT", "introduction": "INTRODUCTION", "full": "FULL_TEXT"}


def reply_tokens(questions: int) -> int:
    """Room for the reply to one call; reasoning models spend part of it on thinking."""
    return min(16_000, 3_000 + 450 * questions)


def normalize_facets(schema: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The facets as the app sends them, checked and in one form.

    kind: "categories", "keywords", or "research type" (six conditions and a rule).
    Raises ValueError for a facet that nothing can be answered on.
    """
    if not isinstance(schema, list):
        raise ValueError("The classification schema must be a list of facets")
    facets = []
    for facet in schema:
        name = str(facet.get("name") or "").strip()
        if not name:
            raise ValueError("A facet has no name")
        kind = "keywords" if str(facet.get("type", "closed")).lower() == "open" else "categories"
        categories = [
            {
                "id": str(c.get("id") or c.get("name")),
                "name": str(c.get("name") or "").strip(),
                "description": str(c.get("description") or "").strip(),
                "standardKey": c.get("standardKey"),
            }
            for c in facet.get("categories") or []
            if isinstance(c, dict) and str(c.get("name") or "").strip()
        ]
        if kind == "categories" and not categories:
            raise ValueError(f"The facet '{name}' has no categories to choose from")
        if facet.get("standardKey") == research_type.STANDARD_KEY and kind == "categories":
            kind = "research type"
        facets.append(
            {
                "id": str(facet.get("id") or name),
                "name": name,
                "description": str(facet.get("description") or "").strip(),
                "kind": kind,
                "multiple": bool(facet.get("multiple")),
                "required": bool(facet.get("required")),
                "categories": categories,
            }
        )
    return facets


def questions_of(facets: list[dict[str, Any]]) -> list[tuple[str, dict[str, Any]]]:
    """The questions the facets make: F1, F2, ... and Q1 to Q6 for the research type."""
    questions: list[tuple[str, dict[str, Any]]] = []
    asked = 0
    for number, facet in enumerate(facets, start=1):
        if facet["kind"] != "research type":
            questions.append((f"F{number}", {**facet, "facet": facet["id"]}))
            continue
        for condition in research_type.CONDITIONS:
            asked += 1
            question = {
                "kind": "condition",
                "facet": facet["id"],
                "key": condition.key,
                "question": condition.question,
            }
            questions.append((f"Q{asked}", question))
    return questions


def _majority(answers: list[FacetAnswer], value: Any) -> bool:
    """Whether more than half of the valid answers share a property."""
    valid = [a for a in answers if a.answer != FAILED]
    return bool(valid) and sum(1 for a in valid if value(a)) * 2 > len(valid)


def _best(answers: list[FacetAnswer]) -> FacetAnswer:
    """The answer to show for several that agree: with words from the paper, and sure."""
    return max(answers, key=lambda a: (a.quote_found is True, a.confidence))


class ClassificationService:
    """Classifies papers with one model, or with several that vote."""

    def __init__(self, providers: LLMProvider | list[LLMProvider]):
        self.providers = providers if isinstance(providers, list) else [providers]

    # ---- Asking -------------------------------------------------------------------------

    async def _call(
        self,
        provider: LLMProvider,
        questions: list[tuple[str, dict[str, Any]]],
        content: dict[str, Any],
        research_questions: list[str],
    ) -> dict[str, FacetAnswer]:
        """One call; questions the reply leaves out are missing from the result. A provider
        that does not answer at all raises ProviderTrouble."""
        try:
            result = await provider.generate_structured_output(
                prompt=build_classification_prompt(content, questions, research_questions),
                response_schema=CLASSIFICATION_SCHEMA,
                max_tokens=reply_tokens(len(questions)),
            )
        except ProviderTrouble:
            raise
        except Exception as e:
            logger.warning(f"classification: {getattr(provider, 'model', provider)} failed: {e}")
            error = f"{type(e).__name__}: {e}"[:300]
            return {i: FacetAnswer.failure(error) for i, _ in questions}
        replies = replies_by_id(result, [i for i, _ in questions])
        return {
            i: read_facet_answer(replies[i], i, question, content)
            for i, question in questions
            if i in replies
        }

    async def _ask(
        self,
        provider: LLMProvider,
        questions: list[tuple[str, dict[str, Any]]],
        content: dict[str, Any],
        research_questions: list[str],
    ) -> dict[str, FacetAnswer]:
        """All questions to one model. What a reply leaves out or garbles is asked once more."""
        groups = [
            questions[i : i + MAX_QUESTIONS_PER_CALL]
            for i in range(0, len(questions), MAX_QUESTIONS_PER_CALL)
        ]
        parts = await together(
            *(self._call(provider, group, content, research_questions) for group in groups)
        )
        answers = {i: answer for part in parts for i, answer in part.items()}
        # A model that cannot be reached has been retried already (llm_client)
        again = [(i, q) for i, q in questions if i not in answers or answers[i].malformed]
        if again:
            second = await self._call(provider, again, content, research_questions)
            for i, _ in again:
                answers[i] = second.get(i) or answers.get(
                    i, FacetAnswer.failure("the reply left this facet out")
                )
        return answers

    # ---- Combining ----------------------------------------------------------------------

    def _combine(self, question: dict[str, Any], answers: list[FacetAnswer]) -> dict[str, Any]:
        """One result from the models' answers to a facet with categories or keywords."""
        valid = [a for a in answers if a.answer != FAILED]
        if not valid:
            error = answers[0].error if answers else "no model answered"
            return {"answer": FAILED, "reasoning": error or "", "review": "failed"}

        if question["kind"] == "keywords":
            return self._combine_keywords(answers, valid)

        chosen = [
            c["id"]
            for c in question["categories"]
            if _majority(answers, lambda a, c=c: c["id"] in a.categories)
        ]
        agreeing = [a for a in valid if set(a.categories) & set(chosen)]
        answer = ASSIGNED if chosen else None
        for word in (NONE_FITS, NOT_APPLICABLE, UNCLEAR):
            if answer is None and _majority(answers, lambda a, w=word: a.answer == w):
                answer = word
                agreeing = [a for a in valid if a.answer == word]
        review = None
        if answer is None:
            answer, agreeing, review = UNCLEAR, valid, "models_disagree"
        elif len(valid) * 2 <= len(answers):
            review = "failed"  # too few models answered to rely on them

        best = _best(agreeing)
        return {
            "answer": answer,
            "categories": chosen,
            "quote": best.quote,
            "quote_found": best.quote_found,
            "reasoning": best.reasoning,
            "suggestion": next((a.suggestion for a in agreeing if a.suggestion), ""),
            "confidence": mean(a.confidence for a in agreeing),
            "review": review,
        }

    def _combine_keywords(
        self, answers: list[FacetAnswer], valid: list[FacetAnswer]
    ) -> dict[str, Any]:
        """Every concept any model named, with the models that named it."""
        merged: dict[str, dict[str, Any]] = {}
        for model, answer in zip(self._models(), answers, strict=True):
            for k in answer.keywords:
                entry = merged.setdefault(
                    k.keyword.casefold(),
                    {
                        "keyword": k.keyword,
                        "quote": k.quote,
                        "quoteFound": k.quote_found,
                        "models": [],
                    },
                )
                entry["models"].append(model)
                if entry["quoteFound"] is not True and k.quote_found:
                    entry.update(quote=k.quote, quoteFound=True)
        naming = [a for a in valid if a.keywords]
        if not naming:
            words = Counter(a.answer for a in valid).most_common()
            answer = words[0][0] if len(words) == 1 or words[0][1] > words[1][1] else UNCLEAR
            naming = [a for a in valid if a.answer == answer] or valid
        else:
            answer = ASSIGNED
        best = _best(naming)
        return {
            "answer": answer,
            "keywords": sorted(merged.values(), key=lambda k: -len(k["models"])),
            "quote": best.quote,
            "quote_found": best.quote_found,
            "reasoning": best.reasoning,
            "confidence": mean(a.confidence for a in naming),
            "review": "models_disagree" if 0 < len(naming) * 2 <= len(valid) else None,
        }

    def _combine_condition(self, answers: list[FacetAnswer]) -> dict[str, Any]:
        """yes, no or open for one condition, by more than half of the valid answers."""
        valid = [a for a in answers if a.answer != FAILED]
        for word in ("yes", "no"):
            if _majority(answers, lambda a, w=word: a.answer == w):
                best = _best([a for a in valid if a.answer == word])
                return {"value": word == "yes", "best": best, "failed": False}
        best = _best(valid) if valid else FacetAnswer.failure("no model answered")
        return {"value": None, "best": best, "failed": not valid}

    def _research_type(
        self,
        facet: dict[str, Any],
        questions: list[tuple[str, dict[str, Any]]],
        answers: dict[str, list[FacetAnswer]],
    ) -> dict[str, Any]:
        """The type by the decision table, with the six conditions behind it."""
        combined = {q["key"]: self._combine_condition(answers[i]) for i, q in questions}
        kind, possible = research_type.research_type({k: c["value"] for k, c in combined.items()})
        conditions = [
            {
                "key": q["key"],
                "question": q["question"],
                "answer": {True: "yes", False: "no", None: "unclear"}[combined[q["key"]]["value"]],
                "quote": combined[q["key"]]["best"].quote,
                "quoteFound": combined[q["key"]]["best"].quote_found,
                "reasoning": combined[q["key"]]["best"].reasoning,
                "models": [
                    {"model": m, "answer": a.answer}
                    for m, a in zip(self._models(), answers[i], strict=True)
                ],
            }
            for i, q in questions
        ]
        names = {c["standardKey"]: c for c in facet["categories"] if c.get("standardKey")}
        result: dict[str, Any] = {"conditions": conditions, "categories": [], "review": None}
        if all(c["failed"] for c in combined.values()):
            first = next(iter(combined.values()))["best"]
            return {**result, "answer": FAILED, "reasoning": first.error, "review": "failed"}
        if kind and kind in names:
            rule = research_type.RULES[kind]
            # The words that show what the paper did, not those for what it did not do
            shown = [combined[k]["best"] for k, wanted in rule.items() if wanted]
            best = _best(shown)
            return {
                **result,
                "answer": ASSIGNED,
                "categories": [names[kind]["id"]],
                "quote": best.quote,
                "quote_found": best.quote_found,
                "reasoning": best.reasoning,
                "confidence": mean(combined[k]["best"].confidence for k in rule),
            }
        if possible and not kind:
            types = " or ".join(names[p]["name"] if p in names else p for p in possible)
            return {
                **result,
                "answer": UNCLEAR,
                "reasoning": f"Still possible: {types}. The conditions that are unclear decide.",
            }
        return {
            **result,
            "answer": NONE_FITS,
            "reasoning": "No rule of the decision table covers this combination of conditions."
            if not kind
            else f"The rules give '{kind}', which the facet has no category for.",
            "suggestion": kind or "",
        }

    # ---- The whole paper ----------------------------------------------------------------

    def _models(self) -> list[str]:
        return [
            getattr(p, "vote_name", None) or getattr(p, "model", None) or type(p).__name__
            for p in self.providers
        ]

    async def classify_paper(
        self,
        source_content: dict[str, Any],
        schema: list[dict[str, Any]],
        research_questions: list[str] | None = None,
        depth: str = "adaptive",
    ) -> list[dict[str, Any]]:
        """One result per facet, in the order of the schema."""
        facets = normalize_facets(schema)
        questions = questions_of(facets)
        if not questions:
            return []
        rq = research_questions or []
        # The latest answer of each model to each question, and the depth it was given at
        answers: dict[str, list[FacetAnswer]] = {}
        basis: dict[str, str] = {}
        results: dict[str, dict[str, Any]] = {}

        open_questions = questions
        for level in depths_for(depth, source_content):
            content = content_at(level, source_content)
            replies = await together(
                *(self._ask(p, open_questions, content, rq) for p in self.providers)
            )
            for i, question in open_questions:
                fresh = [reply[i] for reply in replies]
                earlier = answers.get(i)
                # A model that fails on more text keeps what it said on less
                answers[i] = [
                    old if new.answer == FAILED and old is not None else new
                    for new, old in zip(fresh, earlier or [None] * len(fresh), strict=True)
                ]
                basis[question["facet"]] = level
            for facet in facets:
                own = [(i, q) for i, q in questions if q["facet"] == facet["id"]]
                results[facet["id"]] = (
                    self._research_type(facet, own, answers)
                    if facet["kind"] == "research type"
                    else self._combine(own[0][1], answers[own[0][0]])
                )
            still_open = {i for i, r in results.items() if r["answer"] in (UNCLEAR, FAILED)}
            open_questions = [
                (i, q)
                for i, q in questions
                if q["facet"] in still_open
                and (
                    q["kind"] != "condition" or self._combine_condition(answers[i])["value"] is None
                )
            ]
            if not open_questions:
                break

        return [
            self._result(facet, results[facet["id"]], questions, answers, basis[facet["id"]])
            for facet in facets
        ]

    def _result(
        self,
        facet: dict[str, Any],
        result: dict[str, Any],
        questions: list[tuple[str, dict[str, Any]]],
        answers: dict[str, list[FacetAnswer]],
        level: str,
    ) -> dict[str, Any]:
        """A facet's result in the form the app stores."""
        review = result.get("review") or self._review(facet, result)
        details = []
        if facet["kind"] != "research type":
            own = next(i for i, q in questions if q["facet"] == facet["id"])
            details = [
                {
                    "model": model,
                    "outcome": _code(a.answer),
                    "categoryIds": a.categories,
                    "keywords": [k.keyword for k in a.keywords],
                    "quote": a.quote,
                    "quoteFound": a.quote_found,
                    "reasoning": a.reasoning,
                    "suggestion": a.suggestion,
                    "confidence": a.confidence,
                    "error": a.error,
                }
                for model, a in zip(self._models(), answers[own], strict=True)
            ]
        return {
            "facetId": facet["id"],
            "facetName": facet["name"],
            "outcome": _code(result["answer"]),
            "categoryIds": result.get("categories") or [],
            "keywords": result.get("keywords") or [],
            "quote": result.get("quote") or "",
            "quoteFound": result.get("quote_found"),
            "reasoning": result.get("reasoning") or "",
            "suggestion": result.get("suggestion") or "",
            "confidence": round(float(result.get("confidence") or 0.0), 3),
            "basis": _BASIS[level],
            "review": review,
            "models": self._models(),
            "answers": details,
            "conditions": result.get("conditions") or [],
        }

    @staticmethod
    def _review(facet: dict[str, Any], result: dict[str, Any]) -> str | None:
        """Why a person should look at this result; None when nothing speaks against it."""
        answer = result["answer"]
        if answer == FAILED:
            return "failed"
        if answer == UNCLEAR:
            return "unclear"
        if answer == NONE_FITS:
            return "none_fits"
        if answer == NOT_APPLICABLE:
            return "required" if facet["required"] else None
        if result.get("quote_found") is False or any(
            k["quoteFound"] is False for k in result.get("keywords") or []
        ):
            return "quote_not_found"
        if result.get("quote_found") is None:
            return "no_quote"
        if (result.get("confidence") or 0) < LOW_CONFIDENCE:
            return "low_confidence"
        return None


def _code(answer: str) -> str:
    return answer.upper().replace(" ", "_")
