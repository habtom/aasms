#!/usr/bin/env python3
"""Checks the links between the documents of this repository.

Every link from one Markdown file to another file must lead to a file that exists, and a
link to a heading (`screening.md#decision-rule`) to a heading that the file has, under the
name GitHub gives it. Every page in docs/ must be listed in docs/README.md and in the
README of the root, so that no page is left without a way to it.

    python3 scripts/check-docs.py

Needs nothing but Python. Links to other sites are not opened.
"""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent
# Folders that hold no documents of ours; those whose names start with a dot are left out too
SKIPPED = {"node_modules", "venv", "test-results", "playwright-report", "backups", "data"}

FENCE = re.compile(r"^\s*(```|~~~)")
HEADING = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
# [text](target) and ![text](target); the target ends at the first space or bracket
LINK = re.compile(r"!?\[(?:[^\]\\]|\\.)*\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
CODE_SPAN = re.compile(r"`[^`\n]*`")


def documents() -> list[Path]:
    found = []
    for folder, folders, files in os.walk(ROOT):
        folders[:] = [n for n in folders if n not in SKIPPED and not n.startswith(".")]
        found += [Path(folder) / name for name in files if name.lower().endswith(".md")]
    return sorted(found)


def prose(path: Path) -> list[tuple[int, str]]:
    """The lines of a document outside its code blocks, with their numbers."""
    lines, fence = [], None
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        mark = FENCE.match(line)
        if mark and fence is None:
            fence = mark.group(1)
        elif mark and mark.group(1) == fence:
            fence = None
        elif fence is None:
            lines.append((number, line))
    return lines


def heading_name(text: str) -> str:
    """The name GitHub gives a heading in a link: lower case, no punctuation, spaces as
    hyphens. 'Python Service `.env`' is python-service-env."""
    text = re.sub(r"!?\[((?:[^\]\\]|\\.)*)\]\([^)]*\)", r"\1", text)  # a link: its text
    text = re.sub(r"[*`]|(?<!\w)_|_(?!\w)", "", text)  # bold, italic, code
    kept = "".join(c for c in text.lower() if c.isalnum() or c in "-_ ")
    return kept.replace(" ", "-")


def headings(path: Path) -> set[str]:
    names: set[str] = set()
    seen: dict[str, int] = {}
    for _, line in prose(path):
        match = HEADING.match(line)
        if not match:
            continue
        name = heading_name(match.group(2))
        count = seen.get(name, 0)
        seen[name] = count + 1
        # A second heading of the same name gets -1, a third -2
        names.add(name if count == 0 else f"{name}-{count}")
    return names


def links(path: Path) -> list[tuple[int, str]]:
    found = []
    for number, line in prose(path):
        for match in LINK.finditer(CODE_SPAN.sub("", line)):
            found.append((number, match.group(1)))
    return found


def check() -> list[str]:
    problems: list[str] = []
    names: dict[Path, set[str]] = {}
    linked: dict[Path, set[Path]] = {}

    for document in documents():
        shown = document.relative_to(ROOT)
        linked[document] = set()
        for number, target in links(document):
            if re.match(r"[a-z][a-z0-9+.-]*:", target, re.I):  # https:, mailto:
                continue
            file, _, heading = target.partition("#")
            other = (document.parent / unquote(file)).resolve() if file else document
            if not other.exists():
                problems.append(f"{shown}:{number}: {target} leads to no file")
                continue
            linked[document].add(other)
            if not heading or other.suffix.lower() != ".md":
                continue
            if other not in names:
                names[other] = headings(other)
            if unquote(heading).lower() not in names[other]:
                problems.append(
                    f"{shown}:{number}: {target} names a heading that "
                    f"{other.relative_to(ROOT)} does not have"
                )

    docs = ROOT / "docs"
    for index in (docs / "README.md", ROOT / "README.md"):
        for page in sorted(docs.glob("*.md")):
            if page != index and page not in linked.get(index, set()):
                problems.append(
                    f"{index.relative_to(ROOT)}: does not list {page.relative_to(ROOT)}"
                )
    return problems


if __name__ == "__main__":
    found = check()
    for problem in found:
        print(problem)
    if found:
        print(f"\n{len(found)} problem(s) in the documents.")
        sys.exit(1)
    print(f"{len(documents())} documents: every link leads somewhere.")
