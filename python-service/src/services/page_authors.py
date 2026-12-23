"""Who wrote a web page, where no tag of the page says so: one model reads its text.

A model may name somebody the page only mentions, or nobody who is there. So a name counts
only if it stands in the text as the model wrote it, and the person who adds the page sees
the names before they are stored.
"""

from __future__ import annotations

import logging

from src.core.llm_provider import LLMProvider, get_llm_provider
from src.services.web_page import names_in_text

logger = logging.getLogger(__name__)

AUTHORS_SHAPE = {"authors": ["string"], "stated": "boolean"}
# Pages say who wrote them at the top, under the title, or at the bottom, in a note
START_CHARS = 6000
END_CHARS = 2500
FEWEST_WORDS = 20


def build_authors_prompt(text: str, title: str, url: str) -> str:
    start = text[:START_CHARS]
    end = text[-END_CHARS:] if len(text) > START_CHARS + END_CHARS else ""
    ending = f'\nThe end of the page:\n"""{end}"""\n' if end else ""
    return f"""Who wrote this web page?

Name the people whom the page itself names as its authors, each exactly as the name is
written in the text. If the page names no person but a team or an organisation as its
author, name that. If the page does not say who wrote it, give no name: do not guess from
the address or the name of the site, and do not name people who are only mentioned or quoted.

Address: {url}
Title: {title or "not known"}

The beginning of the page:
\"\"\"{start}\"\"\"
{ending}
Answer as JSON: {{"authors": ["a name as written", ...], "stated": true or false}}
"stated" is true only if the page says who wrote it.
"""


async def authors_of_page(
    text: str, title: str, url: str, provider: LLMProvider | None = None
) -> tuple[list[str], bool]:
    """The authors a model finds in the text of a page, and whether it found them all there.

    Only names that stand in the text are returned. No names and False when the text is too
    short to say, or when the model cannot be asked.
    """
    if len(text.split()) < FEWEST_WORDS:
        return [], False
    try:
        answer = await (provider or get_llm_provider()).generate_structured_output(
            prompt=build_authors_prompt(text, title, url),
            response_schema=AUTHORS_SHAPE,
            max_tokens=2000,
        )
    except Exception as e:  # no key, no credit, a model that declines: the page has no authors yet
        logger.info("No authors of %s by a model: %s", url, type(e).__name__)
        return [], False
    given = [str(name).strip() for name in answer.get("authors") or [] if str(name).strip()]
    if not answer.get("stated"):
        return [], False
    found = names_in_text(given, text)
    return found, bool(found) and len(found) == len(given)
