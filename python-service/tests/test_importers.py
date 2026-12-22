"""Importers turn empty cells into empty fields, never into the text "nan"."""

import pytest
from fastapi.testclient import TestClient

from src.main import app
from src.services.importers.acm_importer import ACMImporter
from src.services.importers.csv_importer import CsvImporter
from src.services.importers.fields import clean_text, clean_year, normalize_doi
from src.services.importers.ieee_importer import IEEEImporter
from src.services.importers.scopus_importer import ScopusImporter

# --- Field cleaning ---


@pytest.mark.parametrize(
    "value, expected",
    [
        ("10.1145/3368089.3409741", "10.1145/3368089.3409741"),
        ("  10.1109/ICSE.2021.00012 ", "10.1109/ICSE.2021.00012"),
        ("https://doi.org/10.1016/j.infsof.2015.03.007", "10.1016/j.infsof.2015.03.007"),
        ("http://dx.doi.org/10.1016/j.infsof.2015.03.007", "10.1016/j.infsof.2015.03.007"),
        ("doi: 10.1007/s10664-020-09876-5", "10.1007/s10664-020-09876-5"),
        (float("nan"), ""),
        (None, ""),
        ("", ""),
        ("nan", ""),
        ("not a doi", ""),
    ],
)
def test_normalize_doi(value, expected):
    assert normalize_doi(value) == expected


@pytest.mark.parametrize(
    "value, expected",
    [
        (2021, "2021"),
        (2021.0, "2021"),
        ("2021", "2021"),
        ("2021-03-15", "2021"),
        (float("nan"), ""),
        (None, ""),
        ("", ""),
        ("n.d.", ""),
    ],
)
def test_clean_year(value, expected):
    assert clean_year(value) == expected


def test_clean_text():
    assert clean_text(float("nan")) == ""
    assert clean_text("  An abstract ") == "An abstract"
    assert clean_text(42.0) == "42"
    assert clean_text(1.5) == "1.5"


# --- IEEE ---

IEEE_CSV = (
    "Document Title,Authors,Publication Title,Publication Year,Abstract,DOI,PDF Link\n"
    "First paper,A. One; B. Two,ICSE,2021,Has an abstract,10.1109/ICSE.2021.1,\n"
    "Second paper,C. Three,ICSE,,,,\n"
)


@pytest.mark.asyncio
async def test_ieee_empty_cells_become_empty_fields():
    sources = await IEEEImporter().parse(IEEE_CSV.encode(), "export.csv")

    first, second = sources
    assert first.doi == "10.1109/ICSE.2021.1"
    assert first.url == "https://doi.org/10.1109/ICSE.2021.1"
    # One row without a year turns the column into floats; the year must survive
    assert first.publication_date == "2021"
    assert second.doi == ""
    assert second.abstract == ""
    assert second.publication_date == ""
    assert second.url == ""


# --- Scopus ---

SCOPUS_CSV = (
    "Authors,Title,Year,Source title,Link,Abstract,DOI,EID\n"
    "One A.; Two B.,First paper,2022,IST,https://www.scopus.com/1,Text,10.1016/j.infsof.1,e1\n"
    "Three C.,Second paper,,IST,,,,e2\n"
)


@pytest.mark.asyncio
async def test_scopus_empty_cells_become_empty_fields():
    sources = await ScopusImporter().parse(SCOPUS_CSV.encode(), "scopus.csv")

    first, second = sources
    assert first.doi == "10.1016/j.infsof.1"
    assert first.url == "https://www.scopus.com/1"
    assert first.publication_date == "2022"
    assert second.doi == ""
    assert second.abstract == ""
    assert second.venue == "IST"
    assert second.publication_date == ""
    assert second.url == ""


# --- ACM ---

ACM_BIB = """@inproceedings{one,
  author = {One, Ann and Two, Bob},
  title = {First paper},
  year = {2023},
  doi = {https://doi.org/10.1145/3611643.3616257},
  booktitle = {ESEC/FSE}
}
@article{two,
  author = {Three, Cid},
  title = {Second paper},
  year = {2023},
  journal = {TOSEM}
}
"""


@pytest.mark.asyncio
async def test_acm_doi_is_bare_and_missing_doi_stays_empty():
    first, second = await ACMImporter().parse(ACM_BIB.encode(), "acm.bib")

    assert first.doi == "10.1145/3611643.3616257"
    assert second.doi == ""
    assert second.url == ""


# --- Plain CSV ---


@pytest.mark.asyncio
async def test_csv_recognises_common_column_names():
    content = (
        b"paperId,Title,Abstract,Authors,Year,Venue,DOI,URL\n"
        b"s2-1,A study,Text,Ann One; Bob Two,2024.0,ICSE,https://doi.org/10.1145/111.1,\n"
        b",,,,,,,\n"
        b's2-2,Another study,,"Cid Three, Dee Four",,,,https://doi.org/10.1145/222.2\n'
    )

    importer = CsvImporter()
    assert importer.can_handle(content, "semantic-scholar.csv")
    first, second = await importer.parse(content, "semantic-scholar.csv")

    assert first.title == "A study"
    assert first.authors == ["Ann One", "Bob Two"]
    assert first.publication_date == "2024"
    assert first.venue == "ICSE"
    assert first.doi == "10.1145/111.1"
    assert first.url == "https://doi.org/10.1145/111.1"
    assert first.database_specific["csv_columns"]["paperId"] == "s2-1"
    # No DOI column value: the doi.org link in the URL column counts
    assert second.doi == "10.1145/222.2"
    assert second.authors == ["Cid Three", "Dee Four"]
    assert second.abstract == ""
    assert second.publication_date == ""


@pytest.mark.asyncio
async def test_csv_reads_semicolons_and_excel_encoding():
    content = "Document Title;Publication Year;Source\nÜber Planung;2023;KI\n".encode("cp1252")

    (source,) = await CsvImporter().parse(content, "export.csv")

    assert source.title == "Über Planung"
    assert source.publication_date == "2023"
    assert source.venue == "KI"


@pytest.mark.asyncio
async def test_csv_without_title_column_is_refused():
    content = b"Name,Year\nX,2020\n"

    assert not CsvImporter().can_handle(content, "list.csv")
    with pytest.raises(ValueError, match="Title"):
        await CsvImporter().parse(content, "list.csv")


def test_csv_is_offered_as_a_database_source():
    from src.services.importers.import_orchestrator import ImportOrchestrator

    assert isinstance(ImportOrchestrator().get_importer("CSV"), CsvImporter)


def test_the_authors_keywords_come_with_the_parsed_file():
    file = b"Title,Author Keywords,Year\nA paper,planning; LLM agents,2024\n"
    reply = TestClient(app).post(
        "/api/import/parse",
        files={"file": ("export.csv", file, "text/csv")},
        data={"database_source": "CSV"},
    )
    assert reply.status_code == 200, reply.text
    assert reply.json()[0]["keywords"] == ["planning", "LLM agents"]
