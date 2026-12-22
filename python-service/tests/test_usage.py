"""Token usage: the meter, what each provider's API reports, and the paper's result."""

import asyncio
import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import anthropic
import httpx
import openai
import pytest

from src.core.fake_provider import FakeProvider
from src.core.usage import UsageMeter, measure_usage, record_usage, usage_before
from src.services import llm_client
from src.services.inclusion_evaluation_service import (
    InclusionEvaluationService,
    screening_result,
)
from src.services.llm_client import UnusableReply
from src.services.multi_llm_voting_service import MultiLLMVotingService

# --- The meter ---


def test_calls_outside_a_measurement_are_not_counted():
    record_usage("claude", "m", 10, 5)
    with measure_usage() as meter:
        pass
    assert meter.as_list() == []


def test_a_measurement_adds_up_calls_per_model():
    with measure_usage() as meter:
        record_usage("claude", "haiku", 10, 5)
        record_usage("claude", "haiku", 20, 7)
        record_usage("openai", "mini", 3, 30, 25)

    assert meter.as_list() == [
        {
            "provider": "claude",
            "model": "haiku",
            "calls": 2,
            "input_tokens": 30,
            "output_tokens": 12,
            "reasoning_tokens": 0,
            "served": [],
        },
        {
            "provider": "openai",
            "model": "mini",
            "calls": 1,
            "input_tokens": 3,
            "output_tokens": 30,
            "reasoning_tokens": 25,
            "served": [],
        },
    ]


def test_missing_or_odd_counts_count_as_zero():
    with measure_usage() as meter:
        record_usage("gemini", "flash", None, "12", -3)
    assert meter.as_list()[0]["input_tokens"] == 0
    assert meter.as_list()[0]["output_tokens"] == 0
    assert meter.as_list()[0]["calls"] == 1


def test_an_inner_measurement_also_counts_in_the_outer_one():
    with measure_usage() as outer:
        record_usage("claude", "m", 1, 1)
        with measure_usage() as inner:
            record_usage("claude", "m", 10, 10)
        record_usage("claude", "m", 100, 100)

    assert inner.as_list()[0]["input_tokens"] == 10
    assert outer.as_list()[0]["input_tokens"] == 111
    assert outer.as_list()[0]["calls"] == 3


def test_an_error_tells_what_was_used_before_it():
    with pytest.raises(RuntimeError) as failed:
        try:
            with measure_usage():
                record_usage("claude", "m", 10, 2)
                raise ValueError("odd")
        except ValueError as e:
            raise RuntimeError("the paper failed") from e
    assert usage_before(failed.value)[0]["input_tokens"] == 10
    assert usage_before(ValueError("not measured")) == []


@pytest.mark.asyncio
async def test_tasks_inside_a_measurement_count_in_it_and_parallel_ones_stay_apart():
    async def call(tokens: int):
        await asyncio.sleep(0)
        record_usage("claude", "m", tokens, 0)

    async def paper(tokens: int) -> UsageMeter:
        with measure_usage() as meter:
            await asyncio.gather(call(tokens), call(tokens))
        return meter

    first, second = await asyncio.gather(paper(1), paper(100))

    assert first.as_list()[0]["input_tokens"] == 2
    assert second.as_list()[0]["input_tokens"] == 200


# --- What the providers' APIs report ---


def _anthropic_client(monkeypatch, body: dict, headers: dict | None = None):
    """The real Anthropic SDK, answering from a canned HTTP response."""

    def handler(request):
        return httpx.Response(200, json=body, headers=headers or {})

    client = anthropic.AsyncAnthropic(
        api_key="k", http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler))
    )
    monkeypatch.setattr(llm_client, "_get_anthropic_client", lambda: client)


def _openai_client(monkeypatch, output_text: str, usage: dict, headers: dict | None = None):
    """The real OpenAI SDK, answering from a canned HTTP response."""
    body = {
        "id": "resp_1",
        "object": "response",
        "created_at": 0,
        "status": "completed",
        "model": "gpt-5-mini-2025-08-07",
        "output": [
            {
                "type": "message",
                "id": "msg_1",
                "status": "completed",
                "role": "assistant",
                "content": [{"type": "output_text", "text": output_text, "annotations": []}],
            }
        ],
        "parallel_tool_calls": True,
        "tool_choice": "auto",
        "tools": [],
        "usage": usage,
    }

    def handler(request):
        return httpx.Response(200, json=body, headers=headers or {})

    client = openai.AsyncOpenAI(
        api_key="k", http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler))
    )
    monkeypatch.setattr(llm_client, "_get_openai_client", lambda: client)


