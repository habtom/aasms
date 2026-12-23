"""The full-text inclusion analysis returns the model of each vote and the vote counts."""

import json
from unittest.mock import patch

from fastapi.testclient import TestClient

from src.core.fake_provider import FakeProvider
from src.main import app

client = TestClient(app)


def _provider(model: str, decision: bool = True, error: Exception | None = None) -> FakeProvider:
    provider = FakeProvider(decision=decision)
    provider.model = model
    if error:
        provider.set_error(error)
    return provider


def test_full_text_analysis_reports_the_model_of_each_vote():
    providers = [
        _provider("model-a-2025"),
        _provider("model-b-2025"),
        _provider("model-c-preview", error=RuntimeError("timeout")),
    ]
    request = {
        "studyParameters": {"research_questions": ["RQ1"], "inclusion_criteria": ["IC1"]},
        "sourceContent": {"title": "A paper", "abstract": "Text"},
    }

    with (
        patch("src.api.routers.analysis.get_llm_provider", return_value=providers[0]),
        patch("src.services.inclusion_evaluation_service.voting_available", return_value=True),
        patch(
            "src.services.inclusion_evaluation_service.get_voting_providers",
            return_value=providers,
        ),
    ):
        response = client.post("/api/analyze-inclusion/text", json=request)

    assert response.status_code == 200
    body = response.json()
    votes = body["inclusionCriteria"][0]["votingDetails"]["votes"]
    assert [v["model"] for v in votes] == ["model-a-2025", "model-b-2025", "model-c-preview"]
    # Each vote comes with the reply it was read from, and the version that wrote it
    assert [json.loads(v["reply"])["answer"] if v["reply"] else None for v in votes] == [
        "yes",
        "yes",
        None,
    ]
    assert [v["served"] for v in votes] == ["fake-1", "fake-1", None]
    summary = body["votingSummary"]
    assert summary["modelsUsed"] == ["model-a-2025", "model-b-2025", "model-c-preview"]
    assert summary["failedVotes"] == 1
    assert summary["undecidedCriteria"] == 0


def test_full_text_analysis_sends_a_tied_criterion_to_review():
    """A tie on the only criterion rules nothing out: the paper goes to a person."""
    providers = [_provider("model-a", decision=True), _provider("model-b", decision=False)]
    request = {
        "studyParameters": {"research_questions": ["RQ1"], "inclusion_criteria": ["IC1"]},
        "sourceContent": {"title": "A paper", "abstract": "Text"},
    }

    with (
        patch("src.api.routers.analysis.get_llm_provider", return_value=providers[0]),
        patch("src.services.inclusion_evaluation_service.voting_available", return_value=True),
        patch(
            "src.services.inclusion_evaluation_service.get_voting_providers",
            return_value=providers,
        ),
    ):
        response = client.post("/api/analyze-inclusion/text", json=request)

    assert response.status_code == 200
    body = response.json()
    assert body["recommendation"] == "exclude"
    assert body["needsReview"] is True
    assert body["inclusionCriteria"][0]["undecided"] is True


def test_full_text_analysis_of_a_clear_paper_needs_no_review():
    providers = [_provider("model-a", decision=True), _provider("model-b", decision=True)]
    request = {
        "studyParameters": {"research_questions": ["RQ1"], "inclusion_criteria": ["IC1"]},
        "sourceContent": {"title": "A paper", "abstract": "Text"},
    }

    with (
        patch("src.api.routers.analysis.get_llm_provider", return_value=providers[0]),
        patch("src.services.inclusion_evaluation_service.voting_available", return_value=True),
        patch(
            "src.services.inclusion_evaluation_service.get_voting_providers",
            return_value=providers,
        ),
    ):
        response = client.post("/api/analyze-inclusion/text", json=request)

    body = response.json()
    assert body["recommendation"] == "include"
    assert body["needsReview"] is False
    assert body["inclusionCriteria"][0]["undecided"] is False
