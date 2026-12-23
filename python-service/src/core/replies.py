"""The replies of the models, kept as they came.

What is stored of a vote was read from a reply: the answer, the quote, the explanation.
The reply itself is kept beside them, so that a vote can be read again without asking
the model again, and so that a reader of the study sees what a model wrote, not only
what the tool made of it.

A vote wraps its call in `keep_replies()`. Every provider notes the text it got through
`note_reply()`, also a text that turns out to be cut off or no answer. Calls made
outside such a block note nothing.
"""

from __future__ import annotations

import contextvars
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass


@dataclass
class Reply:
    """What one call of a model returned."""

    provider: str
    model: str
    # The text as the model wrote it, before anything was read from it
    text: str
    # The model version the provider's answer names, when it names one
    served: str | None = None


_current: contextvars.ContextVar[list[Reply] | None] = contextvars.ContextVar(
    "llm_replies", default=None
)


def note_reply(provider: str, model: str, text: object, served: object = None) -> None:
    """Keeps the text of one reply for the vote that is being cast, if there is one."""
    kept = _current.get()
    if kept is not None:
        kept.append(
            Reply(
                provider=provider,
                model=model,
                text=text if isinstance(text, str) else "",
                served=served if isinstance(served, str) and served else None,
            )
        )


@contextmanager
def keep_replies() -> Iterator[list[Reply]]:
    """Collects the replies of the model calls made inside the block, in their order.

    A reply that could not be used is asked for once more (see generate_json), so one
    vote can have two; the last one is the reply the vote was read from.
    """
    kept: list[Reply] = []
    token = _current.set(kept)
    try:
        yield kept
    finally:
        _current.reset(token)


def last_reply(kept: list[Reply]) -> tuple[str | None, str | None]:
    """The text of the last reply and the version that wrote it; None where there is none."""
    if not kept:
        return None, None
    return kept[-1].text or None, kept[-1].served
