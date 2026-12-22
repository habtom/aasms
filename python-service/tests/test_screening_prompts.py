"""Tests for the screening prompts."""

import pytest

from src.core.prompt_texts import prompt_texts
from src.core.prompts import build_all_criteria_prompt, build_per_criterion_prompt

PAPER = {
    "title": "Unique Title 42",
    "abstract": "We plan.",
    "venue": "Journal of Plans",
    "publication_date": "2024",
    "authors": ["Ada Lovelace"],
}


def _prompts(paper=PAPER, criterion='Uses a "hybrid" planner\nof any kind'):
    return [
        build_per_criterion_prompt(criterion, paper, ["RQ1"], inclusion=True),
        build_per_criterion_prompt(criterion, paper, ["RQ1"], inclusion=False),
        build_all_criteria_prompt([criterion], [criterion], paper, ["RQ1"]),
    ]


def test_the_evidence_comes_before_the_answer_and_the_explanation_after_it():
    """Models write the fields in the order they are asked for them."""
    for prompt in _prompts():
        reply = prompt[prompt.index("{") :]
        assert reply.index('"quote"') < reply.index('"answer"') < reply.index('"explanation"')


def test_no_prompt_asks_a_model_to_write_its_reasoning_down():
    """The newer Claude models decline such a request ("reasoning_extraction")."""
    for step in prompt_texts():
        for prompt in step["prompts"]:
            for word in ("reasoning", "thinking", "step by step"):
                assert word not in prompt["text"].lower(), (prompt["name"], word)


def test_a_model_may_answer_unclear():
    for prompt in _prompts():
        assert '"yes", "no" or "unclear"' in prompt
        assert "a person then looks at the paper" in prompt


def test_the_criterion_stands_once_and_not_inside_the_json():
    """A quote or line break in a criterion used to break the JSON the model copied it into."""
    prompt = _prompts()[0]
    assert prompt.count('Uses a "hybrid" planner') == 1
    assert prompt.index('Uses a "hybrid" planner') < prompt.index('"quote": ')


def test_the_paper_is_shown_without_its_authors_and_without_empty_fields():
    for prompt in _prompts():
        assert "Unique Title 42" in prompt and "Journal of Plans" in prompt and "2024" in prompt
        assert "Lovelace" not in prompt
        assert "Text of the paper:" not in prompt
    bare = _prompts({"title": "Only a title"})[0]
    assert "Abstract: (not available)" in bare
    assert "Venue" not in bare and "Publication date" not in bare
    full = _prompts({**PAPER, "content_excerpt": "1 Introduction"})[0]
    assert "Text of the paper: 1 Introduction" in full


def test_an_exclusion_criterion_says_what_yes_means():
    inclusion, exclusion, both = _prompts()
    assert "inclusion criterion" in inclusion and "left out of the study" not in inclusion
    assert "exclusion criterion" in exclusion and "left out of the study" in exclusion
    assert "left out of the study" in both


def test_all_criteria_prompt_numbers_criteria_and_embeds_the_document_once():
    prompt = build_all_criteria_prompt(
        inclusion_criteria=["Proposes a tool", "Reports an evaluation"],
        exclusion_criteria=["Not peer reviewed"],
        source_content=PAPER,
        research_questions=["RQ1"],
    )

    assert "I1. Proposes a tool" in prompt
    assert "I2. Reports an evaluation" in prompt
    assert "E1. Not peer reviewed" in prompt
    assert "exactly 3 evaluations" in prompt
    assert prompt.count("Unique Title 42") == 1


def test_all_criteria_prompt_leaves_out_an_empty_criteria_group():
    prompt = build_all_criteria_prompt(
        inclusion_criteria=["Proposes a tool"],
        exclusion_criteria=[],
        source_content={"title": "T"},
        research_questions=[],
    )

    assert "Exclusion criteria" not in prompt
    assert "exactly 1 evaluations" in prompt


@pytest.mark.parametrize("questions", [[], ["RQ1", "RQ2"]])
def test_research_questions_are_numbered(questions):
    prompt = build_per_criterion_prompt("C", PAPER, questions)
    assert ("2. RQ2" in prompt) == bool(questions)
