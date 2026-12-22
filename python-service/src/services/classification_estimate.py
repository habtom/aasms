"""What classifying papers should cost and how long it should take, before it runs.

As for the screening (screening_estimate.py): the prompts are rendered with the scheme and
set-up of now and counted, and no model is called. How many papers need more than their
abstract is not known before; the range goes from few to all of them.
"""

from __future__ import annotations

from typing import Any

from src.core.config import settings
from src.core.pricing import PRICES_AS_OF, model_price
from src.core.prompts import build_classification_prompt
from src.core.rate_limiter import limits_with_sources, tokens_counted
from src.core.version import classification_config
from src.services.classification_service import (
    MAX_QUESTIONS_PER_CALL,
    normalize_facets,
    questions_of,
    reply_tokens,
)
from src.services.reading_depth import (
    CONCLUSION_MAX_CHARS,
    INTRODUCTION_MAX_CHARS,
    depths_for,
)
from src.services.screening_estimate import (
    FULL_TEXT_MAX_CHARS,
    LIMITER_KEYS,
    ZERO,
    Range,
    _call_seconds,
    chars_per_token,
    thinking_per_call,
)

# Tokens of the answer to one question, without a model's hidden reasoning
ANSWER_TOKENS = (90, 140, 230)
# The larger models think longer per call than the screening's small ones
REASONING_FACTOR = 2.5
# Reading as deep as needed: the share of papers whose introduction and conclusion, and
# whose full text, are read, and the share of the questions asked again there
DEEPER = {"introduction": (0.25, 0.5, 1.0), "full": (0.05, 0.2, 0.7)}
ASKED_AGAIN = 0.4


def _text_at(level: str, text_chars: int) -> int:
    if level == "abstract":
        return 0
    if level == "introduction":
        return min(text_chars, INTRODUCTION_MAX_CHARS + CONCLUSION_MAX_CHARS)
    return min(text_chars, FULL_TEXT_MAX_CHARS)


