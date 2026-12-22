"""Replies whose connection stays alive while the models work."""

import asyncio
import json

import pytest
from fastapi import HTTPException

from src.api import keep_alive


async def read(response) -> str:
    return "".join([part async for part in response.body_iterator])


@pytest.mark.asyncio
async def test_sends_blanks_until_the_result_is_there(monkeypatch):
    monkeypatch.setattr(keep_alive, "BLANK_EVERY_SECONDS", 0.01)

    async def slow():
        await asyncio.sleep(0.05)
        return {"answer": 42}

    text = await read(keep_alive.keep_alive_json(slow()))
    assert text.startswith("  ")
    assert json.loads(text) == {"answer": 42}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("error", "words"),
    [(HTTPException(500, "no credit left"), "no credit left"), (ValueError("odd"), "odd")],
)
async def test_an_error_is_part_of_the_reply(error, words):
    async def fails():
        raise error

    assert words in json.loads(await read(keep_alive.keep_alive_json(fails())))["error"]


@pytest.mark.asyncio
async def test_stops_the_work_when_nobody_reads_on(monkeypatch):
    monkeypatch.setattr(keep_alive, "BLANK_EVERY_SECONDS", 0.01)
    stopped = asyncio.Event()

    async def endless():
        try:
            await asyncio.sleep(60)
        except asyncio.CancelledError:
            stopped.set()
            raise

    body = keep_alive.keep_alive_json(endless()).body_iterator
    assert await anext(body) == " "
    await body.aclose()
    await asyncio.wait_for(stopped.wait(), 1)


@pytest.mark.asyncio
async def test_a_stream_of_lines_gets_empty_ones_while_it_waits(monkeypatch):
    monkeypatch.setattr(keep_alive, "BLANK_EVERY_SECONDS", 0.01)

    async def events():
        yield "one\n"
        await asyncio.sleep(0.05)
        yield "two\n"

    lines = [line async for line in keep_alive.keep_alive_lines(events())]
    assert lines[0] == "one\n" and lines[-1] == "two\n"
    assert "\n" in lines[1:-1]
