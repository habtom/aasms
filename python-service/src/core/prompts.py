"""Prompt templates for LLM analysis."""

from src.core.schemas.metadata import METADATA_SCHEMA_NAME


def format_research_questions(questions: list) -> str:
    """Format research questions as a numbered list."""
    if not questions:
        return "No research questions specified"
    return "\n".join([f"{i + 1}. {q}" for i, q in enumerate(questions)])


def _get_category_name(cat) -> str:
    """Extract category name from either a string or object with name field."""
    if isinstance(cat, str):
        return cat
    elif isinstance(cat, dict) and cat.get("name"):
        return cat["name"]
    return str(cat)


def format_classification_schema(schema: dict) -> str:
    """Format classification schema with different instructions for closed vs open facets."""
    if not schema:
        return "No classification schema specified"

    formatted = []

    # Support both dict-based and list-based schemas
    if isinstance(schema, list):
        for facet in schema:
            facet_name = facet.get("name") or facet.get("facet_name") or "Unknown facet"
            facet_type = facet.get("type", "closed")  # Default to closed for backward compatibility
            if facet_type == "open_coded":
                facet_type = "closed"
            categories = facet.get("categories", [])
            required = facet.get("required", False)

            req_str = "REQUIRED" if required else "OPTIONAL"
            formatted.append(f"\n{facet_name}:\n  Status: {req_str}")
            if facet.get("description"):
                formatted.append(f"  Description: {facet['description']}")

            if facet_type == "open":
                # Open-set: instruct LLM to extract keywords
                formatted.append(
                    "  Type: OPEN-SET (Extract keywords/phrases that appear in the document)"
                )
                if categories:  # If examples provided
                    cat_names = [_get_category_name(c) for c in categories]
                    formatted.append(f"  Example categories (for guidance): {', '.join(cat_names)}")
                if required:
                    formatted.append(
                        "  Instructions: You MUST extract relevant keywords/phrases found in the document. Do not invent terms."
                    )
                else:
                    formatted.append(
                        "  Instructions: Extract keywords/phrases if relevant info is present. If none, return an empty list."
                    )
            else:
                # Closed-set: must choose from list
                formatted.append("  Type: CLOSED-SET (Must select ONE from the predefined list)")
                if categories:
                    formatted.append("  Allowed categories:")
                    for cat in categories:
                        formatted.append(f"    - {_get_category_name(cat)}")
                else:
                    formatted.append("  ERROR: No categories defined for closed-set facet")

                if not required:
                    formatted.append(
                        "  Note: This facet is optional. If the document does not contain enough information, you MUST select 'Not Applicable' and provide reasoning."
                    )
    else:
        for facet_name, facet_data in schema.items():
            # Legacy dict support or new dict format
            formatted.append(f"\n{facet_name}:")

            if isinstance(facet_data, dict):
                facet_type = facet_data.get("type", "closed")
                if facet_type == "open_coded":
                    facet_type = "closed"
                categories = facet_data.get("categories", [])
                required = facet_data.get("required", False)

                req_str = "REQUIRED" if required else "OPTIONAL"
                formatted.append(f"  Status: {req_str}")

                if "description" in facet_data:
                    formatted.append(f"  Description: {facet_data['description']}")

                if facet_type == "open":
                    formatted.append(
                        "  Type: OPEN-SET (Extract keywords/phrases that appear in the document)"
                    )
                    if categories:
                        cat_names = [_get_category_name(c) for c in categories]
                        formatted.append(
                            f"  Example categories (for guidance): {', '.join(cat_names)}"
                        )
                    if required:
                        formatted.append(
                            "  Instructions: You MUST extract relevant keywords/phrases found in the document."
                        )
                    else:
                        formatted.append(
                            "  Instructions: Extract keywords/phrases if relevant info is present. If none, return an empty list."
                        )

                else:
                    formatted.append(
                        "  Type: CLOSED-SET (Must select ONE from the predefined list)"
                    )
                    if categories:
                        formatted.append("  Allowed categories:")
                        for cat in categories:
                            formatted.append(f"    - {_get_category_name(cat)}")

                        if not required:
                            formatted.append(
                                "  Note: This facet is optional. If not applicable, select 'Not Applicable'."
                            )
            elif isinstance(facet_data, list):
                # Old format: assume closed-set with list of categories
                formatted.append("  Type: CLOSED-SET (Must select ONE from the predefined list)")
                formatted.append("  Allowed categories:")
                for cat in facet_data:
                    formatted.append(f"    - {_get_category_name(cat)}")

    return "\n".join(formatted)


