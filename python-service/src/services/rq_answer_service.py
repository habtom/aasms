"""Drafts of answers to the research questions, written from the numbers of the map.

A mapping study answers its questions with counts: how many papers are in which category.
The app counts; a model only puts the counts into words. For each question it gets the
tables of the facets that answer it, with quotes from papers to illustrate them. What it
writes is then checked: a number that is in none of the tables, or a paper that was not
named to it, is reported with the answer, for the person who edits it.
"""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Any

from src.core.llm_provider import LLMProvider
from src.core.prompts import build_answer_prompt
from src.services.llm_client import UnusableReply

logger = logging.getLogger(__name__)

# Tries for a reply that comes back empty, which is usually one that was cut off
ATTEMPTS = 3
# A paragraph, findings and limits, with room for the model's thinking
MAX_TOKENS = 8_000

ANSWER_SCHEMA = {"answer": "string", "findings": ["string"], "limits": ["string"]}

_PAPER = re.compile(r"\bP\d+\b")
# "RQ2", "GPT-4", "2D" and the like are names, not counts
_NUMBER = re.compile(r"(?<![\w.-])\d+(?:[.,]\d+)*(?:\s?%)?(?![\w-])")


def _text(value: Any) -> str:
    return " ".join(str(value or "").split())


def _texts(value: Any, most: int) -> list[str]:
    given = value if isinstance(value, list) else []
    return [text for item in given if (text := _text(item))][:most]


def _known_numbers(question: dict[str, Any], included: int) -> tuple[set[float], set[float]]:
    """The counts and the percentages a draft may name."""
    counts: set[float] = {included}
    shares: set[float] = {100}
    for table in question.get("tables") or []:
        counts |= {table["n"], table["without"], len(table["rows"])}
        for row in table["rows"]:
            counts.add(row["count"])
            shares |= {row["percentage"], round(row["percentage"]), int(row["percentage"])}
    for crossing in question.get("crossings") or []:
        counts |= {crossing["n"], crossing["empty"], crossing["pairs"]}
        counts |= {cell["count"] for cell in crossing["largest"]}
    for year in question.get("years") or []:
        counts |= {year["year"], year["count"]}
    return counts, shares


def unknown_numbers(text: str, question: dict[str, Any], included: int) -> list[str]:
    """Numbers in a draft that are in none of the tables it was written from."""
    counts, shares = _known_numbers(question, included)
    # The question itself may name numbers, as in "since 2020"
    asked = set(_NUMBER.findall(_PAPER.sub("", question["question"])))
    unknown: list[str] = []
    for found in _NUMBER.findall(_PAPER.sub("", text)):
        value = float(found.rstrip("% ").replace(",", ""))
        known = shares if found.endswith("%") else counts
        if value not in known and found not in asked and found not in unknown:
            unknown.append(found)
    return unknown


class RQAnswerService:
    """Drafts an answer to each research question."""

    def __init__(self, llm_provider: LLMProvider):
        self.llm_provider = llm_provider

    async def draft(self, question: dict[str, Any], included: int) -> dict[str, Any]:
        """The draft for one question, with what in it the tables do not bear out.

        question: its `question`, and the `tables`, `crossings` and `years` to answer it
        from (see build_answer_prompt). Raises when the model gives no usable reply.
        """
        prompt = build_answer_prompt(question, included)
        reply: dict[str, Any] = {}
        for attempt in range(1, ATTEMPTS + 1):
            try:
                reply = await self.llm_provider.generate_structured_output(
                    prompt=prompt, response_schema=ANSWER_SCHEMA, max_tokens=MAX_TOKENS
                )
            except UnusableReply as e:
                logger.warning("rq-answers: %s", e)
                reply = {}
            if _text(reply.get("answer")):
                break
            logger.warning(
                "rq-answers: no usable reply for %r (%d of %d)",
                question["question"][:60],
                attempt,
                ATTEMPTS,
            )
        answer = _text(reply.get("answer"))
        if not answer:
            raise RuntimeError("the model gave no usable reply")

        findings = _texts(reply.get("findings"), 6)
        limits = _texts(reply.get("limits"), 6)
        written = "\n".join([answer, *findings, *limits])
        cited = list(dict.fromkeys(_PAPER.findall(written)))
        named = {
            example["paper"]
            for table in question.get("tables") or []
            for row in table["rows"]
            for example in row.get("examples") or []
        }
        return {
            "answer": answer,
            "findings": findings,
            "limits": limits,
            "papers": [p for p in cited if p in named],
            "unknown_papers": [p for p in cited if p not in named],
            "unknown_numbers": unknown_numbers(written, question, included),
        }

    async def draft_all(
        self, questions: list[dict[str, Any]], included: int
    ) -> list[dict[str, Any]]:
        """A draft for every question, in order; one that failed says why instead."""
        drafts = await asyncio.gather(
            *(self.draft(q, included) for q in questions), return_exceptions=True
        )
        results = []
        for question, draft in zip(questions, drafts, strict=True):
            if isinstance(draft, BaseException):
                logger.error("rq-answers: %s failed: %s", question["id"], draft)
                draft = {"error": f"{draft}"[:500] or type(draft).__name__}
            results.append({"id": question["id"], **draft})
        return results
