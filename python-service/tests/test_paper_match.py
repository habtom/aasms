"""Which paper a PDF is, on PDFs made here."""

import fitz
import pytest

from src.services.paper_match import (
    Paper,
    UnreadablePdf,
    dois_in,
    is_paper,
    match,
    read_first_pages,
)

LONG = Paper("long", "Neuro-Symbolic Planning for Long-Horizon Robot Tasks", "10.1109/LRA.2024.123")
SHORT = Paper("short", "Hierarchical Planning of Agents", "10.1145/3726302.3729965")
LONGER = Paper("longer", "Hierarchical Planning of Agents on the Web", "10.1145/3726302.3720000")
PREPRINT = Paper("preprint", "World Models for Web Navigation", "10.48550/arXiv.2301.04567")
NO_DOI = Paper("no-doi", "Bayesian Inverse Physics for Robot Learning")
STUDY = [LONG, SHORT, LONGER, PREPRINT, NO_DOI]

BODY = [
    "Abstract. We describe an agent that plans many steps ahead and acts in a changing world,",
    "and we compare it with four other agents in simulation and on a real robot.",
]


def pdf(*pages: list, title: str = "", password: str | None = None) -> bytes:
    """A PDF whose pages hold these lines; a line is a text, or a text and its size."""
    doc = fitz.open()
    for lines in pages:
        page = doc.new_page()
        y = 60
        for line in lines:
            text, size = line if isinstance(line, tuple) else (line, 10)
            page.insert_text((50, y), text, fontsize=size)
            y += size + 6
    if title:
        doc.set_metadata({"title": title})
    if password:
        return doc.tobytes(encryption=fitz.PDF_ENCRYPT_AES_256, user_pw=password)
    return doc.tobytes()


def found(content: bytes, papers=STUDY, name: str = "paper.pdf"):
    hit = match(read_first_pages(content, name), papers)
    return hit and (hit.paper.id, hit.by, hit.sure)


def test_the_doi_and_the_title_on_the_first_page_name_the_paper():
    page = [(LONG.title, 18), *BODY, "Digital Object Identifier 10.1109/LRA.2024.123"]
    assert found(pdf(page)) == ("long", "doi", True)


def test_a_doi_is_enough_whatever_the_title_says():
    page = [
        ("A title that was changed for print", 18),
        *BODY,
        "https://doi.org/10.1109/lra.2024.123.",
    ]
    assert found(pdf(page)) == ("long", "doi", True)


def test_a_doi_broken_at_the_end_of_a_line_is_put_together():
    page = [
        ("Another heading", 18),
        *BODY,
        "https://doi.org/10.1145/3726302.",
        "3729965",
        "1 Introduction",
    ]
    assert found(pdf(page)) == ("short", "doi", True)


def test_a_title_over_several_lines_with_hyphens_is_recognised():
    page = [("NEURO-SYMBOLIC PLAN-", 18), ("NING FOR LONG-HORIZON", 18), ("ROBOT TASKS", 18), *BODY]
    assert found(pdf(page)) == ("long", "title", True)


def test_a_title_within_a_longer_one_is_not_the_paper():
    assert found(pdf([(LONGER.title, 18), *BODY])) == ("longer", "title", True)
    assert found(pdf([(SHORT.title, 18), *BODY])) == ("short", "title", True)


def test_a_paper_without_a_doi_is_found_by_its_title():
    assert found(pdf([(NO_DOI.title, 18), *BODY])) == ("no-doi", "title", True)


def test_the_heading_counts_more_than_a_title_that_is_mentioned():
    page = [(NO_DOI.title, 18), *BODY, f"This extends {PREPRINT.title} by the same authors."]
    assert found(pdf(page)) == ("no-doi", "title", True)


def test_a_person_looks_when_the_page_names_another_paper():
    # The heading is one paper's, the DOI another's: "extended version of ..."
    page = [(NO_DOI.title, 18), *BODY, "Extended version of doi.org/10.1109/LRA.2024.123"]
    assert found(pdf(page)) == ("no-doi", "title", False)
    # Two DOIs of the study and neither title
    page = [("Correction", 18), *BODY, "10.1109/LRA.2024.123 and 10.1145/3726302.3729965"]
    assert found(pdf(page)) == ("long", "doi", False)
    # The same title with a DOI that is not the record's: a journal version, perhaps
    page = [(LONG.title, 18), *BODY, "https://doi.org/10.1016/j.robot.2025.7"]
    hit = match(read_first_pages(pdf(page)), STUDY)
    assert (hit.paper.id, hit.sure) == ("long", False)
    assert "10.1016/j.robot.2025.7" in hit.note


