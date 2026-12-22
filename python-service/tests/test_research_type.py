"""The decision table for research types (Petersen et al. 2015, Table 7)."""

from itertools import product

import pytest

from src.services.research_type import CONDITIONS, RULES, research_type

KEYS = [c.key for c in CONDITIONS]


def answers(*true: str, **others) -> dict:
    return {**{k: k in true for k in KEYS}, **others}


@pytest.mark.parametrize(
    ("true", "expected"),
    [
        (("practice", "empirical"), "evaluation"),
        (("practice", "novel", "empirical", "experience"), "evaluation"),
        (("novel",), "solution"),
        (("practice", "novel"), "solution"),
        (("practice", "experience"), "experience"),
        (("novel", "empirical"), "validation"),
        (("framework",), "philosophical"),
        (("opinion",), "opinion"),
    ],
)
def test_the_rules_of_the_table(true, expected):
    assert research_type(answers(*true)) == (expected, [expected])


def test_the_rules_exclude_each_other():
    for values in product([True, False], repeat=len(KEYS)):
        combination = dict(zip(KEYS, values, strict=True))
        met = [
            name
            for name, rule in RULES.items()
            if all(combination[k] is wanted for k, wanted in rule.items())
        ]
        assert len(met) <= 1
        assert research_type(combination)[0] == (met[0] if met else None)


def test_an_open_condition_leaves_the_types_it_decides_between():
    assert research_type(answers("empirical", practice=None)) == (
        None,
        ["evaluation", "validation"],
    )
    # An open condition the rule does not ask about does not matter
    assert research_type(answers("empirical", novel=None))[0] == "validation"


def test_no_rule_for_an_opinion_with_an_experiment():
    assert research_type(answers("opinion", "empirical")) == (None, [])
