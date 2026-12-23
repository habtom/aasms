import asyncio
import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from src.services.importers.import_orchestrator import ImportOrchestrator


@pytest.mark.asyncio
async def test_stream_integration_real_service():
    """
    Verify ImportOrchestrator -> InclusionEvaluationService pipeline
    works with a mocked LLMProvider (checks for syntax errors/hangs in logic).
    """

    # Prepare data
    sources = [{"title": f"Source {i}", "publication_date": "2023"} for i in range(5)]
    research_questions = ["RQ1"]
    inclusion_criteria = ["IC1"]

    # Mock LLM Provider
    mock_provider = MagicMock()
    mock_provider.model = "gpt-mock"

    # Mock generate_structured_output to return valid dummy data
    async def mock_generate(*args, **kwargs):
        # Simulate slight delay
        await asyncio.sleep(0.01)
        return {
            "answer": "yes",
            "confidence": 0.9,
            "reasoning": "Mocked reasoning",
            "_response_id": "ctx_123",
        }

    mock_provider.generate_structured_output = AsyncMock(side_effect=mock_generate)

    with (
        patch("src.core.llm_provider.get_llm_provider", return_value=mock_provider),
        patch("src.core.llm_provider.voting_available", return_value=False),
    ):
        orchestrator = ImportOrchestrator()

        results = []
        async for item in orchestrator.stream_relevance_checks(
            sources, research_questions, inclusion_criteria
        ):
            print(f"Got item: {item}")
            results.append(json.loads(item))

    # Each source emits "started" + "progress" events = 10 total
    assert len(results) == 10
    completed_events = [r for r in results if r["type"] == "progress"]
    assert len(completed_events) == 5


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "reply, is_relevant, needs_review",
    [
        ({"answer": "yes", "confidence": 0.9, "explanation": "fits"}, True, False),
        ({"answer": "no", "confidence": 0.9, "explanation": "off topic"}, False, False),
        ({"answer": "unclear", "confidence": 0.5, "explanation": "not said"}, False, True),
        # An unusable reply decides nothing: the paper goes to review, not out
        ({}, False, True),
    ],
)
async def test_stream_reports_papers_that_need_review(reply, is_relevant, needs_review):
    mock_provider = MagicMock()
    mock_provider.model = "gpt-mock"
    mock_provider.generate_structured_output = AsyncMock(return_value=reply)

    with (
        patch("src.core.llm_provider.get_llm_provider", return_value=mock_provider),
        patch("src.core.llm_provider.voting_available", return_value=False),
    ):
        orchestrator = ImportOrchestrator()
        events = [
            json.loads(item)
            async for item in orchestrator.stream_relevance_checks(
                [{"title": "A paper", "abstract": "Text"}], ["RQ1"], ["IC1"]
            )
        ]

    result = next(e for e in events if e["type"] == "progress")["result"]
    assert result["is_relevant"] is is_relevant
    assert result["needs_review"] is needs_review


@pytest.mark.asyncio
async def test_stream_sends_the_voting_summary_with_each_result(fake_provider_factory):
    """With several providers the votes and their summary reach the caller, split votes included."""
    providers = [
        fake_provider_factory(decision=True),
        fake_provider_factory(decision=True),
        fake_provider_factory(decision=False),
    ]

    with (
        patch("src.services.inclusion_evaluation_service.voting_available", return_value=True),
        patch(
            "src.services.inclusion_evaluation_service.get_voting_providers",
            return_value=providers,
        ),
        patch("src.core.llm_provider.get_llm_provider", return_value=providers[0]),
    ):
        orchestrator = ImportOrchestrator()
        events = [
            json.loads(item)
            async for item in orchestrator.stream_relevance_checks(
                [{"title": "A paper", "abstract": "Text"}], ["RQ1"], ["IC1"]
            )
        ]

    result = next(e for e in events if e["type"] == "progress")["result"]
    assert result["voting_enabled"] is True
    assert result["voting_summary"]["split_decisions"] == 1
    votes = result["inclusion_criteria"][0]["voting_details"]["votes"]
    assert [v["decision"] for v in votes] == [True, True, False]
    # The screening of an import sends every vote with the reply it was read from
    assert [json.loads(v["reply"])["answer"] for v in votes] == ["yes", "yes", "no"]
    assert {v["served"] for v in votes} == {"fake-1"}
