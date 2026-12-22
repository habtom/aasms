"""What a screening should cost and how long it should take, before it runs.

The estimate renders the prompts each paper would get, with the models, mode and
criteria the screening would use now, and counts their characters. Output tokens
come from earlier runs where the frontend has them (`measured`), otherwise from
defaults per provider, which are rough: reasoning models bill their hidden
reasoning as output, and its length varies. Time is the larger of two bounds: the
calls at the rate limits in src/core/rate_limiter.py, and the papers at the
screening's concurrency with a typical (or measured) time per paper.

Nothing here calls a model.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from src.core.config import settings
from src.core.llm_provider import resolve_provider_name
from src.core.model_params import claude_legacy
from src.core.pricing import PRICES_AS_OF, model_price
from src.core.prompts import build_all_criteria_prompt, build_per_criterion_prompt
from src.core.rate_limiter import limits_with_sources, tokens_counted
from src.core.version import _model_entry, screening_config

# The most text of a PDF the full-text analysis reads (PDF_MAX_CHARS in analysis.py)
FULL_TEXT_MAX_CHARS = 100_000


# Papers screened at the same time: SCREENING_CONCURRENCY in the import screening
# (import_orchestrator), FULL_TEXT_CONCURRENCY in the full-text screening (batch-analyze)
def concurrency(stage: str) -> int:
    if stage == "screening":
        return max(1, settings.screening_concurrency)
    return max(1, settings.full_text_concurrency)


def chars_per_token(provider: str, model: str) -> float:
    """Characters per token, roughly, for English text."""
    if provider == "claude":
        return 3.5 if claude_legacy(model) else 2.7
    return 4.0


# Output tokens per call when no earlier run measured them, as (low, mid, high).
# The reply to one criterion (JSON with a short explanation) ...
REPLY_TOKENS = {
    "claude": (120, 220, 400),
    "openai": (100, 200, 400),
    "gemini": (100, 200, 400),
}
# ... and the thinking the model adds per call, billed as output. Claude and OpenAI think at
# their default effort (OPENAI_REASONING_EFFORT sets another), Gemini at a low level.
REASONING_TOKENS = {
    "claude": (50, 350, 1200),
    "openai": (200, 700, 1600),
    "gemini": (150, 350, 700),
}
DEFAULT_REPLY = (100, 200, 400)
DEFAULT_REASONING = (0, 300, 1500)

# Output tokens per second, for the time a call takes
OUTPUT_SPEED = {"claude": 70, "openai": 70, "gemini": 120}

# The reply cap per call, which the rate limiter counts against the token limit
PER_CRITERION_MAX_TOKENS = 4000

# The rate limiter's name for each provider
LIMITER_KEYS = {"claude": "anthropic", "openai": "openai", "gemini": "gemini"}


@dataclass
class Range:
    low: float
    mid: float
    high: float

    def scaled(self, factor: float) -> Range:
        return Range(self.low * factor, self.mid * factor, self.high * factor)

    def plus(self, other: Range) -> Range:
        return Range(self.low + other.low, self.mid + other.mid, self.high + other.high)

    def as_dict(self, digits: int | None = None) -> dict[str, float]:
        def fix(value: float) -> float:
            return round(value, digits) if digits is not None else round(value)

        return {"low": fix(self.low), "mid": fix(self.mid), "high": fix(self.high)}


ZERO = Range(0, 0, 0)


def _paper_content(paper: dict[str, Any], stage: str) -> tuple[dict[str, Any], int, bool]:
    """The document as the screening sends it, without the text excerpt, plus the
    excerpt's length and whether that length is only the upper bound."""
    content = {
        "title": paper.get("title") or "Unknown Title",
        "abstract": paper.get("abstract") or "",
        "venue": paper.get("venue") or "",
        "publication_date": paper.get("publication_date") or "",
        "content_excerpt": "",
    }
    if stage != "full_text":
        return content, 0, False
    text_chars = paper.get("text_chars")
    if isinstance(text_chars, int) and text_chars >= 0:
        return content, min(text_chars, FULL_TEXT_MAX_CHARS), False
    if paper.get("has_pdf"):
        # The text of the PDF is not known before the analysis reads it
        return content, FULL_TEXT_MAX_CHARS, True
    return content, 0, False


