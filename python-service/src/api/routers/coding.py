"""Suggestions for grouping the concepts of an open facet into categories."""

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from src.api.keep_alive import keep_alive_json
from src.core.llm_provider import get_llm_provider
from src.core.usage import measure_usage
from src.services.coding_service import CodingService

router = APIRouter(prefix="/coding", tags=["coding"])


class CodingFacet(BaseModel):
    name: str
    description: str | None = None


class CodingCategory(BaseModel):
    id: str
    name: str
    description: str | None = None


class Code(BaseModel):
    """A concept found in the papers."""

    key: str
    label: str
    papers: int = 1
    # Words of one of the papers it comes from
    quote: str | None = None


class SuggestRequest(BaseModel):
    facet: CodingFacet
    research_questions: list[str] = []
    categories: list[CodingCategory] = []
    codes: list[Code] = Field(..., min_length=1, max_length=2000)
    # How many categories may be proposed besides those that exist
    max_new: int = Field(10, ge=0, le=40)


@router.post("/suggest")
async def suggest(request: SuggestRequest):
    """Categories that are missing, and the category each concept fits best."""
    try:
        provider = get_llm_provider()
    except ValueError as e:
        raise HTTPException(status_code=500, detail=f"LLM provider error: {e}") from e

    async def work():
        with measure_usage() as meter:
            result = await CodingService(provider).suggest(
                facet=request.facet.model_dump(),
                research_questions=request.research_questions,
                categories=[c.model_dump() for c in request.categories],
                codes=[c.model_dump() for c in request.codes],
                max_new=request.max_new,
            )
        return {**result, "model": getattr(provider, "model", None), "usage": meter.as_list()}

    return keep_alive_json(work())
