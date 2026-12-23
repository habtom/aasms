"""What a web page says of itself in its tags, and its text."""

import pytest

from src.services.web_page import (
    FEW_WORDS,
    _all_of_it,
    _names,
    clean_html,
    decode,
    iso_date,
    names_in_text,
    page_facts,
    page_text,
)

BLOG = """<!doctype html><html lang="en-GB"><head>
<title>Planning with Language Models: Notes from the Field | The Robot Blog</title>
<meta name="author" content="Jane Q. Doe">
<meta property="og:site_name" content="The Robot Blog">
<meta property="og:title" content="Planning with Language Models: Notes from the Field">
<meta property="article:published_time" content="2025-03-14T09:30:00+01:00">
<meta name="description" content="What we learned from an LLM planner on a warehouse robot.">
<meta name="keywords" content="planning, LLM, robots, Planning">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
 {"@type":"WebSite","name":"The Robot Blog"},
 {"@type":"BlogPosting","headline":"Planning with Language Models: Notes from the Field",
  "author":[{"@type":"Person","name":"Jane Q. Doe"},{"@type":"Person","name":"Arun Patel"}],
  "datePublished":"2025-03-14","publisher":{"@type":"Organization","name":"Robot Blog Ltd"}}]}
</script></head><body>
<nav><a href="/">Home</a> <a href="/about">About us</a> <a href="/archive">Archive</a></nav>
<div class="cookie-banner">We use cookies. Accept all cookies to continue.</div>
<article><h1>Planning with Language Models: Notes from the Field</h1>
<p>For six months we ran a planner built on a language model on a warehouse robot. The planner
decomposes a long task into subgoals and hands each subgoal to a classical PDDL solver, which
returns a plan that the robot can carry out step by step without asking the model again.</p>
<p>The hybrid approach kept the plans valid over horizons of more than fifty steps, where the
language model alone lost track after about fifteen steps and began to repeat earlier actions.</p>
<h2>What failed</h2>
<p>Replanning was slow: every failed action triggered a full call to the model. A hierarchical
task network would have localised the repair to the subtask that failed.</p>
<table><tr><th>Setting</th><th>Success</th></tr><tr><td>LLM only</td><td>41%</td></tr>
<tr><td>LLM with PDDL</td><td>83%</td></tr></table>
</article>
<aside><h3>Related posts</h3><ul><li><a href="/a">Ten gadgets you need</a></li></ul></aside>
<section id="comments"><h3>Comments</h3><p>Great post! First!</p></section>
<footer>Copyright 2025 The Robot Blog. Subscribe to our newsletter today.</footer>
</body></html>"""

REPOSITORY = """<html><head><title>Hybrid Planning for Long Tasks - Open Repository</title>
<meta name="citation_title" content="Hybrid Planning for Long Tasks">
<meta name="citation_author" content="Doe, Jane">
<meta name="citation_author" content="Patel, Arun">
<meta name="citation_publication_date" content="2024/05/17">
<meta name="citation_technical_report_institution" content="Institute of Robotics">
<meta name="citation_doi" content="doi:10.5281/zenodo.1234567">
<meta name="citation_pdf_url" content="/files/hybrid-planning.pdf">
<meta name="citation_abstract" content="We combine a symbolic planner with a language model.">
<meta property="og:title" content="Open Repository: item 42">
<meta property="og:site_name" content="Open Repository">
</head><body><h1>Hybrid Planning for Long Tasks</h1><p>Download the report.</p></body></html>"""


def test_a_blog_is_read_from_its_tags_in_the_order_of_their_worth():
    facts = page_facts(BLOG, "https://www.robots.example.org/blog/planning-notes")
    assert facts.title == "Planning with Language Models: Notes from the Field"
    # Both authors of the schema.org description, not the one of the plain tag
    assert facts.authors == ["Jane Q. Doe", "Arun Patel"]
    assert facts.published == "2025-03-14"
    assert facts.site == "Robot Blog Ltd"
    assert facts.description == "What we learned from an LLM planner on a warehouse robot."
    assert facts.keywords == ["planning", "LLM", "robots"]
    assert facts.language == "en-GB"
    assert facts.pdf_url == ""
    assert "schema.org" in facts.found["authors"]
    assert facts.found["description"] == "the tags for social sites"


def test_a_repository_is_read_from_the_tags_for_google_scholar():
    facts = page_facts(REPOSITORY, "https://repo.example.org/items/42")
    assert facts.title == "Hybrid Planning for Long Tasks"
    assert facts.authors == ["Doe, Jane", "Patel, Arun"]
    assert facts.published == "2024-05-17"
    assert facts.site == "Institute of Robotics"
    assert facts.doi == "10.5281/zenodo.1234567"
    assert facts.description == "We combine a symbolic planner with a language model."
    assert facts.pdf_url == "https://repo.example.org/files/hybrid-planning.pdf"
    assert facts.found["title"] == "the tags for Google Scholar"


def test_a_page_without_tags_is_read_as_it_shows_itself():
    html = (
        "<html><head><title>On Plans - Notes</title></head><body><h1>On Plans</h1>"
        "<p>Some words.</p></body></html>"
    )
    facts = page_facts(html, "https://www.notes.example.org/on-plans")
    assert facts.title
    assert facts.authors == []
    assert facts.published == ""
    assert facts.site
    assert facts.found["title"] == "the page itself"


