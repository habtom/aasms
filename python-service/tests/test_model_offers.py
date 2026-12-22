"""Whether a model still exists is asked before a run, and a run without it is refused."""

import anthropic
import httpx
import openai
import pytest
from fastapi.testclient import TestClient
from google.genai import errors as google_errors

from src.api.routers import system
from src.core.config import settings
from src.main import app
from src.services import model_offers

client = TestClient(app)
ASK = model_offers._ask  # the real one, which conftest replaces for every other test


def _over(monkeypatch, handler):
    """The real SDKs of OpenAI and Anthropic over a made-up connection."""
    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    sdk = {"api_key": "k", "http_client": http}
    monkeypatch.setattr(model_offers, "_get_openai_client", lambda: openai.AsyncOpenAI(**sdk))
    monkeypatch.setattr(
        model_offers, "_get_anthropic_client", lambda: anthropic.AsyncAnthropic(**sdk)
    )
    monkeypatch.setattr(model_offers, "_ask", ASK)


@pytest.mark.asyncio
async def test_the_providers_say_whether_a_model_is_there(monkeypatch):
    asked = []

    def handler(request):
        asked.append(str(request.url))
        model = str(request.url).rsplit("/", 1)[-1]
        if model in ("gpt-5-mini", "claude-sonnet-4-5"):
            error = {"type": "not_found_error", "message": f"model: {model}"}
            return httpx.Response(404, json={"type": "error", "error": error})
        listed = {"id": model, "object": "model", "created": 0, "owned_by": "x", "type": "model"}
        named = {"display_name": model, "created_at": "2026-10-07T00:00:00Z"}
        return httpx.Response(200, json={**listed, **named})

    _over(monkeypatch, handler)
    assert await model_offers.offered("openai", "gpt-5-mini") is False
    assert await model_offers.offered("openai", "gpt-6.1-terra") is True
    assert await model_offers.offered("claude", "claude-sonnet-4-5") is False
    assert await model_offers.offered("claude", "claude-haiku-5-5") is True
    # The answer holds for a while
    assert await model_offers.offered("openai", "gpt-5-mini") is False
    assert asked == [
        "https://api.openai.com/v1/models/gpt-5-mini",
        "https://api.openai.com/v1/models/gpt-6.1-terra",
        "https://api.anthropic.com/v1/models/claude-sonnet-4-5",
        "https://api.anthropic.com/v1/models/claude-haiku-5-5",
    ]


@pytest.mark.asyncio
async def test_gemini_is_asked_too(monkeypatch):
    class Models:
        def get(self, model, config):
            if model == "gemini-1.5-flash":
                raise google_errors.ClientError(404, {"error": {"code": 404, "message": "gone"}})
            if model == "busy":
                raise google_errors.ServerError(503, {"error": {"code": 503, "message": "busy"}})

    google = type("Client", (), {"models": Models()})()
    monkeypatch.setattr(model_offers, "_get_google_client", lambda: google)
    monkeypatch.setattr(model_offers, "_ask", ASK)
    assert await model_offers.offered("gemini", "gemini-1.5-flash") is False
    assert await model_offers.offered("gemini", "gemini-3.8-flash") is True
    assert await model_offers.offered("gemini", "busy") is None


@pytest.mark.asyncio
async def test_a_provider_that_gives_no_answer_stops_nothing(monkeypatch):
    def handler(request):
        if "openai" in str(request.url):
            raise httpx.ConnectError("no network")
        return httpx.Response(401, json={"type": "error", "error": {"message": "wrong key"}})

    _over(monkeypatch, handler)
    models = [{"provider": "openai", "model": "a"}, {"provider": "claude", "model": "b"}]
    assert await model_offers.switched_off(models) is None


def _estimate(path, monkeypatch, gone=(), in_env=False):
    async def ask(provider, model):
        return model not in gone

    monkeypatch.setattr(model_offers, "_ask", ask)
    entry = {"provider": "openai", "temperature": None, "price": None}
    config = {"mode": "per_criterion", "voting": True, "test_mode": False}
    monkeypatch.setattr(settings, "openai_small_model", "gpt-5-mini")
    monkeypatch.setattr(settings, "openai_model", "gpt-large")
    named = {"openai_small_model", "openai_model"} if in_env else set()
    monkeypatch.setattr(settings, "__pydantic_fields_set__", named)
    monkeypatch.setattr(
        "src.services.screening_estimate.screening_config",
        lambda: {**config, "models": [{**entry, "model": "gpt-5-mini"}]},
    )
    monkeypatch.setattr(
        "src.services.classification_estimate.classification_config",
        lambda voting: {**config, "models": [{**entry, "model": "gpt-large"}]},
    )
    return client.post(path, json={"papers": [{"title": "T"}], "inclusion_criteria": ["I1: x"]})


@pytest.mark.parametrize(
    "path, model, setting",
    [
        ("/api/screening-estimate", "gpt-5-mini", "OPENAI_SMALL_MODEL"),
        ("/api/classification-estimate", "gpt-large", "OPENAI_MODEL"),
    ],
)
def test_no_run_with_a_model_that_was_switched_off(monkeypatch, path, model, setting):
    assert _estimate(path, monkeypatch).status_code == 200
    monkeypatch.setattr(model_offers, "_looked_up", {})
    refused = _estimate(path, monkeypatch, gone=(model,))
    assert refused.status_code == 409
    said = refused.json()["detail"]
    assert said.startswith(f"OpenAI does not offer {model} to your account, or no longer.")
    assert f"Name another model as {setting} in python-service/.env" in said
    # A line of an earlier version stands in the way of the new default
    said = _estimate(path, monkeypatch, gone=(model,), in_env=True).json()["detail"]
    assert f"Delete the line {setting} in python-service/.env" in said


def test_the_made_up_models_of_the_test_mode_are_not_looked_up(monkeypatch):
    async def ask(provider, model):
        raise AssertionError("nobody to ask")

    monkeypatch.setattr(model_offers, "_ask", ask)
    monkeypatch.setattr(system.screening_config.__globals__["settings"], "e2e_test_mode", True)
    asked = {"papers": [{"title": "T"}], "inclusion_criteria": ["I1: x"]}
    assert client.post("/api/screening-estimate", json=asked).status_code == 200
