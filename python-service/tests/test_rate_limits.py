"""The rate limits the service keeps to: settings, the account's reported limits, defaults."""

import json

import anthropic
import httpx
import pytest

from src.core import config as config_module
from src.core import rate_limiter
from src.services import llm_client
from src.services import screening_estimate as est


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    """No reported limits, no limits in .env, auto on, for every test."""
    monkeypatch.setattr(rate_limiter, "_reported", {})
    monkeypatch.setattr(rate_limiter, "_written", {})
    for name in ("openai", "anthropic", "gemini"):
        monkeypatch.setattr(rate_limiter.settings, f"{name}_rpm", None)
        monkeypatch.setattr(rate_limiter.settings, f"{name}_tpm", None)
    monkeypatch.setattr(rate_limiter.settings, "rate_limits_auto", True)
    monkeypatch.setattr(rate_limiter.MultiProviderRateLimiter, "_instance", None)


OPENAI_DEFAULT = rate_limiter.PROVIDER_RATE_LIMITS["openai"]["default"]


def test_without_settings_or_reports_the_defaults_apply():
    assert rate_limiter.rate_limits("openai", "gpt-5-mini") == OPENAI_DEFAULT
    assert rate_limiter.limits_with_sources("openai", "gpt-5-mini") == [
        (OPENAI_DEFAULT[0], "default"),
        (OPENAI_DEFAULT[1], "default"),
    ]
    # A model with limits of its own has them, any other those of its provider
    assert rate_limiter.rate_limits("anthropic", "claude-haiku-4-5-20251001")[0] == 1_000
    assert rate_limiter.rate_limits("anthropic", "claude-haiku-5-5")[0] == 4_000


def test_an_openai_answer_reports_the_account_limits_and_90_percent_is_kept():
    headers = {"x-ratelimit-limit-requests": "5000", "x-ratelimit-limit-tokens": "2000000"}
    limiter = rate_limiter.get_openai_limiter("gpt-5-mini")

    rate_limiter.observe_limits("openai", "gpt-5-mini", headers)

    assert rate_limiter.limits_with_sources("openai", "gpt-5-mini") == [
        (4500, "account"),
        (1_800_000, "account"),
    ]
    # The model's limiter paces to them from now on
    assert (limiter.rpm, limiter.tpm) == (4500, 1_800_000)
    # Other models keep theirs: limits are per model
    assert rate_limiter.rate_limits("openai", "gpt-5.2") == OPENAI_DEFAULT


def test_anthropic_reports_input_and_output_limits_and_the_smaller_counts():
    headers = {
        "anthropic-ratelimit-requests-limit": "4000",
        "anthropic-ratelimit-input-tokens-limit": "4000000",
        "anthropic-ratelimit-output-tokens-limit": "800000",
    }
    assert rate_limiter.parse_reported_limits("anthropic", headers) == (4000, 800_000)


def test_a_claude_call_counts_what_the_model_writes_not_the_room_it_asks_for():
    counted = rate_limiter.tokens_counted
    assert counted("openai", "m", 1_000, 4_000) == 5_000
    assert counted("gemini", "m", 1_000, 4_000) == 5_000

    # Until its first answers show how much a Claude model writes, a guess
    assert counted("anthropic", "m", 1_000, 4_000) == 1_000
    rate_limiter.note_written("m", 300)
    assert counted("anthropic", "m", 1_000, 4_000) == 300
    rate_limiter.note_written("m", 800)
    assert counted("anthropic", "m", 1_000, 4_000) == 400
    # Never more than the model may write
    assert counted("anthropic", "m", 1_000, 200) == 200
    # What it reads is limited too, to five tokens for each one it writes
    assert counted("anthropic", "m", 50_000, 4_000) == 10_000


@pytest.mark.asyncio
async def test_the_limiter_books_what_the_provider_counts(monkeypatch):
    booked = []

    class Tokens:
        async def acquire(self, amount):
            booked.append(amount)

    for provider, tpm in (("openai", 1_000_000), ("anthropic", 400_000), ("openai", 6_000)):
        monkeypatch.setattr(rate_limiter.settings, f"{provider}_tpm", tpm)
        limiter = rate_limiter.ProviderRateLimiter(provider, "m")
        limiter.token_limiter = Tokens()
        await limiter.acquire_permission(700, 4_000)
    # The last limit is so low that a call may take no more than half a minute of it
    assert booked == [4_700, 1_000, 3_000]