def format_document_context(source_content: dict) -> str:
    """The paper as the models read it.

    Without its authors: a name says nothing about a criterion or a category, but may
    remind a model of the authors' other work. Fields that are empty are left out, and a
    missing abstract is named, so that no model takes the gap for a finding.
    """
    title = source_content.get("title") or "Unknown title"
    abstract = (source_content.get("abstract") or "").strip()
    publication_date = (
        source_content.get("publication_date") or source_content.get("published_at") or ""
    )
    venue = source_content.get("venue") or source_content.get("publication") or ""
    excerpt = source_content.get("content_excerpt") or source_content.get("content") or ""
    lines = [f"Title: {title}"]
    if publication_date:
        lines.append(f"Publication date: {publication_date}")
    if venue:
        lines.append(f"Venue: {venue}")
    lines.append(f"Abstract: {abstract or '(not available)'}")
    if excerpt:
        lines.append(f"Text of the paper: {excerpt}")
    return "\n".join(lines) + "\n"


def build_metadata_extraction_prompt(
    text_excerpt: str,
    pdf_metadata: dict | None = None,
    pdf_base64: str | None = None,
) -> str:
    """Prompt to extract structured metadata from a PDF excerpt."""
    pdf_meta_text = ""
    if pdf_metadata:
        pdf_meta_text = "\nPDF Metadata (may be incomplete):\n" + "\n".join(
            [f"- {k}: {v}" for k, v in pdf_metadata.items() if k != "raw" and v]
        )

    pdf_blob_text = ""
    if pdf_base64:
        pdf_blob_text = "\nPDF excerpt (first pages) base64-encoded:\n" + pdf_base64

    return f"""
You are a research assistant extracting metadata from a PDF paper excerpt.

Use the response schema "{METADATA_SCHEMA_NAME}" exactly.

{pdf_meta_text}
{pdf_blob_text}

Text excerpt (may be partial, first pages only):
\"\"\"{text_excerpt}\"\"\"

Return ONLY JSON with:
{{
  "title": "string",
  "authors": ["Author 1", "Author 2"],
  "abstract": "string",
  "publicationDate": "YYYY-MM-DD or empty if unknown",
  "venue": "string",
  "doi": "string",
  "content_excerpt": "short snippet that supports the metadata",
  "confidence": 0.0-1.0
}}

If a field is unknown, use an empty string (or [] for authors).
Do not include any text outside the JSON. The response must be valid JSON.
"""


# How a model answers a screening question, the same for one criterion and for all at once.
# The answers are those of a screening sheet for people: "unclear" sends the paper to a
# person instead of making the model guess.
HOW_TO_ANSWER = """How to answer:
- Judge only from the text of the paper above, not from anything else you know about it.
- "yes": the text shows that the paper meets the criterion.
- "no": the text shows that it does not meet it, or that the paper is about something else.
- "unclear": the text leaves it open, for example because the abstract does not say it or is missing. Do not guess: a person then looks at the paper.
- If the criterion itself says what to answer when the text leaves it open, do that ("true" means yes, "false" means no).
- quote: the words of the paper your answer rests on, copied exactly, from one place, at most 40 words. Leave it empty when no words settle the question.
- reasoning: one or two sentences on why these words meet the criterion or not.
- confidence: how sure you are of your answer, from 0.0 to 1.0."""


def build_per_criterion_prompt(
    criterion: str,
    source_content: dict,
    research_questions: list,
    inclusion: bool = True,
) -> str:
    """Create a focused prompt for a single inclusion/exclusion criterion."""
    rq_text = format_research_questions(research_questions)
    doc_context = format_document_context(source_content)
    if inclusion:
        question = "Does the paper meet this inclusion criterion?"
    else:
        question = "Does the paper meet this exclusion criterion? (A paper that meets it is left out of the study.)"
    return f"""
You are screening papers for a systematic mapping study.

Research questions of the study:
{rq_text}

Paper:
{doc_context}
{question}
{criterion}

{HOW_TO_ANSWER}

Reply with this JSON and nothing else:
{{
  "quote": "the exact words, or empty",
  "reasoning": "one or two sentences",
  "answer": "yes", "no" or "unclear",
  "confidence": 0.0 to 1.0
}}
"""


def build_all_criteria_prompt(
    inclusion_criteria: list[str],
    exclusion_criteria: list[str],
    source_content: dict,
    research_questions: list,
) -> str:
    """Create one prompt that evaluates every inclusion and exclusion criterion.

    The document is embedded once instead of once per criterion. Each criterion gets an
    id (I1, I2, ... for inclusion, E1, E2, ... for exclusion), and replies are matched
    by that id rather than by the model copying the criterion text back exactly.
    """
    rq_text = format_research_questions(research_questions)
    doc_context = format_document_context(source_content)

    sections = []
    if inclusion_criteria:
        lines = "\n".join(f"I{i}. {c}" for i, c in enumerate(inclusion_criteria, start=1))
        sections.append("Inclusion criteria. Does the paper meet each of them?\n" + lines)
    if exclusion_criteria:
        lines = "\n".join(f"E{i}. {c}" for i, c in enumerate(exclusion_criteria, start=1))
        sections.append(
            "Exclusion criteria. Does the paper meet any of them? (A paper that meets one is "
            "left out of the study.)\n" + lines
        )
    criteria_block = "\n\n".join(sections)
    total = len(inclusion_criteria) + len(exclusion_criteria)

    return f"""
You are screening papers for a systematic mapping study.

Research questions of the study:
{rq_text}

Paper:
{doc_context}
{criteria_block}

Answer for each of the {total} criteria on its own, whatever you answered for the others.

{HOW_TO_ANSWER}

Reply with JSON and nothing else, with exactly {total} evaluations, one per criterion id:
{{
  "evaluations": [
    {{
      "id": "I1",
      "quote": "the exact words, or empty",
      "reasoning": "one or two sentences",
      "answer": "yes", "no" or "unclear",
      "confidence": 0.0 to 1.0
    }}
  ]
}}
"""


