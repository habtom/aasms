"""How fast the service calls the open scholarly APIs, which many people share.

Most of them name a ceiling in their documentation. arXiv asks for one request every
three seconds; Semantic Scholar gives a key one request per second.
"""

from __future__ import annotations

import asyncio

from aiolimiter import AsyncLimiter

# Requests per this many seconds
_RATES: dict[str, tuple[float, float]] = {
    "unpaywall": (5, 1),
    "openalex": (5, 1),
    "semantic-scholar": (1, 1.1),
    "arxiv": (1, 3),
    "elsevier": (2, 1),
    "ieee": (2, 1),
    "acm": (1, 2),
    "download": (4, 1),
}
_limiters: dict[tuple[str, int], AsyncLimiter] = {}


def limiter(name: str) -> AsyncLimiter:
    """The limiter for `name`, one for each event loop.

    aiolimiter warns (and misbehaves) when a limiter is shared across loops, which
    happens in tests and anywhere a fresh loop is spun up.
    """
    key = (name, id(asyncio.get_running_loop()))
    found = _limiters.get(key)
    if found is None:
        found = _limiters[key] = AsyncLimiter(*_RATES[name])
    return found
