import json
import logging
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from src.api.keep_alive import keep_alive_json
from src.core.llm_provider import get_llm_provider, get_voting_providers, voting_available
from src.core.schemas.analysis import (
    CriterionEvaluation,
    InclusionAnalysisResponse,
    InclusionAnalysisTextRequest,
    VoteDetail,
    VotingDetails,
    VotingSummary,
)
from src.core.usage import measure_usage
from src.services.classification_service import ClassificationService, normalize_facets
from src.services.document_parser import DocumentParser
from src.services.inclusion_evaluation_service import InclusionEvaluationService
from src.services.pdf_text import is_scan, why_unreadable
from src.services.provider_trouble import ProviderTrouble

logger = logging.getLogger(__name__)

router = APIRouter()

# PDF parsing limits
PDF_MAX_PAGES = 50
PDF_MAX_CHARS = 100_000


# Helpers


def _without_text(reason: str) -> HTTPException:
    """The answer for a PDF that holds no text: no model is asked about it.

    Asked all the same, the models would judge title and abstract, and their answer would
    stand as the verdict on the full text. `reason` is "scan", or a sentence for a person
    (a locked or damaged file), as the texts of the search name it; the app keeps it with
    the paper, which waits for a copy with text or for a person.
    """
    return HTTPException(status_code=422, detail={"code": "no_text", "reason": reason})


def _run_classification(payload: dict[str, Any], source_content: dict[str, Any]):
    """Where the paper stands on each facet, with the tokens it took.

    options: depth ("adaptive", "abstract", "introduction" or "full") and voting (every
    configured model answers, and more than half of them decide).
    """
    study = payload.get("studyParameters") or {}
    facets = study.get("classification_schema") or study.get("classificationSchema") or []
    questions = study.get("research_questions") or study.get("researchQuestions") or []
    options = payload.get("options") or {}
    try:
        normalize_facets(facets)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    try:
        providers = (
            get_voting_providers(prefer_small_model=False)
            if options.get("voting") and voting_available()
            else get_llm_provider()
        )
    except ValueError as e:
        raise HTTPException(status_code=500, detail=f"LLM provider error: {e}") from e

    async def classify() -> dict[str, Any]:
        with measure_usage() as meter:
            classifications = await ClassificationService(providers).classify_paper(
                source_content, facets, questions, str(options.get("depth") or "adaptive")
            )
        return {"classifications": classifications, "usage": meter.as_list()}

    return keep_alive_json(classify())


def _classified_content(given: dict[str, Any]) -> dict[str, Any]:
    """The paper's fields a classification reads."""
    return {
        "title": given.get("title") or "",
        "abstract": given.get("abstract") or "",
        "venue": given.get("venue") or "",
        "publication_date": given.get("publication_date") or "",
        "keywords": [str(k) for k in given.get("keywords") or []],
        "content_excerpt": given.get("content_excerpt") or "",
    }


