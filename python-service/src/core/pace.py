"""How fast the service calls the open scholarly APIs and sites, which many people share.

Most of the APIs name a ceiling in their documentation. arXiv asks for one request every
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
    # Any other site a PDF is downloaded from
    "site": (1, 1),
}
_BY_SITE = {
    "arxiv.org": "arxiv",
    "export.arxiv.org": "arxiv",
    "api.elsevier.com": "elsevier",
    "content.openalex.org": "openalex",
}
_limiters: dict[tuple[str, int], AsyncLimiter] = {}


def limiter(name: str, rate: str | None = None) -> AsyncLimiter:
    """The limiter for `name`, one for each event loop.

    aiolimiter warns (and misbehaves) when a limiter is shared across loops, which
    happens in tests and anywhere a fresh loop is spun up.
    """
    key = (name, id(asyncio.get_running_loop()))
    found = _limiters.get(key)
    if found is None:
        found = _limiters[key] = AsyncLimiter(*_RATES[rate or name])
    return found


def site_limiter(host: str) -> AsyncLimiter:
    """The limiter for downloads from a site, which it shares with the site's API."""
    if host in _BY_SITE:
        return limiter(_BY_SITE[host])
    return limiter(host, rate="site")
