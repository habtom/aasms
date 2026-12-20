"""Plain CSV importer for any source that is not a supported database export.

Works for exports from Semantic Scholar, Google Scholar (via Publish or Perish), Web
of Science or a spreadsheet: the columns are recognised by common names, and only a
title column is required. Commas, semicolons and tabs as separators are all read, and
so is a file saved by Excel in another encoding than UTF-8.
"""

import csv
import io
import re

import pandas as pd

from .base_importer import BaseImporter, ParsedSource
from .fields import clean_text, clean_year, normalize_doi

# Accepted column names per field, compared after normalising case, spaces and _ or -.
COLUMN_NAMES: dict[str, list[str]] = {
    "title": ["title", "document title", "article title", "paper title", "ti"],
    "abstract": ["abstract", "ab", "summary"],
    "authors": ["authors", "author", "author names", "author full names", "au"],
    "year": ["year", "publication year", "py", "publication date", "date", "published"],
    "doi": ["doi", "di"],
    "venue": [
        "venue",
        "source title",
        "publication title",
        "journal",
        "conference",
        "booktitle",
        "source",
        "so",
    ],
    "url": ["url", "link", "article url", "articleurl", "pdf link", "full text url"],
    "keywords": ["keywords", "author keywords", "de"],
}


def _header_key(name: str) -> str:
    return re.sub(r"[\s_\-]+", " ", str(name)).strip().lower()


def find_columns(headers: list[str]) -> dict[str, str]:
    """Map each field to the first file column that carries one of its names."""
    by_key = {_header_key(h): h for h in headers}
    found = {}
    for field, names in COLUMN_NAMES.items():
        for name in names:
            if name in by_key:
                found[field] = by_key[name]
                break
    return found


def _split(value, separators: tuple[str, ...]) -> list[str]:
    text = clean_text(value)
    if not text:
        return []
    for separator in separators:
        if separator in text:
            return [part.strip() for part in text.split(separator) if part.strip()]
    return [text]


def split_authors(value) -> list[str]:
    """Authors separated by semicolons, by " and ", or else by commas."""
    return _split(value, (";", " and ", ","))


def split_keywords(value) -> list[str]:
    """Keywords separated by semicolons, or else by commas."""
    return _split(value, (";", ","))


def _decode(file_content: bytes) -> str:
    try:
        return file_content.decode("utf-8-sig")
    except UnicodeDecodeError:
        return file_content.decode("cp1252", errors="replace")


def _read(file_content: bytes, nrows: int | None = None) -> pd.DataFrame:
    text = _decode(file_content)
    try:
        dialect = csv.Sniffer().sniff(text[:20000], delimiters=",;\t")
        separator = dialect.delimiter
    except csv.Error:
        separator = ","
    return pd.read_csv(io.StringIO(text), sep=separator, nrows=nrows, dtype=str)


class CsvImporter(BaseImporter):
    """Parser for plain CSV files with recognisable column names."""

    def get_database_name(self) -> str:
        return "CSV"

    def can_handle(self, file_content: bytes, filename: str) -> bool:
        """A .csv, .tsv or .txt file with a title column."""
        if not filename.lower().endswith((".csv", ".tsv", ".txt")):
            return False
        try:
            return "title" in find_columns(list(_read(file_content, nrows=0).columns))
        except (pd.errors.ParserError, pd.errors.EmptyDataError, ValueError):
            return False

    async def parse(self, file_content: bytes, filename: str) -> list[ParsedSource]:
        df = _read(file_content)
        columns = find_columns(list(df.columns))
        if "title" not in columns:
            raise ValueError(
                "The CSV file needs a column named Title. Found: " + ", ".join(map(str, df.columns))
            )

        def value(row, field: str):
            return row.get(columns[field]) if field in columns else None

        sources = []
        for _, row in df.iterrows():
            title = clean_text(value(row, "title"))
            if not title:
                continue  # an empty line or a row without a title cannot be screened
            url = clean_text(value(row, "url"))
            # A DOI column wins; otherwise a doi.org link in the URL column counts too
            doi = normalize_doi(value(row, "doi")) or normalize_doi(url)
            sources.append(
                ParsedSource(
                    title=title,
                    authors=split_authors(value(row, "authors")),
                    abstract=clean_text(value(row, "abstract")),
                    doi=doi,
                    url=url or (f"https://doi.org/{doi}" if doi else ""),
                    venue=clean_text(value(row, "venue")),
                    publication_date=clean_year(value(row, "year")),
                    keywords=split_keywords(value(row, "keywords")),
                    database_specific={
                        "csv_columns": {
                            str(column): clean_text(row.get(column)) for column in df.columns
                        }
                    },
                )
            )
        return sources