def _prompt_lengths(
    content: dict[str, Any],
    excerpt_chars: int,
    research_questions: list[str],
    inclusion: list[str],
    exclusion: list[str],
    batched: bool,
) -> list[int]:
    """Characters of each prompt one model gets for this paper."""
    if batched:
        prompt = build_all_criteria_prompt(inclusion, exclusion, content, research_questions)
        return [len(prompt) + excerpt_chars]
    lengths = []
    for criterion in inclusion:
        prompt = build_per_criterion_prompt(criterion, content, research_questions, True)
        lengths.append(len(prompt) + excerpt_chars)
    for criterion in exclusion:
        prompt = build_per_criterion_prompt(criterion, content, research_questions, False)
        lengths.append(len(prompt) + excerpt_chars)
    return lengths


def thinking_per_call(provider: str, model: str) -> Range:
    if provider == "claude" and claude_legacy(model):
        return ZERO
    return Range(*REASONING_TOKENS.get(provider, DEFAULT_REASONING))


def _default_output_per_call(provider: str, model: str, batched: bool, criteria: int) -> Range:
    if provider == "fake":
        return Range(40, 40, 40)
    reply = Range(*REPLY_TOKENS.get(provider, DEFAULT_REPLY))
    return (reply.scaled(criteria) if batched else reply).plus(thinking_per_call(provider, model))


def _measured_output_per_call(measured: list[dict[str, Any]], model: str) -> Range | None:
    calls = sum(m.get("calls", 0) for m in measured if m.get("model") == model)
    output = sum(m.get("output_tokens", 0) for m in measured if m.get("model") == model)
    if calls <= 0:
        return None
    mid = output / calls
    return Range(mid * 0.8, mid, mid * 1.25)


def _full_text_single_model() -> list[dict[str, Any]]:
    """With one model, the full-text analysis uses the larger model, not the small one."""
    try:
        provider, model = resolve_provider_name(prefer_small_model=False)
    except ValueError:
        return []
    return [_model_entry(provider, model)]


def _call_seconds(provider: str, output_tokens: float) -> float:
    if provider == "fake":
        return 0.05
    return 1.5 + output_tokens / OUTPUT_SPEED.get(provider, 60)


