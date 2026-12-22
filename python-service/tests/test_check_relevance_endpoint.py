"""The single-paper screening endpoint reports papers the screening could not decide."""

from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from src.main import app

client = TestClient(app)

REQUEST = {
    "source": {"title": "A paper", "authors": ["A. Author"], "abstract": "Text"},
    "research_questions": ["RQ1"],
    "inclusion_criteria": ["IC1"],
    "exclusion_criteria": [],
}


@pytest.mark.parametrize(
    "reply, is_relevant, needs_review",
    [
        ({"answer": "yes", "confidence": 0.9, "explanation": "fits"}, True, False),
        ({"answer": "no", "confidence": 0.9, "explanation": "off topic"}, False, False),
        ({"answer": "unclear", "confidence": 0.5, "explanation": "not said"}, False, True),
        ({}, False, True),
    ],
)
def test_check_relevance_reports_needs_review(reply, is_relevant, needs_review):
    provider = MagicMock()
    provider.model = "gpt-mock"
    provider.generate_structured_output = AsyncMock(return_value=reply)

    with (
        patch("src.core.llm_provider.get_llm_provider", return_value=provider),
        patch("src.core.llm_provider.voting_available", return_value=False),
    ):
        response = client.post("/api/import/check-relevance", json=REQUEST)

    assert response.status_code == 200
    body = response.json()
    assert body["is_relevant"] is is_relevant
    assert body["needs_review"] is needs_review
