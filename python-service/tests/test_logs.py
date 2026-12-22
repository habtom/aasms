"""API keys never reach the log."""

import logging

import httpx

from src.core.config import settings
from src.core.logs import KeylessFormatter, without_keys


def test_a_key_in_an_address_is_hidden():
    line = 'GET https://api.openalex.org/works?select=id&api_key=abc123&page=2 "HTTP/1.1 200 OK"'
    assert without_keys(line) == (
        'GET https://api.openalex.org/works?select=id&api_key=***&page=2 "HTTP/1.1 200 OK"'
    )
    assert without_keys("?apikey=abc123&format=json") == "?apikey=***&format=json"
    # Words that only look alike stay
    assert without_keys("keyword=planning, monkey=1") == "keyword=planning, monkey=1"


def test_a_key_of_the_settings_is_hidden_wherever_it_stands(monkeypatch):
    monkeypatch.setattr(settings, "openai_api_key", "sk-proj-0123456789")
    assert without_keys("Incorrect API key provided: sk-proj-0123456789.") == (
        "Incorrect API key provided: ***."
    )
    # An empty key replaces nothing
    monkeypatch.setattr(settings, "openai_api_key", "")
    assert without_keys("no key") == "no key"


def test_the_traceback_of_an_error_is_covered():
    try:
        httpx.Response(
            403, request=httpx.Request("GET", "https://api.openalex.org/works?api_key=abc123")
        ).raise_for_status()
    except httpx.HTTPStatusError as e:
        record = logging.LogRecord(
            "x", logging.ERROR, "x.py", 1, "failed", None, (type(e), e, e.__traceback__)
        )
    text = KeylessFormatter("%(message)s").format(record)
    assert "api_key=***" in text
    assert "abc123" not in text
