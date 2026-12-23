"""Endpoints for the PDFs of papers: finding a free copy, telling which paper a PDF is, and
its text page by page."""

import logging

import httpx
from fastapi import APIRouter, File, HTTPException, Response, UploadFile
from pydantic import BaseModel, TypeAdapter, ValidationError

from src.core.config import settings
from src.services.made_up_sources import made_up_client
from src.services.paper_match import Paper, UnreadablePdf, match, read_first_pages
from src.services.pdf_retrieval_service import PdfQuery, PdfRetrievalService, as_header
from src.services.pdf_text import text_of_pdf_in_turns

logger = logging.getLogger(__name__)

router = APIRouter()


class PdfRetrievalRequest(BaseModel):
    """Everything the caller knows about the paper."""

    doi: str | None = None
    title: str | None = None
    authors: list[str] = []
    year: int | None = None
    url: str | None = None


class PdfNotFoundResponse(BaseModel):
    found: bool = False
    #: Why, for a person
    reason: str
    providers_tried: list[str] = []
    #: A service that may have the paper gave no answer, so asking again later may help
    later: bool = False
    #: Free copies that only a person can get
    open_access_urls: list[str] = []


def _client() -> httpx.AsyncClient:
    if settings.e2e_test_mode:
        return made_up_client()
    return httpx.AsyncClient(timeout=settings.pdf_retrieval_timeout_seconds)


@router.post(
    "/retrieve-pdf",
    responses={
        200: {"content": {"application/pdf": {}}, "description": "The PDF"},
        404: {"model": PdfNotFoundResponse},
    },
)
async def retrieve_pdf(request: PdfRetrievalRequest):
    """A free copy of a paper's PDF.

    The PDF itself with where it came from in the ``X-Pdf-*`` headers, or 404 with the
    reason and the links that a person can open.
    """
    query = PdfQuery(
        doi=request.doi,
        title=request.title,
        authors=tuple(request.authors),
        year=request.year,
        url=request.url,
    )
    async with _client() as client:
        result = await PdfRetrievalService(client).retrieve(query)

    if not result.found or not result.content:
        logger.info("No PDF of %s: %s", request.doi or (request.title or "")[:80], result.reason)
        return Response(
            content=PdfNotFoundResponse(
                reason=result.reason or "No free copy found.",
                providers_tried=result.providers_tried,
                later=result.later,
                open_access_urls=result.open_access_urls,
            ).model_dump_json(),
            media_type="application/json",
            status_code=404,
        )
    return Response(
        content=result.content,
        media_type="application/pdf",
        headers={
            "X-Pdf-Provider": result.provider or "",
            "X-Pdf-Source-Url": as_header(result.source_url),
            "X-Pdf-License": as_header(result.license),
        },
    )


class StudyPaper(BaseModel):
    id: str
    title: str = ""
    doi: str | None = None


class PdfMatchResponse(BaseModel):
    """Which of the papers a PDF is."""

    paper_id: str | None = None
    #: "doi", "title", "similar" (a similar title) or "file" (the name of the file)
    by: str | None = None
    #: False when a person should look first
    sure: bool = False
    note: str | None = None
    #: What stands largest on its first page, for a person who looks for the paper
    heading: str | None = None
    pages: int
    #: False for a scan, whose pages are pictures
    has_text: bool


@router.post("/match-pdf", response_model=PdfMatchResponse)
async def match_pdf(file: UploadFile = File(...), papers: UploadFile = File(...)):
    """Which of these papers the PDF is. `papers` is a JSON file, because a study may have
    more of them than a field of a form can hold: a list of id, title and doi."""
    try:
        listed = TypeAdapter(list[StudyPaper]).validate_json(await papers.read())
    except ValidationError as e:
        raise HTTPException(status_code=422, detail="papers is not a list of papers") from e
    try:
        first = read_first_pages(await file.read(), file.filename or "")
    except UnreadablePdf as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    hit = match(first, [Paper(p.id, p.title, p.doi) for p in listed])
    return PdfMatchResponse(
        paper_id=hit.paper.id if hit else None,
        by=hit.by if hit else None,
        sure=bool(hit and hit.sure),
        note=hit.note if hit else None,
        heading=next(iter(first.headings), None),
        pages=first.pages,
        has_text=first.has_text,
    )


class PdfPagesResponse(BaseModel):
    #: The text of each page, the first page first
    pages: list[str]
    #: The pages are pictures of text, so there is nothing to search
    scan: bool
    pages_in_file: int
    #: False when the file is longer than is read: `pages` holds its beginning
    complete: bool


@router.post("/pdf-pages", response_model=PdfPagesResponse)
async def pdf_pages(file: UploadFile = File(...)):
    """The text of a PDF, page by page, for the search in the texts. No model is asked."""
    try:
        read = await text_of_pdf_in_turns(await file.read())
    except UnreadablePdf as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    return PdfPagesResponse(
        pages=read.pages, scan=read.scan, pages_in_file=read.pages_in_file, complete=read.complete
    )
