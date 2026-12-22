"""List prices of the models, for the cost of screening runs.

USD per million tokens, input and output, at the providers' standard (not batch) rates for
short prompts; this service sends at most some 40,000 tokens at a time. Output prices cover
reasoning and thinking tokens, which the providers bill as output. Prices change: set
MODEL_PRICES in .env to correct one or to add a model, as JSON, e.g.

    MODEL_PRICES={"claude-haiku-5-5": [0.1, 0.5], "my-model": {"input": 0.2, "output": 0.8}}

A model id with a date suffix (claude-haiku-4-5-20251001) takes the price of the id
without it.
"""

from __future__ import annotations

import json
import logging
import re

from src.core.config import settings

logger = logging.getLogger(__name__)

PRICES_AS_OF = "2026-12-22"

# Sources: platform.claude.com/docs/en/about-claude/pricing,
# developers.openai.com/api/docs/pricing, ai.google.dev/gemini-api/docs/pricing
DEFAULT_PRICES: dict[str, tuple[float, float]] = {
    # Anthropic
    "claude-haiku-5-5": (0.10, 0.50),
    "claude-haiku-4-5": (1.00, 5.00),
    "claude-sonnet-5-6": (2.00, 10.00),
    "claude-sonnet-5-5": (2.00, 10.00),
    "claude-sonnet-5": (2.00, 10.00),
    "claude-sonnet-4-6": (3.00, 15.00),
    "claude-opus-5-6": (4.00, 20.00),
    "claude-opus-5-5": (4.00, 20.00),
    "claude-opus-4-8": (5.00, 25.00),
    # OpenAI
    "gpt-6.2-sol": (2.00, 10.00),
    "gpt-6.1-sol": (2.00, 10.00),
    "gpt-6.1-terra": (1.00, 5.00),
    "gpt-6-luna": (0.10, 0.50),
    "gpt-5.6-terra": (2.00, 12.00),
    "gpt-5.6-luna": (0.20, 1.20),
    "gpt-5.4-mini": (0.75, 4.50),
    "gpt-5.2": (1.75, 14.00),
    # Google. Gemini 3.8 and 3.6 Flash cost half of this until the end of 2026; these are
    # the prices from 1 January 2027
    "gemini-3.8-flash": (1.50, 7.50),
    "gemini-3.6-flash": (1.50, 7.50),
    "gemini-4-hydrogen": (1.50, 7.50),
    "gemini-3.5-flash-lite": (0.30, 2.50),
    # The fake model of the test mode costs nothing
    "fake": (0.0, 0.0),
}

# A date at the end of a model id: -20251001 or -2025-12-11
_DATE_SUFFIX = re.compile(r"-(\d{8}|\d{4}-\d{2}-\d{2})$")


def _parse_price(value: object) -> tuple[float, float] | None:
    if isinstance(value, dict):
        value = [value.get("input"), value.get("output")]
    if isinstance(value, (list, tuple)) and len(value) == 2:
        try:
            price = (float(value[0]), float(value[1]))
        except (TypeError, ValueError):
            return None
        if price[0] >= 0 and price[1] >= 0:
            return price
    return None


def price_table() -> dict[str, tuple[float, float]]:
    """The default prices, with the corrections and additions from MODEL_PRICES."""
    table = dict(DEFAULT_PRICES)
    raw = settings.model_prices.strip()
    if not raw:
        return table
    try:
        overrides = json.loads(raw)
    except json.JSONDecodeError:
        logger.warning("MODEL_PRICES is not valid JSON; using the list prices")
        return table
    if not isinstance(overrides, dict):
        logger.warning("MODEL_PRICES must be a JSON object; using the list prices")
        return table
    for model, value in overrides.items():
        price = _parse_price(value)
        if price is None:
            logger.warning(f"MODEL_PRICES: no usable price for {model!r}, skipped")
            continue
        table[str(model)] = price
    return table


def model_price(model: str | None) -> dict[str, float] | None:
    """USD per million input and output tokens of a model; None if it is not known."""
    if not model:
        return None
    table = price_table()
    price = table.get(model) or table.get(_DATE_SUFFIX.sub("", model))
    if price is None:
        return None
    return {"input": price[0], "output": price[1]}


def usage_cost(entry: dict, price: dict[str, float] | None) -> float | None:
    """USD of one model's usage (input_tokens, output_tokens) at a price."""
    if price is None:
        return None
    return (
        entry.get("input_tokens", 0) * price["input"]
        + entry.get("output_tokens", 0) * price["output"]
    ) / 1_000_000
