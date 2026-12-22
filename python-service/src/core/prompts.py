"""Prompt templates for LLM analysis."""

from src.core.schemas.metadata import METADATA_SCHEMA_NAME


def format_research_questions(questions: list) -> str:
    """Format research questions as a numbered list."""
    if not questions:
        return "No research questions specified"
    return "\n".join([f"{i + 1}. {q}" for i, q in enumerate(questions)])


def format_document_context(source_content: dict) -> str:
    """The paper as the models read it.

    Without its authors: a name says nothing about a criterion or a category, but may
    remind a model of the authors' other work. Fields that are empty are left out, and a
    missing abstract is named, so that no model takes the gap for a finding. Only a
    classification is given the authors' own keywords.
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
    if source_content.get("keywords"):
        lines.append(f"Authors' keywords: {'; '.join(source_content['keywords'])}")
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
- explanation: one or two sentences for the readers of the study on why the paper meets the criterion or not, or on what the text leaves open.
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
  "answer": "yes", "no" or "unclear",
  "explanation": "one or two sentences",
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
      "answer": "yes", "no" or "unclear",
      "explanation": "one or two sentences",
      "confidence": 0.0 to 1.0
    }}
  ]
}}
"""


# How a model answers the questions of a classification, for one paper and all its facets.
HOW_TO_CLASSIFY = """How to answer, for each id:
- Judge only from the text of the paper above, not from anything else you know about it.
- quote: the words of the paper your answer rests on, copied exactly, from one place, at most 40 words. Leave it empty when no words settle the question.
- explanation: one or two sentences for the readers of the study on why this is the answer, or on what the text leaves open.
- confidence: how sure you are of your answer, from 0.0 to 1.0.
- answer, for a facet with categories:
  "assigned": the paper fits at least one category by its definition. Give the ids in categories.
  "none fits": the paper does say something on this facet, but no category covers it. Name the missing category in suggestion, in at most six words.
  "not applicable": the facet makes no sense for this paper.
  "unclear": the text leaves it open. Do not guess: more of the paper is read, or a person looks at it.
- answer, for a facet with keywords: "assigned" with the keywords, each with its own quote; "not applicable" or "unclear" as above.
- answer, for a question: "yes", "no" or "unclear".
- Leave categories, keywords and suggestion empty where they do not belong."""


def _facet_block(facet_id: str, facet: dict) -> str:
    """One facet as the models see it, with ids for the facet and its categories."""
    lines = [f"{facet_id}. {facet['name']}"]
    if facet.get("description"):
        lines.append(f"What it captures: {facet['description']}")
    if facet["kind"] == "keywords":
        lines.append(
            "Keywords: name each concept of the paper that answers this, up to eight. Use the "
            "paper's own terms, one to five words each, specific rather than general, and no "
            "concept twice."
        )
        return "\n".join(lines)
    lines.append(
        "Categories, choose every one that applies:"
        if facet.get("multiple")
        else "Categories, choose the one that fits best:"
    )
    for number, category in enumerate(facet["categories"], start=1):
        definition = f": {category['description']}" if category.get("description") else ""
        lines.append(f"{facet_id}.{number} {category['name']}{definition}")
    return "\n".join(lines)


def build_classification_prompt(
    source_content: dict,
    questions: list[tuple[str, dict]],
    research_questions: list,
) -> str:
    """One prompt that asks for a paper's place on several facets.

    questions: (id, question) in order. A question is a facet with categories or keywords
    ("kind"), or a condition to judge with yes or no ("condition", with its "question").
    """
    facets = [_facet_block(i, q) for i, q in questions if q["kind"] != "condition"]
    conditions = [f"{i}. {q['question']}" for i, q in questions if q["kind"] == "condition"]
    parts = []
    if facets:
        parts.append(
            "Classify the paper on each of these facets, each on its own.\n\n" + "\n\n".join(facets)
        )
    if conditions:
        parts.append(
            "Is each of these true of the paper? Judge each on its own.\n\n" + "\n".join(conditions)
        )
    return f"""
You are classifying papers for a systematic mapping study.

Research questions of the study:
{format_research_questions(research_questions)}

Paper:
{format_document_context(source_content)}
{(chr(10) * 2).join(parts)}

{HOW_TO_CLASSIFY}

Reply with JSON and nothing else, with exactly {len(questions)} answers, one per id:
{{
  "answers": [
    {{
      "id": "{questions[0][0]}",
      "quote": "the exact words, or empty",
      "answer": "one of the answers above",
      "categories": ["ids of the categories"],
      "keywords": [{{"keyword": "a concept", "quote": "the exact words"}}],
      "suggestion": "a missing category, or empty",
      "explanation": "one or two sentences",
      "confidence": 0.0 to 1.0
    }}
  ]
}}
"""


# ---- Coding ---------------------------------------------------------------------------


def _coding_intro(facet: dict, research_questions: list) -> str:
    about = f"\nWhat it is about: {facet['description']}" if facet.get("description") else ""
    return f"""You help researchers with the open coding of a systematic mapping study. The concepts below
were read from the papers for the facet "{facet["name"]}".{about}

Research questions of the study:
{format_research_questions(research_questions)}
"""


