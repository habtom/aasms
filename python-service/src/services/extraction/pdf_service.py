"""
Service for extracting metadata from PDF content.
"""

import logging
from typing import Any

from src.core.schemas.metadata import METADATA_JSON_SCHEMA
from src.services.llm_client import generate_json

logger = logging.getLogger(__name__)

# How much of the text goes with the prompt where the pages themselves cannot be sent
TEXT_WITHOUT_PDF = 20_000


class PdfMetadataService:
    """
    Reads title, authors, abstract and the like from the first pages of a PDF, with the
    provider's model that the screening uses.
    """

    def __init__(self, provider_name: str, model_name: str):
        self.provider_name = provider_name
        self.model_name = model_name

    async def extract_metadata(
        self,
        text_excerpt: str,
        pdf_bytes: bytes | None = None,
        metadata_hint: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """
        Extract metadata from the first pages (pdf_bytes), or from their text without them.
        """
        title_hint = (metadata_hint or {}).get("title")
        prompt = (
            "You are a research assistant extracting metadata from a PDF excerpt.\n\n"
            "Return ONLY valid JSON with fields: title, authors[], abstract, publicationDate, venue, doi, content_excerpt, confidence, bibtex, isGeneratedSummary.\n"
            "If unknown, use empty string/[] and keep JSON valid. Set isGeneratedSummary to true if abstract is missing and you summarized it.\n\n"
            f"Title Hint: {title_hint}\n"
        )
        if pdf_bytes:
            prompt += f"Text Excerpt Preview:\n{text_excerpt[:1000]}...\n"
        else:
            prompt += f"Text of the excerpt:\n{text_excerpt[:TEXT_WITHOUT_PDF]}\n"

        try:
            return await generate_json(
                self.provider_name,
                self.model_name,
                prompt,
                max_tokens=8000,
                response_schema=METADATA_JSON_SCHEMA,
                pdf=pdf_bytes,
            )
        except Exception as e:
            logger.error(f"PDF extraction failed: {e}")
            raise
