"""The research type of a paper, by the decision table of Petersen et al. (2015).

Reviewers often disagree on the research types of Wieringa et al., because their
definitions overlap. Petersen, Vakkalanka and Kuzniarz (2015, Table 7) settle the type by
six conditions that are easier to judge one at a time. A model, or a person, answers the
conditions; the rules here give the type.
"""

from __future__ import annotations

from dataclasses import dataclass

STANDARD_KEY = "research-type"


@dataclass(frozen=True)
class Condition:
    key: str
    question: str


# In the order of the table
CONDITIONS = (
    Condition(
        "practice",
        "The technique or solution the paper is about was used in practice: by practitioners, "
        "in industry or in real operation, and the paper reports on that use. A laboratory, a "
        "simulator, a benchmark or students in a course are not practice. If the text says "
        "nothing of such use, answer no.",
    ),
    Condition(
        "novel",
        "The paper presents a solution of its own, such as a technique, method, tool, model or "
        "architecture, that is new or a significant extension of an existing one.",
    ),
    Condition(
        "empirical",
        "The paper evaluates empirically: it reports an experiment, a case study, a survey, "
        "measurements or a comparison with results. One small example that only illustrates "
        "the idea is not an evaluation.",
    ),
    Condition(
        "framework",
        "The paper's contribution is a new way of looking at existing things: it structures "
        "the field, for example as a taxonomy or a conceptual framework.",
    ),
    Condition(
        "opinion",
        "The paper's main contribution is the opinion of its authors, for example whether "
        "something is good or how it should be done, without support from research methods or "
        "related work.",
    ),
    Condition(
        "experience",
        "The paper's main contribution is what its authors experienced themselves when they "
        "did something in practice: what was done, and how.",
    ),
)

# Condition values each type needs; a condition that is not named does not matter
RULES: dict[str, dict[str, bool]] = {
    "evaluation": {"practice": True, "empirical": True, "opinion": False},
    "solution": {"novel": True, "empirical": False, "opinion": False},
    "experience": {
        "practice": True,
        "novel": False,
        "empirical": False,
        "opinion": False,
        "experience": True,
    },
    "validation": {"practice": False, "empirical": True, "opinion": False},
    "philosophical": {
        "practice": False,
        "novel": False,
        "empirical": False,
        "framework": True,
        "opinion": False,
        "experience": False,
    },
    "opinion": {
        "practice": False,
        "novel": False,
        "empirical": False,
        "framework": False,
        "opinion": True,
        "experience": False,
    },
}


def research_type(answers: dict[str, bool | None]) -> tuple[str | None, list[str]]:
    """The type the conditions give, and the types still possible.

    The rules exclude each other, so one that is met settles the type even when other
    conditions are open. None with several possible types: open conditions decide between
    them. None with no possible type: no rule covers this combination.
    """
    possible = []
    for name, rule in RULES.items():
        values = [(answers.get(key), wanted) for key, wanted in rule.items()]
        if all(value is wanted for value, wanted in values):
            return name, [name]
        if all(value is None or value is wanted for value, wanted in values):
            possible.append(name)
    return None, possible