@pytest.mark.asyncio
async def test_claude_reports_input_and_output_tokens(monkeypatch):
    _anthropic_client(
        monkeypatch,
        {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "model": "claude-haiku-x-20251001",
            "content": [{"type": "text", "text": json.dumps({"decision": True})}],
            "stop_reason": "end_turn",
            "stop_sequence": None,
            "usage": {"input_tokens": 120, "output_tokens": 45},
        },
    )

    with measure_usage() as meter:
        result = await llm_client._generate_json_claude("claude-haiku-x", "prompt", 0.1, 100)

    assert result == {"decision": True}
    assert meter.as_list() == [
        {
            "provider": "claude",
            "model": "claude-haiku-x",
            "calls": 1,
            "input_tokens": 120,
            "output_tokens": 45,
            "reasoning_tokens": 0,
            # The model version that answered, as the API names it
            "served": ["claude-haiku-x-20251001"],
        }
    ]


@pytest.mark.asyncio
async def test_openai_counts_reasoning_as_output(monkeypatch):
    _openai_client(
        monkeypatch,
        json.dumps({"decision": False}),
        {
            "input_tokens": 300,
            "output_tokens": 900,
            "total_tokens": 1200,
            "input_tokens_details": {"cached_tokens": 0},
            "output_tokens_details": {"reasoning_tokens": 700},
        },
    )

    with measure_usage() as meter:
        await llm_client._generate_json_openai("gpt-5-mini-x", "prompt", 0.1, 4000, None)

    entry = meter.as_list()[0]
    assert (entry["input_tokens"], entry["output_tokens"], entry["reasoning_tokens"]) == (
        300,
        900,
        700,
    )
    assert entry["served"] == ["gpt-5-mini-2025-08-07"]


@pytest.mark.asyncio
async def test_an_unreadable_reply_still_counts_its_tokens(monkeypatch):
    _openai_client(
        monkeypatch,
        "not json",
        {
            "input_tokens": 10,
            "output_tokens": 20,
            "total_tokens": 30,
            "input_tokens_details": {"cached_tokens": 0},
            "output_tokens_details": {"reasoning_tokens": 0},
        },
    )

    with measure_usage() as meter, pytest.raises(UnusableReply, match="not valid JSON"):
        await llm_client._generate_json_openai("m", "p", 0.1, 100, None)

    assert meter.as_list()[0]["output_tokens"] == 20


@pytest.mark.asyncio
async def test_gemini_bills_thinking_as_output(monkeypatch):
    response = SimpleNamespace(
        text=json.dumps({"decision": True}),
        usage_metadata=SimpleNamespace(
            prompt_token_count=200, candidates_token_count=60, thoughts_token_count=400
        ),
    )
    client = MagicMock()
    client.models.generate_content = MagicMock(return_value=response)
    monkeypatch.setattr(llm_client, "_get_google_client", lambda: client)

    with measure_usage() as meter:
        await llm_client._generate_json_gemini("gemini-flash-x", "prompt", 0.1, 4000, None)

    entry = meter.as_list()[0]
    assert (entry["input_tokens"], entry["output_tokens"], entry["reasoning_tokens"]) == (
        200,
        460,
        400,
    )


# --- The paper's result ---


@pytest.mark.asyncio
async def test_the_evaluation_of_a_paper_reports_its_usage():
    voting = MultiLLMVotingService([FakeProvider(), FakeProvider(), FakeProvider()])
    service = InclusionEvaluationService(
        voting_service=voting, use_voting=True, batch_criteria=False
    )

    result = await service.evaluate_inclusion(
        source_content={"title": "T", "abstract": "A"},
        inclusion_criteria=["C1", "C2"],
        exclusion_criteria=["E1"],
        research_questions=["RQ1"],
    )

    # Three criteria, three voters: nine calls of the fake model
    assert len(result["usage"]) == 1
    assert result["usage"][0]["calls"] == 9
    assert result["usage"][0]["output_tokens"] == 9 * 40
    assert screening_result(result)["usage"] == result["usage"]


@pytest.mark.asyncio
async def test_papers_screened_at_the_same_time_keep_their_own_usage():
    voting = MultiLLMVotingService([FakeProvider(), FakeProvider()])
    service = InclusionEvaluationService(
        voting_service=voting, use_voting=True, batch_criteria=False
    )

    async def screen(criteria: list[str]):
        return await service.evaluate_inclusion(
            source_content={"title": "T", "abstract": "A"},
            inclusion_criteria=criteria,
            exclusion_criteria=[],
        )

    one, three = await asyncio.gather(screen(["C1"]), screen(["C1", "C2", "C3"]))

    assert one["usage"][0]["calls"] == 2
    assert three["usage"][0]["calls"] == 6
