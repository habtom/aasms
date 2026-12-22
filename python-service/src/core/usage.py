"""Tokens used by model calls, counted per model while a piece of work runs.

A screening wraps the evaluation of each paper in `measure_usage()`. Every model call
made inside it, however deep and in whichever task, adds its token counts through
`record_usage()`, so the paper's result can say what it used. Calls made outside a
measurement are not counted.
"""

from __future__ import annotations

import contextvars
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field


@dataclass
class ModelUsage:
    """What one model used: calls and tokens, as the provider's API reported them."""

    provider: str
    model: str
    calls: int = 0
    input_tokens: int = 0
    # Everything billed as output, the model's reasoning or thinking included
    output_tokens: int = 0
    # The part of output_tokens spent on reasoning or thinking, where the API reports it
    reasoning_tokens: int = 0
    # The model versions the provider says answered. A provider can route a retired
    # model id to a newer model (Google does), so this can differ from `model`
    served: list[str] = field(default_factory=list)


class UsageMeter:
    """Adds up the usage of model calls, per provider and model."""

    def __init__(self) -> None:
        self._by_model: dict[tuple[str, str], ModelUsage] = {}

    def add(
        self,
        provider: str,
        model: str,
        input_tokens: int,
        output_tokens: int,
        reasoning_tokens: int = 0,
        calls: int = 1,
        served: list[str] | None = None,
    ) -> None:
        key = (provider, model)
        entry = self._by_model.get(key)
        if entry is None:
            entry = self._by_model[key] = ModelUsage(provider=provider, model=model)
        entry.calls += calls
        entry.input_tokens += input_tokens
        entry.output_tokens += output_tokens
        entry.reasoning_tokens += reasoning_tokens
        for name in served or []:
            if name and name not in entry.served:
                entry.served.append(name)
                entry.served.sort()

    def merge(self, other: UsageMeter) -> None:
        for entry in other._by_model.values():
            self.add(
                entry.provider,
                entry.model,
                entry.input_tokens,
                entry.output_tokens,
                entry.reasoning_tokens,
                calls=entry.calls,
                served=entry.served,
            )

    def as_list(self) -> list[dict]:
        """One entry per model, in a stable order."""
        return [asdict(self._by_model[key]) for key in sorted(self._by_model)]


_current: contextvars.ContextVar[UsageMeter | None] = contextvars.ContextVar(
    "llm_usage_meter", default=None
)


def _count(value: object) -> int:
    """A token count from an API response; None, missing or odd values count as 0."""
    return value if isinstance(value, int) and value > 0 else 0


def record_usage(
    provider: str,
    model: str,
    input_tokens: object,
    output_tokens: object,
    reasoning_tokens: object = 0,
    served: object = None,
) -> None:
    """Counts one model call in the measurement running now, if there is one.

    `served` is the model version the provider's answer names, when it names one.
    """
    meter = _current.get()
    if meter is not None:
        meter.add(
            provider,
            model,
            _count(input_tokens),
            _count(output_tokens),
            _count(reasoning_tokens),
            served=[served] if isinstance(served, str) and served else None,
        )


@contextmanager
def measure_usage() -> Iterator[UsageMeter]:
    """Counts the model calls made inside the block.

    Tasks started inside the block (asyncio.gather) inherit the measurement. A
    measurement inside another one also adds its count to the outer one when it ends.
    When the block fails, `usage_before` tells from the error what it had used.
    """
    parent = _current.get()
    meter = UsageMeter()
    token = _current.set(meter)
    try:
        yield meter
    except Exception as e:
        e.model_usage = meter.as_list()  # type: ignore[attr-defined]
        raise
    finally:
        _current.reset(token)
        if parent is not None:
            parent.merge(meter)


def usage_before(error: BaseException | None) -> list[dict]:
    """What measured work had used when it failed: that is billed all the same."""
    while error is not None:
        used = getattr(error, "model_usage", None)
        if isinstance(used, list):
            return used
        error = error.__cause__
    return []
