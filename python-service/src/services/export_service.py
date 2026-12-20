"""Export service for generating full dataset exports in Excel format."""

import logging
from datetime import datetime
from io import BytesIO
from textwrap import wrap
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy import text
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)


class ExportService:
    """Service for generating comprehensive Excel exports of SMS data."""

    def __init__(self, db: Session):
        """
        Initialize export service.

        Args:
            db: SQLAlchemy database session
        """
        self.db = db

    def generate_full_export(self, study_id: str) -> bytes:
        """
        Generate a comprehensive multi-sheet Excel export of the study.

        Args:
            study_id: The study ID to export

        Returns:
            Binary Excel file content (.xlsx)
        """
        # Fetch all study data
        study = self._fetch_study(study_id)
        if not study:
            raise ValueError(f"Study {study_id} not found")

        # Create workbook
        wb = Workbook()
        wb.remove(wb.active)  # Remove default sheet

        # Create sheets
        self._create_protocol_sheet(wb, study)
        self._create_all_sources_sheet(wb, study)
        self._create_included_sources_sheet(wb, study)
        self._create_exclusion_log_sheet(wb, study)
        self._create_classification_matrix_sheet(wb, study)
        self._create_data_dictionary_sheet(wb, study)

        # Write to bytes
        output = BytesIO()
        wb.save(output)
        output.seek(0)
        return output.getvalue()

    def _fetch_study(self, study_id: str) -> dict[str, Any] | None:
        """Fetch study data with all relationships."""
        query = text("""
            SELECT
                s.id, s.title, s.description, s.motivation, s.status, s."createdAt",
                COALESCE((
                    SELECT json_agg(json_build_object(
                        'id', rq.id,
                        'question', rq.question,
                        'order', rq."order"
                    ) ORDER BY rq."order", rq.id)
                    FROM "ResearchQuestion" rq
                    WHERE rq."studyId" = s.id
                ), '[]'::json) AS "researchQuestions",
                COALESCE((
                    SELECT json_agg(json_build_object(
                        'id', ic.id,
                        'criterion', ic.criterion,
                        'order', ic."order"
                    ) ORDER BY ic."order", ic.id)
                    FROM "InclusionCriterion" ic
                    WHERE ic."parametersId" = sp.id
                ), '[]'::json) AS "inclusionCriteria",
                COALESCE((
                    SELECT json_agg(json_build_object(
                        'id', ec.id,
                        'criterion', ec.criterion,
                        'order', ec."order"
                    ) ORDER BY ec."order", ec.id)
                    FROM "ExclusionCriterion" ec
                    WHERE ec."parametersId" = sp.id
                ), '[]'::json) AS "exclusionCriteria"
            FROM "Study" s
            LEFT JOIN "StudyParameters" sp ON s.id = sp."studyId"
            WHERE s.id = :study_id
        """)
        result = self.db.execute(query, {"study_id": study_id}).fetchone()
        if not result:
            return None
        return dict(result._mapping)

    def _fetch_facets(self, study_id: str) -> list[dict[str, Any]]:
        """Fetch facet configuration, categories, and RQ links independently."""
        query = text("""
            SELECT
                f.id, f.name, f.description, f.type, f."order", f.required,
                f."metadataField", f."metadataTransform",
                f."codingEnabled", f."autoAssignThreshold",
                COALESCE((
                    SELECT json_agg(json_build_object(
                        'id', fc.id,
                        'name', fc.name,
                        'description', fc.description,
                        'order', fc."order"
                    ) ORDER BY fc."order", fc.id)
                    FROM "FacetCategory" fc
                    WHERE fc."facetId" = f.id
                ), '[]'::json) AS categories,
                COALESCE((
                    SELECT json_agg(rq.id ORDER BY rq."order", rq.id)
                    FROM "FacetResearchQuestion" frq
                    JOIN "ResearchQuestion" rq ON rq.id = frq."researchQuestionId"
                    WHERE frq."facetId" = f.id AND rq."studyId" = f."studyId"
                ), '[]'::json) AS "researchQuestionIds"
            FROM "Facet" f
            WHERE f."studyId" = :study_id
            ORDER BY f."order", f.name, f.id
        """)
        results = self.db.execute(query, {"study_id": study_id}).fetchall()
        return [dict(r._mapping) for r in results]

    def _fetch_all_sources(self, study_id: str) -> list[dict[str, Any]]:
        """Fetch all sources for a study."""
        query = text("""
            SELECT
                s.id, s.title, s.authors, s."publicationDate", s.venue,
                s."venueType", s.doi, s."originalUrl" AS url, s."sourceCategory", s."greyLiteratureTier",
                s.status, s."finalDecision", sa."inclusionRecommendation",
                sa."confidenceScore", sa."exclusionReasoning", sa."inclusionReasoning"
            FROM "Source" s
            LEFT JOIN "SourceAnalysis" sa ON s.id = sa."sourceId"
            WHERE s."studyId" = :study_id
            ORDER BY s.title
        """)
        results = self.db.execute(query, {"study_id": study_id}).fetchall()
        return [dict(r._mapping) for r in results]

    def _fetch_included_sources(self, study_id: str) -> list[dict[str, Any]]:
        """Fetch included sources with their classifications."""
        query = text("""
            SELECT
                s.id, s.title, s.authors, s."publicationDate", s.venue, s.doi,
                COALESCE((
                    SELECT json_object_agg(facet_data."facetId", facet_data.data)
                    FROM (
                        -- Aggregate each facet separately before building the source object.
                        SELECT f.id AS "facetId",
                            json_build_object(
                                'facetName', f.name,
                                'facetType', f.type,
                                'classifications', json_agg(
                                    json_build_object(
                                        'categoryId', c."categoryId",
                                        'categoryName', fc.name,
                                        'value', c.value,
                                        'confidence', c.confidence
                                    ) ORDER BY c."createdAt", c.id
                                )
                            ) AS data
                        FROM "Classification" c
                        JOIN "Facet" f ON c."facetId" = f.id
                        LEFT JOIN "FacetCategory" fc ON c."categoryId" = fc.id
                        WHERE c."analysisId" = sa.id
                        GROUP BY f.id, f.name, f.type
                    ) facet_data
                ), '{}'::json) AS classifications
            FROM "Source" s
            LEFT JOIN "SourceAnalysis" sa ON s.id = sa."sourceId"
            WHERE s."studyId" = :study_id
            AND (s."finalDecision" = 'INCLUDE' OR s.status = 'CLASSIFIED')
            ORDER BY s.title
        """)
        results = self.db.execute(query, {"study_id": study_id}).fetchall()
        return [dict(r._mapping) for r in results]

    def _fetch_excluded_sources(self, study_id: str) -> list[dict[str, Any]]:
        """Fetch excluded sources."""
        query = text("""
            SELECT
                s.title, s.authors, s."publicationDate",
                sa."exclusionReasoning", sa."inclusionReasoning",
                sa."confidenceScore"
            FROM "Source" s
            LEFT JOIN "SourceAnalysis" sa ON s.id = sa."sourceId"
            WHERE s."studyId" = :study_id
            AND (s."finalDecision" = 'EXCLUDE' OR s.status = 'EXCLUDED')
            ORDER BY s.title
        """)
        results = self.db.execute(query, {"study_id": study_id}).fetchall()
        return [dict(r._mapping) for r in results]

    def _create_protocol_sheet(self, wb: Workbook, study: dict[str, Any]) -> None:
        """Create Protocol sheet with study metadata."""
        ws = wb.create_sheet("Protocol", 0)

        # Set column widths
        ws.column_dimensions["A"].width = 40
        ws.column_dimensions["B"].width = 110

        row = 1

        # Title
        self._add_row(ws, row, "Study Title", study.get("title", ""), bold=True)
        row += 1

        # Description
        self._add_row(ws, row, "Description", study.get("description", "") or "", bold=True)
        row += 1

        # Motivation
        self._add_row(ws, row, "Motivation", study.get("motivation", "") or "", bold=True)
        row += 1

        # Status
        self._add_row(ws, row, "Status", study.get("status", ""), bold=True)
        row += 2

        # Research Questions
        ws.cell(row, 1, "Research Questions").font = Font(bold=True, size=12)
        row += 1

        rqs = study.get("researchQuestions", [])
        for idx, rq in enumerate(rqs, 1):
            ws.cell(row, 1, f"RQ{idx}")
            ws.cell(row, 2, rq.get("question", ""))
            row += 1

        if not rqs:
            ws.cell(row, 2, "No research questions defined")
            row += 1

        row += 1

        # Inclusion Criteria
        ws.cell(row, 1, "Inclusion Criteria").font = Font(bold=True, size=12)
        row += 1

        inc_criteria = study.get("inclusionCriteria", [])
        for idx, ic in enumerate(inc_criteria, 1):
            ws.cell(row, 1, f"IC{idx}")
            ws.cell(row, 2, ic.get("criterion", ""))
            row += 1

        if not inc_criteria:
            ws.cell(row, 2, "No inclusion criteria defined")
            row += 1

        row += 1

        # Exclusion Criteria
        ws.cell(row, 1, "Exclusion Criteria").font = Font(bold=True, size=12)
        row += 1

        exc_criteria = study.get("exclusionCriteria", [])
        for idx, ec in enumerate(exc_criteria, 1):
            ws.cell(row, 1, f"EC{idx}")
            ws.cell(row, 2, ec.get("criterion", ""))
            row += 1

        if not exc_criteria:
            ws.cell(row, 2, "No exclusion criteria defined")
            row += 1

        row += 2

        # Facet Definitions
        ws.cell(row, 1, "Facet Definitions").font = Font(bold=True, size=12)
        row += 1

        facets = self._fetch_facets(study["id"])
        rq_labels = {rq["id"]: f"RQ{idx}" for idx, rq in enumerate(rqs, 1)}
        facet_type_labels = {
            "CLOSED": "Category (CLOSED)",
            "OPEN": "Open (OPEN)",
            "OPEN_CODED": "Coded (from Open) (OPEN_CODED)",
        }

        for idx, facet in enumerate(facets, 1):
            self._add_row(ws, row, f"Facet F{idx}", facet.get("name", ""))
            row += 1

            self._add_row(ws, row, "Description", facet.get("description") or "", bold=False)
            row += 1

            linked_rqs = [
                rq_labels[rq_id]
                for rq_id in facet.get("researchQuestionIds", [])
                if rq_id in rq_labels
            ]
            configuration = [
                ("Linked Research Questions", ", ".join(linked_rqs) or "None"),
                ("Type", facet_type_labels.get(facet.get("type"), facet.get("type", ""))),
                ("Required Field", "Yes" if facet.get("required") else "No"),
                ("Metadata Field", facet.get("metadataField") or "None (use LLM)"),
                ("Metadata Transform", facet.get("metadataTransform") or "None"),
                ("Coding Enabled", "Yes" if facet.get("codingEnabled") else "No"),
            ]
            for label, value in configuration:
                self._add_row(ws, row, label, value, bold=False)
                row += 1

            if facet.get("codingEnabled") or facet.get("type") == "OPEN_CODED":
                threshold = facet.get("autoAssignThreshold")
                self._add_row(
                    ws,
                    row,
                    "Auto-assign Threshold",
                    threshold if threshold is not None else "Not configured",
                    bold=False,
                )
                if threshold is not None:
                    ws.cell(row, 2).number_format = "0%"
                row += 1

            categories = facet.get("categories", [])
            ws.cell(row, 1, f"Categories ({len(categories)})").font = Font(italic=True)
            if not categories:
                ws.cell(
                    row,
                    2,
                    "No predefined categories (open text)"
                    if facet.get("type") == "OPEN"
                    else "No categories defined",
                )
            row += 1
            for cat in categories:
                ws.cell(row, 1, f"  - {cat.get('name', '')}")
                ws.cell(row, 2, cat.get("description") or "")
                row += 1

            row += 1

        # Generated date
        row += 1
        ws.cell(row, 1, "Date Generated")
        ws.cell(row, 2, datetime.now().strftime("%Y-%m-%d %H:%M:%S"))

        # Excel does not auto-fit row heights on files written by openpyxl.
        # Account for explicit newlines and wrapping so full definitions are visible.
        for cells in ws.iter_rows():
            line_count = 1
            for cell in cells:
                cell.alignment = Alignment(vertical="top", wrap_text=True)
                width = int(ws.column_dimensions[cell.column_letter].width * 0.9)
                lines = sum(
                    max(1, len(wrap(line, width=width)))
                    for line in str(cell.value or "").split("\n")
                )
                line_count = max(line_count, lines)
            ws.row_dimensions[cells[0].row].height = min(409, line_count * 15 + 6)

    def _create_all_sources_sheet(self, wb: Workbook, study: dict[str, Any]) -> None:
        """Create All Sources sheet with all sources."""
        ws = wb.create_sheet("All Sources", 1)

        # Headers
        headers = [
            "ID",
            "Title",
            "Authors",
            "Year",
            "Venue",
            "Venue Type",
            "DOI",
            "URL",
            "Source Category",
            "Grey Lit Tier",
            "Status",
            "Final Decision",
            "Inclusion Confidence",
            "Exclusion Reasoning",
        ]

        self._add_header_row(ws, headers)

        # Data
        sources = self._fetch_all_sources(study["id"])

        for row_idx, source in enumerate(sources, 2):
            ws.cell(row_idx, 1, source.get("id", ""))
            ws.cell(row_idx, 2, source.get("title", ""))
            ws.cell(row_idx, 3, "; ".join(source.get("authors", []) or []))

            year = None
            pub_date = source.get("publicationDate")
            if pub_date:
                year = pub_date.year if hasattr(pub_date, "year") else str(pub_date)[:4]
            ws.cell(row_idx, 4, year or "")

            ws.cell(row_idx, 5, source.get("venue", "") or "")
            ws.cell(row_idx, 6, source.get("venueType", "") or "")
            ws.cell(row_idx, 7, source.get("doi", "") or "")
            ws.cell(row_idx, 8, source.get("url", "") or "")
            ws.cell(row_idx, 9, source.get("sourceCategory", "") or "")
            ws.cell(row_idx, 10, source.get("greyLiteratureTier", "") or "")
            ws.cell(row_idx, 11, source.get("status", "") or "")
            ws.cell(row_idx, 12, source.get("finalDecision", "") or "")
            ws.cell(row_idx, 13, source.get("confidenceScore") or "")
            ws.cell(row_idx, 14, source.get("exclusionReasoning", "") or "")

        # Format columns
        for col_idx, _header in enumerate(headers, 1):
            ws.column_dimensions[get_column_letter(col_idx)].width = 15

    def _create_included_sources_sheet(self, wb: Workbook, study: dict[str, Any]) -> None:
        """Create Included Sources sheet with facet classifications."""
        ws = wb.create_sheet("Included Sources", 2)

        facets = self._fetch_facets(study["id"])
        sources = self._fetch_included_sources(study["id"])

        # Headers: ID, Title, Authors, Year, Venue, DOI, then facets
        headers = ["ID", "Title", "Authors", "Year", "Venue", "DOI"] + [
            f.get("name", "") for f in facets
        ]

        self._add_header_row(ws, headers)

        # Data
        for row_idx, source in enumerate(sources, 2):
            ws.cell(row_idx, 1, source.get("id", ""))
            ws.cell(row_idx, 2, source.get("title", ""))
            ws.cell(row_idx, 3, "; ".join(source.get("authors", []) or []))

            year = None
            pub_date = source.get("publicationDate")
            if pub_date:
                year = pub_date.year if hasattr(pub_date, "year") else str(pub_date)[:4]
            ws.cell(row_idx, 4, year or "")

            ws.cell(row_idx, 5, source.get("venue", "") or "")
            ws.cell(row_idx, 6, source.get("doi", "") or "")

            # Facet classifications
            classifications = source.get("classifications", {})
            for col_idx, facet in enumerate(facets, 7):
                facet_data = classifications.get(facet["id"], {})
                facet_type = facet.get("type", "CLOSED")

                if facet_data:
                    class_list = facet_data.get("classifications", [])
                    if facet_type == "OPEN":
                        # For OPEN facets, show the value
                        values = [c.get("value", "") for c in class_list if c.get("value")]
                        ws.cell(row_idx, col_idx, "; ".join(values))
                    else:
                        # For CLOSED/OPEN_CODED, show category names
                        cat_names = [
                            c.get("categoryName", "") for c in class_list if c.get("categoryName")
                        ]
                        ws.cell(row_idx, col_idx, "; ".join(cat_names))

        # Format columns
        for col_idx, _header in enumerate(headers, 1):
            ws.column_dimensions[get_column_letter(col_idx)].width = 20

    def _create_exclusion_log_sheet(self, wb: Workbook, study: dict[str, Any]) -> None:
        """Create Exclusion Log sheet."""
        ws = wb.create_sheet("Exclusion Log", 3)

        headers = ["Title", "Authors", "Year", "Reason for Exclusion", "Confidence Score"]

        self._add_header_row(ws, headers)

        sources = self._fetch_excluded_sources(study["id"])

        for row_idx, source in enumerate(sources, 2):
            ws.cell(row_idx, 1, source.get("title", ""))
            ws.cell(row_idx, 2, "; ".join(source.get("authors", []) or []))

            year = None
            pub_date = source.get("publicationDate")
            if pub_date:
                year = pub_date.year if hasattr(pub_date, "year") else str(pub_date)[:4]
            ws.cell(row_idx, 3, year or "")

            reason = source.get("exclusionReasoning") or source.get("inclusionReasoning") or ""
            ws.cell(row_idx, 4, reason)

            confidence = source.get("confidenceScore")
            if confidence is not None:
                ws.cell(row_idx, 5, f"{confidence:.0%}")

        # Format columns
        for col_idx, _header in enumerate(headers, 1):
            ws.column_dimensions[get_column_letter(col_idx)].width = 25

    def _create_classification_matrix_sheet(self, wb: Workbook, study: dict[str, Any]) -> None:
        """Create Classification Matrix sheet with 0/1 indicators."""
        ws = wb.create_sheet("Classification Matrix", 4)

        facets = self._fetch_facets(study["id"])
        sources = self._fetch_included_sources(study["id"])

        # Build all possible categories
        all_categories = []
        category_to_facet = {}

        for facet in facets:
            categories = facet.get("categories", [])
            for cat in categories:
                all_categories.append(cat.get("name", ""))
                category_to_facet[cat.get("name", "")] = facet["id"]

        # Headers: ID, Title, then categories
        headers = ["ID", "Title"] + all_categories

        self._add_header_row(ws, headers)

        # Data
        for row_idx, source in enumerate(sources, 2):
            ws.cell(row_idx, 1, source.get("id", ""))
            ws.cell(row_idx, 2, source.get("title", ""))

            classifications = source.get("classifications", {})

            for col_idx, category in enumerate(all_categories, 3):
                facet_id = category_to_facet.get(category)

                if facet_id and facet_id in classifications:
                    facet_data = classifications[facet_id]
                    class_list = facet_data.get("classifications", [])

                    # Check if this category is in the classifications
                    has_category = any(c.get("categoryName") == category for c in class_list)
                    ws.cell(row_idx, col_idx, 1 if has_category else 0)
                else:
                    ws.cell(row_idx, col_idx, 0)

        # Add SUM row at bottom
        sum_row = len(sources) + 2
        ws.cell(sum_row, 1, "TOTAL")

        for col_idx in range(3, len(headers) + 1):
            col_letter = get_column_letter(col_idx)
            ws.cell(sum_row, col_idx, f"=SUM({col_letter}2:{col_letter}{len(sources) + 1})")

        # Format columns
        for col_idx in range(1, len(headers) + 1):
            ws.column_dimensions[get_column_letter(col_idx)].width = 15

    def _create_data_dictionary_sheet(self, wb: Workbook, study: dict[str, Any]) -> None:
        """Create Data Dictionary sheet."""
        ws = wb.create_sheet("Data Dictionary", 5)

        # Headers for data dictionary
        headers = ["Column Name", "Description", "Type", "Possible Values"]
        self._add_header_row(ws, headers)

        facets = self._fetch_facets(study["id"])

        row = 2

        # Standard columns from Included Sources
        standard_cols = [
            ("ID", "Unique identifier for the source", "Text", ""),
            ("Title", "Title of the source", "Text", ""),
            ("Authors", "Authors of the source (semicolon-separated)", "Text", ""),
            ("Year", "Publication year", "Number", ""),
            ("Venue", "Publication venue/conference/journal", "Text", ""),
            ("DOI", "Digital Object Identifier", "Text", ""),
        ]

        for name, desc, type_, values in standard_cols:
            ws.cell(row, 1, name)
            ws.cell(row, 2, desc)
            ws.cell(row, 3, type_)
            ws.cell(row, 4, values)
            row += 1

        # Facet columns
        for facet in facets:
            ws.cell(row, 1, facet.get("name", ""))
            ws.cell(row, 2, facet.get("description", "") or "")
            ws.cell(row, 3, f"Classification ({facet.get('type', '')})")

            categories = facet.get("categories", [])
            if categories:
                cat_names = [c.get("name", "") for c in categories]
                ws.cell(row, 4, "; ".join(cat_names))

            row += 1

        # Format columns
        ws.column_dimensions["A"].width = 25
        ws.column_dimensions["B"].width = 40
        ws.column_dimensions["C"].width = 20
        ws.column_dimensions["D"].width = 50

    def _add_header_row(self, ws, headers: list[str]) -> None:
        """Add a formatted header row."""
        fill = PatternFill(start_color="1F4E78", end_color="1F4E78", fill_type="solid")
        font = Font(color="FFFFFF", bold=True, size=11)

        for col_idx, header in enumerate(headers, 1):
            cell = ws.cell(1, col_idx, header)
            cell.fill = fill
            cell.font = font
            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

        ws.freeze_panes = "A2"

    def _add_row(self, ws, row: int, label: str, value: str | float, bold: bool = True) -> None:
        """Add a label-value row."""
        cell_label = ws.cell(row, 1, label)
        if bold:
            cell_label.font = Font(bold=True)

        cell_value = ws.cell(row, 2, value)
        if bold:
            cell_value.font = Font(bold=True)
