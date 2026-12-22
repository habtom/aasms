"""What the service writes to its log. It never holds an API key: logs are sent with questions."""

import logging
import re

from src.core.config import settings

# Some services take their key in the address, and httpx logs every address it calls
_IN_ADDRESS = re.compile(r"\b((?:api_?key|access_token|token|key)=)[^&\s\"'>)]+", re.IGNORECASE)


def without_keys(text: str) -> str:
    """The text with stars in place of every API key."""
    for name, value in settings:
        if name.endswith("_api_key") and value and len(value) >= 8:
            text = text.replace(value, "***")
    return _IN_ADDRESS.sub(r"\1***", text)


class KeylessFormatter(logging.Formatter):
    """Also covers the traceback of an error, whose message may quote the address."""

    def format(self, record: logging.LogRecord) -> str:
        return without_keys(super().format(record))


def set_up_logging() -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(
        KeylessFormatter(
            "%(asctime)s %(levelname)s %(name)s %(message)s", datefmt="%Y-%m-%d %H:%M:%S"
        )
    )
    logging.basicConfig(level=logging.INFO, handlers=[handler])
