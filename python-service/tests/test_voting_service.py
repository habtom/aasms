"""Tests for the multi-LLM voting service."""

import pytest

from src.services.multi_llm_voting_service import (
    AggregatedVote,
    MultiLLMVotingService,
    VoteResult,
    VotingSummary,
)

# --- Constructor ---


def test_requires_minimum_two_providers(fake_provider_factory):
    with pytest.raises(ValueError, match="at least 2 providers"):
        MultiLLMVotingService([fake_provider_factory()])


def test_accepts_two_providers(fake_provider_factory):
    service = MultiLLMVotingService([fake_provider_factory(), fake_provider_factory()])
    assert len(service.providers) == 2


def test_provider_names_extracted(fake_provider_factory):
    service = MultiLLMVotingService([fake_provider_factory(), fake_provider_factory()])
    # FakeProvider -> "fake"
    assert service.provider_names == ["fake", "fake"]


# --- Voting Logic ---


@pytest.mark.asyncio
async def test_unanimous_positive(fake_provider_factory):
    providers = [fake_provider_factory(decision=True) for _ in range(3)]
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(
        prompt="test prompt",
        criterion="test criterion",
    )

    assert result.final_decision is True
    assert result.vote_count == 3
    assert result.total_voters == 3
    assert result.agreement_ratio == 1.0


@pytest.mark.asyncio
async def test_unanimous_negative(fake_provider_factory):
    providers = [fake_provider_factory(decision=False) for _ in range(3)]
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(
        prompt="test prompt",
        criterion="test criterion",
    )

    assert result.final_decision is False
    assert result.vote_count == 3
    assert result.agreement_ratio == 1.0


@pytest.mark.asyncio
async def test_majority_two_to_one(fake_provider_factory):
    providers = [
        fake_provider_factory(decision=True),
        fake_provider_factory(decision=True),
        fake_provider_factory(decision=False),
    ]
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    assert result.final_decision is True
    assert result.vote_count == 2
    assert result.total_voters == 3
    assert result.agreement_ratio == pytest.approx(2 / 3)


@pytest.mark.asyncio
async def test_majority_one_to_two(fake_provider_factory):
    providers = [
        fake_provider_factory(decision=True),
        fake_provider_factory(decision=False),
        fake_provider_factory(decision=False),
    ]
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    assert result.final_decision is False
    assert result.vote_count == 2


@pytest.mark.asyncio
async def test_tie_is_undecided_not_a_negative_vote(fake_provider_factory):
    """A 1:1 tie has no majority. Reading it as "not met" would exclude papers on half the votes."""
    providers = [
        fake_provider_factory(decision=True, reasoning="fits"),
        fake_provider_factory(decision=False, reasoning="does not fit"),
    ]
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    assert result.undecided is True
    assert result.final_decision is False  # placeholder only
    assert result.aggregated_confidence == 0.0
    assert "decide nothing (1 yes, 1 no)" in result.aggregated_reasoning
    assert "fits" in result.aggregated_reasoning and "does not fit" in result.aggregated_reasoning


@pytest.mark.asyncio
async def test_failed_vote_next_to_a_split_is_undecided(fake_provider_factory):
    """With three providers a tie only happens when a vote failed: 1:1 plus one error."""
    failing = fake_provider_factory()
    failing.set_error(RuntimeError("API timeout"))
    providers = [
        fake_provider_factory(decision=True),
        fake_provider_factory(decision=False),
        failing,
    ]
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    assert result.undecided is True
    assert result.failed_votes == 1


@pytest.mark.asyncio
async def test_majority_is_decided(fake_provider_factory):
    providers = [
        fake_provider_factory(decision=False),
        fake_provider_factory(decision=False),
        fake_provider_factory(decision=True),
    ]
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    assert result.undecided is False
    assert result.failed_votes == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "answers, undecided, met",
    [
        # More than half of the valid votes decide
        ([True, True, None], False, True),
        ([False, False, None], False, False),
        ([True, True, False], False, True),
        # "Unclear" is a vote for neither side
        ([True, None, None], True, False),
        ([False, None, None], True, False),
        ([True, False, None], True, False),
        ([None, None, None], True, False),
        ([True, None], True, False),
    ],
)
async def test_unclear_counts_for_neither_side(fake_provider_factory, answers, undecided, met):
    service = MultiLLMVotingService([fake_provider_factory(decision=a) for a in answers])

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    assert result.undecided is undecided
    assert result.final_decision is met
    assert result.unclear_votes == answers.count(None)
    assert result.failed_votes == 0


