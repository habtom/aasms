"""Work done at the same time."""

import asyncio
from collections.abc import Awaitable
from typing import Any


async def together(*work: Awaitable[Any]) -> list[Any]:
    """The results of all parts, in their order, like asyncio.gather. But when one part
    fails, the others are cancelled: nobody would use their answers, and they cost money."""
    tasks = [asyncio.ensure_future(part) for part in work]
    try:
        return await asyncio.gather(*tasks)
    finally:
        for task in tasks:
            task.cancel()
        # Wait for the cancelled ones, so that none fails unseen later
        await asyncio.gather(*tasks, return_exceptions=True)
