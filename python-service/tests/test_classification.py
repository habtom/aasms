"""Classifying a paper on the facets of a study, with one model and with several."""

import re

import pytest
from fastapi.testclient import TestClient

from src.core.config import settings
from src.core.prompts import build_classification_prompt
from src.main import app
from src.services.classification_answers import read_facet_answer
from src.services.classification_estimate import estimate_classification
from src.services.classification_service import (
    ClassificationService,
    normalize_facets,
    questions_of,
)
from src.services.screening_answers import quote_found

PAPER = {
    "title": "A planner for household robots",
    "abstract": "We combine a language model with PDDL. Forty tasks show fewer failures.",
    "content_excerpt": "1 Introduction\nThe robot uses behaviour trees at run time.\n",
}

MECHANISM = {
    "id": "mechanism",
    "name": "Symbolic mechanism",
    "description": "The explicit part of the architecture",
    "type": "closed",
    "multiple": True,
    "required": True,
    "categories": [
        {"id": "pddl", "name": "Classical planning", "description": "PDDL, HTN or A*"},
        {"id": "bt", "name": "Behaviour trees", "description": "Reactive control"},
        {"id": "kg", "name": "Knowledge graphs", "description": None},
    ],
}
ONE = {**MECHANISM, "id": "one", "name": "Main mechanism", "multiple": False}
CHALLENGE = {"id": "challenge", "name": "Challenge", "type": "open", "description": "The problem"}
RESEARCH_TYPE = {
    "id": "type",
    "name": "Research type",
    "type": "closed",
    "standardKey": "research-type",
    "categories": [
        {"id": "eval", "name": "Evaluation research", "standardKey": "evaluation"},
        {"id": "val", "name": "Validation research", "standardKey": "validation"},
        {"id": "sol", "name": "Solution proposal", "standardKey": "solution"},
    ],
}


def reply(question: str, answer: str = "assigned", **more) -> dict:
    return {
        "id": question,
        "quote": "combine a language model with PDDL",
        "explanation": "It says so.",
        "answer": answer,
        "categories": [],
        "keywords": [],
        "suggestion": "",
        "confidence": 0.9,
        **more,
    }


class Script:
    """A model that answers from a list, one reply per call, and keeps the prompts."""

    def __init__(self, *replies, model="scripted"):
        self.replies = list(replies)
        self.model = model
        self.prompts: list[str] = []

    async def generate_structured_output(self, prompt, **_):
        self.prompts.append(prompt)
        answer = self.replies.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return {"answers": answer}


async def classify(schema, *models, paper=PAPER, depth="abstract"):
    return await ClassificationService(list(models)).classify_paper(paper, schema, ["RQ"], depth)


# --- The prompt ---


def test_the_prompt_holds_the_definitions_and_every_question():
    questions = questions_of(normalize_facets([MECHANISM, CHALLENGE, RESEARCH_TYPE]))
    prompt = build_classification_prompt({"title": "T", "abstract": "A"}, questions, ["RQ"])
    assert [i for i, _ in questions] == ["F1", "F2", "Q1", "Q2", "Q3", "Q4", "Q5", "Q6"]
    assert "F1.1 Classical planning: PDDL, HTN or A*" in prompt
    assert "F1.3 Knowledge graphs\n" in prompt
    assert "every one that applies" in prompt and "exactly 8 answers" in prompt
    # The paper stands before the questions, so that providers can cache it
    assert prompt.index("Abstract: A") < prompt.index("F1.")


def test_the_authors_keywords_are_part_of_the_paper():
    questions = questions_of(normalize_facets([MECHANISM]))
    paper = {"title": "T", "abstract": "A", "keywords": ["task planning", "LLM agents"]}
    prompt = build_classification_prompt(paper, questions, ["RQ"])
    assert "Authors' keywords: task planning; LLM agents" in prompt
    # A quote may come from them
    assert quote_found("LLM agents", paper)


def test_a_facet_without_categories_is_refused():
    with pytest.raises(ValueError, match="no categories"):
        normalize_facets([{"name": "Venue", "type": "closed", "categories": []}])
    with pytest.raises(ValueError, match="no name"):
        normalize_facets([{"name": " "}])