@pytest.mark.asyncio
async def test_the_reason_of_an_open_criterion_counts_the_answers(fake_provider_factory):
    service = MultiLLMVotingService(
        [
            fake_provider_factory(decision=True, reasoning="a planner is named"),
            fake_provider_factory(decision=None, reasoning="no word on the horizon"),
            fake_provider_factory(decision=None, reasoning="the abstract is short"),
        ]
    )

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    assert result.aggregated_reasoning.startswith("The votes decide nothing (1 yes, 2 unclear).")
    assert "no word on the horizon" in result.aggregated_reasoning
    summary = service.compute_voting_summary([result])
    assert summary.undecided_criteria == 1
    assert summary.unclear_votes == 2
    assert summary.failed_votes == 0


@pytest.mark.asyncio
async def test_quotes_are_checked_against_the_paper(fake_provider_factory):
    """A quote that is not in the title or abstract is flagged; the vote still counts."""
    right, wrong, none = (fake_provider_factory() for _ in range(3))
    base = {"explanation": "r", "answer": "yes", "confidence": 0.9}
    right.set_responses([{**base, "quote": "We present a hybrid planner"}])
    wrong.set_responses([{**base, "quote": "The planner was used in a factory"}])
    none.set_responses([{**base, "quote": ""}])
    service = MultiLLMVotingService([right, wrong, none])

    result = await service.vote_on_criterion(
        prompt="test",
        criterion="C1",
        source_content={"title": "T", "abstract": "We present a hybrid planner for robots."},
    )

    assert [v.quote_found for v in result.individual_votes] == [True, False, None]
    assert result.vote_count == 3
    assert service.compute_voting_summary([result]).quotes_not_found == 1
    assert result.individual_votes[0].to_dict()["quote"] == "We present a hybrid planner"


# --- Confidence Aggregation ---


@pytest.mark.asyncio
async def test_confidence_from_agreeing_voters_only(fake_provider_factory):
    providers = [
        fake_provider_factory(decision=True, confidence=0.9),
        fake_provider_factory(decision=True, confidence=0.7),
        fake_provider_factory(decision=False, confidence=0.95),
    ]
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    assert result.final_decision is True
    # Confidence from agreeing voters (0.9, 0.7), not the dissenter (0.95)
    assert result.aggregated_confidence == pytest.approx(0.8)


# --- Reasoning Aggregation ---


@pytest.mark.asyncio
async def test_reasoning_from_agreeing_voters(fake_provider_factory):
    providers = [
        fake_provider_factory(decision=True, reasoning="good paper"),
        fake_provider_factory(decision=True, reasoning="relevant topic"),
        fake_provider_factory(decision=False, reasoning="not relevant"),
    ]
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    assert "good paper" in result.aggregated_reasoning
    assert "relevant topic" in result.aggregated_reasoning
    assert "not relevant" not in result.aggregated_reasoning


# --- Error Handling ---


@pytest.mark.asyncio
async def test_one_provider_fails_still_votes(fake_provider_factory):
    """If one of three providers fails, the remaining two still produce a valid vote."""
    failing = fake_provider_factory()
    failing.set_error(RuntimeError("API error"))

    providers = [
        fake_provider_factory(decision=True),
        fake_provider_factory(decision=True),
        failing,
    ]
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    assert result.final_decision is True
    assert result.vote_count == 2
    assert result.total_voters == 3
    assert result.undecided is False
    assert result.failed_votes == 1


@pytest.mark.asyncio
async def test_empty_reply_is_a_failed_vote_not_a_negative_one(fake_provider_factory):
    """A reply that does not match the form must not become a silent "no".

    Counting it as a valid "criterion not met" vote would push every affected paper toward
    exclusion with no error visible anywhere.
    """
    malformed = fake_provider_factory(decision=True)
    malformed.set_responses([{}])

    providers = [fake_provider_factory(decision=True), malformed]
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    phantom = next(v for v in result.individual_votes if v.provider == "fake" and v.error)
    assert "'answer'" in phantom.error
    assert sum(1 for v in result.individual_votes if v.error is None) == 1


