# How Snowballing Works

Part of the [documentation](README.md) of the SMS Assistant. For researchers: the Snowballing page, round by round.

Wohlin (2014) describes snowballing as a search of its own or as a complement to a database search: it finds papers that use other words than the search string, because papers on a topic refer to each other. The Snowballing page follows his procedure.

**The start set** is made of included papers. Snowballing should go out only from papers that are in for good, after their full text was read; otherwise papers found through them have to go out with them later (the page lists such papers when it happens). For the start set the page shows how many venues, years and authors it covers, because papers of one group tend to cite each other.

**A round** looks up what each paper cites (backward), what cites it (forward), or both, in OpenAlex and Semantic Scholar, and puts their lists together; a preprint and its published version count as one paper. The look-up goes on in the server when the page is closed. Neither index is complete: where one did not answer, or no index has a paper's reference list, the page says so under "More", and that list is yours to go through. A year range given at the start leaves out everything else, as do retractions.

**Going through what was found.** Papers that are in the study already, included or not, are set apart, and so are those an earlier round left out. The others are listed with those first that were found through the most papers; opened, each shows its abstract and the sentences in which it is cited. Leave out by language, by kind of publication, or by title, each with its reason on record; when in doubt, leave a paper to the screening. "Take the papers into the screening" makes an import of them ("Snowballing, round 1"), which is screened like any other.

**The next round** goes out from the papers of this one that are included in the end, and starts only when this one has been gone through, so that it stays clear how each paper came into the study. When a round brings no new paper, the snowballing is complete; the page then lists the most active authors, whom Wohlin recommends to ask for missing papers. The table of rounds gives, for each, how many papers were found, new, left out, taken and included, and the efficiency (included for each new paper examined), also apart for references and citations. If later rounds do not bring fewer new papers, the page suggests another search with synonyms.

**The citation matrix** shows which included paper cites which, in the order of publication, with a dash where a paper appeared too late to be cited; it downloads as CSV and LaTeX. Papers that fall into several groups without references between them hint at further groups nobody has found.

OpenAlex needs a free key (`OPENALEX_API_KEY`); Semantic Scholar works without one (`SEMANTIC_SCHOLAR_API_KEY`), more slowly. "Test the citation indexes" on the setup check tries both.
