"""Tests for the inclusion evaluation service."""

import pytest

from src.services.inclusion_evaluation_service import (
    InclusionEvaluationService,
    decide_recommendation,
    screening_result,
)
from src.services.multi_llm_voting_service import MultiLLMVotingService

# --- Criteria Validation ---


class TestValidateCriteria:
    def test_valid_string_criteria(self):
        assert InclusionEvaluationService.validate_criteria(
            ["criterion 1", "criterion 2"], ["exclusion 1"]
        )

    def test_valid_dict_criteria(self):
        assert InclusionEvaluationService.validate_criteria(
            [{"criterion": "C1"}], [{"criterion": "E1"}]
        )

    def test_valid_mixed_criteria(self):
        assert InclusionEvaluationService.validate_criteria(
            ["string criterion", {"criterion": "dict criterion"}], []
        )

    def test_empty_criteria_lists_are_valid(self):
        assert InclusionEvaluationService.validate_criteria([], [])

    def test_rejects_non_list_inclusion(self):
        with pytest.raises(ValueError, match="must be a list"):
            InclusionEvaluationService.validate_criteria("not a list", [])

    def test_rejects_non_list_exclusion(self):
        with pytest.raises(ValueError, match="must be a list"):
            InclusionEvaluationService.validate_criteria([], "not a list")

    def test_rejects_empty_string_criterion(self):
        with pytest.raises(ValueError, match="empty string"):
            InclusionEvaluationService.validate_criteria([""], [])

    def test_rejects_whitespace_only_criterion(self):
        with pytest.raises(ValueError, match="empty string"):
            InclusionEvaluationService.validate_criteria(["  "], [])

    def test_rejects_dict_missing_criterion_key(self):
        with pytest.raises(ValueError, match="missing 'criterion' field"):
            InclusionEvaluationService.validate_criteria([{"text": "foo"}], [])

    def test_rejects_dict_with_empty_criterion(self):
        with pytest.raises(ValueError, match="empty or invalid"):
            InclusionEvaluationService.validate_criteria([{"criterion": ""}], [])

    def test_rejects_invalid_type(self):
        with pytest.raises(ValueError, match="must be a string or dict"):
            InclusionEvaluationService.validate_criteria([42], [])

    def test_validates_exclusion_criteria_too(self):
        with pytest.raises(ValueError, match="Exclusion criterion"):
            InclusionEvaluationService.validate_criteria([], [""])


# --- Constructor ---


def test_single_llm_mode(fake_provider):
    service = InclusionEvaluationService(llm_provider=fake_provider, use_voting=False)
    assert service.use_voting is False
    assert service.llm_provider is fake_provider


def test_voting_mode_with_service(fake_provider_factory):
    providers = [fake_provider_factory(), fake_provider_factory()]
    voting = MultiLLMVotingService(providers)
    service = InclusionEvaluationService(voting_service=voting, use_voting=True)
    assert service.use_voting is True


def test_raises_without_provider_in_single_mode():
    with pytest.raises(ValueError, match="Either llm_provider"):
        InclusionEvaluationService(llm_provider=None, use_voting=False)


# --- Single-LLM Evaluation ---


@pytest.mark.asyncio
async def test_single_llm_all_inclusion_met(fake_provider_factory):
    provider = fake_provider_factory(decision=True, confidence=0.9, reasoning="matches")
    service = InclusionEvaluationService(llm_provider=provider, use_voting=False)

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Something"},
        inclusion_criteria=["C1", "C2"],
        exclusion_criteria=[],
    )

    assert result["recommendation"] is True
    assert result["voting_enabled"] is False
    assert len(result["inclusion_criteria"]) == 2
    assert all(c["decision"] for c in result["inclusion_criteria"])


@pytest.mark.asyncio
async def test_single_llm_inclusion_not_met(fake_provider_factory):
    provider = fake_provider_factory(decision=False)
    service = InclusionEvaluationService(llm_provider=provider, use_voting=False)

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Something"},
        inclusion_criteria=["C1"],
        exclusion_criteria=[],
    )

    assert result["recommendation"] is False


