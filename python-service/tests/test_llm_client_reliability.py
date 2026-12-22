"""What the provider client does when a call or a reply goes wrong.

A vote that fails leaves its criterion to the other models, and two failures send the
paper to a person, so every failure that a second try can avoid costs reading time.
"""

import json
import time
from types import SimpleNamespace
from unittest.mock import MagicMock

import anthropic
import httpx
import openai
import pytest
import tenacity
from google.genai import errors as google_errors

from src.services import llm_client
from src.services.llm_client import UnusableReply, generate_json, parse_json_reply

SCHEMA = {"reasoning": "string", "decision": "boolean"}


@pytest.fixture(autouse=True)
def fresh_client_state(monkeypatch):
    """No waiting between attempts, and no refusals remembered from another test."""
    monkeypatch.setattr(llm_client, "_claude_refuses", {})
    for call in (
        llm_client._generate_json_claude_with_retry,
        llm_client._generate_json_openai_with_retry,
        llm_client._generate_json_gemini_with_retry,
    ):
        monkeypatch.setattr(call.retry, "wait", tenacity.wait_none())


def _claude(monkeypatch, answer):
    """The real Anthropic SDK over a made-up connection; answer(request body) -> response."""
    bodies = []

    def handler(request):
        bodies.append(json.loads(request.content))
        return answer(bodies[-1], len(bodies))

    client = anthropic.AsyncAnthropic(
        api_key="k", http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler))
    )
    monkeypatch.setattr(llm_client, "_get_anthropic_client", lambda: client)
    return bodies


def _message(text, stop_reason="end_turn"):
    return httpx.Response(
        200,
        json={
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "model": "claude-x",
            "content": [{"type": "text", "text": text}],
            "stop_reason": stop_reason,
            "stop_sequence": None,
            "usage": {"input_tokens": 1, "output_tokens": 1},
        },
    )


def _refused(message):
    return httpx.Response(
        400,
        json={"type": "error", "error": {"type": "invalid_request_error", "message": message}},
    )


GOOD = json.dumps({"reasoning": "r", "decision": True})


# --- Reading a reply ---


@pytest.mark.parametrize(
    "text",
    [
        '{"a": 1}',
        '```json\n{"a": 1}\n```',
        'Here is the result:\n{"a": 1}\nLet me know if you need more.',
        '  {"a": 1} trailing words with a } brace',
    ],
)
def test_reads_the_json_whatever_stands_around_it(text):
    assert parse_json_reply(text) == {"a": 1}


@pytest.mark.parametrize("text", ["", None, "no json here", '{"a": ', "[1, 2]"])
def test_an_unusable_reply_is_an_error_not_an_empty_answer(text):
    with pytest.raises(UnusableReply):
        parse_json_reply(text)


# --- Claude ---


@pytest.mark.asyncio
async def test_claude_answers_through_the_reply_schema(monkeypatch):
    bodies = _claude(monkeypatch, lambda body, n: _message(GOOD))

    result = await generate_json("claude", "claude-x", "prompt", response_schema=SCHEMA)

    assert result == {"reasoning": "r", "decision": True}
    fmt = bodies[0]["output_config"]["format"]
    assert fmt["type"] == "json_schema"
    assert fmt["schema"]["required"] == ["reasoning", "decision"]
    # The API refuses object schemas that allow other properties
    assert fmt["schema"]["additionalProperties"] is False
    assert bodies[0]["temperature"] == 0.1


@pytest.mark.asyncio
async def test_a_claude_model_without_schemas_is_asked_without_one_from_then_on(monkeypatch):
    def answer(body, n):
        if "output_config" in body:
            return _refused("output_config: this model does not support structured outputs")
        return _message(GOOD)

    bodies = _claude(monkeypatch, answer)
    assert (await generate_json("claude", "old", "p", response_schema=SCHEMA))["decision"] is True
    assert (await generate_json("claude", "old", "p", response_schema=SCHEMA))["decision"] is True

    assert ["output_config" in b for b in bodies] == [True, False, False]


@pytest.mark.asyncio
async def test_a_claude_model_that_takes_no_temperature_is_asked_without_one(monkeypatch):
    def answer(body, n):
        if "temperature" in body:
            return _refused("temperature: Extra inputs are not permitted for this model")
        return _message(GOOD)

    bodies = _claude(monkeypatch, answer)
    assert (await generate_json("claude", "new", "p", response_schema=SCHEMA))["decision"] is True
    assert "output_config" in bodies[-1] and "temperature" not in bodies[-1]


@pytest.mark.asyncio
async def test_another_bad_request_is_reported_as_it_is(monkeypatch):
    bodies = _claude(monkeypatch, lambda body, n: _refused("prompt is too long"))
    with pytest.raises(anthropic.BadRequestError, match="prompt is too long"):
        await generate_json("claude", "claude-x", "p", response_schema=SCHEMA)
    assert len(bodies) == 1


@pytest.mark.asyncio
async def test_a_reply_cut_off_is_asked_again_with_twice_the_room(monkeypatch):
    bodies = _claude(
        monkeypatch,
        lambda body, n: _message('{"reasoning": "so lo', "max_tokens")
        if n == 1
        else _message(GOOD),
    )
    result = await generate_json("claude", "c", "p", max_tokens=500, response_schema=SCHEMA)
    assert result["decision"] is True
    assert [b["max_tokens"] for b in bodies] == [500, 1000]