async def _run_inclusion_analysis(
    source_id: str | None,
    study_params: dict[str, Any],
    source_content: dict[str, Any],
) -> InclusionAnalysisResponse:
    """Shared logic for inclusion analysis.

    Automatically uses multi-LLM voting when multiple providers are configured.
    """
    try:
        # The service will auto-detect if voting is available
        # If voting is available (2+ providers), it will use voting mode
        # Otherwise it will use single-LLM mode with the configured provider
        provider = get_llm_provider()
        inclusion_service = InclusionEvaluationService(llm_provider=provider)
    except Exception as e:
        logger.exception("analyze-inclusion: provider init failed")
        raise HTTPException(status_code=500, detail=f"LLM provider error: {str(e)}") from e

    research_questions = (
        study_params.get("research_questions") or study_params.get("researchQuestions") or []
    )
    inclusion_criteria = (
        study_params.get("inclusion_criteria") or study_params.get("inclusionCriteria") or []
    )
    exclusion_criteria = (
        study_params.get("exclusion_criteria") or study_params.get("exclusionCriteria") or []
    )

    try:
        logger.info(
            "analyze-inclusion: request received",
            extra={
                "source_id": source_id,
                "research_questions_count": len(research_questions),
                "inclusion_criteria_count": len(inclusion_criteria),
                "exclusion_criteria_count": len(exclusion_criteria),
                "title": (source_content.get("title") or "")[:120],
                "abstract_length": len(source_content.get("abstract") or ""),
                "has_content_excerpt": bool(source_content.get("content_excerpt")),
                "content_excerpt_length": len(source_content.get("content_excerpt") or ""),
            },
        )
        inclusion_results = await inclusion_service.evaluate_inclusion(
            source_content=source_content,
            inclusion_criteria=inclusion_criteria,
            exclusion_criteria=exclusion_criteria,
            research_questions=research_questions,
        )
        logger.info(
            "analyze-inclusion: analysis complete",
            extra={
                "source_id": source_id,
                "recommendation": "include"
                if inclusion_results.get("recommendation")
                else "exclude",
                "confidence": round(inclusion_results.get("overall_confidence", 0.5), 3),
                "inclusion_criteria_count": len(
                    inclusion_results.get("inclusion_criteria", []) or []
                ),
                "exclusion_criteria_count": len(
                    inclusion_results.get("exclusion_criteria", []) or []
                ),
            },
        )
    except ProviderTrouble:
        raise
    except Exception as e:
        logger.exception("analyze-inclusion: failed")
        raise HTTPException(status_code=500, detail=f"Inclusion analysis failed: {str(e)}") from e

    # Transform criterion results, including voting details if present
    def transform_criterion(c: dict[str, Any]) -> CriterionEvaluation:
        """Transform a criterion result dict to CriterionEvaluation model."""
        voting_details = None
        if c.get("voting_details"):
            vd = c["voting_details"]
            votes = [
                VoteDetail(
                    provider=v.get("provider", ""),
                    model=v.get("model"),
                    decision=v.get("decision"),
                    quote=v.get("quote") or None,
                    quote_found=v.get("quote_found"),
                    confidence=v.get("confidence", 0.5),
                    reasoning=v.get("reasoning"),
                    error=v.get("error"),
                    reply=v.get("reply"),
                    served=v.get("served"),
                )
                for v in vd.get("votes", [])
            ]
            voting_details = VotingDetails(
                votes=votes,
                agreement_ratio=vd.get("agreement_ratio", 0.0),
                vote_count=vd.get("vote_count", 0),
                total_voters=vd.get("total_voters", 0),
            )

        return CriterionEvaluation(
            criterion=c.get("criterion", ""),
            decision=c.get("decision", False),
            reasoning=c.get("reasoning", ""),
            confidence=c.get("confidence", 0.5),
            voting_details=voting_details,
            undecided=bool(c.get("undecided", False)),
            quote=c.get("quote") or None,
            quote_found=c.get("quote_found"),
        )

    inclusion_criteria_transformed = [
        transform_criterion(c) for c in inclusion_results.get("inclusion_criteria", [])
    ]
    exclusion_criteria_transformed = [
        transform_criterion(c) for c in inclusion_results.get("exclusion_criteria", [])
    ]

    # Transform voting summary if present
    voting_summary = None
    if inclusion_results.get("voting_summary"):
        vs = inclusion_results["voting_summary"]
        voting_summary = VotingSummary(
            total_providers=vs.get("total_providers", 0),
            providers_used=vs.get("providers_used", []),
            overall_agreement_ratio=vs.get("overall_agreement_ratio", 0.0),
            total_criteria_evaluated=vs.get("total_criteria_evaluated", 0),
            unanimous_decisions=vs.get("unanimous_decisions", 0),
            split_decisions=vs.get("split_decisions", 0),
            undecided_criteria=vs.get("undecided_criteria", 0),
            failed_votes=vs.get("failed_votes", 0),
            unclear_votes=vs.get("unclear_votes", 0),
            quotes_not_found=vs.get("quotes_not_found", 0),
            models_used=vs.get("models_used", []),
        )

    response = InclusionAnalysisResponse(
        analysis_id=str(uuid4()),
        recommendation="include" if inclusion_results.get("recommendation") else "exclude",
        needs_review=bool(inclusion_results.get("needs_review", False)),
        inclusion_reasoning=inclusion_results.get("inclusion_reasoning", ""),
        exclusion_reasoning=inclusion_results.get("exclusion_reasoning", ""),
        confidence=float(inclusion_results.get("overall_confidence", 0.5)),
        inclusion_criteria=inclusion_criteria_transformed,
        exclusion_criteria=exclusion_criteria_transformed,
        relevance_score=inclusion_results.get("relevance_score"),
        quality_notes=inclusion_results.get("quality_notes", "Automatically generated."),
        context_response_id=inclusion_results.get("context_response_id"),
        voting_enabled=inclusion_results.get("voting_enabled", False),
        voting_summary=voting_summary,
        usage=inclusion_results.get("usage") or [],
    )

    logger.info(
        "analyze-inclusion: response",
        extra={
            "source_id": source_id,
            "recommendation": response.recommendation,
            "confidence": response.confidence,
            "incl_count": len(response.inclusion_criteria),
            "excl_count": len(response.exclusion_criteria),
        },
    )

    return response