@pytest.mark.asyncio
async def test_single_llm_exclusion_triggers_exclude(fake_provider_factory):
    """If exclusion criterion matches, recommendation is False regardless of inclusion."""
    provider = fake_provider_factory(decision=True)
    service = InclusionEvaluationService(llm_provider=provider, use_voting=False)

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Something"},
        inclusion_criteria=["C1"],
        exclusion_criteria=["E1"],
    )

    # inclusion=True, but exclusion=True too -> recommendation=False
    assert result["recommendation"] is False


@pytest.mark.asyncio
async def test_empty_criteria_defaults_to_include(fake_provider):
    service = InclusionEvaluationService(llm_provider=fake_provider, use_voting=False)

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Something"},
        inclusion_criteria=[],
        exclusion_criteria=[],
    )

    assert result["recommendation"] is True
    assert result["overall_confidence"] == 0.5  # default when no criteria


@pytest.mark.asyncio
async def test_single_llm_handles_dict_criteria(fake_provider_factory):
    provider = fake_provider_factory(decision=True)
    service = InclusionEvaluationService(llm_provider=provider, use_voting=False)

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Something"},
        inclusion_criteria=[{"criterion": "Must relate to AI"}],
        exclusion_criteria=[],
    )

    assert result["recommendation"] is True
    assert len(result["inclusion_criteria"]) == 1


@pytest.mark.asyncio
async def test_single_llm_provider_error_returns_failed_criterion(fake_provider_factory):
    provider = fake_provider_factory()
    provider.set_error(RuntimeError("API timeout"))
    service = InclusionEvaluationService(llm_provider=provider, use_voting=False)

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Something"},
        inclusion_criteria=["C1"],
        exclusion_criteria=[],
    )

    # The only criterion failed: no verdict, so the paper goes to review, not out
    assert result["recommendation"] is False
    assert result["needs_review"] is True
    assert result["inclusion_criteria"][0]["undecided"] is True
    assert "LLM error" in result["inclusion_criteria"][0]["reasoning"]


@pytest.mark.asyncio
@pytest.mark.parametrize("reply", [{}, {"decision": True}, {"answer": "maybe"}, {"answer": None}])
async def test_single_llm_malformed_reply_is_undecided_not_a_negative(fake_provider, reply):
    """A reply without a usable answer must not mean "not met"."""
    fake_provider.set_responses([reply])
    service = InclusionEvaluationService(llm_provider=fake_provider, use_voting=False)

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Something"},
        inclusion_criteria=["C1"],
        exclusion_criteria=[],
    )

    assert result["inclusion_criteria"][0]["undecided"] is True
    assert result["needs_review"] is True


# --- Voting-Mode Evaluation ---


@pytest.mark.asyncio
async def test_voting_mode_unanimous_include(fake_provider_factory):
    providers = [
        fake_provider_factory(decision=True, confidence=0.9),
        fake_provider_factory(decision=True, confidence=0.85),
        fake_provider_factory(decision=True, confidence=0.8),
    ]
    voting = MultiLLMVotingService(providers)
    service = InclusionEvaluationService(voting_service=voting, use_voting=True)

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Relevant"},
        inclusion_criteria=["C1"],
        exclusion_criteria=[],
    )

    assert result["recommendation"] is True
    assert result["needs_review"] is False
    assert result["voting_enabled"] is True
    assert result["voting_summary"] is not None
    assert result["voting_summary"]["unanimous_decisions"] == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("batch_criteria", [False, True])
async def test_voting_mode_failed_votes_send_the_paper_to_review(
    fake_provider_factory, batch_criteria
):
    """Two of three providers fail: the criterion has no verdict, so no exclusion."""
    failing1 = fake_provider_factory()
    failing1.set_error(RuntimeError("rate limited"))
    failing2 = fake_provider_factory()
    failing2.set_error(RuntimeError("rate limited"))
    voting = MultiLLMVotingService([fake_provider_factory(decision=True), failing1, failing2])
    service = InclusionEvaluationService(
        voting_service=voting, use_voting=True, batch_criteria=batch_criteria
    )

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Relevant"},
        inclusion_criteria=["C1"],
        exclusion_criteria=[],
    )

    assert result["recommendation"] is False
    assert result["needs_review"] is True
    criterion = result["inclusion_criteria"][0]
    assert criterion["undecided"] is True
    assert criterion["voting_details"]["failed_votes"] == 2
    assert result["voting_summary"]["undecided_criteria"] == 1
    assert result["voting_summary"]["failed_votes"] == 2


