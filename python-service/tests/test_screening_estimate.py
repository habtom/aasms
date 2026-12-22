"""The estimate of a screening's cost and time, made before it runs."""

import pytest
from fastapi.testclient import TestClient

from src.api.routers import analysis
from src.core.prompts import build_all_criteria_prompt, build_per_criterion_prompt
from src.main import app
from src.services import screening_estimate as est

client = TestClient(app)

PRICES = {
    "openai": {"input": 0.25, "output": 2.0},
    "claude": {"input": 1.0, "output": 5.0},
    "gemini": {"input": 0.5, "output": 3.0},
}


def config(mode="per_criterion", voting=True, providers=("openai", "claude", "gemini")):
    return {
        "mode": mode,
        "voting": voting,
        "models": [
            {"provider": p, "model": f"{p}-model", "price": PRICES.get(p)} for p in providers
        ],
        "test_mode": False,
    }


PAPERS = [
    {"title": "Planning agents", "abstract": "A hybrid planner for long tasks.", "venue": "X"},
    {"title": "Another paper", "abstract": "Symbolic and neural planning.", "venue": "Y"},
]
RQS = ["RQ1: How?"]
INCLUSION = ["Addresses long-horizon planning", "Uses a hybrid architecture"]
EXCLUSION = ["Not in English"]


def screening_content(paper):
    return {
        "title": paper["title"],
        "abstract": paper["abstract"],
        "venue": paper["venue"],
        "publication_date": "",
        "content_excerpt": "",
    }


def per_criterion_chars():
    total = 0
    for paper in PAPERS:
        content = screening_content(paper)
        total += sum(len(build_per_criterion_prompt(c, content, RQS, True)) for c in INCLUSION)
        total += sum(len(build_per_criterion_prompt(c, content, RQS, False)) for c in EXCLUSION)
    return total


def test_per_criterion_screening_sends_one_call_per_criterion_and_model():
    result = est.estimate_screening(PAPERS, RQS, INCLUSION, EXCLUSION, config=config())

    assert result["papers"] == 2
    assert result["mode"] == "per_criterion"
    assert result["calls_per_paper"] == 9
    assert result["calls"] == 18
    assert [m["calls"] for m in result["models"]] == [6, 6, 6]
    # Input tokens come from the prompts the papers would get
    openai = result["models"][0]
    assert openai["input_tokens"]["mid"] == round(per_criterion_chars() / 4.0)
    # Claude counts more tokens for the same text, since 4.7 a third more than before
    claude = result["models"][1]
    assert claude["input_tokens"]["mid"] == round(per_criterion_chars() / 2.7)


def test_older_claude_models_count_fewer_tokens_and_do_not_think():
    def estimated(model):
        entry = {"provider": "claude", "model": model, "price": PRICES["claude"]}
        own = {**config(), "models": [entry]}
        return est.estimate_screening(PAPERS, RQS, INCLUSION, EXCLUSION, config=own)["models"][0]

    older, newer = estimated("claude-haiku-4-5-20251001"), estimated("claude-haiku-5-5")
    assert older["input_tokens"]["mid"] == round(per_criterion_chars() / 3.5)
    assert older["output_tokens"]["mid"] == 6 * 220
    assert newer["output_tokens"]["mid"] == 6 * (220 + 350)


def test_the_cost_adds_input_and_output_at_each_models_price():
    result = est.estimate_screening(PAPERS, RQS, INCLUSION, EXCLUSION, config=config())

    total = 0.0
    for entry in result["models"]:
        assert entry["output_basis"] == "default"
        price = entry["price"]
        cost = (
            entry["input_tokens"]["mid"] * price["input"]
            + entry["output_tokens"]["mid"] * price["output"]
        ) / 1_000_000
        assert entry["cost_usd"]["mid"] == pytest.approx(cost, abs=1e-4)
        assert entry["cost_usd"]["low"] <= entry["cost_usd"]["mid"] <= entry["cost_usd"]["high"]
        total += entry["cost_usd"]["mid"]
    assert result["cost_usd"]["mid"] == pytest.approx(total, abs=2e-4)
    assert result["unpriced_models"] == []


def test_all_criteria_in_one_call_sends_one_call_per_paper_and_model():
    result = est.estimate_screening(
        PAPERS, RQS, INCLUSION, EXCLUSION, config=config(mode="all_criteria")
    )

    assert result["mode"] == "all_criteria"
    assert [m["calls"] for m in result["models"]] == [2, 2, 2]
    chars = sum(
        len(build_all_criteria_prompt(INCLUSION, EXCLUSION, screening_content(p), RQS))
        for p in PAPERS
    )
    assert result["models"][0]["input_tokens"]["mid"] == round(chars / 4.0)


def test_one_model_screens_criterion_by_criterion_even_in_batch_mode():
    # The batch setting applies only to voting (InclusionEvaluationService)
    result = est.estimate_screening(
        PAPERS,
        RQS,
        INCLUSION,
        EXCLUSION,
        config=config(mode="all_criteria", voting=False, providers=("claude",)),
    )

    assert result["mode"] == "per_criterion"
    assert result["calls"] == 6


