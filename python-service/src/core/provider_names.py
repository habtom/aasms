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


def replace_models(gone: list[tuple[str, str]]) -> str:
    """What to do about models, as (provider, model), that their providers do not offer."""
    names = [name for provider, model in gone if (name := setting_of(provider, model))]
    # A model that .env names stays when an update brings another default
    own = [name for name in names if name.lower() in settings.model_fields_set]
    if own:
        lines = "line" if len(own) == 1 else "lines"
        return (
            f"Delete the {lines} {' and '.join(own)} in python-service/.env, so that the tool "
            "uses the model of its own choice, or name another one there. Then start the app again."
        )
    where = f" as {' and '.join(names)}" if names else ""
    return f"Name another model{where} in python-service/.env, and start the app again."
