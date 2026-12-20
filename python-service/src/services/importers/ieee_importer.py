"""IEEE Xplore CSV importer."""

import io

import pandas as pd

from .base_importer import BaseImporter, ParsedSource
from .fields import clean_text, clean_year, normalize_doi


class IEEEImporter(BaseImporter):
    """Parser for IEEE Xplore CSV exports."""

    def get_database_name(self) -> str:
        return "IEEE"

    def can_handle(self, file_content: bytes, filename: str) -> bool:
        """Check for CSV extension and IEEE-specific headers."""
        if not filename.lower().endswith(".csv"):
            return False
        try:
            df = pd.read_csv(io.BytesIO(file_content), nrows=0)
            # IEEE has these specific columns
            ieee_headers = {"Document Title", "Authors", "DOI", "Publication Title"}
            return ieee_headers.issubset(set(df.columns))
        except (pd.errors.ParserError, pd.errors.EmptyDataError, KeyError, ValueError, UnicodeDecodeError):
            return False

    async def parse(self, file_content: bytes, filename: str) -> list[ParsedSource]:
        """Parse IEEE CSV export."""
        df = pd.read_csv(io.BytesIO(file_content))
        sources = []

        for _, row in df.iterrows():
            # Empty cells arrive as NaN: clean every field (see fields.py)
            doi = normalize_doi(row.get("DOI"))
            pdf_link = clean_text(row.get("PDF Link"))
            url = pdf_link or (f"https://doi.org/{doi}" if doi else "")

            # Map IEEE columns to normalized format
            sources.append(
                ParsedSource(
                    title=clean_text(row.get("Document Title")),
                    authors=self._parse_authors(row.get("Authors", "")),
                    abstract=clean_text(row.get("Abstract")),
                    doi=doi,
                    url=url,
                    venue=clean_text(row.get("Publication Title")),
                    publication_date=clean_year(row.get("Publication Year")),
                    keywords=self._parse_keywords(row.get("Author Keywords", "")),
                    database_specific={
                        "ieee_id": row.get("Document Identifier"),
                        "pdf_link": pdf_link or None,
                        "citation_count": row.get("Article Citation Count"),
                        "ieee_terms": row.get("IEEE Terms"),
                    },
                )
            )

        return sources

    def _parse_authors(self, authors_str: str) -> list[str]:
        """Parse IEEE author format: 'FirstInitial. Last; FirstInitial2. Last2'"""
        if pd.isna(authors_str):
            return []
        return [a.strip() for a in str(authors_str).split(";") if a.strip()]

    def _parse_keywords(self, keywords_str: str) -> list[str]:
        """Parse IEEE semicolon-separated keywords."""
        if pd.isna(keywords_str):
            return []
        return [k.strip() for k in str(keywords_str).split(";") if k.strip()]