@pytest.mark.asyncio
async def test_empty_reply_does_not_fake_a_conflicted_vote(fake_provider_factory):
    """Two agreeing providers plus one malformed reply is unanimous, not a 2:1 split.

    The stratified verification step audits conflicted 2:1 votes, so a phantom negative
    would send manual review after disagreements that never happened.
    """
    malformed = fake_provider_factory(decision=True)
    malformed.set_responses([{}])

    providers = [
        fake_provider_factory(decision=True),
        fake_provider_factory(decision=True),
        malformed,
    ]
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    assert result.final_decision is True
    assert result.vote_count == 2
    assert result.total_voters == 3
    assert result.agreement_ratio == 1.0


@pytest.mark.asyncio
@pytest.mark.parametrize("answer", ["false", "maybe", None, 1, ""])
async def test_another_answer_is_a_failed_vote(fake_provider_factory, answer):
    odd = fake_provider_factory()
    odd.set_responses([{"answer": answer, "confidence": 0.9, "explanation": "x"}])
    service = MultiLLMVotingService([fake_provider_factory(), fake_provider_factory(), odd])

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    failed = [v for v in result.individual_votes if v.error]
    assert len(failed) == 1
    assert "yes, no or unclear" in failed[0].error
    assert result.vote_count == 2


@pytest.mark.asyncio
async def test_insufficient_valid_votes(fake_provider_factory):
    """If too many providers fail, returns failed result."""
    failing1 = fake_provider_factory()
    failing1.set_error(RuntimeError("fail1"))
    failing2 = fake_provider_factory()
    failing2.set_error(RuntimeError("fail2"))

    providers = [fake_provider_factory(decision=True), failing1, failing2]
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    assert result.final_decision is False
    assert result.vote_count == 0
    assert result.agreement_ratio == 0.0
    assert "Insufficient" in result.aggregated_reasoning
    # No decision was made, so the paper must not be excluded on this criterion
    assert result.undecided is True
    assert result.failed_votes == 2


@pytest.mark.asyncio
async def test_all_providers_fail(fake_provider_factory):
    failing1 = fake_provider_factory()
    failing1.set_error(RuntimeError("fail1"))
    failing2 = fake_provider_factory()
    failing2.set_error(RuntimeError("fail2"))

    service = MultiLLMVotingService([failing1, failing2])

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    assert result.final_decision is False
    assert result.agreement_ratio == 0.0
    assert result.undecided is True


# --- Batched Voting on All Criteria ---

SOURCE = {"title": "A study", "abstract": "Something relevant"}


def _evaluation(criterion_id: str, met: bool | None, reasoning: str = "because") -> dict:
    answer = "unclear" if met is None else "yes" if met else "no"
    return {"id": criterion_id, "explanation": reasoning, "answer": answer, "confidence": 0.8}


def _batch_reply(**decisions: bool | None) -> dict:
    return {"evaluations": [_evaluation(cid, d) for cid, d in decisions.items()]}


async def _vote_all(service, inclusion=("C1", "C2"), exclusion=("X1",)):
    return await service.vote_on_all_criteria(
        inclusion_criteria=list(inclusion),
        exclusion_criteria=list(exclusion),
        source_content=SOURCE,
        research_questions=["RQ1"],
    )


@pytest.mark.asyncio
async def test_batch_makes_one_call_per_provider_and_takes_the_majority_per_criterion(
    fake_provider_factory,
):
    providers = [fake_provider_factory() for _ in range(3)]
    providers[0].set_responses([_batch_reply(I1=True, I2=True, E1=False)])
    providers[1].set_responses([_batch_reply(I1=True, I2=False, E1=False)])
    providers[2].set_responses([_batch_reply(I1=False, I2=False, E1=True)])
    service = MultiLLMVotingService(providers)

    inclusion, exclusion = await _vote_all(service)

    assert [p.call_count for p in providers] == [1, 1, 1]
    assert [v.criterion for v in inclusion] == ["C1", "C2"]
    assert [v.final_decision for v in inclusion] == [True, False]
    assert [v.criterion for v in exclusion] == ["X1"]
    assert exclusion[0].final_decision is False
    assert all(v.vote_count == 2 and v.total_voters == 3 for v in inclusion + exclusion)


@pytest.mark.asyncio
async def test_batch_reads_exclusion_votes_by_id_not_by_position(fake_provider_factory):
    """Inclusion and exclusion criteria share one reply; E1 must never pick up I1's vote."""
    reply = {"evaluations": [_evaluation("E1", True), _evaluation("I1", False)]}
    providers = [fake_provider_factory() for _ in range(2)]
    for p in providers:
        p.set_responses([reply])
    service = MultiLLMVotingService(providers)

    inclusion, exclusion = await _vote_all(service, inclusion=("C1",), exclusion=("X1",))

    assert inclusion[0].final_decision is False
    assert exclusion[0].final_decision is True


