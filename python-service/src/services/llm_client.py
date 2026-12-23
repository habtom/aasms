"""The one place that calls language models: Claude, OpenAI and Gemini, always for JSON."""

from __future__ import annotations

import asyncio
import base64
import inspect
import json
import logging
import random
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import anthropic
from tenacity import (
    RetryCallState,
    retry,
    retry_if_exception,
    stop_after_attempt,
    stop_after_delay,
    stop_any,
    wait_random_exponential,
)

from src.core.config import settings
from src.core.model_params import (
    GEMINI_LEGACY_THINKING_BUDGET,
    gemini_legacy,
    gemini_thinking_level,
    openai_effort,
    takes_temperature,
)
from src.core.rate_limiter import (
    get_anthropic_limiter,
    get_gemini_limiter,
    get_openai_limiter,
    note_written,
    observe_limits,
)
from src.core.replies import note_reply
from src.core.usage import record_usage
from src.services.provider_trouble import kind_of, told_to_wait, trouble_of

logger = logging.getLogger(__name__)

_backoff = wait_random_exponential(min=1, max=60)
# A provider that asks for a longer pause than this is asked again all the same
_LONGEST_PAUSE = 120.0


def _pause(state: RetryCallState) -> float:
    """Growing pauses, and never shorter than the provider asks for."""
    error = state.outcome.exception() if state.outcome else None
    told = min(told_to_wait(error) or 0.0, _LONGEST_PAUSE)
    # Not all at once when the time is up: many calls are told the same
    return max(_backoff(state), told + random.uniform(0.0, 1.0) if told else 0.0)


# One rule for every provider: what passes (rate limits, overload, time-outs, lost
# connections) is tried again until four minutes have gone by, since a paper without an
# answer stays unjudged. What lasts, such as an account without credit, is not tried again,
# nor is a request that was refused
_with_retries = retry(
    wait=_pause,
    stop=stop_any(stop_after_delay(240), stop_after_attempt(20)),
    retry=retry_if_exception(lambda error: kind_of(error) == "passing"),
    reraise=True,
)


class UnusableReply(Exception):
    """A model answered, but not with usable JSON: cut off, declined or malformed."""

    def __init__(self, reason: str, cut_off: bool = False, declined: bool = False):
        super().__init__(reason)
        self.cut_off = cut_off
        # A safety check of the provider stopped it, which it does again when asked again
        self.declined = declined


_anthropic_client = None
_openai_client = None
_google_client = None
_gemini_pool: ThreadPoolExecutor | None = None


def _get_anthropic_client():
    """Return cached Anthropic client."""
    global _anthropic_client
    if _anthropic_client:
        return _anthropic_client
    try:
        from anthropic import AsyncAnthropic
    except ImportError:
        raise RuntimeError("anthropic package not installed") from None
    _anthropic_client = AsyncAnthropic(api_key=settings.anthropic_api_key)
    return _anthropic_client


def _get_openai_client():
    """Return cached OpenAI client."""
    global _openai_client
    if _openai_client:
        return _openai_client
    try:
        from openai import AsyncOpenAI
    except ImportError:
        raise RuntimeError("openai package not installed") from None
    _openai_client = AsyncOpenAI(api_key=settings.openai_api_key)
    return _openai_client


def _get_google_client():
    """Return cached Google GenAI client."""
    global _google_client
    if _google_client:
        return _google_client
    try:
        from google import genai
    except ImportError:
        raise RuntimeError("google-genai package not installed") from None
    _google_client = genai.Client(api_key=settings.google_api_key)
    return _google_client


def _gemini_threads() -> ThreadPoolExecutor:
    """The threads for Google's synchronous SDK."""
    global _gemini_pool
    if _gemini_pool is None:
        _gemini_pool = ThreadPoolExecutor(max_workers=64, thread_name_prefix="gemini")
    return _gemini_pool


