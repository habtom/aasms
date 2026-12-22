"""
Multi-Provider Rate Limiter for LLM calls.

This module provides centralized rate limiting for OpenAI, Anthropic, and Gemini APIs.
Each provider has its own limits based on tier/plan configurations.
Uses `aiolimiter` for async-compatible token bucket rate limiting.
"""

import logging
from typing import Optional

from aiolimiter import AsyncLimiter

from src.core.config import settings

logger = logging.getLogger(__name__)


# Requests and tokens a minute at the lowest paid tier, as the providers' pages had them on
# 22 December 2026 (Google shows its limits only to the account: older published figures).
# They count until the first answer of a model reports what the account may use.
PROVIDER_RATE_LIMITS: dict[str, dict[str, tuple[int, int]]] = {
    "openai": {"default": (5_000, 1_000_000)},
    # The tokens are those the model writes; it may read five times as many
    "anthropic": {
        "claude-haiku-4-5-20251001": (1_000, 400_000),
        "claude-sonnet-5": (1_000, 400_000),
        "default": (4_000, 400_000),
    },
    "gemini": {"default": (1_000, 1_000_000)},
}

# At every tier, Anthropic lets an account read five tokens for each one a model writes
_READ_PER_WRITTEN = 5
# What a Claude model is taken to write in a call until its first answers show it
_WRITTEN_AT_FIRST = 1_000.0
# The tokens a model lately wrote per call, thinking included
_written: dict[str, float] = {}


def note_written(model_name: str, tokens: int) -> None:
    """Remembers how much a model writes per call, the later calls counting more."""
    before = _written.get(model_name)
    _written[model_name] = tokens if before is None else 0.8 * before + 0.2 * tokens


def tokens_counted(
    provider: str,
    model_name: str,
    prompt_tokens: float,
    reply_cap: int,
    writes: float | None = None,
) -> int:
    """What a call takes of the token limit of `limits_with_sources`.

    OpenAI counts a call with the room it asks for. Anthropic counts what a model really
    writes, whatever the cap: that is expected from its last calls (or given as `writes`).
    """
    if provider != "anthropic":
        return int(prompt_tokens) + reply_cap
    expected = _written.get(model_name, _WRITTEN_AT_FIRST) if writes is None else writes
    return int(max(min(expected, reply_cap), prompt_tokens / _READ_PER_WRITTEN, 1))


# Of the limits a provider reports for the account, this service keeps to this share,
# leaving room for other programs that use the same key
AUTO_MARGIN = 0.9

# The limits providers reported for this account, per (provider, model), with the margin
_reported: dict[tuple[str, str], tuple[int | None, int | None]] = {}


def default_limits(provider: str, model_name: str) -> tuple[int, int]:
    """The limits in PROVIDER_RATE_LIMITS for a model."""
    provider_limits = PROVIDER_RATE_LIMITS.get(provider, PROVIDER_RATE_LIMITS["openai"])
    return provider_limits.get(model_name, provider_limits["default"])


def _set_limits(provider: str) -> tuple[int | None, int | None]:
    """The limits .env sets for a provider ("openai", "anthropic", "gemini")."""
    if provider not in ("openai", "anthropic", "gemini"):
        return None, None
    return getattr(settings, f"{provider}_rpm", None), getattr(settings, f"{provider}_tpm", None)


def rate_limits(provider: str, model_name: str) -> tuple[int, int]:
    """Requests and tokens per minute this service keeps to for a model.

    Each one is what .env sets, else what the provider reported for this account
    (with RATE_LIMITS_AUTO), else the default in PROVIDER_RATE_LIMITS.
    """
    (rpm, _), (tpm, _) = limits_with_sources(provider, model_name)
    return rpm, tpm


def limits_with_sources(provider: str, model_name: str) -> list[tuple[int, str]]:
    """[(requests, source), (tokens, source)], the source being "setting", "account"
    (reported by the provider) or "default"."""
    default = default_limits(provider, model_name)
    configured = _set_limits(provider)
    reported = (
        _reported.get((provider, model_name), (None, None))
        if settings.rate_limits_auto
        else (None, None)
    )
    result = []
    for i in range(2):
        if configured[i]:
            result.append((configured[i], "setting"))
        elif reported[i]:
            result.append((reported[i], "account"))
        else:
            result.append((default[i], "default"))
    return result


def _header_int(headers, name: str) -> int | None:
    try:
        value = headers.get(name)
    except Exception:
        return None
    try:
        number = int(str(value).strip())
    except (TypeError, ValueError):
        return None
    return number if number > 0 else None


def parse_reported_limits(provider: str, headers) -> tuple[int | None, int | None]:
    """The account's requests and tokens per minute from a response's headers.

    OpenAI reports x-ratelimit-limit-requests and -tokens. Anthropic reports requests, and
    the tokens a model may read and write; the smaller limit, on writing, is kept to.
    """
    if provider == "openai":
        return (
            _header_int(headers, "x-ratelimit-limit-requests"),
            _header_int(headers, "x-ratelimit-limit-tokens"),
        )
    if provider == "anthropic":
        tokens = [
            _header_int(headers, f"anthropic-ratelimit-{kind}-limit")
            for kind in ("tokens", "input-tokens", "output-tokens")
        ]
        tokens = [t for t in tokens if t]
        return _header_int(headers, "anthropic-ratelimit-requests-limit"), (
            min(tokens) if tokens else None
        )
    return None, None


