# How the Analysis Works

Part of the [documentation](README.md) of the SMS Assistant. For researchers: what the figures and tables count, the drafts of answers, the method checklist, the tables for the paper and the [replication package](#the-replication-package).

**What is counted.** Every table and figure counts the papers included in the study, each once per category. A paper can have several categories on a facet that allows it, so the numbers may add up to more than the papers. Under each figure stands its n, the papers with a value there, next to all that are included. Concepts that are not grouped into categories yet can be counted, but not crossed.

**The flow diagram** follows PRISMA 2020. Every paper stands at exactly one step, so the numbers add up from top to bottom. The left column holds the database imports, named as in the search protocol; the right one, when there is one, snowballing and papers added by hand. Papers excluded on title and abstract and on the full text are counted apart, by the tool and by people. When a person decides on a paper, the dialog asks what they read for it; for older decisions it is worked out from how far the paper had come. Each excluded paper counts once, under the first criterion that ruled it out in the order I1, I2, ..., E1, E2, ..., or under the one a person named. What is not decided yet stands in orange and disappears as the study goes on.

**The systematic map** is the bubble plot of Petersen et al. (2008, Figure 3). It starts with the topic in rows, the contribution type to the left and the research type to the right, when the scheme has them. The area of a bubble grows with its papers, not its diameter, and its percentage is of the papers on its side of the map.

**Gaps.** Categories and pairs of categories with few papers or none. An empty cell can be research that is missing, a search that missed something, or a category that does not suit the field; the page cannot tell which. "Other" and "Not stated" are left out.

**Drafts of answers.** For each research question the app counts the facets linked to it, crosses them, and gives the tables to a model with up to two quotes per category. The model puts them into words. Then every number of the draft is looked up: one that is in none of the tables is marked, and so is a paper cited without a quote. Papers are cited as P1, P2 and so on, the numbers of the appendix table, also after papers came in or went. When a question or a number behind the drafts has changed, the page says so. A draft is a start, not a result: a map counts research, it does not weigh evidence.

**The method checklist** has the 26 actions and the five rubrics of Petersen et al. (2015, Tables 8 to 13). The app ticks what it finds in the study's data and says what it found: known papers found by the search, rounds of snowballing, agreement between reviewers, decision rules, a second classification. You tick what happened elsewhere, such as talking to an expert, and can take a tick off. The share of the actions stands next to that of the 52 studies they looked at (median 33%, a quarter above 40%). For the threats to validity, the page lists the study's figures above each field.

**Tables for the paper.** "For the Paper" on the Analysis page lists the tables a mapping study reports: the questions, searches, criteria, known papers, snowballing, flow, reasons, agreement, the calibration of the screening (recall, exclusions passed on and kappa against a person, for the vote of all models and for each alone), scheme (the codebook: every category with its definition and, as an example, the words of an included paper that is in it), model runs and checklist; years, venues and every facet; and the appendix with the included papers, their classification, and the excluded papers that a person or the tool had let pass at first. The LaTeX needs `booktabs`, `tabularx` and `xltabular`; its citations have the keys of the BibTeX export of all papers. Of papers that would share a key, the first in the study keeps it and the others get a letter (`he2024`, `he2024b`), so a key that you cite stays the same when papers are added.

## The replication package

"Save the package" at the bottom of the "For the Paper" tab makes one ZIP file to publish beside the paper, for example on [Zenodo](https://zenodo.org), which gives it a DOI to cite:

| In the package | What it holds |
|---|---|
| `README.md` | What each file and column holds, how the numbers of the paper follow from them, and three lines for you to fill in: authors, paper, license |
| `papers.csv` | Every paper with where it was found, the step it came to and the criteria that excluded it |
| `decisions.csv` | Every decision of a person: readings on their own, decisions in the study, checks of the tool's exclusions |
| `votes.csv`, `classification.csv`, `concepts.csv` | Every vote of a model on a criterion, every answer on a facet, and every concept of the open coding with its category, each with the words of the paper it rests on; a vote also with the reply of the model as it came |
| `samples.csv`, `snowballing.csv`, `scheme-changes.csv`, `classification-readings.csv` | What was drawn at random and with which seed, what each round of snowballing found, how the scheme came about, and the second classification |
| `runs.json`, `prompts/` | Which models worked with which settings and criteria, and the wording of the prompts |
| `fixed-setups.csv` | Which run's set-up the study fixed and when; `runs.json` says for every screening of titles and abstracts whether it ran with it |
| `references.bib`, `tables/` | The references and all tables for the paper |

A paper has the same key in every file. PDFs, their texts and the abstracts are left out, because they belong to the publishers; the "whole study" export (see [Moving a Study](installation.md#moving-a-study-export-and-import)) has them and is therefore not for publishing. People are called Reviewer 1, Reviewer 2 and so on, also in the notes, unless you tick "Name the people". Read the notes before you publish them.
