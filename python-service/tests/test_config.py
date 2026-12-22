"""Settings must load the service's .env no matter where the process was started."""

import subprocess
import sys
from pathlib import Path

SERVICE_ROOT = Path(__file__).resolve().parents[1]


def test_env_file_resolves_to_service_root():
    from src.core.config import ENV_FILE

    assert ENV_FILE == SERVICE_ROOT / ".env"
    assert ENV_FILE.is_absolute()


def test_settings_load_from_a_foreign_working_directory(tmp_path):
    """Regression: uvicorn started from frontend/ read the wrong .env, so every
    LLM call failed with "No LLM provider credentials configured"."""
    script = (
        f"import sys; sys.path.insert(0, {str(SERVICE_ROOT)!r})\n"
        "from src.core.config import settings, ENV_FILE\n"
        "print(ENV_FILE)\n"
        "print(settings.database_url)\n"
    )
    result = subprocess.run(
        [sys.executable, "-c", script],
        cwd=tmp_path,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    env_file, database_url = result.stdout.strip().splitlines()
    assert env_file == str(SERVICE_ROOT / ".env")
    assert database_url


def test_blanks_and_lines_without_a_value_do_no_harm(monkeypatch):
    from src.core import config

    for name, value in {
        "OPENAI_API_KEY": " sk-1 ",
        "CLAUDE_MODEL": " claude-other",
        "OPENAI_SMALL_MODEL": "",
        "LLM_PROVIDER": " ",
        "SCREENING_CONCURRENCY": "",
        # Nothing on purpose: the model's own default
        "GEMINI_THINKING_LEVEL": "",
    }.items():
        monkeypatch.setenv(name, value)
    found = config.Settings(database_url="postgresql://x", _env_file=None)
    assert (found.openai_api_key, found.claude_model) == ("sk-1", "claude-other")
    defaults = config.Settings.model_fields
    assert found.openai_small_model == defaults["openai_small_model"].default
    assert (found.llm_provider, found.screening_concurrency) == ("auto", 5)
    assert found.gemini_thinking_level == ""
    # Known as the user's own choice, or not
    assert "claude_model" in found.model_fields_set
    assert "openai_small_model" not in found.model_fields_set