def test_settings_win_and_auto_can_be_switched_off(monkeypatch):
    headers = {"x-ratelimit-limit-requests": "5000", "x-ratelimit-limit-tokens": "2000000"}
    monkeypatch.setattr(rate_limiter.settings, "openai_tpm", 1_000_000)
    rate_limiter.observe_limits("openai", "gpt-5-mini", headers)
    assert rate_limiter.limits_with_sources("openai", "gpt-5-mini") == [
        (4500, "account"),
        (1_000_000, "setting"),
    ]

    monkeypatch.setattr(rate_limiter, "_reported", {})
    monkeypatch.setattr(rate_limiter.settings, "rate_limits_auto", False)
    rate_limiter.observe_limits("openai", "gpt-5-mini", headers)
    assert rate_limiter.rate_limits("openai", "gpt-5-mini") == (OPENAI_DEFAULT[0], 1_000_000)


def test_headers_without_limits_change_nothing():
    rate_limiter.observe_limits("openai", "m", {})
    rate_limiter.observe_limits("gemini", "m", {"x-ratelimit-limit-tokens": "9"})
    rate_limiter.observe_limits("openai", "m", {"x-ratelimit-limit-tokens": "lots"})
    assert rate_limiter._reported == {}


@pytest.mark.asyncio
async def test_a_real_claude_call_reads_the_limits_from_its_answer(monkeypatch):
    body = {
        "id": "msg_1",
        "type": "message",
        "role": "assistant",
        "model": "claude-haiku-4-5-20251001",
        "content": [{"type": "text", "text": json.dumps({"decision": True})}],
        "stop_reason": "end_turn",
        "stop_sequence": None,
        "usage": {"input_tokens": 5, "output_tokens": 6},
    }
    headers = {
        "anthropic-ratelimit-requests-limit": "50",
        "anthropic-ratelimit-input-tokens-limit": "50000",
        "anthropic-ratelimit-output-tokens-limit": "10000",
    }
    client = anthropic.AsyncAnthropic(
        api_key="k",
        http_client=httpx.AsyncClient(
            transport=httpx.MockTransport(lambda r: httpx.Response(200, json=body, headers=headers))
        ),
    )
    monkeypatch.setattr(llm_client, "_get_anthropic_client", lambda: client)

    assert await llm_client._generate_json_claude("claude-haiku-4-5", "p", 0.1, 100) == {
        "decision": True
    }
    assert rate_limiter.rate_limits("anthropic", "claude-haiku-4-5") == (45, 9000)
    # And how much the model wrote
    assert rate_limiter.tokens_counted("anthropic", "claude-haiku-4-5", 20, 4_000) == 6


def test_the_estimate_names_where_the_limit_comes_from(monkeypatch):
    config = {
        "mode": "per_criterion",
        "voting": True,
        "models": [{"provider": "openai", "model": "m", "price": None}],
    }
    papers = [{"title": "T", "abstract": "A"}] * 3000
    inclusion = [f"I{i}" for i in range(7)]
    exclusion = [f"E{i}" for i in range(6)]
    # Many papers at a time, so that the limits set the pace
    monkeypatch.setattr(est.settings, "screening_concurrency", 50)
    result = est.estimate_screening(papers, [], inclusion, exclusion, config=config)
    assert result["bottleneck"]["source"] == "default"

    monkeypatch.setattr(rate_limiter.settings, "openai_tpm", 100_000)
    result = est.estimate_screening(papers, [], inclusion, exclusion, config=config)
    assert result["bottleneck"]["source"] == "setting"
    assert result["bottleneck"]["per_minute"] == 100_000


def test_the_parallel_papers_come_from_the_settings(monkeypatch):
    monkeypatch.setattr(est.settings, "screening_concurrency", 12)
    assert est.concurrency("screening") == 12
    monkeypatch.setattr(est.settings, "full_text_concurrency", 4)
    assert est.concurrency("full_text") == 4


def test_empty_limits_in_env_are_unset_and_zero_is_refused(monkeypatch):
    monkeypatch.setenv("OPENAI_TPM", "")
    monkeypatch.setenv("ANTHROPIC_RPM", "800")
    settings = config_module.Settings(database_url="postgresql://x")
    assert settings.openai_tpm is None
    assert settings.anthropic_rpm == 800

    monkeypatch.setenv("GEMINI_TPM", "0")
    with pytest.raises(ValueError):
        config_module.Settings(database_url="postgresql://x")
