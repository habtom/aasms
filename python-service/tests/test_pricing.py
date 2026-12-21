"""List prices, their corrections in MODEL_PRICES, and the cost of usage."""

import pytest

from src.core import pricing


@pytest.fixture
def prices(monkeypatch):
    """Sets MODEL_PRICES on the settings object the pricing module reads."""

    def set_prices(value: str):
        monkeypatch.setattr(pricing.settings, "model_prices", value)

    set_prices("")
    return set_prices


def test_a_model_with_a_date_suffix_takes_the_price_of_its_base_id(prices):
    assert pricing.model_price("claude-haiku-4-5-20251001") == {"input": 1.0, "output": 5.0}
    assert pricing.model_price("gpt-5-mini-2025-08-07") == {"input": 0.25, "output": 2.0}
    assert pricing.model_price("gpt-5.2-2025-12-11") == {"input": 1.75, "output": 14.0}
    assert pricing.model_price("gemini-3-flash-preview") == {"input": 0.5, "output": 3.0}


def test_the_default_models_of_the_service_have_a_price(prices):
    # The defaults as shipped, not the values a test or .env may have set
    fields = type(pricing.settings).model_fields
    for name in (
        "claude_model",
        "claude_small_model",
        "openai_model",
        "openai_small_model",
        "gemini_model",
        "gemini_small_model",
    ):
        model = fields[name].default
        assert pricing.model_price(model) is not None, model


def test_an_unknown_model_has_no_price(prices):
    assert pricing.model_price("some-new-model") is None
    assert pricing.model_price(None) is None
    # Only a date is cut off, never more of the name
    assert pricing.model_price("gpt-5-mini-extra") is None


def test_model_prices_corrects_and_adds_prices(prices):
    prices('{"gpt-5-mini": [0.2, 1.6], "my-model": {"input": 0.1, "output": 0.4}}')

    assert pricing.model_price("gpt-5-mini-2025-08-07") == {"input": 0.2, "output": 1.6}
    assert pricing.model_price("my-model") == {"input": 0.1, "output": 0.4}
    # The others keep their list price
    assert pricing.model_price("claude-haiku-4-5") == {"input": 1.0, "output": 5.0}


def test_unusable_model_prices_are_ignored(prices):
    prices("not json")
    assert pricing.model_price("gpt-5-mini") == {"input": 0.25, "output": 2.0}

    prices('["a list"]')
    assert pricing.model_price("gpt-5-mini") == {"input": 0.25, "output": 2.0}

    prices('{"gpt-5-mini": [-1, 2], "x": "free", "y": [1]}')
    assert pricing.model_price("gpt-5-mini") == {"input": 0.25, "output": 2.0}
    assert pricing.model_price("x") is None
    assert pricing.model_price("y") is None


def test_usage_cost():
    entry = {"input_tokens": 2_000_000, "output_tokens": 500_000}
    assert pricing.usage_cost(entry, {"input": 1.0, "output": 5.0}) == pytest.approx(4.5)
    assert pricing.usage_cost(entry, None) is None
