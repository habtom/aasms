"""Which code and which screening set-up this service runs.

The frontend stores both with every screening run, so a run can be traced back to
the exact code, models and prompt wording that produced its votes.
"""

import hashlib
import json
import os
import subprocess
from functools import lru_cache
from pathlib import Path

from src.core.config import settings
from src.core.llm_provider import resolve_provider_name, voting_available
from src.core.model_params import (
    GEMINI_LEGACY_THINKING_BUDGET,
    gemini_legacy,
    gemini_thinking_level,
)
from src.core.pricing import PRICES_AS_OF, model_price
from src.core.prompts import (
    build_all_criteria_prompt,
    build_classification_prompt,
    build_per_criterion_prompt,
)
from src.services.classification_answers import CLASSIFICATION_SCHEMA
from src.services.research_type import CONDITIONS, RULES
from src.services.screening_answers import ALL_ANSWERS_SCHEMA

SERVICE_ROOT = Path(__file__).resolve().parents[2]

# Files whose local edits change what the service does
CODE_PATHS = ["src", "pyproject.toml", "uv.lock"]


def _git(*args: str) -> str | None:
    try:
        result = subprocess.run(
            ["git", *args],
            cwd=SERVICE_ROOT,
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return result.stdout.strip() if result.returncode == 0 else None


def _env_flag(name: str) -> bool | None:
    """True or False from an environment variable such as APP_LOCAL_CHANGES; None if unset."""
    value = os.environ.get(name, "").strip().lower()
    if value in ("true", "1", "yes"):
        return True
    if value in ("false", "0", "no"):
        return False
    return None


@lru_cache(maxsize=1)
def code_version() -> dict:
    """The commit this service runs, from APP_COMMIT (set in images) or from git.

    local_changes is True when tracked code differs from that commit, so the commit
    alone does not describe the code; None when it cannot be told. Images get it from
    APP_LOCAL_CHANGES, which scripts/up.sh sets from git when it builds them.
    """
    commit = os.environ.get("APP_COMMIT", "").strip()
    if commit:
        return {
            "commit": commit,
            "committed_at": os.environ.get("APP_COMMIT_DATE", "").strip() or None,
            "local_changes": _env_flag("APP_LOCAL_CHANGES"),
        }

    commit = _git("rev-parse", "--short=7", "HEAD")
    if not commit:
        return {"commit": None, "committed_at": None, "local_changes": None}
    status = _git("status", "--porcelain", "--untracked-files=no", "--", *CODE_PATHS)
    return {
        "commit": commit,
        "committed_at": _git("log", "-1", "--format=%cI"),
        "local_changes": None if status is None else bool(status),
    }


def prompt_fingerprint() -> str:
    """A short hash of the screening prompts, rendered for a fixed made-up paper.

    It changes only when the wording the models receive or the form of their answers
    changes, so two runs with the same fingerprint asked the same questions.
    """
    paper = {
        "title": "<title>",
        "abstract": "<abstract>",
        "venue": "<venue>",
        "publication_date": "<date>",
        "content_excerpt": "<text>",
    }
    questions = ["<research question>"]
    rendered = [
        build_per_criterion_prompt("<criterion>", paper, questions, inclusion=True),
        build_per_criterion_prompt("<criterion>", paper, questions, inclusion=False),
        build_all_criteria_prompt(["<inclusion>"], ["<exclusion>"], paper, questions),
        # A paper without an abstract is described differently
        build_per_criterion_prompt("<criterion>", {"title": "<title>"}, questions),
        json.dumps(ALL_ANSWERS_SCHEMA),
    ]
    return hashlib.sha256("\n\x1e\n".join(rendered).encode()).hexdigest()[:12]


def classification_fingerprint() -> str:
    """The same for the classification: its prompt, the form of its answers and the rules
    of the research type. It does not depend on the study's facets."""
    paper = {
        "title": "<title>",
        "abstract": "<abstract>",
        "keywords": ["<keyword>"],
        "content_excerpt": "<text>",
    }
    category = {"id": "1", "name": "<category>", "description": "<definition>"}
    facet = {"name": "<facet>", "description": "<what it captures>", "categories": [category]}
    questions = [
        ("F1", {**facet, "kind": "categories", "multiple": False}),
        ("F2", {**facet, "kind": "categories", "multiple": True}),
        ("F3", {**facet, "kind": "keywords"}),
        *(
            (f"Q{i}", {"kind": "condition", "question": c.question})
            for i, c in enumerate(CONDITIONS)
        ),
    ]
    rendered = [
        build_classification_prompt(paper, questions, ["<research question>"]),
        json.dumps(CLASSIFICATION_SCHEMA),
        json.dumps(RULES),
    ]
    return hashlib.sha256("\n\x1e\n".join(rendered).encode()).hexdigest()[:12]


def _model_entry(provider: str, model: str) -> dict:
    # GPT-5 and o1 models take no custom temperature, nor do Gemini 3 and later (they
    # ignore it); the others get 0.1
    if provider == "gemini":
        takes_temperature = gemini_legacy(model)
    else:
        takes_temperature = not model.startswith(("o1-", "gpt-5"))
    entry = {
        "provider": provider,
        "model": model,
        "temperature": 0.1 if takes_temperature else None,
        # USD per million input and output tokens; None when the price is not known
        "price": model_price(model),
    }
    effort = settings.openai_reasoning_effort.strip()
    if provider == "openai" and effort and model.startswith(("gpt-5", "o1", "o3", "o4")):
        entry["reasoning_effort"] = effort
    if provider == "gemini":
        if gemini_legacy(model):
            entry["thinking_budget"] = GEMINI_LEGACY_THINKING_BUDGET
        elif gemini_thinking_level(model):
            entry["thinking_level"] = gemini_thinking_level(model)
    return entry


def screening_config() -> dict:
    """The models and settings a title and abstract screening would use right now."""
    if settings.e2e_test_mode:
        models = [_model_entry("fake", "fake")]
        voting = True
    elif voting_available():
        # Same order and models as get_voting_providers(prefer_small_model=True)
        models = []
        if settings.openai_api_key:
            models.append(_model_entry("openai", settings.openai_small_model))
        if settings.anthropic_api_key:
            models.append(_model_entry("claude", settings.claude_small_model))
        if settings.google_api_key:
            models.append(_model_entry("gemini", settings.gemini_small_model))
        voting = True
    else:
        try:
            provider, model = resolve_provider_name(prefer_small_model=True)
            models = [_model_entry(provider, model)]
        except ValueError:
            models = []
        voting = False

    return {
        "mode": "all_criteria" if settings.screening_batch_criteria else "per_criterion",
        "voting": voting,
        "models": models,
        "prompt_fingerprint": prompt_fingerprint(),
        "full_text_concurrency": settings.full_text_concurrency,
        "test_mode": settings.e2e_test_mode,
        "prices_as_of": PRICES_AS_OF,
    }


def classification_config(voting: bool = False) -> dict:
    """The models and settings a classification would use right now.

    It uses each provider's larger model: one, or with `voting` every configured one.
    """
    if settings.e2e_test_mode:
        models = [_model_entry("fake", "fake")]
    elif voting and voting_available():
        # Same order and models as get_voting_providers(prefer_small_model=False)
        models = []
        if settings.openai_api_key:
            models.append(_model_entry("openai", settings.openai_model))
        if settings.anthropic_api_key:
            models.append(_model_entry("claude", settings.claude_model))
        if settings.google_api_key:
            models.append(_model_entry("gemini", settings.gemini_model))
    else:
        voting = False
        try:
            models = [_model_entry(*resolve_provider_name(prefer_small_model=False))]
        except ValueError:
            models = []
    return {
        "mode": "all_facets",
        "voting": voting,
        "voting_available": voting_available(),
        "models": models,
        "prompt_fingerprint": classification_fingerprint(),
        "concurrency": settings.full_text_concurrency,
        "test_mode": settings.e2e_test_mode,
        "prices_as_of": PRICES_AS_OF,
    }
