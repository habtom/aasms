"""What the service is set up with, and one small test call to each model.

The frontend's setup check page shows both, so a missing key, a model that no longer
exists or a limit that slows the screening shows before a screening starts.
"""

from __future__ import annotations

import asyncio
import time
from typing import Any

from src.core.config import settings
from src.core.llm_provider import available_providers
from src.core.pricing import PRICES_AS_OF
from src.core.rate_limiter import limits_with_sources
from src.core.usage import measure_usage
from src.core.version import code_version, screening_config
from src.services.llm_client import generate_json

# The rate limiter's name for each provider
LIMITER_KEYS = {"claude": "anthropic", "openai": "openai", "gemini": "gemini"}

TEST_PROMPT = 'This is a connection test. Reply with this JSON and nothing else: {"ok": true}'


def model_limits(provider: str, model: str) -> dict[str, Any] | None:
    """The requests and tokens per minute the service keeps to, and where each comes from."""
    key = LIMITER_KEYS.get(provider)
    if key is None:
        return None
    (rpm, rpm_source), (tpm, tpm_source) = limits_with_sources(key, model)
    return {
        "requests": {"per_minute": rpm, "source": rpm_source},
        "tokens": {"per_minute": tpm, "source": tpm_source},
    }


def setup_report() -> dict[str, Any]:
    """The set-up of now, without calling any model."""
    config = screening_config()
    return {
        "version": code_version(),
        "mode": config["mode"],
        "voting": config["voting"],
        "prompt_fingerprint": config["prompt_fingerprint"],
        "test_mode": config["test_mode"],
        "models": [
            {
                **entry,
                "limits": model_limits(entry["provider"], entry["model"]),
                # Preview models can change or be retired without notice
                "preview": "preview" in entry["model"],
            }
            for entry in config["models"]
        ],
        "keys": {
            "anthropic": bool(settings.anthropic_api_key),
            "openai": bool(settings.openai_api_key),
            "google": bool(settings.google_api_key),
        },
        "providers": available_providers(),
        "concurrency": settings.screening_concurrency,
        "rate_limits_auto": settings.rate_limits_auto,
        "prices_as_of": PRICES_AS_OF,
        "pdf_retrieval": {
            "contact_email": bool(settings.oa_contact_email),
            "semantic_scholar": bool(settings.semantic_scholar_api_key),
            "elsevier": bool(settings.elsevier_api_key),
            "ieee": bool(settings.ieee_api_key),
            "acm": bool(settings.acm_dl_cookie),
        },
    }


async def test_model(provider: str, model: str) -> dict[str, Any]:
    """One small call to a model the way the screening calls it, with what came back."""
    start = time.perf_counter()
    error: str | None = None
    with measure_usage() as meter:
        try:
            reply = await generate_json(
                provider,
                model,
                TEST_PROMPT,
                temperature=0.1,
                # Room for the hidden reasoning of GPT-5 models before the reply
                max_tokens=1000,
                response_schema={"ok": "boolean"},
            )
            if not (isinstance(reply, dict) and reply.get("ok") is True):
                error = f"Unexpected reply: {str(reply)[:200]}"
        except Exception as e:
            error = f"{type(e).__name__}: {str(e)[:300]}"
    usage = meter.as_list()
    entry = usage[0] if usage else {}
    return {
        "provider": provider,
        "model": model,
        "ok": error is None,
        "error": error,
        "seconds": round(time.perf_counter() - start, 2),
        "served": entry.get("served", []),
        "input_tokens": entry.get("input_tokens", 0),
        "output_tokens": entry.get("output_tokens", 0),
        # Read after the call, which may have reported the account's limits
        "limits": model_limits(provider, model),
    }


async def test_models() -> dict[str, Any]:
    """A test call to every model of the screening set-up, all at once."""
    config = screening_config()
    if config["test_mode"]:
        return {
            "test_mode": True,
            "models": [
                {
                    "provider": "fake",
                    "model": "fake",
                    "ok": True,
                    "error": None,
                    "seconds": 0.0,
                    "served": ["fake"],
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "limits": None,
                }
            ],
        }
    results = await asyncio.gather(
        *(test_model(entry["provider"], entry["model"]) for entry in config["models"])
    )
    return {"test_mode": False, "models": list(results)}
