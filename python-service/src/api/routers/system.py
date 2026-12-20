from fastapi import APIRouter, HTTPException

from src.core.llm_provider import available_providers, get_llm_provider, resolve_provider_name
from src.core.version import code_version, screening_config

router = APIRouter()


@router.get("/version")
async def version():
    """The commit this service runs, and whether its code has local changes."""
    return code_version()


@router.get("/screening-config")
async def get_screening_config():
    """The code version, models, mode and prompt fingerprint a screening would use now."""
    return {"version": code_version(), **screening_config()}


@router.get("/test-llm")
async def test_llm():
    """
    Test LLM provider connection.

    This endpoint tests if the configured LLM provider is accessible.
    """
    try:
        provider_name, model_name = resolve_provider_name()
        get_llm_provider()  # Ensure instantiation works
        return {
            "status": "configured",
            "active_provider": provider_name,
            "model": model_name,
            "available_providers": available_providers(),
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"LLM provider error: {str(e)}") from e