def _category_line(category: dict) -> str:
    definition = f": {category['definition']}" if category.get("definition") else ""
    return f"{category['name']}{definition}"


def build_category_proposal_prompt(
    facet: dict,
    research_questions: list,
    categories: list[dict],
    codes: list[dict],
    max_new: int,
) -> str:
    """Asks which categories are missing for the concepts found."""
    existing = (
        "These categories exist and stay as they are:\n"
        + "\n".join(f"- {_category_line(c)}" for c in categories)
        + "\n\nPropose only categories for concepts that fit none of them; if every concept fits, "
        "propose none."
        if categories
        else "There are no categories yet. Propose the ones these concepts fall into."
    )
    concepts = "\n".join(f"- {c['label']} ({c['papers']})" for c in codes)
    return f"""{_coding_intro(facet, research_questions)}
Concepts, with the number of papers that have them:
{concepts}

{existing}

Guidelines:
- At most {max_new} new categories; fewer, broader ones are better than many narrow ones.
- Each holds concepts that say the same kind of thing about the papers, at one level of
  abstraction, and does not overlap with another.
- The name is short and could be a row of a table in the paper. The definition says in one
  sentence what belongs into it, so that two people would sort the same way.
- Build them from the concepts, not from what one would expect to find. No category for
  leftovers such as "Other".

Reply with JSON and nothing else:
{{"categories": [{{"name": "the name", "definition": "what belongs into it"}}]}}
"""


def build_code_placing_prompt(
    facet: dict,
    research_questions: list,
    categories: list[tuple[str, dict]],
    codes: list[tuple[str, dict]],
) -> str:
    """Asks for the category of each concept, both by number."""
    choices = "\n".join(f"{number}. {_category_line(c)}" for number, c in categories)
    concepts = "\n".join(
        f"{number}. {c['label']}" + (f' (in a paper: "{c["quote"]}")' if c.get("quote") else "")
        for number, c in codes
    )
    return f"""{_coding_intro(facet, research_questions)}
Categories:
{choices}

Concepts:
{concepts}

Say for every concept which category it belongs to, by its definition. Give "none" when it
fits none of them or says nothing about the facet: a concept forced into a category is
worse than one left to the researchers. The reason is a few words.

Reply with JSON and nothing else, with exactly {len(codes)} places, one per concept:
{{"places": [{{"id": "{codes[0][0]}", "category": "{categories[0][0]} or none", "reason": "a few words"}}]}}
"""


def build_answer_prompt(question: dict, included: int) -> str:
    """Asks for a draft that puts the numbers of the map into words.

    question: its text as `question`; `tables` with the papers per category of each facet
    that answers it, some with quotes; `crossings` of these facets with others; and the
    papers per year as `years`.
    """
    parts = []
    for table in question.get("tables") or []:
        about = f" ({table['description']})" if table.get("description") else ""
        several = (
            " A paper can be in more than one category, so the numbers must not be added up."
            if table.get("several")
            else ""
        )
        lines = [
            f"Facet: {table['name']}{about}",
            f"n = {table['n']} papers with a value; {table['without']} have none.{several}",
        ]
        for row in table["rows"]:
            lines.append(f"- {row['name']}: {row['count']} papers ({row['percentage']:.1f}%)")
            lines.extend(f'    {e["paper"]}: "{e["quote"]}"' for e in row.get("examples") or [])
        parts.append("\n".join(lines))
    for crossing in question.get("crossings") or []:
        largest = "; ".join(
            f"{c['row']} with {c['column']}: {c['count']}" for c in crossing["largest"]
        )
        parts.append(
            f"{crossing['rows']} crossed with {crossing['columns']}, n = {crossing['n']} papers "
            f"with both.\nLargest: {largest}.\n"
            f"{crossing['empty']} of {crossing['pairs']} pairs of categories have no paper."
        )
    if question.get("years"):
        years = ", ".join(f"{y['year']}: {y['count']}" for y in question["years"])
        parts.append(f"Papers per year: {years}")
    data = "\n\n".join(parts) or "No facet has been classified for this question yet."
    return f"""You draft the results section of a systematic mapping study in software engineering. The
study includes {included} papers. The numbers below were counted from their classification.

Research question: {question["question"]}

{data}

Draft an answer to the question from these numbers. The authors check and edit it.
- Use only the numbers given. Do not add, subtract or estimate any, and give the count with
  a percentage, as in "21 papers (44%)".
- Say what the papers do, not why, and do not judge how good they are: a map counts
  research, it does not weigh evidence.
- Quote or paraphrase a paper only from the quotes above, and cite it by its number, as in
  [P12]. Name no paper, author or system that is not there.
- Under "limits", say what the numbers leave open for this question: papers without a value,
  small numbers, categories without papers. No limits that the data do not show.

Reply with JSON and nothing else:
{{"answer": "one or two paragraphs", "findings": ["a sentence with its numbers", "..."], "limits": ["..."]}}
"""