# --- Reading one answer ---


def read(answer: dict, facet: dict):
    ((question, spec),) = questions_of(normalize_facets([facet]))
    return read_facet_answer(answer, question, spec, PAPER)


def test_categories_by_id_or_by_name_in_the_order_of_the_facet():
    by_id = read(reply("F1", categories=["F1.2", "F1.1"]), MECHANISM)
    assert by_id.categories == ["pddl", "bt"]
    by_name = read(
        reply("F1", categories=["behaviour TREES", "F1.1 Classical planning"]), MECHANISM
    )
    assert by_name.categories == ["pddl", "bt"]
    assert by_name.quote_found is True


def test_an_answer_outside_the_scheme_is_a_failure_not_a_category():
    unknown = read(reply("F1", categories=["Neural networks"]), MECHANISM)
    assert (unknown.answer, unknown.malformed) == ("failed", True)
    assert "Neural networks" in unknown.error
    assert read(reply("F1", "maybe"), MECHANISM).answer == "failed"
    assert read("no idea", MECHANISM).answer == "failed"


def test_several_categories_where_one_is_asked_for_leave_it_open():
    answer = read(reply("F1", categories=["F1.1", "F1.2"]), ONE)
    assert answer.answer == "unclear" and answer.categories == []
    assert answer.reasoning.startswith("Several fit: Classical planning, Behaviour trees.")


def test_keywords_keep_their_own_quotes_and_appear_once():
    keywords = [
        {"keyword": " Hallucination. ", "quote": "language model"},
        {"keyword": "hallucination", "quote": ""},
        {"keyword": "Plan failure", "quote": "words that are not there"},
    ]
    answer = read(reply("F1", quote="", keywords=keywords), CHALLENGE)
    assert [(k.keyword, k.quote_found) for k in answer.keywords] == [
        ("Hallucination", True),
        ("Plan failure", False),
    ]
    assert answer.quote == "language model"
    assert read(reply("F1"), CHALLENGE).answer == "failed"  # assigned, but no keyword


# --- One model ---


@pytest.mark.asyncio
async def test_one_call_for_all_facets():
    model = Script(
        [
            reply("F1", categories=["F1.1"]),
            reply("F2", keywords=[{"keyword": "failures", "quote": "fewer failures"}]),
            reply("Q1", "no", quote=""),
            reply("Q2", "yes"),
            reply("Q3", "yes", quote="Forty tasks show fewer failures"),
            *(reply(f"Q{i}", "no", quote="") for i in (4, 5, 6)),
        ]
    )
    results = await classify([MECHANISM, CHALLENGE, RESEARCH_TYPE], model)
    assert len(model.prompts) == 1
    mechanism, challenge, kind = results
    assert mechanism["outcome"] == "ASSIGNED" and mechanism["categoryIds"] == ["pddl"]
    assert mechanism["review"] is None and mechanism["basis"] == "ABSTRACT"
    assert challenge["keywords"][0]["keyword"] == "failures"
    # Not in practice, but evaluated: validation research, shown with the evaluation's words
    assert kind["categoryIds"] == ["val"]
    assert kind["quote"] == "Forty tasks show fewer failures"
    assert [c["answer"] for c in kind["conditions"]] == ["no", "yes", "yes", "no", "no", "no"]


@pytest.mark.asyncio
async def test_what_a_reply_leaves_out_or_garbles_is_asked_once_more():
    model = Script(
        [reply("F1", categories=["nothing like it"])],
        [reply("F1", categories=["F1.1"]), reply("F2", categories=["F2.2"])],
    )
    first, second = await classify([MECHANISM, ONE], model)
    assert len(model.prompts) == 2
    assert first["categoryIds"] == ["pddl"] and second["categoryIds"] == ["bt"]

    silent = Script([reply("F1", categories=["F1.1"])], [])
    _, missing = await classify([MECHANISM, ONE], silent)
    assert (missing["outcome"], missing["review"]) == ("FAILED", "failed")
    assert "left this facet out" in missing["reasoning"]