@pytest.mark.asyncio
async def test_batch_entry_without_id_is_not_matched_to_any_criterion(fake_provider_factory):
    """A reply entry that names no criterion must not be read as the answer to every one."""
    unlabeled = fake_provider_factory()
    unlabeled.set_responses(
        [{"evaluations": [{"explanation": "?", "answer": "yes", "confidence": 0.9}]}]
    )
    providers = [fake_provider_factory(decision=False), fake_provider_factory(decision=False)]
    service = MultiLLMVotingService([*providers, unlabeled])

    inclusion, exclusion = await _vote_all(service)

    for vote in inclusion + exclusion:
        failed = [v for v in vote.individual_votes if v.error]
        assert len(failed) == 1
        assert "no evaluation" in failed[0].error
        assert vote.final_decision is False
        assert vote.agreement_ratio == 1.0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "broken_i1, expected_error",
    [
        ({"id": "I1", "explanation": "cut off"}, "answer"),
        ({"id": "I1", "answer": "true", "confidence": 0.9}, "answer"),
        ({"id": "I1", "answer": None, "confidence": 0.9}, "answer"),
        ({"id": "I1", "answer": "yes", "confidence": "high"}, "confidence"),
    ],
)
async def test_batch_malformed_evaluation_is_a_failed_vote(
    fake_provider_factory, broken_i1, expected_error
):
    """Same rules as the per-criterion path: another answer than yes, no or unclear, or a
    confidence that is not a number, is a failed vote, not a silent "no" (or "yes")."""
    malformed = fake_provider_factory()
    malformed.set_responses([{"evaluations": [broken_i1, _evaluation("I2", True)]}])
    providers = [fake_provider_factory(decision=True), fake_provider_factory(decision=True)]
    service = MultiLLMVotingService([*providers, malformed])

    inclusion, _ = await _vote_all(service, inclusion=("C1", "C2"), exclusion=())

    first = inclusion[0]
    assert any(v.error and expected_error in v.error for v in first.individual_votes)
    assert first.final_decision is True
    assert first.vote_count == 2
    assert first.agreement_ratio == 1.0
    assert inclusion[1].vote_count == 3


@pytest.mark.asyncio
async def test_batch_provider_error_fails_only_that_providers_votes(fake_provider_factory):
    failing = fake_provider_factory()
    failing.set_error(RuntimeError("rate limited"))
    service = MultiLLMVotingService(
        [fake_provider_factory(decision=True), fake_provider_factory(decision=True), failing]
    )

    inclusion, exclusion = await _vote_all(service)

    for vote in inclusion + exclusion:
        assert vote.final_decision is True
        assert vote.vote_count == 2
        assert [v.error for v in vote.individual_votes if v.error] == ["rate limited"]


@pytest.mark.asyncio
async def test_batch_reply_without_evaluations_list_fails_that_provider(fake_provider_factory):
    empty = fake_provider_factory()
    empty.set_responses([{}])
    service = MultiLLMVotingService([fake_provider_factory(), empty])

    inclusion, _ = await _vote_all(service, inclusion=("C1",), exclusion=())

    assert "Insufficient" in inclusion[0].aggregated_reasoning
    assert any("evaluations" in (v.error or "") for v in inclusion[0].individual_votes)


@pytest.mark.asyncio
async def test_batch_reply_without_ids_is_not_read_by_position(fake_provider_factory):
    """Even with one entry per criterion, unlabelled evaluations are not assigned by
    position: the model may have listed them in another order (here under another key)."""
    unlabeled = fake_provider_factory()
    unlabeled.set_responses(
        [
            {
                "evaluations": [
                    {"criterion": "E1", "explanation": "a", "answer": "yes", "confidence": 0.9},
                    {"criterion": "I1", "explanation": "b", "answer": "no", "confidence": 0.9},
                ]
            }
        ]
    )
    service = MultiLLMVotingService(
        [fake_provider_factory(decision=True), fake_provider_factory(decision=True), unlabeled]
    )

    inclusion, exclusion = await _vote_all(service, inclusion=("C1",), exclusion=("X1",))

    for vote in inclusion + exclusion:
        assert vote.vote_count == 2
        assert sum(1 for v in vote.individual_votes if v.error) == 1


