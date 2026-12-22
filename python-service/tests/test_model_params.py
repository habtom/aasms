"""What differs between models: a new one must not be sent what it refuses."""

import pytest

from src.core import model_params
from src.core.config import Settings


@pytest.mark.parametrize(
    "provider, model, takes",
    [
        ("claude", "claude-3-5-haiku-20241022", True),
        ("claude", "claude-sonnet-4-20250514", True),
        ("claude", "claude-haiku-4-5-20251001", True),
        ("claude", "claude-sonnet-4-6", True),
        ("claude", "claude-opus-4-7", False),
        ("claude", "claude-opus-4-8", False),
        ("claude", "claude-haiku-5-5", False),
        ("claude", "claude-sonnet-5", False),
        ("openai", "gpt-4.1-mini-2025-04-14", True),
        ("openai", "gpt-5.2-2025-12-11", False),
        ("openai", "gpt-6.1-terra", False),
        ("openai", "o3-2025-04-16", False),
        ("gemini", "gemini-2.5-flash", True),
        ("gemini", "gemini-3.8-flash", False),
        ("gemini", "gemini-4-hydrogen", False),
    ],
)
def test_only_older_models_take_a_temperature(provider, model, takes):
    assert model_params.takes_temperature(provider, model) is takes


def test_the_reasoning_effort_goes_to_models_that_reason(monkeypatch):
    monkeypatch.setattr(model_params.settings, "openai_reasoning_effort", " Low ")
    assert model_params.openai_effort("gpt-6.1-terra") == "low"
    assert model_params.openai_effort("gpt-4.1") is None
    monkeypatch.setattr(model_params.settings, "openai_reasoning_effort", "")
    assert model_params.openai_effort("gpt-6.1-terra") is None


def test_no_default_model_is_one_that_was_switched_off():
    """Those whose end the providers had announced by 22 December 2026."""
    ended = ("gpt-5-", "gpt-5.1", "gpt-4", "o3", "claude-3", "claude-sonnet-4", "claude-opus-4-5")
    rerouted = ("gemini-2", "gemini-3.5-flash", "gemini-3.7-flash", "gemini-4-argon")
    for name, field in Settings.model_fields.items():
        if name.endswith("_model"):
            model = field.default
            assert not model.startswith(ended) and model not in rerouted, name
