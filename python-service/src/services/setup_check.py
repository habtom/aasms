"""What the service is set up with, and one small test call to each model.

The frontend's setup check page shows both, so a missing key, a model that no longer
exists or a limit that slows the screening shows before a screening starts.
"""

from __future__ import annotations

import asyncio
import time
from typing import Any

from src.core.config import settings
from src.core.llm_provider import available_providers, voting_available
from src.core.pricing import PRICES_AS_OF
from src.core.prompts import build_per_criterion_prompt
from src.core.provider_names import PROVIDER_NAMES, replace_models
from src.core.rate_limiter import limits_with_sources
from src.core.usage import measure_usage
from src.core.version import classification_config, code_version, screening_config
from src.services.llm_client import generate_json
from src.services.model_offers import offered
from src.services.provider_trouble import ProviderTrouble
from src.services.screening_answers import ANSWER_SCHEMA, answer_word, read_answer

# The rate limiter's name for each provider
LIMITER_KEYS = {"claude": "anthropic", "openai": "openai", "gemini": "gemini"}

# A made-up paper and a question it answers plainly, asked exactly as the screening asks:
# the same prompt, reply form and token limit
TEST_PAPER = {
    "title": "A planner for household robots",
    "abstract": (
        "Household robots must carry out long tasks. We present a planner that breaks a task "
        "into steps and repairs the plan when a step fails. In 40 kitchen tasks it completed "
        "31, against 18 for the best earlier planner."
    ),
    "venue": "Made-up Journal of Robotics",
    "publication_date": "2025",
}
TEST_CRITERION = "The paper presents a planner for robots."
TEST_QUESTIONS = ["Which planners for robots have been proposed?"]
# Somebody waits for the test; a screening is more patient
TEST_SECONDS = 90


def model_limits(provider: str, model: str) -> dict[str, Any] | None:
    """The requests and tokens per minute the service keeps to, and where each comes from."""
    key = LIMITER_KEYS.get(provider)
    if key is None:
        return None
    (rpm, rpm_source), (tpm, tpm_source) = limits_with_sources(key, model)
    return {
        "requests": {"per_minute": rpm, "source": rpm_source},
        # Anthropic's limit is on what a model writes, the others' on the whole call
        "tokens": {"per_minute": tpm, "source": tpm_source, "written": provider == "claude"},
    }


async def _named(entry: dict[str, Any]) -> dict[str, Any]:
    """A model with whether its provider still offers it, and what to do if not."""
    provider, model = entry["provider"], entry["model"]
    there = await offered(provider, model)
    advice = replace_models([(provider, model)]) if there is False else None
    return {**entry, "offered": there, "advice": advice}


async def setup_report() -> dict[str, Any]:
    """The set-up of now, without calling any model."""
    config = screening_config()
    models = config["models"]
    larger = classification_config(voting_available())["models"]
    if not config["test_mode"]:
        found = await asyncio.gather(*(_named(m) for m in [*models, *larger]))
        models, larger = found[: len(models)], found[len(models) :]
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
            for entry in models
        ],
        # The larger ones, which classify and help with the coding
        "classification_models": larger,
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
            "openalex": bool(settings.openalex_api_key),
            "semantic_scholar": bool(settings.semantic_scholar_api_key),
            "elsevier": bool(settings.elsevier_api_key),
            "ieee": bool(settings.ieee_api_key),
            "acm": bool(settings.acm_dl_cookie),
        },
    }


async def test_model(provider: str, model: str) -> dict[str, Any]:
    """One real screening question to a model, with what came back.

    ok: the model answered in the form the screening needs. note: the answer was usable,
    but not what a careful reader gives.
    """
    start = time.perf_counter()
    error: str | None = None
    note: str | None = None
    answer = None
    with measure_usage() as meter:
        try:
            async with asyncio.timeout(TEST_SECONDS):
                reply = await generate_json(
                    provider,
                    model,
                    build_per_criterion_prompt(TEST_CRITERION, TEST_PAPER, TEST_QUESTIONS),
                    temperature=0.1,
                    max_tokens=4000,
                    response_schema=ANSWER_SCHEMA,
                )
            answer = read_answer(reply, TEST_PAPER)
            error = answer.error
        except ProviderTrouble as e:
            error = str(e)
        except TimeoutError:
            error = (
                f"No answer within {TEST_SECONDS} seconds, after several attempts. "
                f"{PROVIDER_NAMES.get(provider, provider)} may be overloaded: try again later."
            )
        except Exception as e:
            error = f"{type(e).__name__}: {str(e)[:300]}"
    if answer and not error:
        if answer.decision is not True:
            note = f'It answered "{answer_word(answer.decision)}" where the test paper says yes.'
        elif answer.quote_found is not True:
            note = "It gave no quote that is in the test paper."
    usage = meter.as_list()
    entry = usage[0] if usage else {}
    return {
        "provider": provider,
        "model": model,
        "ok": error is None,
        "error": error,
        "note": note,
        "answer": answer_word(answer.decision) if answer and not error else None,
        "quote": answer.quote if answer and not error else None,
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
                    "note": None,
                    "answer": None,
                    "quote": None,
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
