"""Long answers over a connection that stays alive.

Reading a paper in full with several models can take minutes, longer still when a rate
limit makes the calls wait. The app's HTTP client gives up when nothing arrives for five
minutes. So the reply starts at once, and a blank is sent now and then until the result is
ready: JSON may begin with blanks. An error is part of the reply, as {"error": "..."},
because the status has been sent by then.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator, Coroutine
from typing import Any

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse

logger = logging.getLogger(__name__)

BLANK_EVERY_SECONDS = 15.0


def keep_alive_json(work: Coroutine[Any, Any, Any]) -> StreamingResponse:
    """The result of `work` as JSON, on a connection that stays alive until it is there."""

    async def body() -> AsyncIterator[str]:
        task = asyncio.ensure_future(work)
        try:
            while True:
                done, _ = await asyncio.wait({task}, timeout=BLANK_EVERY_SECONDS)
                if done:
                    break
                yield " "
            try:
                result = jsonable_encoder(task.result(), by_alias=True)
            except HTTPException as e:
                result = {"error": str(e.detail)}
            except Exception as e:
                logger.exception("the work behind a kept-alive reply failed")
                result = {"error": f"{type(e).__name__}: {e}"}
            yield json.dumps(result)
        finally:
            # The app went away: do not go on paying for an answer nobody reads
            task.cancel()

    return StreamingResponse(body(), media_type="application/json")


async def keep_alive_lines(lines: AsyncIterator[str]) -> AsyncIterator[str]:
    """A stream of lines, with an empty one whenever nothing came for a while.

    During an outage of a model a paper can take longer than the app's client waits.
    """
    source = aiter(lines)
    while True:
        upcoming = asyncio.ensure_future(anext(source))
        try:
            while not (await asyncio.wait({upcoming}, timeout=BLANK_EVERY_SECONDS))[0]:
                yield "\n"
            try:
                yield upcoming.result()
            except StopAsyncIteration:
                return
        finally:
            upcoming.cancel()