def estimate_screening(
    papers: list[dict[str, Any]],
    research_questions: list[str],
    inclusion_criteria: list[str],
    exclusion_criteria: list[str],
    stage: str = "screening",
    measured: list[dict[str, Any]] | None = None,
    measured_seconds_per_paper: float | None = None,
    config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """The estimate for screening these papers now; see the module's docstring."""
    if config is None:
        config = screening_config()
        if stage == "full_text" and not config.get("voting") and not config.get("test_mode"):
            config = {**config, "models": _full_text_single_model()}
    measured = measured or []
    stage = "full_text" if stage == "full_text" else "screening"
    models = config.get("models") or []
    batched = bool(config.get("voting")) and config.get("mode") == "all_criteria"
    criteria = len(inclusion_criteria) + len(exclusion_criteria)
    calls_per_paper = (1 if batched else criteria) if criteria else 0

    # Characters of every prompt, the same for every model
    prompt_chars: list[int] = []
    text_upper_bound = False
    for paper in papers:
        content, excerpt_chars, upper_bound = _paper_content(paper, stage)
        text_upper_bound = text_upper_bound or upper_bound
        prompt_chars.extend(
            _prompt_lengths(
                content,
                excerpt_chars,
                research_questions,
                inclusion_criteria,
                exclusion_criteria,
                batched,
            )
        )
    total_chars = sum(prompt_chars)
    calls = len(prompt_chars)

    max_tokens = PER_CRITERION_MAX_TOKENS + (500 * criteria if batched else 0)
    entries = []
    total_cost = ZERO
    unpriced = []
    rate_minutes = 0.0
    bottleneck = None
    slowest_call = 0.0
    for model_entry in models:
        provider = model_entry.get("provider", "")
        model = model_entry.get("model", "")
        price = model_entry.get("price", model_price(model))

        input_mid = total_chars / chars_per_token(provider, model)
        input_tokens = Range(input_mid * 0.85, input_mid, input_mid * 1.15)
        per_call = _measured_output_per_call(measured, model)
        basis = "measured" if per_call else "default"
        if per_call is None:
            per_call = _default_output_per_call(provider, model, batched, criteria)
        output_tokens = per_call.scaled(calls)

        cost = None
        if price is not None:
            cost = input_tokens.scaled(price["input"] / 1_000_000).plus(
                output_tokens.scaled(price["output"] / 1_000_000)
            )
            total_cost = total_cost.plus(cost)
        elif calls:
            unpriced.append(model)

        # Counted as the rate limiter counts. Its buckets start full, so a minute's worth
        # goes through at once, then the rate.
        limiter_key = LIMITER_KEYS.get(provider)
        minutes_at_limit = None
        if limiter_key and calls:
            (rpm, rpm_source), (tpm, tpm_source) = limits_with_sources(limiter_key, model)
            counted = sum(
                min(
                    tokens_counted(limiter_key, model, c // 4, max_tokens, per_call.mid),
                    tpm // 2,
                )
                for c in prompt_chars
            )
            by_requests = max(0, calls - rpm) / rpm
            by_tokens = max(0, counted - tpm) / tpm
            minutes_at_limit = max(by_requests, by_tokens)
            if minutes_at_limit > rate_minutes:
                rate_minutes = minutes_at_limit
                by_tokens_wins = by_tokens >= by_requests
                bottleneck = {
                    "provider": provider,
                    "model": model,
                    "limit": "tokens" if by_tokens_wins else "requests",
                    "per_minute": tpm if by_tokens_wins else rpm,
                    # setting: from .env; account: reported by the provider; default: the
                    # table in rate_limiter.py
                    "source": tpm_source if by_tokens_wins else rpm_source,
                    # Anthropic counts what a model writes, not the cap
                    "reply_cap_counted": None if provider == "claude" else max_tokens,
                }
        slowest_call = max(slowest_call, _call_seconds(provider, per_call.mid))

        entries.append(
            {
                "provider": provider,
                "model": model,
                "calls": calls,
                "input_tokens": input_tokens.as_dict(),
                "output_tokens": output_tokens.as_dict(),
                "output_basis": basis,
                "price": price,
                "cost_usd": cost.as_dict(4) if cost is not None else None,
                "minutes_at_rate_limit": round(minutes_at_limit, 1)
                if minutes_at_limit is not None
                else None,
            }
        )

    parallel = concurrency(stage)
    if measured_seconds_per_paper and measured_seconds_per_paper > 0:
        work_minutes = len(papers) * measured_seconds_per_paper / 60
        time_basis = "measured"
    else:
        # The calls of one paper run at the same time: it takes as long as the slowest
        work_minutes = len(papers) * slowest_call / parallel / 60
        time_basis = "typical"
    if rate_minutes > work_minutes:
        minutes = rate_minutes
        time_basis = "rate_limit"
    else:
        minutes = work_minutes
        bottleneck = None

    priced = len(unpriced) < len([m for m in models if m.get("model")])
    return {
        "stage": stage,
        "papers": len(papers),
        "mode": "all_criteria" if batched else "per_criterion",
        "voting": bool(config.get("voting")),
        "criteria": criteria,
        "calls_per_paper": calls_per_paper * len(models),
        "calls": calls * len(models),
        "models": entries,
        "cost_usd": total_cost.as_dict(4) if priced else None,
        "unpriced_models": unpriced,
        "minutes": Range(minutes * 0.8, minutes, minutes * 1.5).as_dict(1),
        "time_basis": time_basis,
        "bottleneck": bottleneck,
        "concurrency": parallel,
        "text_upper_bound": text_upper_bound,
        "prices_as_of": PRICES_AS_OF,
        "test_mode": bool(config.get("test_mode")),
        "reasoning_effort": settings.openai_reasoning_effort.strip() or None,
    }