def test_a_preprint_or_a_data_set_of_the_paper_raises_no_doubt():
    page = [(LONG.title, 18), *BODY, "https://doi.org/10.48550/arXiv.2401.00001"]
    assert found(pdf(page)) == ("long", "title", True)
    page = [(LONG.title, 18), *BODY, "Data: https://doi.org/10.5281/zenodo.1234"]
    assert found(pdf(page)) == ("long", "title", True)


def test_the_second_page_is_only_a_hint():
    cover = ["This is a cover sheet of the repository with its terms of use and an address."]
    assert found(pdf(cover, [(LONG.title, 18), *BODY])) == ("long", "title", False)


def test_a_similar_title_is_offered_to_a_person():
    page = [("Neurosymbolic Planning for Long Horizon Robotic Tasks", 18), *BODY]
    assert found(pdf(page)) == ("long", "similar", False)
    # From what the file says of itself, when its heading cannot be read
    named = pdf(["1", *BODY], title="Neuro Symbolic Planning in Long-Horizon Robot Tasks")
    assert found(named) == ("long", "similar", False)


@pytest.mark.parametrize(
    ("name", "paper"),
    [
        ("3726302.3729965.pdf", "short"),
        ("3726302.3729965 (1).pdf", "short"),
        ("2301.04567v2.pdf", "preprint"),
        ("Neuro-Symbolic_Planning_for_Long-Horizon_Robot_Tasks.pdf", "long"),
        ("Miller et al. - 2023 - Bayesian Inverse Physics for Rob.pdf", "no-doi"),
    ],
)
def test_the_name_of_the_file_is_the_last_hint(name, paper):
    scan = pdf([])
    assert found(scan, name=name) == (paper, "file", False)
    assert read_first_pages(scan).has_text is False


def test_another_paper_is_no_match():
    page = [("Traffic Light Control with Deep Networks", 18), *BODY, "10.1016/j.trc.2023.1"]
    assert found(pdf(page), name="main.pdf") is None
    # Neither is a name that says nothing
    assert found(pdf([]), name="download.pdf") is None


def test_whether_a_pdf_is_one_paper():
    right = read_first_pages(pdf([(LONG.title, 18), *BODY]))
    assert is_paper(right, LONG.title, None) is True
    assert is_paper(right, NO_DOI.title, None) is False
    # A short title counts as a heading, not somewhere in the text
    assert is_paper(read_first_pages(pdf([("Planning", 18), *BODY])), "Planning", None) is True
    assert is_paper(right, "Planning", None) is False
    # A scan cannot be told, whatever its name
    scan = read_first_pages(pdf([]), "2301.04567.pdf")
    assert is_paper(scan, PREPRINT.title, PREPRINT.doi) is None


def test_records_with_markup_are_recognised():
    page = [("Planning & Acting with π-Networks", 18), *BODY]
    title = "Planning &amp; Acting with <i>&pi;</i>-Networks"
    # The built-in font of the test cannot draw the Greek letter
    first = read_first_pages(pdf(page))
    assert is_paper(first, title.replace("&pi;", "&middot;"), None) is True


def test_the_letters_along_the_margin_are_no_heading():
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((30, 600), "arXiv:2301.04567v2 [cs.AI] 5 Jan 2023", fontsize=20, rotate=90)
    page.insert_text((70, 60), PREPRINT.title, fontsize=16)
    first = read_first_pages(doc.tobytes())
    assert first.headings[0] == PREPRINT.title


def test_dois_are_read_without_what_surrounds_them():
    text = "(doi: 10.1016/S0004-3702(98)00023-X). See https://doi.org/10.1145/1.2, 10.1145/1.2"
    assert dois_in(text) == ["10.1016/s0004-3702(98)00023-x", "10.1145/1.2"]


def test_files_that_cannot_be_read_say_why():
    with pytest.raises(UnreadablePdf, match="locked with a password"):
        read_first_pages(pdf(BODY, password="secret"))
    # The page of a sign-in, saved under the name of the paper
    with pytest.raises(UnreadablePdf, match="not a PDF"):
        read_first_pages(b"<html>Please sign in</html>")
    with pytest.raises(UnreadablePdf, match="damaged"):
        read_first_pages(b"%PDF-1.4\n% nothing else\n")
