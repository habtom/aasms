"""What a model is sent besides the prompt, where that differs by model.

Gemini 3 and later ignore a temperature (Google says later generations will refuse
it) and take a thinking level ("low", "medium", ...) instead of a token budget.
Older Gemini models take both a temperature and a thinking budget.
"""

from src.core.config import settings

# The thinking budget of Gemini models before 3: bounded deliberation before the answer
GEMINI_LEGACY_THINKING_BUDGET = 512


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
