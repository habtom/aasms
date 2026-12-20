"""Clean field values read from database exports.

pandas reads an empty CSV cell as NaN, and str(NaN) is "nan". Without cleaning, a
record without a DOI was stored with the DOI "nan", which made every such record a
duplicate of the others on a later import, and an abstract or venue could read "nan".
One missing year also turns the whole year column into floats, so every year read
"2021.0" and was lost.
"""

import math
import re
from typing import Any

# Crossref's recommended pattern for modern DOIs, covering nearly all registered ones.
_DOI = re.compile(r"^10\.\d{4,9}/\S+$", re.IGNORECASE)
_DOI_PREFIX = re.compile(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", re.IGNORECASE)
_YEAR = re.compile(r"(?<!\d)(1[89]\d{2}|20\d{2})(?!\d)")


def is_missing(value: Any) -> bool:
    """True for None, NaN and text that is empty or only whitespace."""
    if value is None:
        return True
    if isinstance(value, float) and math.isnan(value):
        return True
    return isinstance(value, str) and not value.strip()


def clean_text(value: Any) -> str:
    """The value as stripped text, or "" when it is missing."""
    if is_missing(value):
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def normalize_doi(value: Any) -> str:
    """A bare DOI such as "10.1145/123.456", or "" when the value holds none.

    Strips a doi.org address or a "doi:" prefix, so that the same paper matches
    across databases. Text that is not a DOI gives "".
    """
    text = _DOI_PREFIX.sub("", clean_text(value))
    return text if _DOI.match(text) else ""


def clean_year(value: Any) -> str:
    """The four-digit year in the value ("2021" from 2021, 2021.0 or "2021-03"), or ""."""
    match = _YEAR.search(clean_text(value))
    return match.group(1) if match else ""