def estimate_classification(
    papers: list[dict[str, Any]],
    facets: list[dict[str, Any]],
    research_questions: list[str],
    depth: str = "adaptive",
    voting: bool = False,
    measured: list[dict[str, Any]] | None = None,
    measured_seconds_per_paper: float | None = None,
    config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """The estimate for classifying these papers now; the same form as a screening's."""
    config = config or classification_config(voting)
    models = config.get("models") or []
    questions = questions_of(normalize_facets(facets))
    calls_at_first = -(-len(questions) // MAX_QUESTIONS_PER_CALL)

    # Per call: characters of its prompt, questions in it, and how likely it is made
    calls: list[tuple[int, int, tuple[float, float, float]]] = []
    text_upper_bound = False
    for paper in papers:
        known = paper.get("text_chars")
        text_chars = known if isinstance(known, int) and known >= 0 else None
        if text_chars is None:
            text_chars = FULL_TEXT_MAX_CHARS if paper.get("has_pdf") else 0
            text_upper_bound = text_upper_bound or text_chars > 0
        content = {
            "title": paper.get("title") or "",
            "abstract": paper.get("abstract") or "",
            "venue": paper.get("venue") or "",
            "publication_date": paper.get("publication_date") or "",
        }
        levels = depths_for(depth, {**content, "content_excerpt": "text" if text_chars else ""})
        for step, level in enumerate(levels):
            asked = (
                questions if step == 0 else questions[: max(1, round(len(questions) * ASKED_AGAIN))]
            )
            likely = (1.0, 1.0, 1.0) if step == 0 else DEEPER.get(level, (1.0, 1.0, 1.0))
            for start in range(0, len(asked), MAX_QUESTIONS_PER_CALL):
                group = asked[start : start + MAX_QUESTIONS_PER_CALL]
                prompt = build_classification_prompt(content, group, research_questions)
                calls.append((len(prompt) + _text_at(level, text_chars), len(group), likely))

    expected_calls = Range(*(sum(likely[i] for _, _, likely in calls) for i in range(3)))
    entries, unpriced = [], []
    total_cost = ZERO
    rate_minutes, bottleneck, slowest_call = 0.0, None, 0.0
    past = measured or []
    for entry in models:
        provider, model = entry.get("provider", ""), entry.get("model", "")
        price = entry.get("price", model_price(model))
        per_token = chars_per_token(provider, model)
        input_tokens = Range(
            *(
                sum(chars * likely[i] for chars, _, likely in calls) / per_token * factor
                for i, factor in enumerate((0.9, 1.0, 1.1))
            )
        )
        answered = [m for m in past if m.get("model") == model and m.get("calls")]
        if answered:
            mid = sum(m["output_tokens"] for m in answered) / sum(m["calls"] for m in answered)
            per_call = [Range(mid * 0.8, mid, mid * 1.25)] * len(calls)
            basis = "measured"
        elif provider == "fake":
            per_call, basis = [Range(40, 40, 40)] * len(calls), "default"
        else:
            thinking = thinking_per_call(provider, model).scaled(REASONING_FACTOR)
            per_call = [Range(*ANSWER_TOKENS).scaled(n).plus(thinking) for _, n, _ in calls]
            basis = "default"
        output_tokens = Range(
            *(
                sum(
                    getattr(tokens, name) * likely[i]
                    for tokens, (_, _, likely) in zip(per_call, calls, strict=True)
                )
                for i, name in enumerate(("low", "mid", "high"))
            )
        )

        cost = None
        if price is not None:
            cost = input_tokens.scaled(price["input"] / 1_000_000).plus(
                output_tokens.scaled(price["output"] / 1_000_000)
            )
            total_cost = total_cost.plus(cost)
        elif calls:
            unpriced.append(model)

        minutes_at_limit = None
        limiter_key = LIMITER_KEYS.get(provider)
        if limiter_key and calls:
            (rpm, rpm_source), (tpm, tpm_source) = limits_with_sources(limiter_key, model)
            counted = sum(
                min(
                    tokens_counted(limiter_key, model, chars // 4, reply_tokens(n), written.mid),
                    tpm // 2,
                )
                * likely[1]
                for written, (chars, n, likely) in zip(per_call, calls, strict=True)
            )
            by_requests = max(0.0, expected_calls.mid - rpm) / rpm
            by_tokens = max(0.0, counted - tpm) / tpm
            minutes_at_limit = max(by_requests, by_tokens)
            if minutes_at_limit > rate_minutes:
                rate_minutes = minutes_at_limit
                tokens_win = by_tokens >= by_requests
                bottleneck = {
                    "provider": provider,
                    "model": model,
                    "limit": "tokens" if tokens_win else "requests",
                    "per_minute": tpm if tokens_win else rpm,
                    "source": tpm_source if tokens_win else rpm_source,
                    "reply_cap_counted": None
                    if provider == "claude"
                    else reply_tokens(min(len(questions), MAX_QUESTIONS_PER_CALL)),
                }
        if per_call:
            slowest_call = max(slowest_call, _call_seconds(provider, per_call[0].mid))
        entries.append(
            {
                "provider": provider,
                "model": model,
                "calls": round(expected_calls.mid),
                "input_tokens": input_tokens.as_dict(),
                "output_tokens": output_tokens.as_dict(),
                "output_basis": basis,
                "price": price,
                "cost_usd": cost.as_dict(4) if cost is not None else None,
                "minutes_at_rate_limit": None
                if minutes_at_limit is None
                else round(minutes_at_limit, 1),
            }
        )

    parallel = max(1, settings.full_text_concurrency)
    if measured_seconds_per_paper and measured_seconds_per_paper > 0:
        work_minutes = len(papers) * measured_seconds_per_paper / 60
        time_basis = "measured"
    else:
        rounds = 1 + (0.7 if depth == "adaptive" else 0)
        work_minutes = len(papers) * slowest_call * rounds / parallel / 60
        time_basis = "typical"
    minutes = max(work_minutes, rate_minutes)
    if rate_minutes > work_minutes:
        time_basis = "rate_limit"
    else:
        bottleneck = None

    return {
        "stage": "classification",
        "papers": len(papers),
        "mode": "all_facets",
        "voting": bool(config.get("voting")),
        "criteria": len(facets),
        "calls_per_paper": calls_at_first * len(models),
        "calls": round(expected_calls.mid) * len(models),
        "models": entries,
        "cost_usd": total_cost.as_dict(4) if len(unpriced) < len(models) else None,
        "unpriced_models": unpriced,
        "minutes": Range(minutes * 0.8, minutes, minutes * 1.6).as_dict(1),
        "time_basis": time_basis,
        "bottleneck": bottleneck,
        "concurrency": parallel,
        "text_upper_bound": text_upper_bound and depth != "abstract",
        "prices_as_of": PRICES_AS_OF,
        "test_mode": bool(config.get("test_mode")),
        "reasoning_effort": settings.openai_reasoning_effort.strip() or None,
    }
