"""Endpoints for snowballing: what a paper cites and what cites it."""

from typing import Any

import httpx
from fastapi import APIRouter
from pydantic import BaseModel, model_validator

from src.api.keep_alive import keep_alive_json
from src.core.config import settings
from src.services.citation_service import (
    CitationService,
    check_indexes,
    made_up_look_up,
)

router = APIRouter()


class LookUpRequest(BaseModel):
    """A paper, by its DOI, its title, or both."""

    doi: str | None = None
    title: str | None = None
    backward: bool = True
    forward: bool = True
    # The first and last year of the papers that cite it
    year_from: int | None = None
    year_to: int | None = None

    @model_validator(mode="after")
    def _names_a_paper(self):
        if not (self.doi or "").strip() and not (self.title or "").strip():
            raise ValueError("a DOI or a title is needed")
        return self


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=settings.pdf_retrieval_timeout_seconds, follow_redirects=True)


@router.post("/citations/look-up")
async def look_up(request: LookUpRequest):
    """The references and the citations of one paper, from two indexes put together."""

    async def work() -> dict[str, Any]:
        if settings.e2e_test_mode:
            return made_up_look_up(request.title, request.backward, request.forward)
        async with _client() as client:
            return await CitationService(client).look_up(
                request.doi,
                request.title,
                request.backward,
                request.forward,
                (request.year_from, request.year_to),
            )

    # A paper with thousands of citations takes a minute or more
    return keep_alive_json(work())


@router.post("/citations/check")
async def check() -> dict[str, Any]:
    """Whether both indexes answer, for the setup check."""
    if settings.e2e_test_mode:
        return {"test_mode": True, "indexes": []}
    async with _client() as client:
        return {"test_mode": False, "indexes": await check_indexes(client)}
