"""Configuration settings for SMS AI Service."""

from pathlib import Path

from pydantic import AliasChoices, Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Resolve .env against the service root so settings load regardless of the
# working directory uvicorn was started from.
ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


class Settings(BaseSettings):
    """Application settings."""

    model_config = SettingsConfigDict(env_file=ENV_FILE, env_file_encoding="utf-8", extra="ignore")

    # Database
    database_url: str

    # LLM Provider settings
    # "auto" will pick the first provider with a configured API key
    llm_provider: str = "auto"  # Options: "auto", "claude", "openai", "gemini"
    anthropic_api_key: str = ""
    openai_api_key: str = ""
    google_api_key: str = ""

    # The models: the small ones screen, the others classify. All are names of one fixed
    # version. Chosen on 22 December 2026 for how long they stay: no provider had announced
    # an end for any of them (Claude Haiku 5.5: not before October 2027, Claude Sonnet 5.5:
    # not before September 2027). A run asks first whether a model is still offered.
    claude_model: str = "claude-sonnet-5-5"
    claude_small_model: str = "claude-haiku-5-5"
    openai_model: str = "gpt-6.2-sol"
    openai_small_model: str = "gpt-6.1-terra"
    gemini_model: str = "gemini-3.8-flash"
    gemini_small_model: str = "gemini-3.8-flash"
    # Thinking level of Gemini 3 and later models: low, medium or high (some also minimal).
    # Low keeps the deliberation before the answer short; empty leaves the model's default
    gemini_thinking_level: str = "low"
    # Reasoning effort for OpenAI's reasoning models (e.g. "low"); empty keeps each
    # model's default. Accepted values differ by model, so check before setting it.
    openai_reasoning_effort: str = ""

    # Analysis settings
    max_tokens: int = 8000
    temperature: float = 0.1
    # Multi-LLM screening: when true, each provider evaluates all criteria of a source in
    # one call, so the document is sent once per provider instead of once per criterion.
    # Off by default until its decisions have been compared with per-criterion screening.
    screening_batch_criteria: bool = False
    # Corrections and additions to the list prices in src/core/pricing.py, as JSON:
    # {"model-id": [input, output]} in USD per million tokens
    model_prices: str = ""

    # Rate limits this service keeps to, per minute: requests (RPM) and tokens (TPM), counted
    # as each provider counts them (rate_limiter.py). Unset, a provider's limit is the one it
    # reports for your account (OpenAI and Anthropic, with RATE_LIMITS_AUTO;
    # 90% of it), else the default in src/core/rate_limiter.py.
    openai_rpm: int | None = None
    openai_tpm: int | None = None
    anthropic_rpm: int | None = None
    anthropic_tpm: int | None = None
    gemini_rpm: int | None = None
    gemini_tpm: int | None = None
    rate_limits_auto: bool = True
    # Seconds one call to a model may take before it is given up and tried again
    llm_timeout_seconds: float = Field(default=180.0, ge=10, le=1200)
    # Papers the import screening screens at the same time; each sends all its calls at once
    screening_concurrency: int = Field(default=5, ge=1, le=100)
    # Papers the full-text screening and the classification work on at the same time
    full_text_concurrency: int = Field(default=3, ge=1, le=50)

    # Open-access PDF retrieval
    # Unpaywall requires a contact email; the other open services are told it, too.
    oa_contact_email: str = ""
    # Free, from openalex.org/settings/api. Since 2026 OpenAlex answers only a few calls
    # a day without a key. Used for open-access PDFs and for snowballing.
    openalex_api_key: str = ""
    # Optional; without it Semantic Scholar shares one throttled pool with
    # every anonymous caller and answers 429 for most batch lookups.
    semantic_scholar_api_key: str = ""
    pdf_retrieval_timeout_seconds: float = 30.0
    pdf_retrieval_max_mb: int = 50

    # Publisher APIs, all optional. Each resolver is skipped unless its key is
    # set, and only ever runs for records that belong to that publisher.
    # One Elsevier key (dev.elsevier.com) covers both the Scopus Search API
    # (title -> DOI lookup) and the ScienceDirect Article Retrieval API, which
    # serves the PDF for open-access articles.
    elsevier_api_key: str = Field(
        default="", validation_alias=AliasChoices("ELSEVIER_API_KEY", "SCOPUS_API_KEY")
    )
    # Institutional token issued by Elsevier to a library. Needed for paywalled
    # articles: the API ignores IP-based entitlement, so the campus network or
    # VPN does not help without it.
    elsevier_inst_token: str = ""
    # IEEE Xplore metadata API key from developer.ieee.org.
    ieee_api_key: str = ""
    # The ACM DL has no public API. Paste the Cookie header of a logged-in
    # dl.acm.org session to fetch articles your institution subscribes to;
    # without it only ACM Open (free) articles can be downloaded.
    acm_dl_cookie: str = ""
    # Cloudflare ties that cookie to the browser it was issued to, so send the
    # same User-Agent string (copy it from the same request as the cookie).
    acm_dl_user_agent: str = ""

    # E2E test mode — uses FakeProvider instead of real LLM APIs
    e2e_test_mode: bool = False
    # What the fake models of the test mode answer: "yes" to everything, or "varied", made-up
    # answers that differ by paper, question and model, for trying the app out without keys
    e2e_test_answers: str = "yes"

    @model_validator(mode="before")
    @classmethod
    def _tidy(cls, data):
        """A blank pasted along with a key does no harm, and a setting without a value
        (OPENAI_SMALL_MODEL=) keeps its default, as if the line were not there. Only the
        thinking level may be nothing on purpose."""
        if not isinstance(data, dict):
            return data
        tidy = {k: v.strip() if isinstance(v, str) else v for k, v in data.items()}
        return {k: v for k, v in tidy.items() if v != "" or k == "gemini_thinking_level"}

    @field_validator(
        "openai_rpm",
        "openai_tpm",
        "anthropic_rpm",
        "anthropic_tpm",
        "gemini_rpm",
        "gemini_tpm",
        mode="before",
    )
    @classmethod
    def _empty_limit_is_unset(cls, value):
        """OPENAI_TPM= (empty) leaves the limit unset; zero or less is refused."""
        if value is None or (isinstance(value, str) and not value.strip()):
            return None
        if int(value) <= 0:
            raise ValueError("a rate limit must be a positive number")
        return int(value)


settings = Settings()
