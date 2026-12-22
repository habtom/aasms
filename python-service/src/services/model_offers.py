"""Whether the providers still offer the models this service is set to use.

Providers switch models off, often after little more than a year: OpenAI ended gpt-5-mini
on 11 December 2026, Anthropic claude-sonnet-4-5 on 30 November. A run with such a model
would fail on every one of its votes. The look-up costs nothing: no model is asked anything.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

import anthropic
import openai

from src.core.config import settings
from src.services.llm_client import (
    _gemini_threads,
    _get_anthropic_client,
    _get_google_client,
    _get_openai_client,
)

logger = logging.getLogger(__name__)

TIMEOUT_SECONDS = 5.0
# How long an answer holds, and how soon a provider that gave none is asked again
HOLDS_SECONDS = 600.0
ASK_AGAIN_SECONDS = 60.0

PROVIDER_NAMES = {"openai": "OpenAI", "claude": "Anthropic", "gemini": "Google"}

# (provider, model) -> when it was looked up, and what came out
_looked_up: dict[tuple[str, str], tuple[float, bool | None]] = {}


async def _ask(provider: str, model: str) -> bool | None:
    if provider == "openai":
        client = _get_openai_client().with_options(max_retries=0, timeout=TIMEOUT_SECONDS)
        try:
            await client.models.retrieve(model)
        except openai.NotFoundError:
            return False
        return True
    if provider == "claude":
        client = _get_anthropic_client().with_options(max_retries=0, timeout=TIMEOUT_SECONDS)
        try:
            await client.models.retrieve(model)
        except anthropic.NotFoundError:
            return False
        return True
    if provider == "gemini":
        client = _get_google_client()

        def look_up() -> bool:
            limit = {"http_options": {"timeout": int(TIMEOUT_SECONDS * 1000)}}
            try:
                client.models.get(model=model, config=limit)
            except Exception as e:
                if getattr(e, "code", None) == 404:
                    return False
                raise
            return True

        return await asyncio.get_running_loop().run_in_executor(_gemini_threads(), look_up)
    return None


async def offered(provider: str, model: str) -> bool | None:
    """Whether the provider offers the model to this account; None when it cannot be told."""
    now = time.monotonic()
    known = _looked_up.get((provider, model))
    if known:
        at, answer = known
        if now - at < (ASK_AGAIN_SECONDS if answer is None else HOLDS_SECONDS):
            return answer
    try:
        answer = await asyncio.wait_for(_ask(provider, model), TIMEOUT_SECONDS * 1.5)
    except Exception as e:
        # No connection or a wrong key: the test of the models says which
        logger.warning(f"could not look up {model}: {type(e).__name__}: {str(e)[:200]}")
        answer = None
    _looked_up[(provider, model)] = (now, answer)
    return answer


def setting_of(provider: str, model: str) -> str | None:
    """The setting in .env that names a model, e.g. OPENAI_SMALL_MODEL."""
    for name in (f"{provider}_small_model", f"{provider}_model"):
        if getattr(settings, name, None) == model:
            return name.upper()
    return None


async def switched_off(models: list[dict[str, Any]]) -> str | None:
    """What to say when a provider offers one of these models no more; None if all are there."""
    answers = await asyncio.gather(*(offered(m["provider"], m["model"]) for m in models))
    gone = [m for m, answer in zip(models, answers, strict=True) if answer is False]
    if not gone:
        return None
    said = [
        f"{PROVIDER_NAMES.get(m['provider'], m['provider'])} does not offer {m['model']} "
        "to your account, or no longer."
        for m in gone
    ]
    names = [n for m in gone if (n := setting_of(m["provider"], m["model"]))]
    where = f" as {' and '.join(names)}" if names else ""
    return (
        f"{' '.join(said)} Every vote of it would fail. Name another model{where} in "
        "python-service/.env and start the app again."
    )
