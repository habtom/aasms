"""Suggested categories and places for the concepts of an open facet."""

import json

import pytest
from fastapi.testclient import TestClient

from src.core.fake_provider import FakeProvider
from src.main import app
from src.services.coding_service import CODES_PER_CALL, CodingService
from src.services.llm_client import UnusableReply

FACET = {"name": "Topic", "description": "What is it about?"}


def code(label, **more):
    return {"key": label.lower(), "label": label, "papers": 2, "quote": None, **more}


class Scripted(FakeProvider):
    """Answers with the replies given, in order, and keeps the prompts."""

    def __init__(self, *replies):
        super().__init__()
        self.replies = list(replies)
        self.prompts = []

    async def generate_structured_output(self, prompt, **kwargs):
        self.prompts.append(prompt)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply


@pytest.mark.asyncio
async def test_concepts_go_into_existing_and_new_categories_by_number():
    provider = Scripted(
        {
            "categories": [
                {"name": "Symbolic planning", "definition": "Search over symbols."},
                {"name": "verification", "definition": "Exists already."},
                {"name": "", "definition": "Nameless"},
                {"name": "Unused", "definition": "Nobody goes here."},
            ]
        },
        {
            "places": [
                {"id": "C1", "category": "K2", "reason": "It searches."},
                {"id": "c2", "category": "k1", "reason": "It checks."},
                {"id": "C3", "category": "none", "reason": "Off topic"},
                {"id": "C9", "category": "K1", "reason": "No such concept"},
            ]
        },
    )
    result = await CodingService(provider).suggest(
        FACET,
        ["Which planners?"],
        [{"id": "v", "name": "Verification", "description": "Checks a plan."}],
        [code("PDDL", quote="we use PDDL"), code("Model checking"), code("Robots"), code("Lost")],
    )
    assert [(s["key"], s["categoryId"], s["newCategory"]) for s in result["suggestions"]] == [
        ("pddl", None, "Symbolic planning"),
        ("model checking", "v", None),
        ("robots", None, None),
        ("lost", None, None),
    ]
    # An existing name is not proposed again, and an unused category is left out
    assert result["newCategories"] == [
        {"name": "Symbolic planning", "description": "Search over symbols."}
    ]
    propose, place = provider.prompts
    assert "- Verification: Checks a plan." in propose
    assert "- PDDL (2)" in propose
    assert "Which planners?" in propose
    assert 'C1. PDDL (in a paper: "we use PDDL")' in place
    assert "K1. Verification: Checks a plan." in place
    assert "exactly 4 places" in place


@pytest.mark.asyncio
async def test_long_lists_are_placed_in_parts_and_one_bad_part_costs_only_itself():
    codes = [code(f"Concept {i}") for i in range(CODES_PER_CALL + 1)]
    provider = Scripted(
        {"categories": []},
        UnusableReply("cut off"),
        {"places": [{"id": "C1", "category": "K1", "reason": ""}]},
    )
    result = await CodingService(provider).suggest(
        FACET, [], [{"id": "a", "name": "A"}], codes, max_new=3
    )
    assert len(result["suggestions"]) == len(codes)
    assert [s["key"] for s in result["suggestions"] if s["categoryId"]] == [
        f"concept {CODES_PER_CALL}"
    ]


@pytest.mark.asyncio
async def test_without_categories_nothing_is_placed():
    provider = Scripted({"categories": []})
    result = await CodingService(provider).suggest(FACET, [], [], [code("PDDL")])
    assert result["suggestions"] == [
        {"key": "pddl", "categoryId": None, "newCategory": None, "reason": ""}
    ]
    # And no new ones are asked for when none are wanted
    assert await CodingService(Scripted()).suggest(FACET, [], [], [code("X")], max_new=0)


def test_the_endpoint_answers_with_the_model_and_its_usage(monkeypatch):
    monkeypatch.setattr("src.api.routers.coding.get_llm_provider", lambda: FakeProvider())
    client = TestClient(app)
    response = client.post(
        "/api/coding/suggest",
        json={"facet": FACET, "codes": [code("Plan"), code("Behaviour trees")]},
    )
    body = json.loads(response.text)
    assert response.status_code == 200
    assert {c["name"] for c in body["newCategories"]} <= {"Short words", "Long words"}
    assert len(body["suggestions"]) == 2
    assert body["usage"][0]["calls"] == 2
    assert client.post("/api/coding/suggest", json={"facet": FACET, "codes": []}).status_code == 422


def test_the_varied_fakes_also_place_concepts():
    from src.core.fake_provider import VariedFakeProvider

    places = VariedFakeProvider("a").code_places("K1. One\nK2. Two\n\nC1. short\nC2. much longer\n")
    assert [p["id"] for p in places] == ["C1", "C2"]
    assert {p["category"] for p in places} <= {"K1", "K2", "none"}