@pytest.mark.asyncio
async def test_voting_mode_one_failed_vote_still_decides(fake_provider_factory):
    """Two valid votes that agree are enough: one failed vote alone changes nothing."""
    failing = fake_provider_factory()
    failing.set_error(RuntimeError("timeout"))
    voting = MultiLLMVotingService(
        [fake_provider_factory(decision=True), fake_provider_factory(decision=True), failing]
    )
    service = InclusionEvaluationService(voting_service=voting, use_voting=True)

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Relevant"},
        inclusion_criteria=["C1"],
        exclusion_criteria=[],
    )

    assert result["recommendation"] is True
    assert result["needs_review"] is False
    # Two agreeing votes next to a failed one are not unanimous
    assert result["voting_summary"]["unanimous_decisions"] == 0
    assert result["voting_summary"]["split_decisions"] == 0
    assert result["voting_summary"]["failed_votes"] == 1


@pytest.mark.asyncio
async def test_voting_mode_exclusion_overrides(fake_provider_factory):
    providers = [
        fake_provider_factory(decision=True),
        fake_provider_factory(decision=True),
    ]
    voting = MultiLLMVotingService(providers)
    service = InclusionEvaluationService(voting_service=voting, use_voting=True)

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Something"},
        inclusion_criteria=["C1"],
        exclusion_criteria=["E1"],
    )

    # Both criteria match -> inclusion met BUT exclusion also met -> exclude
    assert result["recommendation"] is False


@pytest.mark.asyncio
async def test_voting_mode_batched_makes_one_call_per_provider(fake_provider_factory):
    providers = [fake_provider_factory(decision=True) for _ in range(3)]
    voting = MultiLLMVotingService(providers)
    service = InclusionEvaluationService(
        voting_service=voting, use_voting=True, batch_criteria=True
    )

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Something"},
        inclusion_criteria=["C1", {"criterion": "C2"}],
        exclusion_criteria=["E1"],
    )

    assert [p.call_count for p in providers] == [1, 1, 1]
    assert [c["criterion"] for c in result["inclusion_criteria"]] == ["C1", "C2"]
    assert [c["criterion"] for c in result["exclusion_criteria"]] == ["E1"]
    assert result["inclusion_criteria"][0]["voting_details"]["total_voters"] == 3
    # Inclusion met, but the exclusion criterion applies as well -> exclude
    assert result["recommendation"] is False
    assert result["voting_summary"]["unanimous_decisions"] == 3


@pytest.mark.asyncio
@pytest.mark.parametrize("setting, calls_per_provider", [(False, 3), (True, 1)])
async def test_voting_mode_follows_the_screening_batch_criteria_setting(
    fake_provider_factory, monkeypatch, setting, calls_per_provider
):
    from src.services import inclusion_evaluation_service as module

    monkeypatch.setattr(module.settings, "screening_batch_criteria", setting)
    providers = [fake_provider_factory(decision=True) for _ in range(3)]
    voting = MultiLLMVotingService(providers)
    service = InclusionEvaluationService(voting_service=voting, use_voting=True)

    await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Something"},
        inclusion_criteria=["C1", "C2"],
        exclusion_criteria=["E1"],
    )

    assert service.batch_criteria is setting
    assert [p.call_count for p in providers] == [calls_per_provider] * 3


# --- Confidence Aggregation ---


@pytest.mark.asyncio
async def test_overall_confidence_is_mean(fake_provider_factory):
    provider = fake_provider_factory(decision=True, confidence=0.8)
    service = InclusionEvaluationService(llm_provider=provider, use_voting=False)

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Something"},
        inclusion_criteria=["C1", "C2"],
        exclusion_criteria=["E1"],
    )

    # All criteria return confidence 0.8, mean should be 0.8
    assert result["overall_confidence"] == pytest.approx(0.8)


