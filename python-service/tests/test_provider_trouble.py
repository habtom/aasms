"""A provider that does not answer: whether it is asked again, what the person is told, and
that no paper is judged without it."""

import asyncio
import json

import anthropic
import httpx
import openai
import pytest
from google.genai import errors as google_errors

from src.api.keep_alive import keep_alive_json
from src.core.llm_provider import LLMProvider
from src.core.usage import measure_usage, record_usage
from src.services import llm_client
from src.services.classification_service import ClassificationService
from src.services.importers.import_orchestrator import ImportOrchestrator
from src.services.inclusion_evaluation_service import InclusionEvaluationService
from src.services.llm_client import UnusableReply, generate_json
from src.services.multi_llm_voting_service import MultiLLMVotingService
from src.services.provider_trouble import GIVE_UP_AFTER, ProviderTrouble, trouble_of

SCHEMA = {"answer": "string"}


@pytest.fixture(autouse=True)
def pauses(monkeypatch):
    """The pauses between attempts, noted instead of waited for."""
    noted: list[float] = []

    async def note(seconds):
        noted.append(seconds)

    for call in (
        llm_client._generate_json_claude_with_retry,
        llm_client._generate_json_openai_with_retry,
        llm_client._generate_json_gemini_with_retry,
    ):
        monkeypatch.setattr(call.retry, "sleep", note)
    monkeypatch.setattr(llm_client, "_claude_refuses", {})
    return noted


def _openai(monkeypatch, *replies):
    """The real SDK of OpenAI over a made-up connection that gives these replies."""
    asked = []

    def handler(request):
        asked.append(request)
        return replies[min(len(asked), len(replies)) - 1]

    client = openai.AsyncOpenAI(
        api_key="k", http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler))
    )
    monkeypatch.setattr(llm_client, "_get_openai_client", lambda: client)
    return asked


def _claude(monkeypatch, *replies):
    asked = []

    def handler(request):
        asked.append(request)
        return replies[min(len(asked), len(replies)) - 1]

    client = anthropic.AsyncAnthropic(
        api_key="k", http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler))
    )
    monkeypatch.setattr(llm_client, "_get_anthropic_client", lambda: client)
    return asked


def _gemini(monkeypatch, *errors):
    asked = []

    class Models:
        def generate_content(self, **kwargs):
            asked.append(kwargs)
            raise errors[min(len(asked), len(errors)) - 1]

    monkeypatch.setattr(
        llm_client, "_get_google_client", lambda: type("Client", (), {"models": Models()})()
    )
    return asked


def openai_error(status, message, code, kind, headers=None):
    error = {"message": message, "type": kind, "param": None, "code": code}
    return httpx.Response(status, json={"error": error}, headers=headers)


def claude_error(status, kind, message, headers=None, **more):
    error = {"type": kind, "message": message, **more}
    return httpx.Response(status, json={"type": "error", "error": error}, headers=headers)


def google_error(code, status, message, details=()):
    error = {"code": code, "message": message, "status": status, "details": list(details)}
    return google_errors.ClientError(code, {"error": error})


def google_quota(quota_id, limit):
    """As Google words every limit, by the minute or by the day."""
    metric = "generativelanguage.googleapis.com/generate_content_free_tier_requests"
    return google_error(
        429,
        "RESOURCE_EXHAUSTED",
        "You exceeded your current quota, please check your plan and billing details. "
        f"* Quota exceeded for metric: {metric}, limit: {limit}. Please retry in 33.4s.",
        [
            {
                "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                "violations": [{"quotaMetric": metric, "quotaId": quota_id}],
            },
            {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "33s"},
        ],
    )