@pytest.mark.asyncio
async def test_batch_duplicate_ids_are_ambiguous_and_fail(fake_provider_factory):
    """[I2, I2, E1] for criteria I1, I2, E1: neither I2 entry can be trusted for I2,
    and I1 has no answer at all."""
    confused = fake_provider_factory()
    confused.set_responses(
        [
            {
                "evaluations": [
                    _evaluation("I2", False),
                    _evaluation("I2", True),
                    _evaluation("E1", False),
                ]
            }
        ]
    )
    service = MultiLLMVotingService(
        [fake_provider_factory(decision=True), fake_provider_factory(decision=True), confused]
    )

    inclusion, exclusion = await _vote_all(service)

    assert [v.vote_count for v in inclusion] == [2, 2]
    assert all(sum(1 for v in vote.individual_votes if v.error) == 1 for vote in inclusion)
    assert exclusion[0].total_voters == 3
    assert not any(v.error for v in exclusion[0].individual_votes)


@pytest.mark.asyncio
async def test_batch_without_criteria_makes_no_calls(fake_provider_factory):
    providers = [fake_provider_factory(), fake_provider_factory()]
    service = MultiLLMVotingService(providers)

    assert await _vote_all(service, inclusion=(), exclusion=()) == ([], [])
    assert [p.call_count for p in providers] == [0, 0]


# --- Voting Summary ---


def test_compute_summary_empty(fake_provider_factory):
    service = MultiLLMVotingService([fake_provider_factory(), fake_provider_factory()])
    summary = service.compute_voting_summary([])

    assert summary.total_criteria_evaluated == 0
    assert summary.unanimous_decisions == 0
    assert summary.split_decisions == 0
    assert summary.overall_agreement_ratio == 0.0


def test_compute_summary_unanimous_and_split(fake_provider_factory):
    service = MultiLLMVotingService([fake_provider_factory(), fake_provider_factory()])

    votes = [
        AggregatedVote(
            criterion="C1",
            final_decision=True,
            vote_count=3,
            total_voters=3,
            agreement_ratio=1.0,
        ),
        AggregatedVote(
            criterion="C2",
            final_decision=False,
            vote_count=2,
            total_voters=3,
            agreement_ratio=2 / 3,
        ),
    ]

    summary = service.compute_voting_summary(votes)

    assert summary.total_criteria_evaluated == 2
    assert summary.unanimous_decisions == 1
    assert summary.split_decisions == 1
    assert summary.overall_agreement_ratio == pytest.approx((1.0 + 2 / 3) / 2)


def _votes(*decisions):
    """Votes for an AggregatedVote: True/False are valid votes, None is a failed vote."""
    return [
        VoteResult(provider=f"p{i}", decision=bool(d), confidence=0.9, reasoning="r")
        if d is not None
        else VoteResult(provider=f"p{i}", decision=False, confidence=0.0, reasoning="", error="x")
        for i, d in enumerate(decisions)
    ]


def test_compute_summary_keeps_failed_votes_apart_from_unanimous_and_split(
    fake_provider_factory,
):
    service = MultiLLMVotingService([fake_provider_factory(), fake_provider_factory()])
    votes = [
        # Every provider voted and all agree: unanimous
        AggregatedVote("C1", True, 3, 3, 1.0, individual_votes=_votes(True, True, True)),
        # Two agree, one failed: neither unanimous nor split
        AggregatedVote("C2", True, 2, 3, 1.0, individual_votes=_votes(True, True, None)),
        # Valid votes disagree 2:1: split
        AggregatedVote("C3", False, 2, 3, 2 / 3, individual_votes=_votes(False, False, True)),
        # One valid vote left: undecided, and its 0.0 agreement measures nothing
        AggregatedVote(
            "C4", False, 0, 3, 0.0, individual_votes=_votes(True, None, None), undecided=True
        ),
    ]

    summary = service.compute_voting_summary(votes)

    assert summary.unanimous_decisions == 1
    assert summary.split_decisions == 1
    assert summary.undecided_criteria == 1
    assert summary.failed_votes == 3
    assert summary.overall_agreement_ratio == pytest.approx((1.0 + 1.0 + 2 / 3) / 3)