def observe_limits(provider: str, model_name: str, headers) -> None:
    """Takes the account's limits from a provider's response (with RATE_LIMITS_AUTO) and
    paces the model's limiter to 90% of them, unless .env sets the limits."""
    if not settings.rate_limits_auto:
        return
    rpm, tpm = parse_reported_limits(provider, headers)
    if rpm is None and tpm is None:
        return
    reported = (
        int(rpm * AUTO_MARGIN) if rpm else None,
        int(tpm * AUTO_MARGIN) if tpm else None,
    )
    if _reported.get((provider, model_name)) == reported:
        return
    _reported[(provider, model_name)] = reported
    MultiProviderRateLimiter.get_instance().refresh(provider, model_name)


class ProviderRateLimiter:
    """Rate limiter for a single provider."""

    def __init__(self, provider: str, model_name: str):
        self.provider = provider
        self.model_name = model_name

        # Get limits for this provider
        rpm, tpm = rate_limits(provider, model_name)

        logger.info(
            f"RateLimiter[{provider}]: Configured for '{model_name}' -> {rpm} RPM, {tpm} TPM"
        )

        # Create async limiters (60 second window for "per minute")
        self.request_limiter = AsyncLimiter(max_rate=rpm, time_period=60)
        self.token_limiter = AsyncLimiter(max_rate=tpm, time_period=60)
        self.rpm = rpm
        self.tpm = tpm

    def apply(self, rpm: int, tpm: int) -> None:
        """Paces to new limits from now on."""
        if (rpm, tpm) == (self.rpm, self.tpm):
            return
        logger.info(
            f"RateLimiter[{self.provider}]: '{self.model_name}' now -> {rpm} RPM, {tpm} TPM"
        )
        self.request_limiter = AsyncLimiter(max_rate=rpm, time_period=60)
        self.token_limiter = AsyncLimiter(max_rate=tpm, time_period=60)
        self.rpm = rpm
        self.tpm = tpm

    async def acquire_permission(self, prompt_tokens: int, reply_cap: int):
        """Waits until there is room for a call with this prompt and this cap on its reply."""
        counted = tokens_counted(self.provider, self.model_name, prompt_tokens, reply_cap)
        async with self.request_limiter:
            await self.token_limiter.acquire(max(1, min(counted, self.tpm // 2)))


class MultiProviderRateLimiter:
    """
    Manages rate limiters for multiple LLM providers.

    Each provider (OpenAI, Anthropic, Gemini) gets its own rate limiter
    with appropriate limits based on tier configuration.
    """

    _instance: Optional["MultiProviderRateLimiter"] = None

    def __init__(self):
        self._limiters: dict[str, ProviderRateLimiter] = {}

    @classmethod
    def get_instance(cls) -> "MultiProviderRateLimiter":
        if cls._instance is None:
            cls._instance = cls()
        return cls._instance

    def get_limiter(self, provider: str, model_name: str | None = None) -> ProviderRateLimiter:
        """
        Get or create a rate limiter for the specified provider.

        Args:
            provider: One of "openai", "anthropic", "gemini"
            model_name: Specific model name (optional, uses config default if not provided)

        Returns:
            ProviderRateLimiter instance for this provider
        """
        # Determine model name from config if not provided
        if model_name is None:
            if provider == "openai":
                model_name = settings.openai_small_model
            elif provider == "anthropic":
                model_name = settings.claude_small_model
            elif provider == "gemini":
                model_name = settings.gemini_small_model
            else:
                model_name = "default"

        # Cache key includes both provider and model
        cache_key = f"{provider}:{model_name}"

        if cache_key not in self._limiters:
            self._limiters[cache_key] = ProviderRateLimiter(provider, model_name)

        return self._limiters[cache_key]

    def refresh(self, provider: str, model_name: str) -> None:
        """Applies the limits of now to a model's limiter, if it has one yet."""
        limiter = self._limiters.get(f"{provider}:{model_name}")
        if limiter is not None:
            limiter.apply(*rate_limits(provider, model_name))


# Convenience functions for backward compatibility and ease of use


def get_rate_limiter(
    provider: str = "openai", model_name: str | None = None
) -> ProviderRateLimiter:
    """
    Get a rate limiter for the specified provider.

    Args:
        provider: One of "openai", "anthropic", "gemini"
        model_name: Specific model name (optional)

    Returns:
        ProviderRateLimiter instance
    """
    return MultiProviderRateLimiter.get_instance().get_limiter(provider, model_name)


def get_openai_limiter(model_name: str | None = None) -> ProviderRateLimiter:
    """Get rate limiter for OpenAI."""
    return get_rate_limiter("openai", model_name)


def get_anthropic_limiter(model_name: str | None = None) -> ProviderRateLimiter:
    """Get rate limiter for Anthropic (Claude)."""
    return get_rate_limiter("anthropic", model_name)


def get_gemini_limiter(model_name: str | None = None) -> ProviderRateLimiter:
    """Get rate limiter for Google Gemini."""
    return get_rate_limiter("gemini", model_name)