# --- Result Structure ---


@pytest.mark.asyncio
async def test_result_contains_expected_keys(fake_provider):
    service = InclusionEvaluationService(llm_provider=fake_provider, use_voting=False)

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Something"},
        inclusion_criteria=["C1"],
        exclusion_criteria=["E1"],
    )

    expected_keys = {
        "recommendation",
        "inclusion_reasoning",
        "exclusion_reasoning",
        "overall_confidence",
        "inclusion_criteria",
        "exclusion_criteria",
        "relevance_score",
        "context_response_id",
        "voting_enabled",
        "voting_summary",
        "needs_review",
        "usage",
    }
    assert set(result.keys()) == expected_keys


# --- Recommendation with undecided criteria ---


def _criterion(decision: bool, undecided: bool = False) -> dict:
    return {"criterion": "C", "decision": decision, "undecided": undecided}


@pytest.mark.parametrize(
    "inclusion, exclusion, expected",
    [
        # Every criterion decided: the usual rule
        ([_criterion(True)], [_criterion(False)], (True, False)),
        ([_criterion(False)], [], (False, False)),
        ([_criterion(True)], [_criterion(True)], (False, False)),
        ([], [], (True, False)),
        # A decided criterion already rules the paper out: excluded, whatever else failed
        ([_criterion(False), _criterion(False, undecided=True)], [], (False, False)),
        ([_criterion(False, undecided=True)], [_criterion(True)], (False, False)),
        # Otherwise the outcome hangs on the undecided criterion: human review
        ([_criterion(False, undecided=True)], [], (False, True)),
        ([_criterion(True)], [_criterion(False, undecided=True)], (False, True)),
        # Results from before this field existed count as decided
        ([{"criterion": "C", "decision": True}], [], (True, False)),
    ],
)
def test_decide_recommendation(inclusion, exclusion, expected):
    assert decide_recommendation(inclusion, exclusion) == expected


def test_screening_result_carries_the_review_flag():
    evaluation = {
        "recommendation": False,
        "needs_review": True,
        "overall_confidence": 0.4,
        "inclusion_reasoning": "In.",
        "exclusion_reasoning": "Ex.",
        "inclusion_criteria": [_criterion(False, undecided=True)],
        "exclusion_criteria": [],
    }

    assert screening_result(evaluation) == {
        "is_relevant": False,
        "needs_review": True,
        "confidence": 0.4,
        "reasoning": "In. Ex.",
        "inclusion_criteria": [_criterion(False, undecided=True)],
        "exclusion_criteria": [],
        "voting_enabled": False,
        "voting_summary": None,
        "usage": [],
    }


def test_screening_result_keeps_the_voting_summary():
    summary = {"split_decisions": 1, "unanimous_decisions": 2}
    evaluation = {
        "recommendation": True,
        "needs_review": False,
        "overall_confidence": 0.8,
        "inclusion_criteria": [],
        "exclusion_criteria": [],
        "voting_enabled": True,
        "voting_summary": summary,
    }

    result = screening_result(evaluation)

    assert result["voting_enabled"] is True
    assert result["voting_summary"] == summary


@pytest.mark.asyncio
async def test_single_llm_criterion_records_the_model(fake_provider):
    fake_provider.model = "model-x-2025"
    service = InclusionEvaluationService(llm_provider=fake_provider, use_voting=False)

    result = await service.evaluate_inclusion(
        source_content={"title": "Test", "abstract": "Something"},
        inclusion_criteria=["C1"],
        exclusion_criteria=[],
    )

    assert result["inclusion_criteria"][0]["model"] == "model-x-2025"


def test_overall_confidence_leaves_open_criteria_out():
    from src.services.inclusion_evaluation_service import _overall_confidence

    results = [
        {"confidence": 0.9, "undecided": False},
        {"confidence": 0.7, "undecided": False},
        {"confidence": 0.0, "undecided": True},
    ]
    assert _overall_confidence(results) == pytest.approx(0.8)
    assert _overall_confidence(results[2:]) == 0.0
