"""Suggestions for coding the concepts found in the papers of a study.

The second step of keywording (Petersen et al. 2008): the concepts read from the papers are
grouped into the categories of the map. People do that; a model may suggest. It first sees
all concepts and names the categories that are missing, each with a definition. Then it
says for every concept which category it belongs to, by number, so that no concept is lost,
invented or placed twice.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from src.core.llm_provider import LLMProvider
from src.core.prompts import build_category_proposal_prompt, build_code_placing_prompt
from src.services.llm_client import UnusableReply

logger = logging.getLogger(__name__)

# Concepts placed in one call: a longer list is answered less carefully
CODES_PER_CALL = 60

CATEGORY_SCHEMA = {"categories": [{"name": "string", "definition": "string"}]}
PLACE_SCHEMA = {"places": [{"id": "string", "category": "string", "reason": "string"}]}


def _text(value: Any) -> str:
    return " ".join(str(value or "").split())


class CodingService:
    """Suggests categories for concepts, and the concepts' places in them."""

    def __init__(self, llm_provider: LLMProvider):
        self.llm_provider = llm_provider

    async def suggest(
        self,
        facet: dict[str, Any],
        research_questions: list[str],
        categories: list[dict[str, Any]],
        codes: list[dict[str, Any]],
        max_new: int = 10,
    ) -> dict[str, Any]:
        """Where the concepts could go.

        categories: the facet's own, with id, name and description; they stay as they are.
        codes: the concepts to place, with key, label, papers (how many have it) and quote.
        Returns the new categories proposed, and for each concept the category it fits
        best: `categoryId` of an existing one, or the name of a new one in `newCategory`.
        A concept the model did not place has neither.
        """
        known = [
            {
                "id": str(c["id"]),
                "name": _text(c.get("name")),
                "definition": _text(c.get("description")),
            }
            for c in categories
        ]
        new = await self._propose(facet, research_questions, known, codes, max_new)
        choices = [(f"K{i}", c) for i, c in enumerate([*known, *new], start=1)]
        chunks = [codes[i : i + CODES_PER_CALL] for i in range(0, len(codes), CODES_PER_CALL)]
        placed = await asyncio.gather(
            *(self._place(facet, research_questions, choices, chunk) for chunk in chunks)
        )
        suggestions = [s for chunk in placed for s in chunk]
        used = {s["newCategory"] for s in suggestions}
        return {
            "suggestions": suggestions,
            # A category nobody was put into is no help
            "newCategories": [
                {"name": c["name"], "description": c["definition"]}
                for c in new
                if c["name"] in used
            ],
        }

    async def _propose(
        self,
        facet: dict[str, Any],
        research_questions: list[str],
        known: list[dict[str, str]],
        codes: list[dict[str, Any]],
        max_new: int,
    ) -> list[dict[str, str]]:
        if max_new <= 0:
            return []
        prompt = build_category_proposal_prompt(facet, research_questions, known, codes, max_new)
        reply = await self.llm_provider.generate_structured_output(
            prompt=prompt, response_schema=CATEGORY_SCHEMA, max_tokens=8_000
        )
        taken = {c["name"].casefold() for c in known}
        new = []
        for given in reply.get("categories") or []:
            name = _text(given.get("name") if isinstance(given, dict) else "")[:200]
            if not name or name.casefold() in taken:
                continue
            taken.add(name.casefold())
            new.append({"name": name, "definition": _text(given.get("definition"))[:1000]})
        return new[:max_new]

    async def _place(
        self,
        facet: dict[str, Any],
        research_questions: list[str],
        choices: list[tuple[str, dict[str, str]]],
        codes: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        numbered = [(f"C{i}", code) for i, code in enumerate(codes, start=1)]
        answers: dict[str, dict[str, Any]] = {}
        if choices:
            prompt = build_code_placing_prompt(facet, research_questions, choices, numbered)
            try:
                reply = await self.llm_provider.generate_structured_output(
                    prompt=prompt,
                    response_schema=PLACE_SCHEMA,
                    max_tokens=min(16_000, 3_000 + 80 * len(codes)),
                )
                for given in reply.get("places") or []:
                    if isinstance(given, dict):
                        answers.setdefault(_text(given.get("id")).upper(), given)
            except UnusableReply as e:
                # These concepts stay without a suggestion; the others keep theirs
                logger.warning("coding: no usable places for %d concepts: %s", len(codes), e)
        by_number = dict(choices)
        suggestions = []
        for number, code in numbered:
            answer = answers.get(number, {})
            choice = by_number.get(_text(answer.get("category")).upper())
            suggestions.append(
                {
                    "key": code["key"],
                    "categoryId": choice.get("id") if choice else None,
                    "newCategory": choice["name"] if choice and "id" not in choice else None,
                    "reason": _text(answer.get("reason"))[:500] if choice else "",
                }
            )
        return suggestions