async def _create_with_headers(resource: Any, **kwargs: Any) -> tuple[Any, Any]:
    """Calls resource.create(**kwargs) and returns the reply with its HTTP headers.

    The SDKs give the headers, which carry the account's rate limits, only through
    with_raw_response; a resource without it (a test double) is called directly.
    """
    raw_api = getattr(resource, "with_raw_response", None)
    if raw_api is None:
        return await resource.create(**kwargs), {}
    raw = await raw_api.create(**kwargs)
    parsed = raw.parse()
    if inspect.isawaitable(parsed):
        parsed = await parsed
    return parsed, raw.headers


def strip_json_fences(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```json"):
        cleaned = cleaned[7:]
    if cleaned.startswith("```"):
        cleaned = cleaned[3:]
    if cleaned.endswith("```"):
        cleaned = cleaned[:-3]
    return cleaned.strip()


def parse_json_reply(text: str | None) -> dict[str, Any]:
    """The JSON object of a reply, also when words or a code fence stand around it."""
    cleaned = strip_json_fences(text or "")
    if not cleaned:
        raise UnusableReply("the reply was empty")
    try:
        data = json.loads(cleaned)
    except json.JSONDecodeError:
        start = cleaned.find("{")
        try:
            data, _ = json.JSONDecoder().raw_decode(cleaned[start:]) if start >= 0 else (None, 0)
        except json.JSONDecodeError:
            data = None
    if not isinstance(data, dict):
        raise UnusableReply(f"the reply was not valid JSON: {cleaned[:200]}")
    return data


def _to_json_schema(response_schema: dict[str, Any] | None = None) -> dict[str, Any]:
    """
    Convert a lightweight shape description (e.g., {"foo": "string"}) to a JSON Schema
    understood by the OpenAI Responses API. If the caller already provides a JSON Schema
    (has a top-level ``type``), it is returned as-is.
    """
    if not response_schema:
        return {"type": "object", "additionalProperties": True}

    # Already a JSON schema
    if isinstance(response_schema, dict) and "type" in response_schema:
        return response_schema

    type_map = {
        "string": "string",
        "number": "number",
        "boolean": "boolean",
        "object": "object",
        "array": "array",
    }

    def convert(val: Any) -> dict[str, Any]:
        # Allow nested shorthand definitions like {"items": {"foo": "string"}}
        if isinstance(val, dict) and "type" in val:
            return val
        if isinstance(val, dict):
            props = {k: convert(v) for k, v in val.items()}
            return {
                "type": "object",
                "properties": props,
                "required": list(props.keys()),
                "additionalProperties": False,
            }
        if isinstance(val, list) and val:
            # Treat first element as item schema
            item_schema = convert(val[0])
            return {"type": "array", "items": item_schema}
        mapped = type_map.get(str(val).lower(), "string")
        return {"type": mapped}

    properties: dict[str, Any] = {}
    for key, val in response_schema.items():
        properties[key] = convert(val)

    return {
        "type": "object",
        "properties": properties,
        "required": list(properties.keys()),
        "additionalProperties": False,
    }


def _to_gemini_schema(response_schema: dict[str, Any] | None = None) -> dict[str, Any]:
    """
    Convert a schema to Gemini-compatible format.
    Gemini doesn't support 'additionalProperties', so we strip it. Gemini also
    generates object properties in `propertyOrdering` (default: alphabetical),
    so we pin it to the schema's declaration order: the quote comes before the
    answer that rests on it.
    """
    schema = _to_json_schema(response_schema)
    return _add_property_ordering(_strip_additional_properties(schema))


def _add_property_ordering(schema: dict[str, Any]) -> dict[str, Any]:
    """Recursively set `propertyOrdering` on object schemas from declaration order."""
    if not isinstance(schema, dict):
        return schema

    result = dict(schema)
    props = result.get("properties")
    if isinstance(props, dict):
        result["properties"] = {k: _add_property_ordering(v) for k, v in props.items()}
        result["propertyOrdering"] = list(props.keys())
    if isinstance(result.get("items"), dict):
        result["items"] = _add_property_ordering(result["items"])
    return result


def _strip_additional_properties(schema: dict[str, Any]) -> dict[str, Any]:
    """Recursively remove 'additionalProperties' from a JSON schema for Gemini compatibility."""
    if not isinstance(schema, dict):
        return schema

    result = {}
    for key, value in schema.items():
        if key == "additionalProperties":
            # Skip this key - Gemini doesn't support it
            continue
        elif key == "properties" and isinstance(value, dict):
            # Recursively process nested properties
            result[key] = {k: _strip_additional_properties(v) for k, v in value.items()}
        elif key == "items" and isinstance(value, dict):
            # Process array items schema
            result[key] = _strip_additional_properties(value)
        else:
            result[key] = value

    return result


async def generate_json(
    provider_name: str,
    model_name: str,
    prompt: str,
    temperature: float = 0.1,
    max_tokens: int = 800,
    response_schema: dict[str, Any] | None = None,
    previous_response_id: str | None = None,
    pdf: bytes | None = None,
) -> dict[str, Any]:
    """One structured reply of a model, to a prompt or to a PDF with a prompt.

    A reply that was cut off at max_tokens (reasoning models spend part of it before they
    answer) or malformed is asked for once more, after a cut with twice the room. Raises
    UnusableReply when the second one cannot be used either or the model declines to
    answer, and ProviderTrouble when the provider does not answer at all.
    """
    room = max_tokens
    for attempt in (1, 2):
        try:
            return await _generate_json_once(
                provider_name,
                model_name,
                prompt,
                temperature,
                room,
                response_schema,
                previous_response_id,
                pdf,
            )
        except UnusableReply as e:
            logger.warning(f"{model_name}: {e} (attempt {attempt} of 2)")
            if attempt == 2 or e.declined:
                raise
            if e.cut_off:
                room = max_tokens * 2
        except Exception as e:
            if trouble := trouble_of(provider_name, model_name, e):
                raise trouble from e
            raise
    raise AssertionError("unreachable")


async def _generate_json_once(
    provider_name: str,
    model_name: str,
    prompt: str,
    temperature: float,
    max_tokens: int,
    response_schema: dict[str, Any] | None,
    previous_response_id: str | None,
    pdf: bytes | None = None,
) -> dict[str, Any]:
    if provider_name == "claude":
        return await _generate_json_claude_with_retry(
            model_name, prompt, temperature, max_tokens, response_schema, pdf
        )

    if provider_name == "openai":
        return await _generate_json_openai_with_retry(
            model_name,
            prompt,
            temperature,
            max_tokens,
            response_schema,
            previous_response_id,
            pdf,
        )

    if provider_name == "gemini":
        return await _generate_json_gemini_with_retry(
            model_name,
            prompt,
            temperature,
            max_tokens,
            response_schema,
            pdf,
        )

    raise RuntimeError(f"Unsupported provider: {provider_name}")


@_with_retries
async def _generate_json_claude_with_retry(
    model_name: str,
    prompt: str,
    temperature: float,
    max_tokens: int,
    response_schema: dict[str, Any] | None = None,
    pdf: bytes | None = None,
) -> dict[str, Any]:
    await get_anthropic_limiter(model_name).acquire_permission(len(prompt) // 4, max_tokens)

    return await _generate_json_claude(
        model_name, prompt, temperature, max_tokens, response_schema, pdf
    )


@_with_retries
async def _generate_json_openai_with_retry(
    model_name: str,
    prompt: str,
    temperature: float,
    max_tokens: int,
    response_schema: dict[str, Any] | None,
    previous_response_id: str | None = None,
    pdf: bytes | None = None,
) -> dict[str, Any]:
    await get_openai_limiter(model_name).acquire_permission(len(prompt) // 4, max_tokens)

    return await _generate_json_openai(
        model_name,
        prompt,
        temperature,
        max_tokens,
        response_schema,
        previous_response_id,
        pdf,
    )


# What a Claude model has refused with "400 Bad Request" since the service started, and is
# not sent again: older models take no reply schema, and model_params may be wrong about
# the temperature of a model it does not know
_claude_refuses: dict[str, set[str]] = {}


async def _claude_message(client: Any, model_name: str, schema: dict | None, **kwargs: Any):
    """One Messages call, with the reply schema and temperature where the model takes them."""
    refused = _claude_refuses.setdefault(model_name, set())
    while True:
        options = dict(kwargs)
        if "temperature" in refused:
            options.pop("temperature", None)
        if schema is not None and "schema" not in refused:
            # The API then returns JSON of exactly this shape. The installed SDK knows no
            # argument for it yet, so it goes into the request body as documented.
            options["extra_body"] = {
                "output_config": {"format": {"type": "json_schema", "schema": schema}}
            }
        try:
            return await _create_with_headers(client.messages, model=model_name, **options)
        except anthropic.BadRequestError as e:
            message = str(e).lower()
            if "temperature" in message and "temperature" in options:
                refused.add("temperature")
            elif "extra_body" in options and any(
                word in message for word in ("output_config", "schema", "structured output")
            ):
                refused.add("schema")
            else:
                raise
            logger.warning(f"{model_name} refused a request option, trying without it: {e}")


def _pdf_as_base64(pdf: bytes) -> str:
    return base64.b64encode(pdf).decode("ascii")


async def _generate_json_claude(
    model_name: str,
    prompt: str,
    temperature: float,
    max_tokens: int,
    response_schema: dict[str, Any] | None = None,
    pdf: bytes | None = None,
) -> dict[str, Any]:
    # Tenacity (the wrapper above) is the only retry layer here: SDK retries inside its
    # attempts would multiply the requests for one call.
    client = _get_anthropic_client().with_options(
        max_retries=0, timeout=settings.llm_timeout_seconds
    )
    content: Any = prompt
    if pdf:
        source = {"type": "base64", "media_type": "application/pdf", "data": _pdf_as_base64(pdf)}
        content = [{"type": "document", "source": source}, {"type": "text", "text": prompt}]
    msg, headers = await _claude_message(
        client,
        model_name,
        _to_json_schema(response_schema) if response_schema else None,
        messages=[{"role": "user", "content": content}],
        max_tokens=max_tokens,
        **({"temperature": temperature} if takes_temperature("claude", model_name) else {}),
    )
    observe_limits("anthropic", model_name, headers)
    usage = getattr(msg, "usage", None)
    note_written(model_name, getattr(usage, "output_tokens", 0) or 0)
    record_usage(
        "claude",
        model_name,
        getattr(usage, "input_tokens", 0),
        getattr(usage, "output_tokens", 0),
        served=getattr(msg, "model", None),
    )
    # A model that thinks first replies with thinking blocks before the text; the last text
    # is the answer
    texts = [text for block in msg.content or [] if (text := getattr(block, "text", None))]
    reply = texts[-1] if texts else ""
    note_reply("claude", model_name, reply, getattr(msg, "model", None))
    logger.info(f"raw_llm_response_preview: {reply[:500]}...")
    stop_reason = getattr(msg, "stop_reason", None)
    if stop_reason == "max_tokens":
        raise UnusableReply(f"the reply was cut off at {max_tokens} tokens", cut_off=True)
    if stop_reason == "refusal":
        details = getattr(msg, "stop_details", None)
        category = (
            details.get("category")
            if isinstance(details, dict)
            else getattr(details, "category", "")
        )
        raise UnusableReply(
            "the model declined to answer" + (f" ({category})" if category else ""), declined=True
        )
    if stop_reason == "schema_enforcement_failed":
        raise UnusableReply("the model did not keep to the form of the reply")
    return parse_json_reply(reply)


async def _generate_json_openai(
    model_name: str,
    prompt: str,
    temperature: float,
    max_tokens: int,
    response_schema: dict[str, Any] | None,
    previous_response_id: str | None = None,
    pdf: bytes | None = None,
) -> dict[str, Any]:
    # As for Claude: tenacity retries this call, so no SDK retries inside it.
    client = _get_openai_client().with_options(max_retries=0, timeout=settings.llm_timeout_seconds)
    json_schema = _to_json_schema(response_schema)
    content: list[dict[str, Any]] = [{"type": "input_text", "text": prompt}]
    if pdf:
        data = f"data:application/pdf;base64,{_pdf_as_base64(pdf)}"
        content.insert(0, {"type": "input_file", "filename": "paper.pdf", "file_data": data})
    kwargs = {
        "model": model_name,
        "input": [{"role": "user", "content": content}],
        "max_output_tokens": max_tokens,
        "text": {
            "format": {
                "type": "json_schema",
                "name": "structured_output",
                "schema": json_schema,
                "strict": True,
            }
        },
    }

    if previous_response_id:
        # Goes on from an earlier reply, which has the paper
        kwargs["previous_response_id"] = previous_response_id
    if takes_temperature("openai", model_name):
        kwargs["temperature"] = temperature
    if effort := openai_effort(model_name):
        kwargs["reasoning"] = {"effort": effort}

    resp, headers = await _create_with_headers(client.responses, **kwargs)
    observe_limits("openai", model_name, headers)

    # Output tokens include the reasoning tokens, which are billed as output
    usage = getattr(resp, "usage", None)
    record_usage(
        "openai",
        model_name,
        getattr(usage, "input_tokens", 0),
        getattr(usage, "output_tokens", 0),
        getattr(getattr(usage, "output_tokens_details", None), "reasoning_tokens", 0),
        served=getattr(resp, "model", None),
    )

    # Kept before it is judged: a reply that was cut off or is no JSON is a reply too
    note_reply("openai", model_name, getattr(resp, "output_text", ""), getattr(resp, "model", None))

    if getattr(resp, "error", None):
        raise UnusableReply(f"OpenAI reported an error: {resp.error}")
    details = getattr(resp, "incomplete_details", None)
    if getattr(resp, "status", None) == "incomplete":
        reason = getattr(details, "reason", None) or "unknown reason"
        if reason == "max_output_tokens":
            raise UnusableReply(f"the reply was cut off at {max_tokens} tokens", cut_off=True)
        raise UnusableReply(f"the reply is incomplete: {reason}")
    for item in getattr(resp, "output", None) or []:
        for part in getattr(item, "content", None) or []:
            if getattr(part, "type", None) == "refusal":
                # What the model wrote in place of an answer is its reply
                note_reply(
                    "openai", model_name, getattr(part, "refusal", ""), getattr(resp, "model", None)
                )
                said = str(getattr(part, "refusal", ""))[:200]
                raise UnusableReply(f"the model declined to answer: {said}", declined=True)

    data = parse_json_reply(getattr(resp, "output_text", ""))
    # The id of the reply, for calls that go on from it
    if getattr(resp, "id", None):
        data["_response_id"] = resp.id
    return data


@_with_retries
async def _generate_json_gemini_with_retry(
    model_name: str,
    prompt: str,
    temperature: float,
    max_tokens: int,
    response_schema: dict[str, Any] | None,
    pdf: bytes | None = None,
) -> dict[str, Any]:
    await get_gemini_limiter(model_name).acquire_permission(len(prompt) // 4, max_tokens)

    return await _generate_json_gemini(
        model_name,
        prompt,
        temperature,
        max_tokens,
        response_schema,
        pdf,
    )


async def _generate_json_gemini(
    model_name: str,
    prompt: str,
    temperature: float,
    max_tokens: int,
    response_schema: dict[str, Any] | None,
    pdf: bytes | None = None,
) -> dict[str, Any]:
    """Generate structured JSON using Google Gemini."""
    client = _get_google_client()
    json_schema = _to_gemini_schema(
        response_schema
    )  # Use Gemini-specific schema without additionalProperties

    logger.info(f"Gemini request: model={model_name}, prompt_length={len(prompt)}")

    # Bounded deliberation before the structured answer. Without it, lite models emit
    # the decision field with no thinking at all and full models think unbounded (billed
    # as output tokens). Models before Gemini 3 take a token budget and a temperature;
    # Gemini 3 and later take a thinking level and ignore a temperature (see model_params).
    legacy = gemini_legacy(model_name)
    level = gemini_thinking_level(model_name)
    timeout = settings.llm_timeout_seconds

    # Gemini SDK is synchronous, so we run it in a thread pool of its own: the default one
    # has only a few threads, which would queue the calls of papers screened in parallel
    def _sync_generate():
        try:
            from google.genai import types

            extra: dict[str, Any] = {
                # In milliseconds. Without it a request that hangs never ends.
                "http_options": types.HttpOptions(timeout=int(timeout * 1000))
            }
            if legacy:
                extra["temperature"] = temperature
                extra["thinking_config"] = types.ThinkingConfig(
                    thinking_budget=GEMINI_LEGACY_THINKING_BUDGET
                )
            elif level:
                extra["thinking_config"] = types.ThinkingConfig(thinking_level=level)
            config = types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=json_schema,
                max_output_tokens=max_tokens,
                **extra,
            )
        except (ImportError, AttributeError):
            # Fallback for older SDK versions
            config = {
                "response_mime_type": "application/json",
                "response_schema": json_schema,
                "max_output_tokens": max_tokens,
                **({"temperature": temperature} if legacy else {}),
            }
        contents: Any = prompt
        if pdf:
            contents = [types.Part.from_bytes(data=pdf, mime_type="application/pdf"), prompt]
        return client.models.generate_content(model=model_name, contents=contents, config=config)

    # The request has its own time limit; this one is for a thread that hangs all the same
    response = await asyncio.wait_for(
        asyncio.get_running_loop().run_in_executor(_gemini_threads(), _sync_generate),
        timeout * 1.1,
    )
    text = getattr(response, "text", None) or ""
    note_reply("gemini", model_name, text, getattr(response, "model_version", None))
    usage = getattr(response, "usage_metadata", None)
    # Thinking tokens are billed as output but reported apart from the reply
    thoughts = getattr(usage, "thoughts_token_count", None) or 0
    record_usage(
        "gemini",
        model_name,
        getattr(usage, "prompt_token_count", 0),
        (getattr(usage, "candidates_token_count", None) or 0) + thoughts,
        thoughts,
        served=getattr(response, "model_version", None),
    )
    if usage:
        logger.info(
            f"gemini usage: model={model_name} "
            f"prompt={getattr(usage, 'prompt_token_count', None)} "
            f"thoughts={getattr(usage, 'thoughts_token_count', None)} "
            f"output={getattr(usage, 'candidates_token_count', None)}"
        )
    logger.info(f"raw_llm_response_preview (gemini): {text[:500]}...")

    candidates = getattr(response, "candidates", None) or []
    finish = getattr(candidates[0], "finish_reason", None) if candidates else None
    finish_name = str(getattr(finish, "name", finish) or "")
    if finish_name == "MAX_TOKENS":
        raise UnusableReply(f"the reply was cut off at {max_tokens} tokens", cut_off=True)
    if not text:
        blocked = getattr(response, "prompt_feedback", None)
        raise UnusableReply(
            f"the reply was empty ({finish_name or 'no finish reason'}"
            + (f", {blocked}" if blocked else "")
            + ")"
        )
    return parse_json_reply(text)