def test_compute_summary_a_tie_is_undecided_not_split(fake_provider_factory):
    service = MultiLLMVotingService([fake_provider_factory(), fake_provider_factory()])
    tie = AggregatedVote(
        "C1", False, 1, 2, 0.5, individual_votes=_votes(True, False), undecided=True
    )

    summary = service.compute_voting_summary([tie])

    assert summary.split_decisions == 0
    assert summary.undecided_criteria == 1
    # The two valid votes really disagree, so the tie counts toward the agreement
    assert summary.overall_agreement_ratio == pytest.approx(0.5)


# --- Serialization ---


def test_vote_result_to_dict():
    vote = VoteResult(provider="claude", decision=True, confidence=0.9, reasoning="looks good")
    d = vote.to_dict()
    assert d["provider"] == "claude"
    assert d["decision"] is True
    assert d["error"] is None
    assert d["model"] is None


# --- Model recorded with each vote ---


def _providers_with_models(fake_provider_factory, *models, failing=None):
    providers = []
    for i, model in enumerate(models):
        provider = fake_provider_factory(decision=True)
        provider.model = model
        if failing == i:
            provider.set_error(RuntimeError("timeout"))
        providers.append(provider)
    return providers


@pytest.mark.asyncio
async def test_each_vote_records_the_model_that_cast_it(fake_provider_factory):
    providers = _providers_with_models(
        fake_provider_factory, "model-a-2025", "model-b-2025", "model-c-preview", failing=2
    )
    service = MultiLLMVotingService(providers)

    result = await service.vote_on_criterion(prompt="test", criterion="C1")

    # A failed vote keeps its model too, so failures can be traced to a model
    assert [v.model for v in result.individual_votes] == [
        "model-a-2025",
        "model-b-2025",
        "model-c-preview",
    ]
    assert result.to_dict()["individual_votes"][0]["model"] == "model-a-2025"


@pytest.mark.asyncio
async def test_batched_votes_record_the_model_too(fake_provider_factory):
    providers = _providers_with_models(fake_provider_factory, "model-a", "model-b")
    service = MultiLLMVotingService(providers)

    inclusion, exclusion = await service.vote_on_all_criteria(
        inclusion_criteria=["IC1"],
        exclusion_criteria=["EC1"],
        source_content={"title": "A study", "abstract": "Text"},
        research_questions=[],
    )

    for vote in inclusion + exclusion:
        assert [v.model for v in vote.individual_votes] == ["model-a", "model-b"]


def test_summary_lists_the_models_in_provider_order(fake_provider_factory):
    providers = _providers_with_models(fake_provider_factory, "model-a", "model-b")
    providers.append(fake_provider_factory())  # a provider without a model attribute
    service = MultiLLMVotingService(providers)

    assert service.compute_voting_summary([]).models_used == ["model-a", "model-b", "unknown"]
    assert service.compute_voting_summary([]).to_dict()["models_used"] == [
        "model-a",
        "model-b",
        "unknown",
    ]


def test_aggregated_vote_to_dict():
    vote = AggregatedVote(
        criterion="C1",
        final_decision=True,
        vote_count=2,
        total_voters=3,
        agreement_ratio=2 / 3,
        individual_votes=[
            VoteResult(provider="a", decision=True, confidence=0.9, reasoning="yes"),
        ],
    )
    d = vote.to_dict()
    assert len(d["individual_votes"]) == 1
    assert d["criterion"] == "C1"
    assert d["undecided"] is False
    assert d["failed_votes"] == 0


def test_voting_summary_to_dict():
    summary = VotingSummary(
        total_providers=3,
        providers_used=["claude", "openai", "gemini"],
        overall_agreement_ratio=0.85,
        total_criteria_evaluated=5,
        unanimous_decisions=3,
        split_decisions=2,
    )
    d = summary.to_dict()
    assert d["total_providers"] == 3
    assert d["providers_used"] == ["claude", "openai", "gemini"]
    assert d["undecided_criteria"] == 0
    assert d["failed_votes"] == 0


@pytest.mark.asyncio
async def test_batch_reads_unclear_answers_and_quotes(fake_provider_factory):
    providers = [fake_provider_factory() for _ in range(3)]
    for p in providers:
        reply = _batch_reply(I1=None, I2=True, E1=False)
        reply["evaluations"][1]["quote"] = "Something relevant"
        p.set_responses([reply])
    service = MultiLLMVotingService(providers)

    inclusion, exclusion = await _vote_all(service)

    assert [v.undecided for v in inclusion] == [True, False]
    assert inclusion[1].final_decision is True
    assert all(v.quote_found is True for v in inclusion[1].individual_votes)
    assert exclusion[0].undecided is False