# Routes


@router.post("/classify/file")
async def classify_source_file(payload: str = Form(...), file: UploadFile = File(...)):
    """Classify a paper from its PDF. The payload is the JSON body of /classify/text."""
    try:
        data = json.loads(payload)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=f"Invalid payload JSON: {str(e)}") from e
    pdf_bytes = await file.read()
    if not pdf_bytes:
        raise HTTPException(status_code=400, detail="Empty PDF file uploaded")
    try:
        parsed = await DocumentParser.parse_pdf(
            pdf_bytes, max_pages=PDF_MAX_PAGES, max_chars=PDF_MAX_CHARS, return_pdf_excerpt=False
        )
    except Exception as e:
        logger.exception("classify/file: PDF parsing failed")
        raise HTTPException(status_code=422, detail=f"The PDF could not be read: {str(e)}") from e
    content = _classified_content(data.get("sourceContent") or {})
    # A scanned PDF has no text: the paper is then classified from its abstract, and the
    # stamp of a library on every page does not pass for the paper's words
    if not is_scan(parsed["page_texts"]):
        content["content_excerpt"] = parsed["text"] or content["content_excerpt"]
    return _run_classification(data, content)


@router.post("/classify/text")
async def classify_source_text(request: dict[str, Any]):
    """Classify a paper from its metadata, and its text where that is known."""
    content = _classified_content(request.get("sourceContent") or {})
    return _run_classification(request, content)


@router.post("/analyze-inclusion/file")
async def analyze_inclusion_file(
    payload: str = Form(...),
    file: UploadFile = File(...),
):
    """Analyze a research source from a PDF file."""
    try:
        payload_data = json.loads(payload)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid payload JSON: {str(e)}") from e

    source_id = payload_data.get("source_id")
    study_params = payload_data.get("study_parameters") or {}
    source_content_ext = payload_data.get("source_content") or {}

    source_content = {
        "title": source_content_ext.get("title") or "",
        "authors": source_content_ext.get("authors") or [],
        "abstract": source_content_ext.get("abstract") or "",
        "venue": source_content_ext.get("venue") or "",
        "doi": source_content_ext.get("doi") or "",
        "content_excerpt": source_content_ext.get("content_excerpt") or "",
    }

    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="File must be a PDF")

    pdf_bytes = await file.read()
    if not pdf_bytes:
        raise HTTPException(status_code=400, detail="Empty PDF file uploaded")
    try:
        parsed = await DocumentParser.parse_pdf(
            pdf_bytes, max_pages=PDF_MAX_PAGES, max_chars=PDF_MAX_CHARS, return_pdf_excerpt=False
        )
    except Exception as e:
        # A locked or damaged file: that is a fact about the file, and it has no text to screen
        logger.warning("analyze-inclusion/file: the PDF cannot be read", extra={"error": str(e)})
        raise _without_text(why_unreadable(pdf_bytes)) from e
    read, in_file = parsed["page_texts"], parsed["pages"]
    logger.info(
        "analyze-inclusion/file: PDF parsed", extra={"source_id": source_id, "pages": in_file}
    )
    if in_file == 0:
        raise _without_text(why_unreadable(pdf_bytes))
    if is_scan(read):
        raise _without_text(
            "scan"
            if len(read) == in_file
            else f"The first {len(read)} of its {in_file} pages are pictures, "
            "and the screening reads no further."
        )
    source_content["content_excerpt"] = parsed["text"]

    return keep_alive_json(_run_inclusion_analysis(source_id, study_params, source_content))


@router.post("/analyze-inclusion/text")
async def analyze_inclusion_text(request: InclusionAnalysisTextRequest):
    """Analyze a research source from text content."""
    source_content = {
        "title": request.source_content.get("title") or "",
        "authors": request.source_content.get("authors") or [],
        "abstract": request.source_content.get("abstract") or "",
        "venue": request.source_content.get("venue") or "",
        "doi": request.source_content.get("doi") or "",
        "publication_date": request.source_content.get("publication_date") or "",
        "content_excerpt": request.source_content.get("content_excerpt") or "",
    }

    return keep_alive_json(
        _run_inclusion_analysis(request.source_id, request.study_parameters, source_content)
    )
