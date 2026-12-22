"""Reading and checking a model's answer to a screening question."""

import pytest

from src.services.llm_client import _to_gemini_schema, _to_json_schema
from src.services.screening_answers import (
    ALL_ANSWERS_SCHEMA,
    ANSWER_SCHEMA,
    answer_word,
    quote_found,
    read_answer,
)

PAPER = {
    "title": "LLM+P: Empowering Large Language Models with Optimal Planning Proficiency",
    "abstract": (
        "Large language models (LLMs) have demonstrated remarkable zero-shot generalization "
        "abilities. However, LLMs cannot reliably solve long-horizon planning problems. By "
        "contrast, classical planners can use efficient search algorithms to quickly identify "
        "correct, or even optimal, plans."
    ),
    "venue": "ArXiv",
}


@pytest.mark.parametrize(
    "answer, decision", [("yes", True), ("no", False), ("unclear", None), (" Yes. ", True)]
)
def test_reads_the_three_answers(answer, decision):
    read = read_answer({"answer": answer, "confidence": 0.8, "explanation": "r", "quote": ""})
    assert read.error is None
    assert read.decision is decision


@pytest.mark.parametrize(
    "reply",
    [
        {},
        None,
        "yes",
        {"decision": True},
        {"answer": "maybe", "confidence": 0.5},
        {"answer": True, "confidence": 0.5},
        {"answer": "yes", "confidence": "high"},
    ],
)
def test_any_other_reply_is_a_failed_vote(reply):
    read = read_answer(reply)
    assert read.error
    assert read.decision is None


@pytest.mark.parametrize("given, read", [(0.8, 0.8), (85, 0.85), (-1, 0.0), ("0.4", 0.4), (1, 1.0)])
def test_the_confidence_is_between_zero_and_one(given, read):
    assert read_answer({"answer": "yes", "confidence": given}).confidence == pytest.approx(read)


@pytest.mark.parametrize(
    "quote",
    [
        "LLMs cannot reliably solve long-horizon planning problems",
        "llms cannot reliably solve long\u2010horizon planning problems.",
        "\u201cclassical planners can use efficient search algorithms\u201d",
        "LLMs cannot reliably solve ... classical planners can use efficient search",
        "Empowering Large Language Models with Optimal Planning Proficiency",
        # A corrected or dropped word in a long quote
        "By contrast, classical planners use efficient search algorithms to quickly identify plans",
        "ArXiv",
    ],
)
def test_finds_a_quote_whatever_its_punctuation(quote):
    assert quote_found(quote, PAPER) is True


@pytest.mark.parametrize(
    "quote",
    [
        "the approach was evaluated in a factory with twelve engineers",
        "LLMs can reliably plan",
        "LLMs cannot reliably solve ... the approach was evaluated in a factory",
        "efficient robots",
    ],
)
def test_a_quote_that_is_not_in_the_paper_shows(quote):
    assert quote_found(quote, PAPER) is False


@pytest.mark.parametrize("quote", ["", "  ", "...", None])
def test_no_quote_is_neither_found_nor_missing(quote):
    assert quote_found(quote, PAPER) is None


def test_a_quote_from_a_long_text_is_found():
    text = " ".join(f"word{i}" for i in range(20000))
    assert quote_found("word15000 word15001 word15002", {"content_excerpt": text}) is True
    assert quote_found("word1 word3 word5 word7 word9 word11", {"content_excerpt": text}) is False


def test_the_answer_schema_fits_every_provider():
    strict = _to_json_schema(ANSWER_SCHEMA)
    assert strict["properties"]["answer"]["enum"] == ["yes", "no", "unclear"]
    assert strict["additionalProperties"] is False
    # Gemini writes the fields in this order; without it, alphabetically: answer first
    gemini = _to_gemini_schema(ALL_ANSWERS_SCHEMA)["properties"]["evaluations"]["items"]
    order = ["id", "quote", "answer", "explanation", "confidence"]
    assert gemini["propertyOrdering"] == order
    from google.genai import types

    config = types.GenerateContentConfig(
        response_mime_type="application/json", response_schema=_to_gemini_schema(ANSWER_SCHEMA)
    )
    assert config.response_schema is not None


def test_the_word_for_a_decision():
    assert [answer_word(d) for d in (True, False, None)] == ["yes", "no", "unclear"]
