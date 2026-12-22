"""The service reports its code version and screening set-up for the run records."""

import re

import pytest
from fastapi.testclient import TestClient

from src.core import llm_provider, prompt_texts
from src.core import version as version_module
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
    monkeypatch.delenv("APP_LOCAL_CHANGES", raising=False)

    assert version_module.code_version() == {
        "commit": "abc1234",
        "committed_at": "2026-12-21T10:00:00+01:00",
        "local_changes": None,
    }


def test_images_report_local_changes_they_were_built_with(monkeypatch):
    monkeypatch.setenv("APP_COMMIT", "abc1234")
    monkeypatch.setenv("APP_LOCAL_CHANGES", "true")
    assert version_module.code_version()["local_changes"] is True

    version_module.code_version.cache_clear()
    monkeypatch.setenv("APP_LOCAL_CHANGES", "false")
    assert version_module.code_version()["local_changes"] is False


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
        prompt_texts,
        "build_per_criterion_prompt",
        lambda criterion, paper, questions, inclusion=True: f"changed {criterion} {inclusion}",
    )
    assert version_module.prompt_fingerprint() != first


# Other tests reload the config module, so patch the settings object each module holds
def _set(monkeypatch, **values):
    targets = {id(t): t for t in (version_module.settings, llm_provider.settings)}
    for target in targets.values():
        for name, value in values.items():
            monkeypatch.setattr(target, name, value)


def _keys(monkeypatch, openai="", anthropic="", google=""):
    _set(
        monkeypatch,
        e2e_test_mode=False,
        openai_api_key=openai,
        anthropic_api_key=anthropic,
        google_api_key=google,
        openai_small_model="gpt-5-mini-test",
        claude_small_model="claude-haiku-test",
        gemini_small_model="gemini-flash-test",
    )


def test_screening_config_lists_the_voting_models(monkeypatch):
    _keys(monkeypatch, openai="k", anthropic="k", google="k")
    _set(monkeypatch, screening_batch_criteria=False, openai_reasoning_effort="")

    config = version_module.screening_config()

    assert config["mode"] == "per_criterion"
    assert config["voting"] is True
    # Made-up model names have no list price
    assert config["models"] == [
        {"provider": "openai", "model": "gpt-5-mini-test", "temperature": None, "price": None},
        {"provider": "claude", "model": "claude-haiku-test", "temperature": None, "price": None},
        # Gemini 3 and later: no temperature, a thinking level
        {
            "provider": "gemini",
            "model": "gemini-flash-test",
            "temperature": None,
            "price": None,
            "thinking_level": "low",
        },
    ]


def test_screening_config_with_one_key_and_batch_mode(monkeypatch):
    _keys(monkeypatch, anthropic="k")
    _set(monkeypatch, llm_provider="auto", screening_batch_criteria=True)

    config = version_module.screening_config()

    assert config["mode"] == "all_criteria"
    assert config["voting"] is False
    assert config["models"] == [
        {"provider": "claude", "model": "claude-haiku-test", "temperature": None, "price": None}
    ]


def test_screening_config_records_the_reasoning_effort(monkeypatch):
    _keys(monkeypatch, openai="k", anthropic="k")
    _set(monkeypatch, openai_reasoning_effort="low")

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


def test_the_wording_of_every_prompt_can_be_published():
    steps = {s["step"]: s for s in client.get("/api/prompts").json()["steps"]}

    assert set(steps) == {"screening", "classification", "coding"}
    assert steps["screening"]["fingerprint"] == version_module.prompt_fingerprint()
    assert steps["classification"]["fingerprint"] == version_module.classification_fingerprint()
    screening = {p["name"]: p["text"] for p in steps["screening"]["prompts"]}
    assert "Does the paper meet this inclusion criterion?" in screening["One inclusion criterion"]
    # Every prompt of a study's work is there, with the made-up paper in place of a real one
    texts = "\n".join(p["text"] for s in steps.values() for p in s["prompts"])
    for said in ("<abstract>", "open coding", "Say for every concept", "results section"):
        assert said in texts
