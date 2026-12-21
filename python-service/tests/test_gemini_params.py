"""What Gemini models are sent besides the prompt, by generation."""

import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from src.core import model_params
from src.core import version as version_module
from src.core.usage import measure_usage
from src.services import llm_client


def _client(monkeypatch, served="gemini-3.6-flash"):
    response = SimpleNamespace(
        text=json.dumps({"decision": True}),
        model_version=served,
        usage_metadata=SimpleNamespace(
            prompt_token_count=100, candidates_token_count=20, thoughts_token_count=30
        ),
    )
    client = MagicMock()
    client.models.generate_content = MagicMock(return_value=response)
    monkeypatch.setattr(llm_client, "_get_google_client", lambda: client)
    return client


def _config(client):
    return client.models.generate_content.call_args.kwargs["config"]


@pytest.mark.asyncio
async def test_gemini_3_gets_a_thinking_level_and_no_temperature(monkeypatch):
    monkeypatch.setattr(model_params.settings, "gemini_thinking_level", "low")
    client = _client(monkeypatch)

    with measure_usage() as meter:
        await llm_client._generate_json_gemini("gemini-3.6-flash", "prompt", 0.1, 4000, None)

    config = _config(client)
    assert config.temperature is None
    assert config.thinking_config.thinking_level.value == "LOW"
    assert config.thinking_config.thinking_budget is None
    assert config.max_output_tokens == 4000
    # The model that answered, as the API names it
    assert meter.as_list()[0]["served"] == ["gemini-3.6-flash"]


@pytest.mark.asyncio
async def test_without_a_level_gemini_3_thinks_at_its_own_default(monkeypatch):
    monkeypatch.setattr(model_params.settings, "gemini_thinking_level", "")
    client = _client(monkeypatch)

    await llm_client._generate_json_gemini("gemini-3.8-flash", "prompt", 0.1, 4000, None)

    assert _config(client).thinking_config is None
    assert _config(client).temperature is None


@pytest.mark.asyncio
async def test_older_gemini_keeps_its_temperature_and_thinking_budget(monkeypatch):
    client = _client(monkeypatch, served="gemini-2.5-flash")

    await llm_client._generate_json_gemini("gemini-2.5-flash", "prompt", 0.1, 4000, None)

    config = _config(client)
    assert config.temperature == 0.1
    assert config.thinking_config.thinking_budget == 512
    assert config.thinking_config.thinking_level is None


@pytest.mark.asyncio
async def test_a_routed_model_shows_as_served(monkeypatch):
    _client(monkeypatch, served="gemini-3.8-flash")

    with measure_usage() as meter:
        await llm_client._generate_json_gemini("gemini-3.7-flash", "p", 0.1, 4000, None)

    entry = meter.as_list()[0]
    assert entry["model"] == "gemini-3.7-flash"
    assert entry["served"] == ["gemini-3.8-flash"]


def test_the_screening_set_up_records_what_gemini_is_sent(monkeypatch):
    monkeypatch.setattr(model_params.settings, "gemini_thinking_level", "low")
    assert version_module._model_entry("gemini", "gemini-3.6-flash") == {
        "provider": "gemini",
        "model": "gemini-3.6-flash",
        "temperature": None,
        "price": {"input": 1.5, "output": 7.5},
        "thinking_level": "low",
    }
    assert version_module._model_entry("gemini", "gemini-2.5-flash") == {
        "provider": "gemini",
        "model": "gemini-2.5-flash",
        "temperature": 0.1,
        "price": {"input": 0.3, "output": 2.5},
        "thinking_budget": 512,
    }


def test_the_default_gemini_model_is_stable():
    fields = type(model_params.settings).model_fields
    for name in ("gemini_model", "gemini_small_model"):
        assert "preview" not in fields[name].default
