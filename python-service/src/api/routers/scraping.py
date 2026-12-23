"""Endpoints for web pages: reading the one a person names, and who wrote a page."""

import logging

import httpx
from fastapi import APIRouter, Response
from pydantic import BaseModel

from src.core.config import settings
from src.services.made_up_sources import made_up_client
from src.services.page_authors import authors_of_page
from src.services.pdf_retrieval_service import as_header
from src.services.web_page import FEW_WORDS
from src.services.web_scraper import PageNotRead, PageRead, PageReader, _resolve

logger = logging.getLogger(__name__)

router = APIRouter()


class ReadPageRequest(BaseModel):
    url: str


class PdfOfPage(BaseModel):
    # Where the PDF is, for a person
    address: str
    pages: int
    bytes: int


class ReadPageResponse(BaseModel):
    """A page as it was read, or why it was not (`read` false, with `code` and `reason`)."""

    read: bool
    asked: str
    code: str | None = None
    reason: str | None = None
    # "page" or "pdf"
    kind: str | None = None
    url: str | None = None
    title: str = ""
    authors: list[str] = []
    published: str = ""
    site: str = ""
    description: str = ""
    doi: str = ""
    keywords: list[str] = []
    language: str = ""
    # Where each of these stands: "title": "the tags for Google Scholar"
    found: dict[str, str] = {}
    text: str = ""
    html: str = ""
    words: int = 0
    # The page has too few words to be the text of an article: scripts fill it in, or it
    # asks for a sign-in. Such a text is not worth storing
    thin: bool = False
    # The page is about a paper and is not the paper, so its text is not the paper's text
    record_only: bool = False
    whole_page: bool = False
    pdf: PdfOfPage | None = None
    notes: list[str] = []


class PdfOfPageMissing(BaseModel):
    reason: str


class ExtractAuthorsRequest(BaseModel):
    url: str
    page_content: str
    title: str = ""


class ExtractAuthorsResponse(BaseModel):
    authors: list[str]
    # "high" when every name the model gave stands in the text of the page
    confidence: str


def _client() -> httpx.AsyncClient:
    if settings.e2e_test_mode:
        return made_up_client()
    return httpx.AsyncClient(timeout=settings.pdf_retrieval_timeout_seconds)


def _reader(client: httpx.AsyncClient) -> PageReader:
    # The sites of the test mode exist nowhere, so their names are not looked up
    return PageReader(client, resolve=None if settings.e2e_test_mode else _resolve)


async def _read(url: str) -> PageRead:
    async with _client() as client:
        return await _reader(client).read(url)


def _as_response(read: PageRead) -> ReadPageResponse:
    facts = read.facts
    return ReadPageResponse(
        read=True,
        asked=read.asked,
        kind=read.kind,
        url=read.url,
        title=facts.title,
        authors=facts.authors,
        published=facts.published,
        site=facts.site,
        description=facts.description,
        doi=facts.doi,
        keywords=facts.keywords,
        language=facts.language,
        found=facts.found,
        text=read.text,
        html=read.html,
        words=read.words,
        thin=read.kind == "page" and read.words < FEW_WORDS,
        record_only=read.record_only,
        whole_page=read.whole_page,
        pdf=PdfOfPage(address=read.pdf_from, pages=read.pdf_pages, bytes=len(read.pdf))
        if read.pdf
        else None,
        notes=read.notes,
    )


@router.post("/scrape-url", response_model=ReadPageResponse)
async def scrape_url(request: ReadPageRequest):
    """Reads the one web page at an address: what it says of itself, and its text.

    No link of the page is followed. When the address holds a PDF, or the page names its
    PDF and that is to be had, `pdf` says so and `POST /api/scrape-url/pdf` hands it out.
    A page that a program may not or cannot read comes back with `read` false and the
    reason, in words for a person.
    """
    try:
        return _as_response(await _read(request.url))
    except PageNotRead as e:
        logger.info("Not read: %s (%s)", request.url[:200], e.code)
        return ReadPageResponse(read=False, asked=request.url, code=e.code, reason=e.reason)


@router.post(
    "/scrape-url/pdf",
    responses={
        200: {"content": {"application/pdf": {}}, "description": "The PDF"},
        404: {"model": PdfOfPageMissing},
    },
)
async def pdf_of_page(request: ReadPageRequest):
    """The PDF that an address holds or its page names, as `scrape-url` found it."""
    try:
        read = await _read(request.url)
        reason = "This address holds a web page, and names no PDF that could be taken."
    except PageNotRead as e:
        read, reason = None, e.reason
    if read is None or not read.pdf:
        return Response(
            content=PdfOfPageMissing(reason=reason).model_dump_json(),
            media_type="application/json",
            status_code=404,
        )
    return Response(
        content=read.pdf,
        media_type="application/pdf",
        headers={"X-Pdf-Source-Url": as_header(read.pdf_from)},
    )


@router.post("/extract-authors", response_model=ExtractAuthorsResponse)
async def extract_authors(request: ExtractAuthorsRequest):
    """Who wrote a page whose tags do not say it, as one model reads it in the text.

    Only names that stand in the text are returned. An empty list when the page does not
    say, or no model can be asked.
    """
    authors, sure = await authors_of_page(request.page_content, request.title, request.url)
    return ExtractAuthorsResponse(authors=authors, confidence="high" if sure else "low")