@pytest.mark.asyncio
async def test_a_model_error_is_a_failure_a_person_sees():
    (result,) = await classify([MECHANISM], Script(RuntimeError("no credit left")))
    assert result["outcome"] == "FAILED" and result["review"] == "failed"
    assert "no credit left" in result["reasoning"]


@pytest.mark.parametrize(
    ("answer", "outcome", "review"),
    [
        (reply("F1", "unclear", quote=""), "UNCLEAR", "unclear"),
        (reply("F1", "none fits", suggestion="Temporal logic"), "NONE_FITS", "none_fits"),
        (reply("F1", "not applicable", quote=""), "NOT_APPLICABLE", "required"),
        (reply("F1", categories=["F1.1"], quote="made up words"), "ASSIGNED", "quote_not_found"),
        (reply("F1", categories=["F1.1"], quote=""), "ASSIGNED", "no_quote"),
        (reply("F1", categories=["F1.1"], confidence=0.3), "ASSIGNED", "low_confidence"),
    ],
)
@pytest.mark.asyncio
async def test_what_a_person_should_look_at(answer, outcome, review):
    (result,) = await classify([MECHANISM], Script([answer]))
    assert (result["outcome"], result["review"]) == (outcome, review)
    if outcome == "NONE_FITS":
        assert result["suggestion"] == "Temporal logic"


@pytest.mark.asyncio
async def test_not_applicable_is_fine_on_an_optional_facet():
    optional = {**MECHANISM, "required": False}
    (result,) = await classify([optional], Script([reply("F1", "not applicable", quote="")]))
    assert result["review"] is None


# --- Reading depth ---


@pytest.mark.asyncio
async def test_reads_on_only_for_what_stays_open():
    model = Script(
        [reply("F1", "unclear", quote=""), reply("F2", categories=["F2.1"])],
        [reply("F1", categories=["F1.2"], quote="uses behaviour trees at run time")],
    )
    opened, settled = await classify([MECHANISM, ONE], model, depth="adaptive")
    assert len(model.prompts) == 2
    assert "Text of the paper" not in model.prompts[0]
    assert "behaviour trees at run time" in model.prompts[1]
    assert "F2." not in model.prompts[1].split("Paper:")[1]
    assert (opened["categoryIds"], opened["basis"]) == (["bt"], "INTRODUCTION")
    assert settled["basis"] == "ABSTRACT"


@pytest.mark.asyncio
async def test_of_the_research_type_only_the_open_conditions_are_asked_again():
    first = [reply(f"Q{i}", "yes" if i == 3 else "no", quote="") for i in (2, 3, 4, 5, 6)]
    model = Script([reply("Q1", "unclear", quote=""), *first], [reply("Q1", "yes")])
    (result,) = await classify([RESEARCH_TYPE], model, depth="adaptive")
    assert re.findall(r"^(Q\d)\.", model.prompts[1], re.M) == ["Q1"]
    assert result["categoryIds"] == ["eval"]


@pytest.mark.asyncio
async def test_a_failure_on_the_longer_text_keeps_the_first_answer():
    model = Script([reply("F1", "unclear", explanation="Not said.")], RuntimeError("too long"), [])
    (result,) = await classify([MECHANISM], model, depth="adaptive", paper=PAPER)
    assert (result["outcome"], result["reasoning"]) == ("UNCLEAR", "Not said.")


# --- Several models ---


@pytest.mark.asyncio
async def test_more_than_half_decide_each_category():
    results = await classify(
        [MECHANISM],
        Script([reply("F1", categories=["F1.1", "F1.2"])], model="a"),
        Script([reply("F1", categories=["F1.1"])], model="b"),
        Script([reply("F1", categories=["F1.1", "F1.3"])], model="c"),
    )
    assert results[0]["categoryIds"] == ["pddl"]
    assert results[0]["review"] is None
    assert [a["model"] for a in results[0]["answers"]] == ["a", "b", "c"]
    assert results[0]["answers"][2]["categoryIds"] == ["pddl", "kg"]


@pytest.mark.asyncio
async def test_models_that_disagree_leave_it_to_a_person():
    (result,) = await classify(
        [ONE],
        Script([reply("F1", categories=["F1.1"])]),
        Script([reply("F1", categories=["F1.2"])]),
        Script([reply("F1", "not applicable")]),
    )
    assert (result["outcome"], result["review"]) == ("UNCLEAR", "models_disagree")