# --- What lasts is not asked again, and the person is told what to do ---


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "reply, told",
    [
        (
            openai_error(
                429, "You have no credits.", "credit_balance_exhausted", "insufficient_quota"
            ),
            "OpenAI answers no more: the account has no credit left",
        ),
        (
            openai_error(
                429, "Spend limit reached.", "organization_spend_limit_exceeded", "requests"
            ),
            "spending limit",
        ),
        (
            openai_error(401, "Incorrect API key provided", "invalid_api_key", "invalid"),
            "Check OPENAI_API_KEY in python-service/.env",
        ),
        (
            openai_error(404, "The model does not exist", "model_not_found", "invalid"),
            "OpenAI does not offer gpt-6.1-terra to your account",
        ),
    ],
)
async def test_openai_trouble_that_lasts(monkeypatch, reply, told):
    asked = _openai(monkeypatch, reply)
    with pytest.raises(ProviderTrouble) as caught:
        await generate_json("openai", "gpt-6.1-terra", "p", response_schema=SCHEMA)
    assert caught.value.lasting and len(asked) == 1
    assert told in str(caught.value)
    # In the provider's own words too, without the JSON around them
    assert f'OpenAI says: "{reply.status_code} {reply.json()["error"]["message"]}")' in str(
        caught.value
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "reply, told",
    [
        (
            claude_error(
                400,
                "invalid_request_error",
                "Your credit balance is too low to access the Anthropic API.",
            ),
            "no credit left",
        ),
        (
            claude_error(
                429,
                "rate_limit_error",
                "You have reached your API usage limits: your organization has crossed its "
                "monthly API usage threshold.",
                details={"error_code": "enforced_spend_limit_reached"},
            ),
            "spending limit",
        ),
        (claude_error(401, "authentication_error", "invalid x-api-key"), "ANTHROPIC_API_KEY"),
    ],
)
async def test_anthropic_trouble_that_lasts(monkeypatch, reply, told):
    asked = _claude(monkeypatch, reply)
    with pytest.raises(ProviderTrouble, match=told) as caught:
        await generate_json("claude", "claude-haiku-5-5", "p", response_schema=SCHEMA)
    assert caught.value.lasting and len(asked) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "error, told",
    [
        (
            google_quota("GenerateRequestsPerDayPerProjectPerModel-FreeTier", 20),
            "link a billing account to it, or wait until tomorrow",
        ),
        (google_quota("GenerateContentInputTokensPerModelPerMinute-FreeTier", 0), "quota"),
        (google_error(400, "INVALID_ARGUMENT", "API key not valid."), "GOOGLE_API_KEY"),
        (google_error(403, "PERMISSION_DENIED", "Permission denied"), "GOOGLE_API_KEY"),
    ],
)
async def test_google_trouble_that_lasts(monkeypatch, error, told):
    asked = _gemini(monkeypatch, error)
    with pytest.raises(ProviderTrouble, match=told) as caught:
        await generate_json("gemini", "gemini-3.8-flash", "p", response_schema=SCHEMA)
    assert caught.value.lasting and len(asked) == 1


# --- What passes is asked again, after the pause the provider asks for ---


@pytest.mark.asyncio
async def test_a_rate_limit_passes_though_it_speaks_of_billing(monkeypatch, pauses):
    limit = openai_error(
        429,
        "Rate limit reached. Add a payment method at platform.openai.com/account/billing.",
        "rate_limit_exceeded",
        "tokens",
        {"retry-after-ms": "70500"},
    )
    asked = _openai(monkeypatch, limit)
    with pytest.raises(ProviderTrouble, match="did not answer, also after several") as caught:
        await generate_json("openai", "gpt-6.1-terra", "p", response_schema=SCHEMA)
    assert not caught.value.lasting
    assert len(asked) == 20
    assert len(pauses) == 19 and all(70.5 <= pause <= 72 for pause in pauses)


@pytest.mark.asyncio
async def test_anthropic_and_google_are_waited_for_as_long_as_they_ask(monkeypatch, pauses):
    message = "This request would exceed your organization's rate limit"
    _claude(monkeypatch, claude_error(429, "rate_limit_error", message, {"retry-after": "80"}))
    with pytest.raises(ProviderTrouble):
        await generate_json("claude", "claude-haiku-5-5", "p", response_schema=SCHEMA)
    assert len(pauses) == 19 and min(pauses) >= 80
    pauses.clear()

    # A limit by the minute, in the same words as the one by the day
    minute = google_quota("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", 5)
    asked = _gemini(monkeypatch, minute)
    with pytest.raises(ProviderTrouble) as caught:
        await generate_json("gemini", "gemini-3.8-flash", "p", response_schema=SCHEMA)
    assert not caught.value.lasting and len(asked) == 20
    assert len(pauses) == 19 and min(pauses) >= 33


@pytest.mark.asyncio
async def test_a_request_that_is_refused_is_no_trouble_of_the_provider(monkeypatch):
    too_long = openai_error(400, "The input is too long", "context_length_exceeded", "invalid")
    asked = _openai(monkeypatch, too_long)
    with pytest.raises(openai.BadRequestError):
        await generate_json("openai", "gpt-6.1-terra", "p", response_schema=SCHEMA)
    assert len(asked) == 1


def test_what_a_provider_says_is_kept_without_the_names_of_the_account():
    error = google_error(403, "PERMISSION_DENIED", "Consumer 'project_number:123456789' has no")
    assert "'project_number:***' has no" in str(trouble_of("gemini", "m", error))
    error = google_error(403, "DENIED", "Key sk-proj-ab12*****YZ of org-AbCdEf123456 is off.")
    assert "Key sk-*** of org-*** is off." in str(trouble_of("openai", "m", error))


# --- No paper is judged without the model ---


