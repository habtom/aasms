"""The wording of the prompts, rendered for a made-up paper and study.

A study reports what it asked the models: the texts go into its replication package, and
their fingerprint is stored with every run.
"""

import hashlib
import json

from src.core.prompts import (
    build_all_criteria_prompt,
    build_answer_prompt,
    build_category_proposal_prompt,
    build_classification_prompt,
    build_code_placing_prompt,
    build_per_criterion_prompt,
)
from src.services.classification_answers import CLASSIFICATION_SCHEMA
from src.services.research_type import CONDITIONS, RULES
from src.services.screening_answers import ALL_ANSWERS_SCHEMA

# What a prompt is for, and its text
Prompt = tuple[str, str]

QUESTIONS = ["<research question>"]
CATEGORY = {"id": "1", "name": "<category>", "description": "<definition>"}
FACET = {"name": "<facet>", "description": "<what it captures>"}


def fingerprint(prompts: list[Prompt]) -> str:
    """A short hash of the texts: the same one means that the same questions were asked."""
    return hashlib.sha256("\n\x1e\n".join(text for _, text in prompts).encode()).hexdigest()[:12]


def screening_prompts() -> list[Prompt]:
    paper = {
        "title": "<title>",
        "abstract": "<abstract>",
        "venue": "<venue>",
        "publication_date": "<date>",
        "content_excerpt": "<text>",
    }
    return [
        (
            "One inclusion criterion",
            build_per_criterion_prompt("<criterion>", paper, QUESTIONS, inclusion=True),
        ),
        (
            "One exclusion criterion",
            build_per_criterion_prompt("<criterion>", paper, QUESTIONS, inclusion=False),
        ),
        (
            "All criteria in one request, if the set-up asks for it",
            build_all_criteria_prompt(["<inclusion>"], ["<exclusion>"], paper, QUESTIONS),
        ),
        (
            "A paper of which only the title is known",
            build_per_criterion_prompt("<criterion>", {"title": "<title>"}, QUESTIONS),
        ),
        ("The form of the reply for all criteria", json.dumps(ALL_ANSWERS_SCHEMA)),
    ]


def classification_prompts() -> list[Prompt]:
    """They do not depend on the facets of a study."""
    paper = {
        "title": "<title>",
        "abstract": "<abstract>",
        "keywords": ["<keyword>"],
        "content_excerpt": "<text>",
    }
    facet = {**FACET, "categories": [CATEGORY]}
    questions = [
        ("F1", {**facet, "kind": "categories", "multiple": False}),
        ("F2", {**facet, "kind": "categories", "multiple": True}),
        ("F3", {**facet, "kind": "keywords"}),
        *(
            (f"Q{i}", {"kind": "condition", "question": c.question})
            for i, c in enumerate(CONDITIONS)
        ),
    ]
    return [
        (
            "All facets of a paper: one category, several categories, concepts in the paper's own "
            "words, and the conditions of the research type",
            build_classification_prompt(paper, questions, QUESTIONS),
        ),
        ("The form of the reply", json.dumps(CLASSIFICATION_SCHEMA)),
        ("The research type that follows from the conditions", json.dumps(RULES)),
    ]


def coding_prompts() -> list[Prompt]:
    """What the open coding and the drafts of answers ask. People decide on what comes back."""
    category = {"name": "<category>", "definition": "<definition>"}
    concept = {"label": "<concept>", "papers": 2, "quote": "<words of a paper>"}
    question = {
        "question": "<research question>",
        "tables": [
            {
                "name": "<facet>",
                "description": "<what it captures>",
                "n": 10,
                "without": 2,
                "several": True,
                "rows": [
                    {
                        "name": "<category>",
                        "count": 5,
                        "percentage": 50.0,
                        "examples": [{"paper": "P1", "quote": "<words of the paper>"}],
                    }
                ],
            }
        ],
        "crossings": [
            {
                "rows": "<facet>",
                "columns": "<another facet>",
                "n": 8,
                "largest": [{"row": "<category>", "column": "<category>", "count": 3}],
                "empty": 1,
                "pairs": 4,
            }
        ],
        "years": [{"year": 2026, "count": 4}],
    }
    return [
        (
            "Proposing categories for concepts",
            build_category_proposal_prompt(FACET, QUESTIONS, [], [concept], 8),
        ),
        (
            "Proposing categories beside those that exist",
            build_category_proposal_prompt(FACET, QUESTIONS, [category], [concept], 8),
        ),
        (
            "Placing concepts in categories",
            build_code_placing_prompt(FACET, QUESTIONS, [("1", category)], [("1", concept)]),
        ),
        ("Drafting the answer to a research question", build_answer_prompt(question, 12)),
    ]


def prompt_texts() -> list[dict]:
    """Every prompt in use, by the step it belongs to."""
    steps = {
        "screening": screening_prompts(),
        "classification": classification_prompts(),
        "coding": coding_prompts(),
    }
    return [
        {
            "step": step,
            "fingerprint": fingerprint(prompts),
            "prompts": [{"name": name, "text": text.strip()} for name, text in prompts],
        }
        for step, prompts in steps.items()
    ]