def test_measured_runs_replace_the_default_output():
    measured = [{"model": "openai-model", "calls": 100, "output_tokens": 150_000}]

    result = est.estimate_screening(
        PAPERS, RQS, INCLUSION, EXCLUSION, measured=measured, config=config()
    )

    openai = result["models"][0]
    assert openai["output_basis"] == "measured"
    assert openai["output_tokens"]["mid"] == 6 * 1500
    assert result["models"][1]["output_basis"] == "default"


def test_a_model_without_a_price_is_named_and_left_out_of_the_cost():
    cfg = config()
    cfg["models"][2]["price"] = None

    result = est.estimate_screening(PAPERS, RQS, INCLUSION, EXCLUSION, config=cfg)

    assert result["unpriced_models"] == ["gemini-model"]
    assert result["models"][2]["cost_usd"] is None
    priced = sum(m["cost_usd"]["mid"] for m in result["models"][:2])
    assert result["cost_usd"]["mid"] == pytest.approx(priced, abs=2e-4)

    for entry in cfg["models"]:
        entry["price"] = None
    assert est.estimate_screening(PAPERS, RQS, INCLUSION, EXCLUSION, config=cfg)["cost_usd"] is None


def test_many_papers_run_into_the_rate_limit(monkeypatch):
    monkeypatch.setattr(est.settings, "openai_tpm", 200_000)
    papers = PAPERS * 2000

    result = est.estimate_screening(papers, RQS, INCLUSION, EXCLUSION, config=config())

    assert result["time_basis"] == "rate_limit"
    bottleneck = result["bottleneck"]
    # OpenAI's 200,000 tokens a minute, each call counting its 4,000-token reply cap
    assert bottleneck["provider"] == "openai"
    assert bottleneck["limit"] == "tokens"
    assert bottleneck["reply_cap_counted"] == 4000
    openai_minutes = result["models"][0]["minutes_at_rate_limit"]
    assert result["minutes"]["mid"] == pytest.approx(openai_minutes, abs=0.1)
    # Each call counts at least its reply cap: 12,000 calls x 4,000 tokens, less the
    # first minute's 200,000, at 200,000 a minute
    assert openai_minutes >= (12_000 * 4000 - 200_000) / 200_000


def test_claudes_limit_counts_what_the_model_writes(monkeypatch):
    monkeypatch.setattr(est.settings, "anthropic_tpm", 40_000)
    papers = PAPERS * 2000
    measured = [{"model": "claude-model", "calls": 10, "output_tokens": 4_000}]

    result = est.estimate_screening(
        papers, RQS, INCLUSION, EXCLUSION, measured=measured, config=config(providers=("claude",))
    )

    # 12,000 calls that write 400 tokens each, less the first minute's 40,000: not the
    # 4,000 tokens a call may write
    assert result["models"][0]["minutes_at_rate_limit"] == pytest.approx(119, abs=0.1)
    assert result["bottleneck"]["reply_cap_counted"] is None


def test_few_papers_take_the_typical_or_measured_time():
    result = est.estimate_screening(PAPERS, RQS, INCLUSION, EXCLUSION, config=config())
    assert result["time_basis"] == "typical"
    assert result["bottleneck"] is None
    assert result["concurrency"] == 5

    measured = est.estimate_screening(
        PAPERS, RQS, INCLUSION, EXCLUSION, measured_seconds_per_paper=30, config=config()
    )
    assert measured["time_basis"] == "measured"
    assert measured["minutes"]["mid"] == pytest.approx(1.0)


def test_full_text_assumes_the_longest_text_when_the_pdf_is_not_read_yet():
    papers = [{**PAPERS[0], "has_pdf": True}, {**PAPERS[1], "text_chars": 1_000_000}]

    result = est.estimate_screening(
        papers, RQS, INCLUSION, EXCLUSION, stage="full_text", config=config()
    )

    assert result["stage"] == "full_text"
    assert result["text_upper_bound"] is True
    assert result["concurrency"] == est.settings.full_text_concurrency
    # Both papers: the cap of 100,000 characters in every one of the 3 prompts
    extra_tokens = 2 * 3 * est.FULL_TEXT_MAX_CHARS / 4.0
    assert result["models"][0]["input_tokens"]["mid"] == round(
        per_criterion_chars() / 4.0 + extra_tokens
    )


def test_the_full_text_cap_is_the_one_the_analysis_uses():
    assert est.FULL_TEXT_MAX_CHARS == analysis.PDF_MAX_CHARS


def test_no_papers_cost_nothing():
    result = est.estimate_screening([], RQS, INCLUSION, EXCLUSION, config=config())
    assert result["calls"] == 0
    assert result["cost_usd"]["mid"] == 0
    assert result["minutes"]["mid"] == 0


def test_the_endpoint_estimates_with_the_current_set_up(monkeypatch):
    monkeypatch.setattr(est, "screening_config", lambda: config())

    response = client.post(
        "/api/screening-estimate",
        json={
            "stage": "screening",
            "papers": PAPERS,
            "research_questions": RQS,
            "inclusion_criteria": INCLUSION,
            "exclusion_criteria": EXCLUSION,
            "measured": [{"model": "claude-model", "calls": 10, "output_tokens": 3000}],
            "measured_seconds_per_paper": None,
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["calls"] == 18
    assert body["models"][1]["output_basis"] == "measured"
    assert body["prices_as_of"]


def test_the_endpoint_refuses_an_unknown_stage():
    response = client.post("/api/screening-estimate", json={"stage": "other", "papers": []})
    assert response.status_code == 422
