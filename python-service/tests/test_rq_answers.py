"""Tests for the drafts of answers to the research questions."""

import json

import pytest
from fastapi.testclient import TestClient

from src.core.fake_provider import FakeProvider
from src.core.prompts import build_answer_prompt
from src.main import app
from src.services.llm_client import UnusableReply
from src.services.rq_answer_service import ATTEMPTS, RQAnswerService, unknown_numbers

QUESTION = {
    "id": "rq1",
    "question": "Which topics has research since 2020 covered?",
    "tables": [
        {
            "name": "Topic",
            "description": "What the paper is about",
            "n": 48,
            "without": 2,
            "several": True,
            "rows": [
                {
                    "name": "Planning",
                    "count": 21,
                    "percentage": 43.8,
                    "examples": [{"paper": "P12", "quote": "we plan long tasks"}],
                },
                {"name": "Memory", "count": 0, "percentage": 0.0},
            ],
        }
    ],
    "crossings": [
        {
            "rows": "Topic",
            "columns": "Research type",
            "n": 45,
            "pairs": 12,
            "empty": 5,
            "largest": [{"row": "Planning", "column": "Validation research", "count": 17}],
        }
    ],
    "years": [{"year": 2024, "count": 19}],
}
GOOD = {
    "answer": "Planning comes up in 21 papers (44%) [P12].",
    "findings": ["17 papers validate a planner."],
    "limits": ["2 papers have no topic."],
}


class Replies(FakeProvider):
    """Gives the replies in turn; one that is an exception is raised."""

    def __init__(self, *replies):
        super().__init__()
        self.replies = list(replies)
        self.asked = []

    async def generate_structured_output(self, prompt, **kwargs):
        self.asked.append(prompt)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply


def test_prompt_gives_the_counts_and_the_quotes_and_forbids_others():
    prompt = build_answer_prompt(QUESTION, 50)
    assert "The\nstudy includes 50 papers" in prompt
    assert "n = 48 papers with a value; 2 have none. A paper can be in more than one" in prompt
    assert "- Planning: 21 papers (43.8%)" in prompt
    assert 'P12: "we plan long tasks"' in prompt
    assert "Planning with Validation research: 17" in prompt
    assert "5 of 12 pairs of categories have no paper" in prompt
    assert "2024: 19" in prompt
    assert "Use only the numbers given" in prompt
    # Without a facet the model is told so, not left to invent one
    assert "No facet has been classified" in build_answer_prompt(
        {"id": "x", "question": "Why?"}, 50
    )


def test_numbers_that_no_table_has_are_found():
    def unknown(text):
        return unknown_numbers(text, QUESTION, 50)

    assert unknown("21 of 48 papers (43.8%, about 44%) in 2024; 50 in all [P12]") == []
    # A sum the model worked out itself, a share given as a count, an invented percentage
    assert unknown("Together 38 papers") == ["38"]
    assert unknown("44 papers") == ["44"]
    assert unknown("37% of them, and 37% again") == ["37%"]
    # Names with digits are no counts, and the question's own numbers are known
    assert unknown("GPT-4 and RQ1 since 2020, in 3D") == []


@pytest.mark.asyncio
async def test_a_draft_says_what_the_tables_do_not_bear_out():
    reply = {**GOOD, "findings": ["As many as 99 papers do so [P77].", "  ", 5]}
    draft = await RQAnswerService(Replies(reply)).draft(QUESTION, 50)
    assert draft["answer"] == GOOD["answer"]
    assert draft["findings"] == ["As many as 99 papers do so [P77].", "5"]
    assert draft["papers"] == ["P12"]
    assert draft["unknown_papers"] == ["P77"]
    assert draft["unknown_numbers"] == ["99"]


@pytest.mark.asyncio
async def test_an_empty_or_broken_reply_is_asked_for_again():
    provider = Replies({}, UnusableReply("cut off"), GOOD)
    draft = await RQAnswerService(provider).draft(QUESTION, 50)
    assert draft["answer"] == GOOD["answer"]
    assert len(provider.asked) == ATTEMPTS


@pytest.mark.asyncio
async def test_a_question_without_a_reply_fails_alone():
    other = {"id": "rq2", "question": "Which methods?"}

    class ByQuestion(FakeProvider):
        async def generate_structured_output(self, prompt, **kwargs):
            return GOOD if QUESTION["question"] in prompt else {}

    first, second = await RQAnswerService(ByQuestion()).draft_all([QUESTION, other], 50)
    assert first["id"] == "rq1" and first["answer"] == GOOD["answer"]
    assert second == {"id": "rq2", "error": "the model gave no usable reply"}


def test_endpoint_drafts_every_question(monkeypatch):
    monkeypatch.setattr("src.api.routers.answers.get_llm_provider", FakeProvider)
    response = TestClient(app).post(
        "/api/rq-answers", json={"questions": [QUESTION], "included": 50}
    )
    [draft] = json.loads(response.text)["answers"]
    assert "Planning comes up in 21 papers (43.8%) [P12]" in draft["answer"]
    assert draft["papers"] == ["P12"]
    # The made-up answer names a number that is in no table, as a real one might
    assert draft["unknown_numbers"] == ["987"]
