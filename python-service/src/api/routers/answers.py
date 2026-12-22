"""Endpoint for drafts of answers to the research questions."""

from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel

from src.api.keep_alive import keep_alive_json
from src.core.llm_provider import get_llm_provider
from src.services.rq_answer_service import RQAnswerService

router = APIRouter()


class Example(BaseModel):
    """The words of a paper that put it into a category."""

    paper: str
    quote: str


class Row(BaseModel):
    name: str
    count: int
    percentage: float
    examples: list[Example] = []


class Table(BaseModel):
    """The papers per category of one facet."""

    name: str
    description: str | None = None
    n: int
    without: int
    several: bool = False
    rows: list[Row]


class Cell(BaseModel):
    row: str
    column: str
    count: int


class Crossing(BaseModel):
    """Two facets crossed: its fullest cells, and how many are empty."""

    rows: str
    columns: str
    n: int
    pairs: int
    empty: int
    largest: list[Cell]


class Year(BaseModel):
    year: int
    count: int


class Question(BaseModel):
    id: str
    question: str
    tables: list[Table] = []
    crossings: list[Crossing] = []
    years: list[Year] = []


class AnswersRequest(BaseModel):
    questions: list[Question]
    included: int


@router.post("/rq-answers")
async def draft_answers(request: AnswersRequest):
    """A draft for each question from the numbers of the map, each number checked."""

    async def work() -> dict[str, Any]:
        service = RQAnswerService(get_llm_provider())
        drafts = await service.draft_all(
            [q.model_dump() for q in request.questions], request.included
        )
        return {"answers": drafts}

    return keep_alive_json(work())
