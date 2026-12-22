"""Which part of a paper a question is answered from."""

from src.services.reading_depth import content_at, depths_for, introduction_and_conclusion

FILLER = "Words that fill the page and say little about planning. " * 12

PAPER = f"""A Planner That Repairs Its Plans
Ada A., Bell B.
Abstract
We present a planner.
1 Introduction
Robots fail when the world changes. {FILLER}
2 Related Work
Others have planned before us. {FILLER}
3 Method
{FILLER}
5 Discussion and Conclusion
We showed that repair beats replanning in forty tasks. {FILLER}
Acknowledgments
We thank everyone.
References
[1] Someone. In conclusion, a title. 2020.
"""


def test_finds_the_introduction_and_the_conclusion():
    introduction, conclusion = introduction_and_conclusion(PAPER)
    assert introduction.startswith("Robots fail when the world changes.")
    assert "Others have planned" not in introduction
    assert conclusion.startswith("We showed that repair beats replanning")
    assert "We thank everyone" not in conclusion


def test_finds_ieee_headings():
    text = PAPER.replace("1 Introduction", "I. INTRODUCTION").replace(
        "2 Related Work", "II. RELATED WORK"
    )
    text = text.replace("5 Discussion and Conclusion", "V. CONCLUSIONS")
    introduction, conclusion = introduction_and_conclusion(text)
    assert introduction.startswith("Robots fail") and "Others have planned" not in introduction
    assert conclusion.startswith("We showed")


def test_shows_as_much_of_the_paper_as_the_depth_says():
    paper = {"title": "T", "abstract": "A", "content_excerpt": PAPER}
    assert content_at("abstract", paper)["content_excerpt"] == ""
    middle = content_at("introduction", paper)["content_excerpt"]
    assert "Robots fail" in middle and "We showed" in middle and "Others have" not in middle
    assert content_at("full", paper)["content_excerpt"] == PAPER
    # The given paper is not changed
    assert paper["content_excerpt"] == PAPER


def test_takes_the_beginning_and_the_end_of_a_text_without_headings():
    text = "Start of the paper. " + "x " * 10_000 + "The end of it."
    middle = content_at("introduction", {"content_excerpt": text})["content_excerpt"]
    assert "Start of the paper." in middle and "The end of it." in middle
    assert len(middle) < len(text)


def test_goes_deeper_only_where_there_is_something_to_read():
    whole = {"abstract": "A", "content_excerpt": "text"}
    assert depths_for("adaptive", whole) == ["abstract", "introduction", "full"]
    assert depths_for("full", whole) == ["full"]
    assert depths_for("adaptive", {"abstract": "A"}) == ["abstract"]
    assert depths_for("full", {"abstract": "A", "content_excerpt": " "}) == ["abstract"]
    assert depths_for("adaptive", {"content_excerpt": "text"}) == ["introduction", "full"]
    assert depths_for("abstract", {"content_excerpt": "text"}) == ["introduction"]
