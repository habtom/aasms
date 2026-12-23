# SMS Assistant - Systematic Mapping Study Assistant

An AI-powered research tool for conducting **Systematic Mapping Studies (SMS)** in software engineering and other research domains. This application streamlines the entire SMS workflow, from literature import to analysis and visualization.

A Systematic Mapping Study is a structured methodology for categorizing and synthesizing existing research in a specific domain. The tool takes over the tedious parts: language models screen every paper against your criteria and place the included ones on your classification scheme. You set the criteria, read what the models left open, check a sample of what they decided, and have the last word. Everything is kept on record, so that the study can be reported and repeated.

This page is the short guide for researchers: [what the tool does](#what-it-does), [how to start it](#start-it), and [a study, step by step](#a-study-step-by-step). The details of every step, of running a server and of the code are in the [documentation](#documentation).

## What It Does

- **Import**: the exports of IEEE Xplore, ACM Digital Library and Scopus, or any CSV with a title column. Duplicates are found, and the search protocol keeps each search with its string, date and number of hits. A web page, a report or a PDF on the web is added by its address ([Adding Web Pages](docs/web-pages.md))
- **Screening**: with two or more API keys, models of Anthropic, OpenAI and Google vote on every criterion with yes, no or unclear, each vote with the words of the paper it rests on. A paper they leave open goes to a person, not out ([How Screening Works](docs/screening.md))
- **Measured against people**: recall, precision and Cohen's kappa of the tool against a reviewer, two reviewers compared with each other, a random check of the tool's exclusions and a stability check, before you trust it with the rest ([Measuring the screening](docs/screening.md#measuring-the-screening))
- **Full texts**: finds the free PDFs, matches those you have saved with their papers, and lists the rest by library; a Chrome extension attaches a PDF with one click ([Getting the PDFs](docs/pdfs.md))
- **Search in the texts**: the text of every stored PDF and web page is read once, page by page, and the Sources page searches inside the papers for words in all their forms, phrases and beginnings of words, and shows each find with its page ([Searching the Texts](docs/text-search.md))
- **Snowballing** after Wohlin (2014): round by round, what the included papers cite and what cites them ([How Snowballing Works](docs/snowballing.md))
- **Classification**: every included paper is placed on your scheme of facets and categories, each answer with the words of the paper it rests on; keywording and open coding after Petersen et al. (2008), and a second classification for the agreement ([How Classification Works](docs/classification.md))
- **Analysis and report**: the PRISMA flow diagram, the systematic map, the method checklist after Petersen et al. (2015), every table of the paper as LaTeX, and a replication package to publish ([How the Analysis Works](docs/analysis.md))
- **On record**: every run with its models and their settings, a fingerprint of the prompts and the criteria as sent; every vote with the reply of the model as it came; every decision of a person with its time

The full list is in [Features](docs/features.md).

## Start It

You need Docker with Docker Compose 2.24 or later, git, and an API key of Anthropic, OpenAI or Google; with two or more, the models vote. On Windows, use a WSL 2 terminal for all commands.

```bash
git clone https://github.com/habtom/aasms.git && cd aasms

# Your API keys; docs/configuration.md lists every setting
cat > python-service/.env << 'EOF'
ANTHROPIC_API_KEY="..."
OPENAI_API_KEY="..."
GOOGLE_API_KEY="..."
EOF

./scripts/up.sh
```

The first build takes a few minutes. Then open **http://localhost:3000** and the **Setup check** in its header, which shows whether every part works and is set up as a study needs it; "Test the models" there calls each model once. Every port is open on your computer only, not to the network.

- **Update**: `git pull`, then `./scripts/up.sh` again. It copies the database to `backups/` first
- **Stop**: `./scripts/up.sh down`. The data stays
- **Something does not work**: [When Something Goes Wrong](docs/installation.md#when-something-goes-wrong)
- **A server for a team** with ORCID sign-in, **backups**, and **moving a study** to another installation: [Installing and Running](docs/installation.md)
- **The models and every other setting**: [Configuration](docs/configuration.md)

## A Study, Step by Step

The first page of a study shows how far it is on this way, step by step, and leads to what comes next.

1. **Check the Set-up**: The Setup check (in the header) shows whether the database, the file store, the python service, the API keys and the models work; "Test the models" calls each model once
2. **Create Study**: Define research questions, title, and motivation
3. **Configure Parameters**: Set the inclusion and exclusion criteria
4. **Import Sources**: Bulk import from databases, add a web page by its address, or add via Chrome extension. Bulk imports are screened on title and abstract while they run, once you have seen the cost and time estimate ([details](docs/screening.md#two-passes))
5. **Review**: "Read papers" shows the papers the tool left open one by one, to include, exclude or mark as uncertain with one key. The "Exclusion check" tab on the Sources page draws 10% of the agreed exclusions for a person to read ([reading papers](docs/screening.md#reading-papers-in-the-app), [checking the exclusions](docs/screening.md#checking-the-exclusions))
6. **Measure the Screening** (optional): Let one or two people read a random set on their own under "Read papers" and compare them; on the Screening page, compare the tool with a person's decisions, change the wording and screen again, screen a sample twice (stability check), and check the search against papers known to be relevant. Then fix the set-up of the run that was measured ("Fix this set-up" in its row), so that later screenings say when they would screen otherwise ([measuring](docs/screening.md#measuring-the-screening), [the fixed set-up](docs/screening.md#the-fixed-set-up))
7. **Get the PDFs**: On the "Needs PDF" tab of the Sources page, "Get the PDFs" finds the free ones, takes those you have saved, and lists what is still missing ([details](docs/pdfs.md))
8. **Full-Text Screening**: "Screen the full texts" (Sources page, "Pending" tab) screens the papers that passed again, on their full text
9. **Snowball** (optional): On the Snowballing page, look up what the included papers cite and what cites them, leave out what does not belong, and screen the rest; repeat until a round brings nothing new ([details](docs/snowballing.md))
10. **Set up the Scheme and Classify**: On the Classification page, add the facets, try them on a few papers, classify the included papers and check the answers that wait for you ([details](docs/classification.md))
11. **Group the Concepts**: For a facet that collects concepts, group them into the categories of the map
12. **Classify a Sample Again**: A second person, or you some weeks later, for the agreement on each facet
13. **Analyze Results**: The Analysis page has the flow diagram, the systematic map, distributions, trends and gaps, and drafts of answers to the research questions ([details](docs/analysis.md))
14. **Report**: Go through the method checklist, write about the threats to validity, and take the tables and figures into the paper; publish the replication package beside it ([the package](docs/analysis.md#the-replication-package))

### For a Real Study

- **Measure first, then keep the set-up.** What a calibration measured holds only as long as the screening asks the same models the same questions. Fix the set-up of the run you measured (step 6), and keep the models, the prompts and the criteria until the last paper is screened; the tool says before each run when it would screen otherwise ([Models for a study](docs/configuration.md#models-for-a-study))
- **Make a copy before a step you cannot repeat**, such as the screening of a whole population: `./scripts/backup.sh` ([Backups](docs/installation.md#backups))
- **A run that stops is not lost.** Every run shows what it should cost before it starts. When a provider answers no more, for example because the credit or a spending limit of the account is used up, the run stops and keeps what was done; the papers that are left are screened once that is solved
- **What you decide stays.** The verdict of the tool is stored apart from the decisions of people, and no later run changes what a person set or confirmed

## Documentation

All of it is in [`docs/`](docs/README.md).

**For researchers**: how each step works, and what it keeps on record

- [Features](docs/features.md): everything the tool does, by part
- [How Screening Works](docs/screening.md): the decision rule, the evidence for every vote, the record of every run, measuring the tool against people, the fixed set-up
- [Getting the PDFs](docs/pdfs.md): free copies, your saved PDFs, the list of what is missing, and the libraries that let no program in
- [Adding Web Pages](docs/web-pages.md): a page, a report or a PDF by its address or with the Chrome extension, and what the tool does not read
- [Searching the Texts](docs/text-search.md): how to write a search, what it finds and what it cannot, the page of each find, and how the texts are read
- [How Snowballing Works](docs/snowballing.md): the start set, a round, the citation matrix
- [How Classification Works](docs/classification.md): the scheme, a run, keywording and open coding, a second classification
- [How the Analysis Works](docs/analysis.md): what is counted, the figures, the tables for the paper, the replication package
- [Methodology Reference](docs/methodology.md): SMS/MLR process summary (Petersen et al. 2008 and 2015, Wohlin 2014, Garousi et al. 2019)
- [Platform Workflows & Gap Analysis](docs/workflows.md): maps methodology phases to platform features

**For whoever installs and runs it**

- [Installing and Running](docs/installation.md): start and update, when something goes wrong, a team server with ORCID sign-in, backups, moving a study
- [Configuration](docs/configuration.md): every setting, and the models for a study

**For developers and architects**

- [Architecture](docs/architecture.md): the parts and how they talk, the rules the code keeps, the folders, the data model
- [Development](docs/development.md): running it without containers, the tests, changes of the database schema
- [Extending the Tool](docs/extending.md): where to add an import format, a table, a setting, a source of PDFs, a model provider
- [CLAUDE.md](CLAUDE.md): the conventions of the code; the READMEs of the [python service](python-service/README.md) and of the [Chrome extension](chrome-extension/README.md)

## Current Limitations / Work in Progress

- [ ] Grey literature quality assessment
- [ ] Accounts and roles inside the app. A team server lets in the ORCID iDs on its list, and each of them can do everything; reviewers of a set give their name themselves, and only the reading page hides what others decided
- [ ] Firefox extension support

Known issues:

- [ ] Papers screened before the screening verdict was stored (December 2026) have none, so the exclusion check does not draw them
- [ ] The Chrome extension cannot sign in, so it sends papers only to an installation on the same computer, not to a team server

## License

License: PolyForm Noncommercial
https://polyformproject.org/licenses/noncommercial/1.0.0/
