from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from src.core.llm_provider import available_providers, get_llm_provider, resolve_provider_name
from src.core.prompt_texts import prompt_texts
from src.core.version import classification_config, code_version, screening_config
from src.services.classification_estimate import estimate_classification
from src.services.model_offers import switched_off
from src.services.screening_estimate import estimate_screening
from src.services.setup_check import setup_report, test_models

router = APIRouter()


class EstimatePaper(BaseModel):
    """A paper as the screening would send it."""

    title: str = ""
    abstract: str | None = None
    venue: str | None = None
    publication_date: str | None = None
    # Full text: characters of text the analysis will read, when they are known
    text_chars: int | None = None
    has_pdf: bool = False


class MeasuredUsage(BaseModel):
    """One model's usage in earlier runs of the same kind."""

    model: str
    calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0


async def with_models_there(estimate: dict[str, Any]) -> dict[str, Any]:
    """The estimate, unless one of its models is no longer offered."""
    if not estimate["test_mode"] and (gone := await switched_off(estimate["models"])):
        raise HTTPException(status_code=409, detail=gone)
    return estimate


class ScreeningEstimateRequest(BaseModel):
    stage: Literal["screening", "full_text"] = "screening"
    papers: list[EstimatePaper] = []
    research_questions: list[str] = []
    inclusion_criteria: list[str] = []
    exclusion_criteria: list[str] = []
    measured: list[MeasuredUsage] = []
    measured_seconds_per_paper: float | None = None


@router.get("/version")
async def version():
    """The commit this service runs, and whether its code has local changes."""
    return code_version()


@router.get("/screening-config")
async def get_screening_config():
    """The code version, models, mode and prompt fingerprint a screening would use now."""
    return {"version": code_version(), **screening_config()}


@router.get("/prompts")
async def get_prompts():
    """The wording of every prompt, as the models get it for a made-up paper."""
    return {"version": code_version(), "steps": prompt_texts()}


@router.post("/screening-estimate")
async def post_screening_estimate(request: ScreeningEstimateRequest):
    """What screening these papers should cost and take with the set-up of now.

    Renders the prompts and counts them; no model is called. Refuses (409) when a provider
    has switched one of the models off.
    """
    estimate = estimate_screening(
        papers=[paper.model_dump() for paper in request.papers],
        research_questions=request.research_questions,
        inclusion_criteria=request.inclusion_criteria,
        exclusion_criteria=request.exclusion_criteria,
        stage=request.stage,
        measured=[m.model_dump() for m in request.measured],
        measured_seconds_per_paper=request.measured_seconds_per_paper,
    )
    return await with_models_there(estimate)


class ClassificationEstimateRequest(BaseModel):
    papers: list[EstimatePaper] = []
    facets: list[dict[str, Any]] = []
    research_questions: list[str] = []
    depth: Literal["adaptive", "abstract", "introduction", "full"] = "adaptive"
    voting: bool = False
    measured: list[MeasuredUsage] = []
    measured_seconds_per_paper: float | None = None


@router.get("/classification-config")
async def get_classification_config(voting: bool = False):
    """The code version, models and prompt fingerprint a classification would use now."""
    return {"version": code_version(), **classification_config(voting)}


@router.post("/classification-estimate")
async def post_classification_estimate(request: ClassificationEstimateRequest):
    """What classifying these papers should cost and take. As for a screening."""
    try:
        estimate = estimate_classification(
            papers=[paper.model_dump() for paper in request.papers],
            facets=request.facets,
            research_questions=request.research_questions,
            depth=request.depth,
            voting=request.voting,
            measured=[m.model_dump() for m in request.measured],
            measured_seconds_per_paper=request.measured_seconds_per_paper,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return await with_models_there(estimate)


@router.get("/setup-check")
async def get_setup_check():
    """Keys present, models with their prices and rate limits, PDF retrieval keys.

    Asks the providers whether they still offer the models, but calls none. Returns no key,
    only whether one is set.
    """
    return await setup_report()


@router.post("/setup-check/models")
async def post_setup_check_models():
    """One small call to each model of the screening, with its answer, time and tokens."""
    return await test_models()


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
