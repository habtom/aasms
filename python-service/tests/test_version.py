"""The service reports its code version and screening set-up for the run records."""

import re

import pytest
from fastapi.testclient import TestClient

from src.core import version as version_module
from src.core.config import settings
from src.main import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def fresh_version_cache():
    version_module.code_version.cache_clear()
    yield
    version_module.code_version.cache_clear()


def test_version_comes_from_the_environment_in_images(monkeypatch):
    monkeypatch.setenv("APP_COMMIT", "abc1234")
    monkeypatch.setenv("APP_COMMIT_DATE", "2026-12-21T10:00:00+01:00")

    assert version_module.code_version() == {
        "commit": "abc1234",
        "committed_at": "2026-12-21T10:00:00+01:00",
        "local_changes": None,
    }


def test_version_falls_back_to_git(monkeypatch):
    monkeypatch.delenv("APP_COMMIT", raising=False)
    answers = {
        ("rev-parse", "--short=7", "HEAD"): "def5678",
        ("log", "-1", "--format=%cI"): "2026-12-20T23:00:00+01:00",
    }

    def fake_git(*args):
        if args[0] == "status":
            assert "src" in args  # only the service's own code counts
            return " M src/core/prompts.py"
        return answers[args]

    monkeypatch.setattr(version_module, "_git", fake_git)

    assert version_module.code_version() == {
        "commit": "def5678",
        "committed_at": "2026-12-20T23:00:00+01:00",
        "local_changes": True,
    }


def test_version_without_git(monkeypatch):
    monkeypatch.delenv("APP_COMMIT", raising=False)
    monkeypatch.setattr(version_module, "_git", lambda *args: None)

    assert version_module.code_version()["commit"] is None


def test_prompt_fingerprint_follows_the_wording(monkeypatch):
    first = version_module.prompt_fingerprint()
    assert re.fullmatch(r"[0-9a-f]{12}", first)
    assert version_module.prompt_fingerprint() == first

    monkeypatch.setattr(
        version_module,
        "build_per_criterion_prompt",
        lambda criterion, paper, questions, inclusion=True: f"changed {criterion} {inclusion}",
    )
    assert version_module.prompt_fingerprint() != first


def _keys(monkeypatch, openai="", anthropic="", google=""):
    monkeypatch.setattr(settings, "e2e_test_mode", False)
    monkeypatch.setattr(settings, "openai_api_key", openai)
    monkeypatch.setattr(settings, "anthropic_api_key", anthropic)
    monkeypatch.setattr(settings, "google_api_key", google)


def test_screening_config_lists_the_voting_models(monkeypatch):
    _keys(monkeypatch, openai="k", anthropic="k", google="k")
    monkeypatch.setattr(settings, "screening_batch_criteria", False)
    monkeypatch.setattr(settings, "openai_reasoning_effort", "")

    config = version_module.screening_config()

    assert config["mode"] == "per_criterion"
    assert config["voting"] is True
    assert config["models"] == [
        {"provider": "openai", "model": settings.openai_small_model, "temperature": None},
        {"provider": "claude", "model": settings.claude_small_model, "temperature": 0.1},
        {"provider": "gemini", "model": settings.gemini_small_model, "temperature": 0.1},
    ]


def test_screening_config_with_one_key_and_batch_mode(monkeypatch):
    _keys(monkeypatch, anthropic="k")
    monkeypatch.setattr(settings, "llm_provider", "auto")
    monkeypatch.setattr(settings, "screening_batch_criteria", True)

    config = version_module.screening_config()

    assert config["mode"] == "all_criteria"
    assert config["voting"] is False
    assert config["models"] == [
        {"provider": "claude", "model": settings.claude_small_model, "temperature": 0.1}
    ]


def test_screening_config_records_the_reasoning_effort(monkeypatch):
    _keys(monkeypatch, openai="k", anthropic="k")
    monkeypatch.setattr(settings, "openai_reasoning_effort", "low")
    monkeypatch.setattr(settings, "openai_small_model", "gpt-5-mini-2025-08-07")

    models = version_module.screening_config()["models"]

    assert models[0]["reasoning_effort"] == "low"
    assert "reasoning_effort" not in models[1]


def test_endpoints_report_version_and_config(monkeypatch):
    monkeypatch.setenv("APP_COMMIT", "abc1234")
    _keys(monkeypatch, openai="k", anthropic="k")

    assert client.get("/api/version").json()["commit"] == "abc1234"
    body = client.get("/api/screening-config").json()
    assert body["version"]["commit"] == "abc1234"
    assert [m["provider"] for m in body["models"]] == ["openai", "claude"]
    assert len(body["prompt_fingerprint"]) == 12
