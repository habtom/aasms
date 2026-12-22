"""What the providers are called, and the settings in .env that belong to them."""

from src.core.config import settings

PROVIDER_NAMES = {"openai": "OpenAI", "claude": "Anthropic", "gemini": "Google"}
KEY_SETTINGS = {
    "openai": "OPENAI_API_KEY",
    "claude": "ANTHROPIC_API_KEY",
    "gemini": "GOOGLE_API_KEY",
}


def setting_of(provider: str, model: str) -> str | None:
    """The setting in .env that names a model, e.g. OPENAI_SMALL_MODEL."""
    for name in (f"{provider}_small_model", f"{provider}_model"):
        if getattr(settings, name, None) == model:
            return name.upper()
    return None
