"""What differs between models besides their names: what a request may set, and how they
count and think.

Models that think before they answer take no temperature and refuse a request that sets
one: OpenAI's since o1 and GPT-5, Claude's since 4.7, Google's since Gemini 3. Gemini 3 and
later take a thinking level ("low", "medium", ...), older ones a token budget.
"""

import re

from src.core.config import settings

# The thinking budget of Gemini models before 3: bounded deliberation before the answer
GEMINI_LEGACY_THINKING_BUDGET = 512

# Claude 3, and Claude 4 up to 4.6, with or without a date at the end
_CLAUDE_BEFORE_4_7 = re.compile(r"claude-3|claude-(opus|sonnet|haiku)-4(-[0-6])?(-\d{8})?$")


def claude_legacy(model: str) -> bool:
    """True for Claude models before 4.7. They take a temperature, answer without thinking
    unless asked to, and count about a quarter fewer tokens for the same text."""
    return _CLAUDE_BEFORE_4_7.match(model) is not None


def takes_temperature(provider: str, model: str) -> bool:
    """Whether a model may be sent a temperature. A new model is taken not to."""
    if provider == "openai":
        return model.startswith(("gpt-3", "gpt-4"))
    if provider == "claude":
        return claude_legacy(model)
    if provider == "gemini":
        return gemini_legacy(model)
    return True  # the made-up models of the test mode


def openai_effort(model: str) -> str | None:
    """The reasoning effort an OpenAI model is sent (OPENAI_REASONING_EFFORT).

    None for models that do not reason, and when the setting is empty: every model has a
    default of its own, and the values that are accepted differ by model.
    """
    if takes_temperature("openai", model):
        return None
    return settings.openai_reasoning_effort.strip().lower() or None


def gemini_legacy(model: str) -> bool:
    """True for Gemini models before 3, which take a temperature and a thinking budget."""
    return model.startswith(("gemini-1", "gemini-2"))


def gemini_thinking_level(model: str) -> str | None:
    """The thinking level a Gemini 3 or later model is sent (GEMINI_THINKING_LEVEL).

    None for older models, and when the setting is empty (the model's own default).
    """
    if gemini_legacy(model):
        return None
    return settings.gemini_thinking_level.strip().lower() or None
