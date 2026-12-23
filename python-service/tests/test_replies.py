"""The replies of the models are kept as they came, for the vote they belong to."""

import asyncio
import json

import pytest

from src.core.fake_provider import FAKE_VERSION, FakeProvider
from src.core.replies import keep_replies, last_reply, note_reply
from src.core.usage import measure_usage
from src.services.llm_client import UnusableReply
from src.services.multi_llm_voting_service import MultiLLMVotingService


def test_outside_a_vote_nothing_is_kept():
    note_reply("claude", "m", "lost")
    with keep_replies() as kept:
        pass
    assert kept == []


def test_replies_are_kept_in_their_order_and_the_last_one_counts():
    with keep_replies() as kept:
        note_reply("openai", "m", '{"answer": "ye', "m-2026-01")
        note_reply("openai", "m", '{"answer": "yes"}', "m-2026-01")
    assert [r.text for r in kept] == ['{"answer": "ye', '{"answer": "yes"}']
    assert last_reply(kept) == ('{"answer": "yes"}', "m-2026-01")


def test_no_reply_and_an_empty_one_are_none():
    assert last_reply([]) == (None, None)
    with keep_replies() as kept:
        note_reply("gemini", "m", None, 7)
    assert last_reply(kept) == (None, None)


@pytest.mark.asyncio
async def test_votes_cast_at_the_same_time_keep_their_own_replies():
    async def vote(name: str, wait: float) -> tuple[str | None, str | None]:
        with keep_replies() as kept:
            await asyncio.sleep(wait)
            note_reply("fake", name, f"reply of {name}", name)
            await asyncio.sleep(wait)
        return last_reply(kept)

    with keep_replies() as outer:
        got = await asyncio.gather(vote("a", 0.02), vote("b", 0.0), vote("c", 0.01))
    assert got == [("reply of a", "a"), ("reply of b", "b"), ("reply of c", "c")]
    assert outer == []


# --- A vote carries the reply it was read from ---


def _service(*providers: FakeProvider) -> MultiLLMVotingService:
    return MultiLLMVotingService(list(providers))


@pytest.mark.asyncio
async def test_each_vote_has_the_reply_it_was_read_from():
    yes, no = FakeProvider(decision=True), FakeProvider(decision=False, reasoning="not a study")
    result = await _service(yes, no).vote_on_criterion(prompt="p", criterion="C1")
    first, second = result.individual_votes
    assert json.loads(first.reply)["answer"] == "yes"
    assert json.loads(second.reply) == {
        "quote": "",
        "answer": "no",
        "explanation": "not a study",
        "confidence": 0.9,
    }
    assert first.served == second.served == FAKE_VERSION
    assert first.to_dict()["reply"] == first.reply
    assert first.to_dict()["served"] == FAKE_VERSION


class _Says(FakeProvider):
    """A provider whose model writes this text, which may be no answer at all."""

    def __init__(self, text: str, error: Exception | None = None):
        super().__init__()
        self.text, self.error = text, error

    async def generate_structured_output(self, prompt, **kwargs):
        note_reply("says", "says-model", self.text, "says-2026-12")
        if self.error:
            raise self.error
        return json.loads(self.text)


@pytest.mark.asyncio
async def test_a_failed_vote_keeps_what_the_model_wrote_instead():
    cut = _Says('{"quote": "we propose a planner", "answ', UnusableReply("cut off", cut_off=True))
    odd = _Says('{"answer": "perhaps", "confidence": 0.5}')
    result = await _service(cut, odd, FakeProvider()).vote_on_criterion(prompt="p", criterion="C")
    first, second, third = result.individual_votes
    assert (first.error, first.reply) == ("cut off", '{"quote": "we propose a planner", "answ')
    assert first.served == "says-2026-12"
    assert "malformed answer" in second.error
    assert second.reply == '{"answer": "perhaps", "confidence": 0.5}'
    assert third.error is None and json.loads(third.reply)["answer"] == "yes"


@pytest.mark.asyncio
async def test_a_provider_that_wrote_nothing_leaves_no_reply():
    silent = FakeProvider()
    silent.set_error(RuntimeError("no connection"))
    result = await _service(silent, FakeProvider()).vote_on_criterion(prompt="p", criterion="C")
    assert result.individual_votes[0].error == "no connection"
    assert result.individual_votes[0].reply is None
    assert result.individual_votes[0].served is None


@pytest.mark.asyncio
async def test_with_all_criteria_in_one_call_every_vote_has_the_one_reply():
    prompt_paper = {"title": "T", "abstract": "A"}
    good = FakeProvider(decision=True)
    broken = _Says("not json at all", UnusableReply("the reply was not valid JSON"))
    inclusion, exclusion = await _service(good, broken, FakeProvider()).vote_on_all_criteria(
        ["first", "second"], ["third"], prompt_paper, ["RQ"]
    )
    votes = [v for criterion in inclusion + exclusion for v in criterion.individual_votes]
    of_good = [v.reply for v in votes if v.provider == "fake"][::2]
    assert len(set(of_good)) == 1
    assert [e["id"] for e in json.loads(of_good[0])["evaluations"]] == ["I1", "I2", "E1"]
    of_broken = [v for v in votes if v.error]
    assert len(of_broken) == 3
    assert {v.reply for v in of_broken} == {"not json at all"}


@pytest.mark.asyncio
async def test_keeping_replies_does_not_change_what_is_counted():
    with measure_usage() as meter:
        await _service(FakeProvider(), FakeProvider()).vote_on_criterion(prompt="p", criterion="C")
    assert [(u["calls"], u["served"]) for u in meter.as_list()] == [(2, [FAKE_VERSION])]