@pytest.mark.parametrize(
    ("tag", "address"),
    [
        (
            '<embed type="application/pdf" src="/papers/a.pdf">',
            "https://x.example.org/papers/a.pdf",
        ),
        (
            '<object data="report.pdf#page=2"></object>',
            "https://x.example.org/docs/report.pdf#page=2",
        ),
        (
            '<iframe src="/pdfjs/web/viewer.html?file=/papers/b.pdf&x=1"></iframe>',
            "https://x.example.org/papers/b.pdf",
        ),
        (
            '<iframe src="/viewer.html?file=%2Fpapers%2Fc%20d.pdf"></iframe>',
            "https://x.example.org/papers/c d.pdf",
        ),
        ('<iframe src="https://videos.example.org/embed/1"></iframe>', ""),
    ],
)
def test_a_pdf_shown_in_the_page_is_found(tag, address):
    html = f"<html><body><h1>A report</h1>{tag}</body></html>"
    assert page_facts(html, "https://x.example.org/docs/item").pdf_url == address


def test_the_text_is_the_article_without_what_surrounds_it():
    read = page_text(BLOG, "https://www.robots.example.org/blog/planning-notes")
    assert "hands each subgoal to a classical PDDL solver" in read.text
    assert "What failed" in read.text
    assert "83%" in read.text
    for around in (
        "Accept all cookies",
        "Ten gadgets",
        "Great post",
        "Subscribe to our",
        "About us",
    ):
        assert around not in read.text
    assert not read.whole_page
    assert read.words == len(read.text.split()) > 100
    assert "<p>" in read.html and "PDDL solver" in read.html


def test_a_page_that_scripts_fill_in_has_few_words():
    html = (
        "<html><body><nav>Home</nav><div id='app'></div><script>render()</script>"
        "<p>Please enable JavaScript to read this page.</p><footer>Imprint</footer></body></html>"
    )
    read = page_text(html, "https://app.example.org/post/1")
    assert "Please enable JavaScript to read this page." in read.text
    assert read.words < FEW_WORDS
    assert "render()" not in read.text and "render()" not in read.html


def test_all_a_page_shows_leaves_out_menus_and_what_runs():
    html = (
        "<html><head><title>T</title><style>p{}</style></head><body><header>Logo</header>"
        "<nav>Home</nav><div>First   line</div><script>x()</script><form>Search</form>"
        "<p>Second line</p><aside>Ads</aside><footer>Imprint</footer></body></html>"
    )
    assert _all_of_it(html) == "First line\nSecond line"


def test_nothing_in_a_stored_page_runs_or_loads():
    dirty = (
        '<div onclick="steal()"><script>alert(1)</script><p style="x" onmouseover="y()">Text '
        '<a href="javascript:alert(1)" onclick="z()">bad</a> '
        '<a href="https://example.org/a?b=1" target="_blank">good</a> '
        '<img src="x" onerror="alert(2)"><iframe src="https://evil.example"></iframe></p>'
        '<form action="/x"><input name="q"><button>Go</button></form>'
        '<table><tr><td colspan="2" onclick="q()">cell</td></tr></table>'
        "<svg><script>alert(3)</script></svg><custom-tag>kept words</custom-tag></div>"
    )
    clean = clean_html(dirty)
    for bad in ("script", "onclick", "onerror", "onmouseover", "javascript:", "iframe", "<img"):
        assert bad not in clean
    for bad in ("<form", "<input", "<button", "style=", "target=", "evil.example", "alert"):
        assert bad not in clean
    assert (
        '<a href="https://example.org/a?b=1" rel="noopener noreferrer nofollow">good</a>' in clean
    )
    assert "<a>bad</a>" in clean
    assert '<td colspan="2">cell</td>' in clean
    assert "kept words" in clean and "custom-tag" not in clean


@pytest.mark.parametrize(
    ("given", "names"),
    [
        ("Jane Doe", ["Jane Doe"]),
        ("Jane Doe, Arun Patel and Li Wei", ["Jane Doe", "Arun Patel", "Li Wei"]),
        ("Jane Q. Doe & Arun Patel", ["Jane Q. Doe", "Arun Patel"]),
        ("Doe, Jane", ["Doe, Jane"]),
        ("Doe, Jane; Patel, Arun", ["Doe, Jane", "Patel, Arun"]),
        ("Research and Development Team", ["Research and Development Team"]),
        ("Ernst & Young", ["Ernst & Young"]),
        ("https://example.org/authors/jane", []),
        ([{"name": "Jane Doe"}, "Arun Patel", {"name": "jane doe"}], ["Jane Doe", "Arun Patel"]),
        ({"@type": "Organization", "name": "Anthropic"}, ["Anthropic"]),
    ],
)
def test_people_as_pages_list_them(given, names):
    assert _names(given) == names


@pytest.mark.parametrize(
    ("given", "day"),
    [
        ("2025-03-14T09:30:00+01:00", "2025-03-14"),
        ("2024/5/7", "2024-05-07"),
        ("2024/05", "2024-05"),
        ("2023", "2023"),
        ("14 March 2025", ""),
        ("2024-13-40", ""),
        ("", ""),
        (None, ""),
    ],
)
def test_dates_as_tags_write_them(given, day):
    assert iso_date(given) == day


def test_a_page_is_decoded_as_its_sender_or_itself_says():
    assert "Größe" in decode("<p>Größe</p>".encode("iso-8859-1"), "iso-8859-1")
    with_meta = '<html><head><meta charset="windows-1252"></head><body>café</body></html>'
    assert "café" in decode(with_meta.encode("windows-1252"))
    assert "naïve" in decode("<p>naïve</p>".encode())


def test_only_names_that_stand_in_the_text_are_kept():
    text = "Written by Jane  Q. Doe\nwith thanks to the team at Example Labs."
    assert names_in_text(["Jane Q. Doe", "John Smith", "example labs", ""], text) == [
        "Jane Q. Doe",
        "example labs",
    ]