@pytest.mark.asyncio
async def test_after_two_unusable_replies_the_reason_is_reported(monkeypatch):
    bodies = _claude(monkeypatch, lambda body, n: _message("{", "max_tokens"))
    with pytest.raises(UnusableReply, match="cut off at 1000 tokens"):
        await generate_json("claude", "c", "p", max_tokens=500, response_schema=SCHEMA)
    assert len(bodies) == 2


# --- OpenAI ---


@pytest.mark.asyncio
async def test_openai_reasoning_that_used_up_the_room_is_asked_again(monkeypatch):
    caps = []

    def handler(request):
        body = json.loads(request.content)
        caps.append(body["max_output_tokens"])
        cut = len(caps) == 1
        return httpx.Response(
            200,
            json={
                "id": "resp_1",
                "object": "response",
                "created_at": 0,
                "status": "incomplete" if cut else "completed",
                "incomplete_details": {"reason": "max_output_tokens"} if cut else None,
                "model": "gpt-5-mini",
                "output": []
                if cut
                else [
                    {
                        "type": "message",
                        "id": "m",
                        "status": "completed",
                        "role": "assistant",
                        "content": [{"type": "output_text", "text": GOOD, "annotations": []}],
                    }
                ],
                "parallel_tool_calls": True,
                "tool_choice": "auto",
                "tools": [],
            },
        )

    client = openai.AsyncOpenAI(
        api_key="k", http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler))
    )
    monkeypatch.setattr(llm_client, "_get_openai_client", lambda: client)

    result = await generate_json("openai", "gpt-5-mini", "p", max_tokens=4000)
    assert result["decision"] is True
    assert caps == [4000, 8000]


# --- Gemini ---


def _gemini(monkeypatch, *answers):
    """Google's SDK, giving the answers one after the other (an exception is raised)."""
    client = MagicMock()
    client.models.generate_content = MagicMock(side_effect=list(answers))
    monkeypatch.setattr(llm_client, "_get_google_client", lambda: client)
    return client.models.generate_content


def _reply(text=GOOD, finish="STOP"):
    return SimpleNamespace(
        text=text,
        usage_metadata=None,
        candidates=[SimpleNamespace(finish_reason=SimpleNamespace(name=finish))],
    )


def _google_error(cls, code):
    return cls(code, {"error": {"code": code, "message": f"error {code}", "status": "X"}})


@pytest.mark.asyncio
@pytest.mark.parametrize("code", [429, 500, 503, 504])
async def test_a_busy_gemini_is_asked_again(monkeypatch, code):
    cls = google_errors.ClientError if code < 500 else google_errors.ServerError
    calls = _gemini(monkeypatch, _google_error(cls, code), _google_error(cls, code), _reply())

    result = await generate_json("gemini", "gemini-3.6-flash", "p", response_schema=SCHEMA)

    assert result["decision"] is True
    assert calls.call_count == 3


@pytest.mark.asyncio
async def test_a_gemini_error_that_stays_is_reported_after_six_attempts(monkeypatch):
    busy = [_google_error(google_errors.ServerError, 503) for _ in range(6)]
    calls = _gemini(monkeypatch, *busy)
    with pytest.raises(google_errors.ServerError, match="503"):
        await generate_json("gemini", "gemini-3.6-flash", "p")
    assert calls.call_count == 6


@pytest.mark.asyncio
async def test_a_wrong_gemini_key_is_not_tried_again(monkeypatch):
    calls = _gemini(monkeypatch, _google_error(google_errors.ClientError, 400))
    with pytest.raises(google_errors.ClientError):
        await generate_json("gemini", "gemini-3.6-flash", "p")
    assert calls.call_count == 1


@pytest.mark.asyncio
async def test_a_lost_connection_is_tried_again(monkeypatch):
    calls = _gemini(monkeypatch, httpx.RemoteProtocolError("server disconnected"), _reply())
    assert (await generate_json("gemini", "gemini-3.6-flash", "p"))["decision"] is True
    assert calls.call_count == 2


@pytest.mark.asyncio
async def test_a_gemini_call_that_hangs_is_given_up_and_tried_again(monkeypatch):
    monkeypatch.setattr(llm_client.settings, "llm_timeout_seconds", 0.05)
    calls = []

    def generate_content(**kwargs):
        calls.append(kwargs["config"].http_options.timeout)
        if len(calls) == 1:
            time.sleep(0.4)
        return _reply()

    client = SimpleNamespace(models=SimpleNamespace(generate_content=generate_content))
    monkeypatch.setattr(llm_client, "_get_google_client", lambda: client)

    assert (await generate_json("gemini", "gemini-3.6-flash", "p"))["decision"] is True
    # The request itself carries the limit too, in milliseconds
    assert calls == [50, 50]


@pytest.mark.asyncio
async def test_a_gemini_reply_cut_off_by_its_thinking_is_asked_again(monkeypatch):
    calls = _gemini(monkeypatch, _reply(text=None, finish="MAX_TOKENS"), _reply())
    assert (await generate_json("gemini", "gemini-3.6-flash", "p", max_tokens=400))["decision"]
    assert [c.kwargs["config"].max_output_tokens for c in calls.call_args_list] == [400, 800]


@pytest.mark.asyncio
async def test_a_blocked_gemini_reply_says_why(monkeypatch):
    _gemini(monkeypatch, _reply(text=None, finish="SAFETY"), _reply(text=None, finish="SAFETY"))
    with pytest.raises(UnusableReply, match="SAFETY"):
        await generate_json("gemini", "gemini-3.6-flash", "p")