def build_classification_prompt(
    source_content: dict,
    classification_schema: dict,
    research_questions: list,
) -> str:
    """Create a prompt for classifying a source across facets."""
    rq_text = format_research_questions(research_questions)
    doc_context = format_document_context(source_content)
    schema_text = format_classification_schema(classification_schema)

    return f"""
You are classifying a research document for a systematic mapping study.

Research Questions:
{rq_text}

Document:
{doc_context}

Classification Schema:
{schema_text}

Task:
Classify the document according to each facet in the schema above.

IMPORTANT INSTRUCTIONS:
- For CLOSED-SET facets: You MUST select exactly ONE category from the predefined list of allowed categories.
- For OPEN-SET facets: Extract ALL relevant keywords/phrases that appear in the document. Do not invent terms.

Return JSON with a list of classifications per facet:
{{
  "classifications": [
    {{
      "facet_name": "exact facet name from schema",
      "category": "selected category (closed-set facets only)",
      "keywords": ["keyword1", "keyword2"],  // open-set facets only
      "confidence": 0.0-1.0,
      "reasoning": "brief evidence from the document"
    }}
  ]
}}

Respond ONLY with JSON, no additional text.
"""


def build_per_facet_prompt(
    facet_data: dict,
    source_content: dict,
    research_questions: list,
) -> str:
    """Create a prompt for classifying a source against a SINGLE facet."""
    rq_text = format_research_questions(research_questions)
    doc_context = format_document_context(source_content)

    # Format just this single facet's schema
    # We wrap it in a list to reuse the existing formatter's logic for a single item
    schema_text = format_classification_schema([facet_data])
    facet_type = facet_data.get("type", "closed")
    if facet_type == "open_coded":
        facet_type = "closed"

    # Build response schema based on facet type
    facet_name = facet_data.get("name") or facet_data.get("facet_name") or "Unknown"
    facet_description = facet_data.get("description", "")

    if facet_type == "open":
        # For OPEN facets, emphasize answering the question in the description
        open_instructions = ""
        if facet_description:
            open_instructions = f"""
IMPORTANT: This facet asks "{facet_description}"
Your keywords should be SPECIFIC ANSWERS to this question. Extract only the concrete concepts, techniques, or methods that directly answer what is being asked.
Do NOT extract general related terms - only extract specific answers found in the document."""
        else:
            open_instructions = """
Extract specific concepts, techniques, or methods mentioned in the document that are relevant to this facet.
Be specific and precise - extract only terms that directly relate to the facet's purpose."""

        response_schema_text = f"""
Return JSON:
{{
  "facet_name": "{facet_name}",
  "keywords": ["specific_answer_1", "specific_answer_2"],
  "confidence": 0.0-1.0,
  "reasoning": "brief evidence from the document"
}}"""

        task_instructions = f"""
Task:
Classify the document according to the target facet above.
{open_instructions}

IMPORTANT INSTRUCTIONS:
- Extract SPECIFIC keywords/phrases that directly ANSWER the facet's question or purpose.
- Keywords should be concise (1-4 words each) and specific.
- Do not invent terms - only extract what appears or is clearly implied in the document.
- If the facet is OPTIONAL and the document has no relevant info, return an empty keywords list.
{response_schema_text}

Respond ONLY with JSON, no additional text."""
    else:
        response_schema_text = f"""
Return JSON:
{{
  "facet_name": "{facet_name}",
  "category": "selected category",
  "confidence": 0.0-1.0,
  "reasoning": "brief evidence from the document"
}}"""

        task_instructions = f"""
Task:
Classify the document according to the target facet above.

IMPORTANT INSTRUCTIONS:
- You MUST select exactly ONE category from the predefined list.
- If the facet is OPTIONAL and the document has no relevant info, select 'Not Applicable'.
{response_schema_text}

Respond ONLY with JSON, no additional text."""

    return f"""
You are classifying a research document for a systematic mapping study.

Research Questions:
{rq_text}

Document:
{doc_context}

Target Classification Facet:
{schema_text}

{task_instructions}
"""
