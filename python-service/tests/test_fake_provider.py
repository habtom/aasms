"""The fake models of the test mode."""

import pytest

from src.core import llm_provider
from src.core.fake_provider import FakeProvider, VariedFakeProvider
from src.services.inclusion_evaluation_service import InclusionEvaluationService
from src.services.multi_llm_voting_service import MultiLLMVotingService
from src.services.provider_trouble import ProviderTrouble
from src.services.screening_answers import ANSWER_SCHEMA


def _paper(n: int) -> dict:
    return {
        "title": f"Paper {n} on planning",
        "abstract": f"Agents plan long tasks. We present planner number {n} and test it in games.",
    }


async def _screen(papers: int, batch: bool = False):
    service = InclusionEvaluationService(
        voting_service=MultiLLMVotingService([VariedFakeProvider(v) for v in "abc"]),
        use_voting=True,
        batch_criteria=batch,
    )
    return [
        await service.evaluate_inclusion(_paper(n), ["I one", "I two"], ["E one"], ["RQ"])
        for n in range(papers)
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize("batch", [False, True])
async def test_varied_answers_cover_every_outcome_and_repeat(batch):
    first, second = await _screen(120, batch), await _screen(120, batch)

    def outcome(r):
        return "review" if r["needs_review"] else "include" if r["recommendation"] else "exclude"

    outcomes = [outcome(r) for r in first]
    assert {"review", "include", "exclude"} == set(outcomes)
    assert outcomes == [outcome(r) for r in second]
    votes = [
        v
        for r in first
        for c in r["inclusion_criteria"] + r["exclusion_criteria"]
        for v in c["voting_details"]["votes"]
    ]
    assert {v["provider"] for v in votes} == {"fake-a", "fake-b", "fake-c"}
    assert {v["decision"] for v in votes} == {True, False, None}
    # Most quotes come from the paper, a few do not
    checked = [v["quote_found"] for v in votes if v["quote_found"] is not None]
    assert 0.9 < sum(checked) / len(checked) < 1


def test_the_setting_chooses_the_fake_models(monkeypatch):
    monkeypatch.setattr(llm_provider.settings, "e2e_test_mode", True)
    monkeypatch.setattr(llm_provider.settings, "e2e_test_answers", "yes")
    assert not isinstance(llm_provider.get_llm_provider(), VariedFakeProvider)
    monkeypatch.setattr(llm_provider.settings, "e2e_test_answers", "varied")
    assert [p.model for p in llm_provider.get_voting_providers()] == ["fake-a", "fake-b", "fake-c"]


@pytest.mark.asyncio
async def test_a_title_can_ask_for_a_provider_without_credit_once():
    prompt = "Title: Plans of run 7 (no credit)\nAbstract: ..."
    with pytest.raises(ProviderTrouble) as met:
        await FakeProvider().generate_structured_output(prompt, response_schema=ANSWER_SCHEMA)
    assert met.value.lasting
    reply = await FakeProvider().generate_structured_output(prompt, response_schema=ANSWER_SCHEMA)
    assert reply["answer"] == "yes"
