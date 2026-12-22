"""What to make of a provider that gives no answer.

A vote can fail because of the paper: the model declined, garbled its answer or ran out of
room (UnusableReply). The other models then decide. Or the provider never answered: the
account has no credit left, a quota is used up, the service is down. That says nothing about
the paper, and to judge it without this model would change the method in the middle of a
study. Such a paper is not judged at all; it waits to be screened again. A run stops as soon
as the trouble is one that lasts, or when paper after paper meets it.
"""

from __future__ import annotations

import json
import re
from typing import Any, Literal

import anthropic
import httpx
import openai

from src.core.provider_names import KEY_SETTINGS, PROVIDER_NAMES, setting_of

# A run gives up after so many papers in a row that a provider did not answer
GIVE_UP_AFTER = 5

Kind = Literal["key", "model", "credit", "quota", "passing"]


class ProviderTrouble(Exception):
    """A provider did not answer. The message says which one, and what to do about it."""

    def __init__(self, message: str, lasting: bool):
        super().__init__(message)
        # It does not pass by itself: no credit, a used-up quota, a wrong key
        self.lasting = lasting

    @property
    def word(self) -> str:
        """As the app reads it: "lasting" or "passing"."""
        return "lasting" if self.lasting else "passing"


# What the providers call an account that cannot pay. A temporary rate limit is a 429 too, so
# OpenAI's is told by its code alone: the words of a rate limit may speak of billing as well
_OPENAI_CREDIT = re.compile(r"insufficient_quota|credit_balance|spend_limit|^billing_")
_CLAUDE_CREDIT = re.compile(r"credit balance is too low|API usage limits|spend_limit", re.I)
# Google says "You exceeded your current quota" for every limit; the id of the quota tells a
# limit by the minute, which passes, from one by the day. A limit of 0: not without billing
_GOOGLE_DAY = re.compile(r"PerDay|limit: 0\b|credits are depleted|spending cap", re.I)
_GOOGLE_KEY = re.compile(r"API_KEY_INVALID|API key not valid|API key expired", re.I)

_PASSING_STATUS = frozenset({408, 409, 429, 500, 502, 503, 504, 529})


def _status(error: BaseException) -> int | None:
    status = getattr(error, "status_code", None) or getattr(error, "code", None)
    return status if isinstance(status, int) else None


def _all_said(error: BaseException) -> str:
    """Everything the error holds, to look for a provider's own words in."""
    parts: list[Any] = [str(error), getattr(error, "body", None), getattr(error, "details", None)]
    return " ".join(p if isinstance(p, str) else json.dumps(p, default=str) for p in parts if p)


def kind_of(error: BaseException) -> Kind | None:
    """What kind of trouble an error is; None when it is about the request itself."""
    is_openai = isinstance(error, openai.OpenAIError)
    is_claude = isinstance(error, anthropic.AnthropicError)
    is_google = type(error).__module__.startswith("google.genai")
    if isinstance(
        error,
        (
            openai.APIConnectionError,
            anthropic.APIConnectionError,
            httpx.TransportError,
            TimeoutError,
            ConnectionError,
        ),
    ):
        return "passing"
    if not (is_openai or is_claude or is_google):
        return None

    status, said = _status(error), _all_said(error)
    codes = [str(getattr(error, name, None) or "") for name in ("code", "type")]
    if is_openai and status in (402, 429) and any(map(_OPENAI_CREDIT.search, codes)):
        return "credit"
    if is_claude and (status == 402 or status in (400, 429) and _CLAUDE_CREDIT.search(said)):
        return "credit"
    if is_google and status == 429 and _GOOGLE_DAY.search(said):
        return "quota"
    if status in (401, 403) or is_google and status == 400 and _GOOGLE_KEY.search(said):
        return "key"
    if is_google and status == 400 and "FAILED_PRECONDITION" in said:
        return "quota"  # e.g. "The free tier is not available in your country"
    if status == 404:
        return "model"
    return "passing" if status in _PASSING_STATUS else None


# Providers name the account, the project or part of the key in what they say, and these
# words are stored with the run, whose record may be published
_IDENTIFIER = re.compile(r"\b(sk-|org-|proj_|req_|AIza|project_number:|projects/)[\w*.-]{4,}")


def _short(error: BaseException) -> str:
    """The provider's own words, without the JSON around them and without identifiers."""
    message = getattr(error, "message", None)
    body = getattr(error, "body", None)
    if isinstance(body, dict):
        inner = body.get("error")
        message = (inner if isinstance(inner, dict) else body).get("message") or message
    text = " ".join(str(message or error or type(error).__name__).split())
    text = _IDENTIFIER.sub(r"\1***", text)
    status = _status(error)
    said = text[:240] + (" ..." if len(text) > 240 else "")
    return f"{status} {said}" if status and str(status) not in said[:12] else said


def trouble_of(provider: str, model: str, error: BaseException) -> ProviderTrouble | None:
    """The trouble behind an error of a provider, in words for the person who runs the study;
    None when the error is about the request, for example a text that is too long."""
    kind = kind_of(error)
    if kind is None:
        return None
    name = PROVIDER_NAMES.get(provider, provider)
    said = f' ({name} says: "{_short(error)}")'
    restart = "in python-service/.env, and start the app again."
    messages = {
        "key": f"{name} does not accept the key. Check {KEY_SETTINGS.get(provider, 'the key')} "
        f"{restart}{said}",
        "model": f"{name} does not offer {model} to your account, or no longer. Name another "
        f"model{f' as {s}' if (s := setting_of(provider, model)) else ''} {restart}{said}",
        "credit": f"{name} answers no more: the account has no credit left, or it has reached a "
        f"spending limit. Add credit or raise the limit, then go on.{said}",
        "quota": f"{name} answers no more: a quota of the key's project is used up. A project "
        f"without billing gets only a few calls a day; link a billing account to it, or wait "
        f"until tomorrow, then go on.{said}",
        "passing": f"{name} did not answer, also after several attempts.{said}",
    }
    return ProviderTrouble(messages[kind], lasting=kind != "passing")


def told_to_wait(error: BaseException | None) -> float | None:
    """The seconds after which a provider says to ask again, if it says so."""
    headers = getattr(getattr(error, "response", None), "headers", None)
    for name, unit in (("retry-after-ms", 0.001), ("retry-after", 1.0)):
        try:
            return float(headers.get(name)) * unit  # type: ignore[union-attr]
        except (AttributeError, TypeError, ValueError):
            continue
    # Google puts it into the error: {"@type": ".../RetryInfo", "retryDelay": "33s"}
    details = getattr(error, "details", None)
    found = re.search(r'"retryDelay":\s*"([\d.]+)s"', json.dumps(details, default=str))
    return float(found.group(1)) if found else None