class Model(LLMProvider):
    """Answers, or fails, as told; notes whether its call was cancelled."""

    def __init__(self, name, error=None, seconds=0.0):
        self.vote_name = self.model = name
        self.error, self.seconds = error, seconds
        self.calls = self.cancelled = 0

    async def generate_completion(self, prompt, **kwargs):
        return ""

    async def generate_structured_output(self, prompt, **kwargs):
        self.calls += 1
        number = self.calls
        try:
            await asyncio.sleep(self.seconds)
        except asyncio.CancelledError:
            self.cancelled += 1
            raise
        error = self.error(number) if callable(self.error) else self.error
        if error:
            raise error
        record_usage(self.vote_name, self.model, 100, 10)
        return {"answer": "yes", "quote": "", "explanation": "e", "confidence": 0.9}


GONE = ProviderTrouble("OpenAI answers no more", lasting=True)
BUSY = ProviderTrouble("Google did not answer", lasting=False)
CRITERIA = {"inclusion_criteria": [{"criterion": "Plans"}], "exclusion_criteria": []}


@pytest.mark.asyncio
async def test_a_vote_is_not_counted_without_a_provider(monkeypatch):
    slow = Model("claude", seconds=30)
    voting = MultiLLMVotingService([Model("openai", GONE), slow, Model("gemini")])
    with pytest.raises(ProviderTrouble):
        await voting.vote_on_criterion("prompt", "Plans")
    # Nobody waits for, or pays for, what the others would still have said
    assert slow.cancelled == 1

    # An answer that cannot be used is another matter: the other models decide
    declined = UnusableReply("the model declined to answer", declined=True)
    voting = MultiLLMVotingService([Model("openai", declined), Model("claude"), Model("gemini")])
    vote = await voting.vote_on_criterion("prompt", "Plans")
    assert vote.final_decision is True and vote.failed_votes == 1


@pytest.mark.asyncio
async def test_neither_one_model_nor_a_classification_goes_on_without_it():
    service = InclusionEvaluationService(Model("openai", GONE), use_voting=False)
    with pytest.raises(ProviderTrouble):
        await service.evaluate_inclusion({"title": "T"}, research_questions=[], **CRITERIA)
    facet = {"id": "f", "name": "Topic", "type": "OPEN", "categories": []}
    with pytest.raises(ProviderTrouble):
        await ClassificationService(Model("openai", BUSY)).classify_paper(
            {"title": "T", "abstract": "A"}, [facet], []
        )


async def _screen(monkeypatch, provider, papers, criteria=("Plans",)):
    monkeypatch.setattr("src.core.llm_provider.get_llm_provider", lambda **_: provider)
    stream = ImportOrchestrator().stream_relevance_checks(
        [{"title": f"Paper {i}"} for i in range(papers)], [], list(criteria), []
    )
    return [json.loads(line) async for line in stream]


@pytest.mark.asyncio
async def test_a_screening_stops_when_a_provider_answers_no_more(monkeypatch):
    model = Model("openai", lambda call: GONE if call > 7 else None, seconds=0.01)
    events = await _screen(monkeypatch, model, 40)
    kinds = [e["type"] for e in events if e["type"] != "started"]
    assert kinds[-2:] == ["error", "stopped"] and kinds.count("error") == 1
    judged = kinds.count("progress")
    assert events[-1] == {
        "type": "stopped",
        "reason": "OpenAI answers no more",
        "left": 40 - judged - 1,
    }
    # Five papers at a time: nothing was asked after those in hand
    assert model.calls <= 7 + 5


@pytest.mark.asyncio
async def test_a_screening_gives_up_when_paper_after_paper_goes_unanswered(monkeypatch):
    # One that answers in between starts the count anew
    model = Model("gemini", lambda call: BUSY if call not in (1, 5) else None)
    events = await _screen(monkeypatch, model, 30)
    kinds = [e["type"] for e in events if e["type"] != "started"]
    assert kinds.count("progress") == 2
    assert kinds[-1] == "stopped" and kinds[-1 - GIVE_UP_AFTER : -1] == ["error"] * GIVE_UP_AFTER
    assert events[-2]["trouble"] == "passing"

    # Now and then a paper that goes unanswered stops nothing
    model = Model("gemini", lambda call: BUSY if call % 3 == 0 else None)
    events = await _screen(monkeypatch, model, 30)
    assert [e["type"] for e in events].count("progress") == 20
    assert events[-1]["type"] != "stopped"


@pytest.mark.asyncio
async def test_what_an_unjudged_paper_has_cost_is_told_all_the_same(monkeypatch):
    model = Model("openai", lambda call: GONE if call == 2 else None)
    events = await _screen(monkeypatch, model, 1, ["Plans", "Acts"])
    [error] = [e for e in events if e["type"] == "error"]
    assert [(u["calls"], u["input_tokens"]) for u in error["usage"]] == [(1, 100)]

    async def work():
        with measure_usage():
            record_usage("openai", "m", 100, 10)
            raise GONE

    body = "".join([part async for part in keep_alive_json(work()).body_iterator])
    reply = json.loads(body)
    assert (reply["error"], reply["trouble"]) == ("OpenAI answers no more", "lasting")
    assert reply["usage"][0]["input_tokens"] == 100
