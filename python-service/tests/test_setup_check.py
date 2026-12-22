"""The setup check: the set-up without model calls, and a test call to each model."""

import asyncio

import pytest
from fastapi.testclient import TestClient

from src.core import rate_limiter
from src.core.usage import record_usage
from src.main import app
from src.services import model_offers, setup_check
from src.services.screening_answers import ANSWER_SCHEMA

client = TestClient(app)

CONFIG = {
    "mode": "per_criterion",
    "voting": True,
    "prompt_fingerprint": "abc",
    "test_mode": False,
    "models": [
        {"provider": "openai", "model": "gpt-5-mini", "temperature": None, "price": None},
        {"provider": "gemini", "model": "gemini-3-flash-preview", "temperature": None},
    ],
}


LARGER = {"provider": "claude", "model": "claude-large", "temperature": None, "price": None}


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    monkeypatch.setattr(rate_limiter, "_reported", {})
    monkeypatch.setattr(setup_check, "screening_config", lambda: CONFIG)
    monkeypatch.setattr(setup_check, "classification_config", lambda voting: {"models": [LARGER]})


@pytest.mark.asyncio
async def test_the_report_names_keys_but_never_shows_them(monkeypatch):
    monkeypatch.setattr(setup_check.settings, "openai_api_key", "sk-secret")
    monkeypatch.setattr(setup_check.settings, "google_api_key", "")

    report = await setup_check.setup_report()

    assert report["keys"]["openai"] is True
    assert report["keys"]["google"] is False
    assert "sk-secret" not in str(report)
    gemini = report["models"][1]
    assert gemini["preview"] is True
    assert report["models"][0]["limits"]["tokens"]["source"] in ("default", "setting")


@pytest.mark.asyncio
async def test_the_report_says_which_model_is_switched_off(monkeypatch):
    async def ask(provider, model):
        return {"gpt-5-mini": False, "claude-large": None}.get(model, True)

    monkeypatch.setattr(model_offers, "_ask", ask)
    monkeypatch.setattr(setup_check.settings, "openai_small_model", "gpt-5-mini")

    report = await setup_check.setup_report()

    openai, gemini = report["models"]
    assert (openai["offered"], openai["setting"]) == (False, "OPENAI_SMALL_MODEL")
    assert gemini["offered"] is True
    assert report["classification_models"] == [{**LARGER, "offered": None, "setting": None}]


GOOD = {
    "quote": "We present a planner that breaks a task into steps",
    "answer": "yes",
    "explanation": "It presents a planner for household robots.",
    "confidence": 0.98,
}


@pytest.mark.asyncio
async def test_a_model_that_answers_is_ok(monkeypatch):
    """The test asks what the screening asks: same prompt, same form of reply."""

    async def fake_generate(provider, model, prompt, **kwargs):
        assert "A planner for household robots" in prompt
        assert "Reply with this JSON and nothing else" in prompt
        assert kwargs["response_schema"] == ANSWER_SCHEMA
        assert kwargs["max_tokens"] == 4000
        record_usage(provider, model, 30, 12, served=f"{model}-2025")
        return GOOD

    monkeypatch.setattr(setup_check, "generate_json", fake_generate)

    result = await setup_check.test_model("openai", "gpt-5-mini")

    assert result["ok"] is True
    assert result["error"] is None
    assert result["note"] is None
    assert result["answer"] == "yes"
    assert result["quote"].startswith("We present a planner")
    assert result["served"] == ["gpt-5-mini-2025"]
    assert (result["input_tokens"], result["output_tokens"]) == (30, 12)


@pytest.mark.asyncio
async def test_a_failing_model_says_why(monkeypatch):
    async def refused(provider, model, prompt, **kwargs):
        raise RuntimeError("404 model not found")

    async def odd(provider, model, prompt, **kwargs):
        return {}

    monkeypatch.setattr(setup_check, "generate_json", refused)
    result = await setup_check.test_model("gemini", "gemini-9-flash")
    assert result["ok"] is False
    assert "model not found" in result["error"]

    monkeypatch.setattr(setup_check, "generate_json", odd)
    result = await setup_check.test_model("gemini", "x")
    assert result["ok"] is False
    assert result["error"].startswith("malformed answer")


@pytest.mark.asyncio
async def test_a_model_that_keeps_somebody_waiting_is_given_up(monkeypatch):
    async def endless(provider, model, prompt, **kwargs):
        await asyncio.sleep(60)

    monkeypatch.setattr(setup_check, "generate_json", endless)
    monkeypatch.setattr(setup_check, "TEST_SECONDS", 0.01)
    result = await setup_check.test_model("claude", "claude-haiku-5-5")
    assert result["ok"] is False
    assert "Anthropic may be overloaded" in result["error"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "reply, note",
    [
        ({**GOOD, "answer": "unclear"}, 'It answered "unclear"'),
        ({**GOOD, "quote": "The robot was sold to 40 homes"}, "no quote that is in the test paper"),
        ({**GOOD, "quote": ""}, "no quote that is in the test paper"),
    ],
)
async def test_an_odd_answer_is_usable_but_noted(monkeypatch, reply, note):
    async def fake_generate(provider, model, prompt, **kwargs):
        return reply

    monkeypatch.setattr(setup_check, "generate_json", fake_generate)
    result = await setup_check.test_model("gemini", "x")
    assert result["ok"] is True
    assert note in result["note"]


def test_the_endpoints(monkeypatch):
    async def fake_generate(provider, model, prompt, **kwargs):
        return GOOD

    monkeypatch.setattr(setup_check, "generate_json", fake_generate)

    report = client.get("/api/setup-check")
    assert report.status_code == 200
    assert report.json()["mode"] == "per_criterion"

    tested = client.post("/api/setup-check/models")
    assert tested.status_code == 200
    assert [m["ok"] for m in tested.json()["models"]] == [True, True]


@pytest.mark.asyncio
async def test_test_mode_calls_nothing(monkeypatch):
    monkeypatch.setattr(setup_check, "screening_config", lambda: {**CONFIG, "test_mode": True})

    async def must_not_run(*args, **kwargs):
        raise AssertionError("no model call in test mode")

    monkeypatch.setattr(setup_check, "generate_json", must_not_run)
    result = await setup_check.test_models()
    assert result["test_mode"] is True
    assert result["models"][0]["ok"] is True
