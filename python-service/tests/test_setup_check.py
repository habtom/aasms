"""The setup check: the set-up without model calls, and a test call to each model."""

import pytest
from fastapi.testclient import TestClient

from src.core import rate_limiter
from src.core.usage import record_usage
from src.main import app
from src.services import setup_check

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


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    monkeypatch.setattr(rate_limiter, "_reported", {})
    monkeypatch.setattr(setup_check, "screening_config", lambda: CONFIG)


def test_the_report_names_keys_but_never_shows_them(monkeypatch):
    monkeypatch.setattr(setup_check.settings, "openai_api_key", "sk-secret")
    monkeypatch.setattr(setup_check.settings, "google_api_key", "")

    report = setup_check.setup_report()

    assert report["keys"]["openai"] is True
    assert report["keys"]["google"] is False
    assert "sk-secret" not in str(report)
    gemini = report["models"][1]
    assert gemini["preview"] is True
    assert report["models"][0]["limits"]["tokens"]["source"] in ("default", "setting")


@pytest.mark.asyncio
async def test_a_model_that_answers_is_ok(monkeypatch):
    async def fake_generate(provider, model, prompt, **kwargs):
        record_usage(provider, model, 30, 12, served=f"{model}-2025")
        return {"ok": True}

    monkeypatch.setattr(setup_check, "generate_json", fake_generate)

    result = await setup_check.test_model("openai", "gpt-5-mini")

    assert result["ok"] is True
    assert result["error"] is None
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
    assert (await setup_check.test_model("gemini", "x"))["error"].startswith("Unexpected reply")


def test_the_endpoints(monkeypatch):
    async def fake_generate(provider, model, prompt, **kwargs):
        return {"ok": True}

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