@pytest.mark.asyncio
async def test_one_answer_of_three_is_not_enough():
    (result,) = await classify(
        [ONE],
        Script([reply("F1", categories=["F1.1"])]),
        Script(RuntimeError("down")),
        Script(RuntimeError("down")),
    )
    assert result["categoryIds"] == ["pddl"] and result["review"] == "failed"


@pytest.mark.asyncio
async def test_keywords_of_all_models_are_kept_with_who_named_them():
    def words(*names):
        return [reply("F1", keywords=[{"keyword": n, "quote": "PDDL"} for n in names])]

    (result,) = await classify(
        [CHALLENGE],
        Script(words("Plan failure", "Cost"), model="a"),
        Script(words("plan failure"), model="b"),
    )
    assert [(k["keyword"], k["models"]) for k in result["keywords"]] == [
        ("Plan failure", ["a", "b"]),
        ("Cost", ["a"]),
    ]


@pytest.mark.asyncio
async def test_the_conditions_of_the_research_type_are_voted_on_one_by_one():
    def conditions(*yes):
        return [reply(f"Q{i}", "yes" if i in yes else "no") for i in range(1, 7)]

    (result,) = await classify(
        [RESEARCH_TYPE],
        Script(conditions(2, 3)),
        Script(conditions(1, 3)),
        Script(conditions(2)),
    )
    # Practice 1 of 3, novel 2 of 3, empirical 2 of 3
    assert result["categoryIds"] == ["val"]
    assert result["conditions"][0]["models"][1]["answer"] == "yes"


# --- The endpoints, with fake models ---


@pytest.fixture
def test_mode(monkeypatch):
    monkeypatch.setattr(settings, "e2e_test_mode", True)
    return TestClient(app)


def test_classify_text(test_mode):
    body = {
        "sourceContent": PAPER,
        "studyParameters": {
            "research_questions": ["RQ"],
            "classification_schema": [MECHANISM, CHALLENGE, RESEARCH_TYPE],
        },
        "options": {"depth": "abstract", "voting": True},
    }
    result = test_mode.post("/api/classify/text", json=body).json()
    mechanism, challenge, kind = result["classifications"]
    assert mechanism["categoryIds"] == ["pddl"] and len(mechanism["answers"]) == 3
    assert challenge["keywords"] and kind["categoryIds"] == ["val"]
    assert result["usage"][0]["calls"] == 3

    bad = {**body, "studyParameters": {"classification_schema": [{"name": "X"}]}}
    assert test_mode.post("/api/classify/text", json=bad).status_code == 400


def test_the_set_up_and_the_estimate(test_mode):
    config = test_mode.get("/api/classification-config").json()
    assert config["mode"] == "all_facets" and config["test_mode"] and config["concurrency"] == 3
    estimate = test_mode.post(
        "/api/classification-estimate",
        json={"papers": [{"title": "T", "abstract": "A"}] * 4, "facets": [MECHANISM]},
    ).json()
    assert estimate["papers"] == 4 and estimate["calls"] == 4


def test_the_estimate_grows_with_the_depth_and_the_models():
    model = {"provider": "claude", "model": "m", "price": {"input": 3.0, "output": 15.0}}
    papers = [{"title": "T", "abstract": "A " * 400, "has_pdf": True}] * 10

    def cost(depth, models=1):
        config = {"models": [model] * models, "voting": models > 1}
        return estimate_classification(papers, [MECHANISM], ["RQ"], depth, config=config)

    abstract, adaptive, full = (cost(d) for d in ("abstract", "adaptive", "full"))
    assert abstract["cost_usd"]["mid"] < adaptive["cost_usd"]["mid"] < full["cost_usd"]["mid"]
    assert adaptive["cost_usd"]["low"] < adaptive["cost_usd"]["high"]
    assert full["text_upper_bound"] and not abstract["text_upper_bound"]
    assert cost("full", 3)["cost_usd"]["mid"] == pytest.approx(
        3 * full["cost_usd"]["mid"], rel=0.01
    )
