# Architecture

Part of the [documentation](README.md) of the SMS Assistant. For developers and architects: the parts of the tool and how they talk to each other, the rules the code keeps, where things are, and the data model. [Development](development.md) says how to run and test it, [Extending the Tool](extending.md) where to add to it.

## The Parts

```mermaid
flowchart LR
    browser["Browser"] --> frontend
    extension["Chrome extension"] --> frontend
    frontend["Frontend (Next.js): pages and API"] --> database[("PostgreSQL")]
    frontend --> files[("File store: a folder, or S3")]
    frontend --> python["Python service (FastAPI)"]
    python --> models["Claude, OpenAI, Gemini"]
    python --> indexes["OpenAlex, Semantic Scholar, Unpaywall, arXiv, Elsevier"]
```

- **Frontend** (`frontend/`): a Next.js app with the App Router. It serves the pages and the API (`app/api/studies/[id]/...`). It alone writes to the database, through Prisma, and it keeps the files: in a folder, or in an S3-compatible store with `FILE_STORE=s3`. The work that takes long (the full-text screening, the classification, the look-up of references and citations, the search for PDFs) runs in its server and goes on when the browser is closed; the screening during an import streams its progress to the page.
- **Python service** (`python-service/`): a FastAPI app for everything that asks a model or the internet: screening, classification, open coding, drafts of answers, reading PDFs and imports, the search for free PDFs, references and citations. The frontend calls it at `PYTHON_SERVICE_URL` and stores what comes back; the service itself keeps nothing, and reads the database only for the Excel export. Its [README](../python-service/README.md) lists the endpoints.
- **Chrome extension** (`chrome-extension/`): Manifest v3, without a build step. It attaches the PDF of the paper that is open in a library, or adds a paper. Its scripts go into a page only when it is clicked, and only its background part talks to the API of the frontend. See its [README](../chrome-extension/README.md).
- **PostgreSQL 16**: one database for all studies. It is built and updated only from the migrations in `frontend/prisma/migrations`.
- **On a team server**, two more containers stand in front: Caddy for HTTPS, and oauth2-proxy, which lets in only the ORCID iDs on a list and tells the frontend who is signed in (see [Running on a Team Server](installation.md#running-on-a-team-server-orcid-sign-in)).

`docker-compose.yml` holds all of them: the database alone by default, the app with the profile `app`, the gate with the profile `server`. `scripts/up.sh` starts what is needed.

## The Rules the Code Keeps

[CLAUDE.md](../CLAUDE.md) in the root states each of these with the file that holds it, and the conventions of the code. In short:

- **What people decided stays.** The tool's verdict is stored apart from the decisions of people, and no run touches a decision or an answer that a person set or confirmed.
- **A provider that does not answer changes nothing.** After the retries, a call to a model raises `ProviderTrouble`; no paper is judged without one of the models, and the run stops and keeps the reason. An answer that cannot be used (declined, malformed, cut off) is a failed vote.
- **No verdict on a text that was not read.** The full-text screening asks no model about a stored file without text (a scan, a locked or damaged PDF): the paper waits, with the reason. One function says what a scan is, for the screening, the classification and the search.
- **Every run is on record**: the commits of both services, the models with their settings, the fingerprint of the prompts and the criteria as sent. Every vote points to its run and keeps the reply of the model as it came.
- **The fixed set-up.** What is part of the set-up of a screening is said in one place, which the comparison before every run uses.
- **Each number is defined once.** What counts as included, the list of included papers that every table and figure counts from, and the step of the flow diagram at which a paper stands: one function each, with tests that the numbers add up.
- **Derived rows are derived.** The place of a paper in a category follows from its result and is never written by hand.
- **Libraries that forbid programs are never contacted.** Every request of the search for PDFs goes through one function that refuses the sites of ACM, IEEE, Elsevier and Wiley, at a redirect too.
- **A web page is read politely, and only the one that was named.** The reader of pages keeps to the site's robots.txt, refuses the same publishers and every address inside a private network, at each step of a redirect, and follows no link. What is stored of a page is shown in a frame in which nothing runs.
- **The database keeps the words that are searched.** The text of every stored PDF and page is read once, and the database itself works out the words of each page and of each record and keeps them, so that a search reads nothing again. What is kept is told from the stored file: its path, and the time it was stored.
- **What is published holds nothing that belongs to others.** The replication package has no abstracts and no texts of papers, and the names of people only when asked for.

## The Repository

```
aasms/
├── .github/workflows/     # Tests on every push (GitHub Actions)
├── docs/                  # The documentation, listed in docs/README.md
├── frontend/              # Next.js 16 web application
│   ├── app/               # App Router pages & API routes
│   ├── components/        # React components
│   ├── context/           # Import progress, kept across pages
│   ├── e2e/               # Playwright browser tests
│   ├── hooks/             # Custom React hooks
│   ├── lib/               # Utilities & API clients
│   ├── types/             # Shared TypeScript types
│   └── prisma/            # Database schema and migrations
├── python-service/        # FastAPI AI/ML service
│   └── src/
│       ├── api/routers/   # REST API endpoints
│       ├── core/          # LLM providers, prompts, schemas
│       └── services/      # Business logic
├── chrome-extension/      # Browser extension
│   ├── extractors/        # Site-specific metadata extractors
│   ├── popup/             # Extension UI
│   └── background/        # Service worker
├── deploy/                # Team server: Caddyfile, list of ORCID iDs that may sign in
├── scripts/               # up.sh builds and starts the app; backup.sh, restore.sh; check-docs.py
├── .env.example           # Settings for docker-compose.yml (passwords, team server)
└── docker-compose.yml     # The database; profile "app" the whole app; "server" the gate
```

## Technology Stack

| Component | Technology |
|-----------|------------|
| Frontend | Next.js 16+, TypeScript, React 19, custom design with Tailwind CSS 4 |
| Backend API | Next.js API Routes (source management, study CRUD) |
| AI Service | Python FastAPI, Claude/OpenAI/Gemini APIs, asyncio |
| Database | PostgreSQL 16 (Prisma ORM) |
| File Storage | A folder on disk, or any S3-compatible store (`FILE_STORE`) |
| Visualization | Apache ECharts |
| Deployment | Docker Compose; on a team server Caddy (HTTPS) and oauth2-proxy (ORCID sign-in) |
| Tests | Vitest, Playwright, pytest; GitHub Actions on every push |

## Project Structure Details

### Frontend (`/frontend`)

```
frontend/
├── app/
│   ├── api/studies/        # REST API routes (studies, sources, import, export)
│   ├── setup/              # Setup check
│   ├── studies/            # Study pages
│   │   ├── [id]/           # Study detail pages
│   │   │   ├── analysis/   # Flow diagram, map, tables, drafts of answers
│   │   │   ├── classification/ # The scheme, classifying, coding
│   │   │   ├── method/     # Method checklist and threats to validity
│   │   │   ├── parameters/ # Study configuration
│   │   │   ├── read/       # Reading papers, and two reviewers compared
│   │   │   ├── screening/  # Screening runs, and the screening measured against a person
│   │   │   ├── snowballing/ # Rounds of snowballing
│   │   │   └── sources/    # Source management, exclusion check
│   │   └── new/            # Create new study
│   └── page.tsx            # Home page
├── components/
│   ├── analysis/           # Figures, tables, and the papers behind a number
│   ├── classification/     # Scheme, runs, checking the answers, coding concepts
│   ├── layout/             # Header, sidebar, study layout
│   ├── method/             # Method checklist
│   ├── parameters/         # Criteria, research questions, search protocol
│   ├── pdfs/               # Getting the PDFs
│   ├── reading/            # Reading papers one by one, and two reviewers compared
│   ├── screening/          # Run records and the comparison with a person
│   ├── shared/             # Components used on several pages
│   ├── snowballing/        # Rounds, what they found, citation matrix
│   ├── source/             # Source cards, forms, tables
│   ├── study/              # Study-level components
│   └── ui/                 # shadcn/ui base components
├── context/                # Import progress, kept across pages
├── e2e/                    # Playwright browser tests
├── hooks/                  # Custom React hooks
├── lib/                    # API clients, utilities
│   ├── api-utils/          # Shared by the API routes: storing results and decisions
│   └── services/           # What the API routes do, by topic
├── types/                  # Shared TypeScript types
├── prisma/                 # Database schema and its migrations
└── Dockerfile              # The frontend's image, and the migrate step
```

### Python Service (`/python-service`)

```
python-service/src/
├── api/routers/
│   ├── analysis.py         # Inclusion analysis and classification endpoints
│   ├── answers.py          # Drafts of answers to the research questions
│   ├── citations.py        # References and citations, for snowballing
│   ├── coding.py           # Open coding endpoints
│   ├── export.py           # Full dataset export (Excel)
│   ├── imports.py          # Import parsing and screening (streamed)
│   ├── parsing.py          # PDF parsing endpoints
│   ├── pdf_retrieval.py    # Finds free PDFs, which paper a PDF is, and its text page by page
│   ├── scraping.py         # Reads the one web page at an address, and who wrote a page
│   └── system.py           # LLM check, version, screening set-up
├── core/
│   ├── config.py           # Settings, read from .env
│   ├── concurrency.py      # Work done at the same time
│   ├── context_cache.py    # A long text sent to OpenAI once and referred to afterwards
│   ├── database.py         # The database connection, for the Excel export
│   ├── logs.py             # The log, which never holds an API key
│   ├── llm_provider.py     # LLM abstraction layer, provider and model choice
│   ├── fake_provider.py    # Fake model for tests (E2E_TEST_MODE)
│   ├── model_params.py     # What a request to each model may set (temperature, thinking)
│   ├── pace.py             # How often each service and site may be asked
│   ├── pricing.py          # List prices of the models, MODEL_PRICES
│   ├── prompts.py          # Prompt templates
│   ├── prompt_texts.py     # The prompts rendered for a made-up paper, for the fingerprint
│   ├── provider_names.py   # What the providers are called, and their settings in .env
│   ├── rate_limiter.py     # Rate limits per provider
│   ├── replies.py          # The replies of the models, kept as they came
│   ├── usage.py            # Tokens per model call, counted per paper
│   ├── version.py          # Commit, models and prompt fingerprint for run records
│   └── schemas/            # Request and response models
└── services/
    ├── citation_indexes.py            # OpenAlex and Semantic Scholar
    ├── citation_service.py            # What a paper cites and what cites it, from both
    ├── classification_service.py      # Places a paper on the facets, with one model or several
    ├── classification_answers.py      # The form of an answer, and how it is read
    ├── classification_estimate.py     # Cost and time of a classification before it runs
    ├── reading_depth.py               # Abstract, introduction and conclusion, or full text
    ├── research_type.py               # The research type by the decision table
    ├── coding_service.py              # Suggests categories and places for concepts
    ├── document_parser.py             # PDF text extraction
    ├── export_service.py              # Excel export
    ├── inclusion_evaluation_service.py # Inclusion/exclusion decision per paper
    ├── multi_llm_voting_service.py    # Votes per criterion, majority, vote summary
    ├── llm_client.py                  # LLM API client
    ├── provider_trouble.py            # What to make of a provider that gives no answer
    ├── model_offers.py                # Whether the providers still offer the models
    ├── screening_answers.py           # One model's answer to a screening question: form, reading, checks
    ├── setup_check.py                 # What the service is set up with, and a test call to each model
    ├── web_scraper.py                 # Asks a site for one page, as far as a program may
    ├── web_page.py                    # What a page says of itself in its tags, and its text
    ├── page_authors.py                # Who wrote a page, by a model, checked against its text
    ├── paper_match.py                 # Which paper a PDF is, by the DOI or title on its first pages
    ├── pdf_text.py                    # The text of a PDF page by page, tidied for the search
    ├── pdf_retrieval_service.py       # Free PDFs, and the sites that no program may ask
    ├── made_up_sources.py             # The internet of the test mode
    ├── rq_answer_service.py           # Drafts of RQ answers, and the check of their numbers
    ├── screening_estimate.py          # Cost and time of a screening before it runs
    └── importers/                     # Database-specific importers
        ├── base_importer.py           # What every importer provides
        ├── acm_importer.py
        ├── ieee_importer.py
        ├── scopus_importer.py
        ├── csv_importer.py            # Any CSV with a title column (e.g. Semantic Scholar)
        ├── fields.py                  # Cleans DOIs, years and empty cells
        ├── duplicate_detector.py
        └── import_orchestrator.py     # Screening during the import
```

### Chrome Extension (`/chrome-extension`)

```
chrome-extension/
├── extractors/             # Site-specific metadata extractors
│   ├── index.js             # The readers, in the order they are tried
│   ├── acm-extractor.js
│   ├── ieee-extractor.js
│   ├── arxiv-extractor.js
│   ├── springer-extractor.js
│   ├── sciencedirect-extractor.js
│   ├── scopus-extractor.js
│   ├── paper-extractor.js   # Any other library, by the tags of Google Scholar
│   └── website-extractor.js # Any other web page (grey literature)
├── popup/                  # The window of the extension
├── background/             # Talks to the app and hands it the PDFs
├── content/                # Reads the page and fetches the PDF in it
├── utils/                  # Readability, DOMPurify, the fields of a paper
└── manifest.json           # Extension configuration
```

## Data Model

The schema is `frontend/prisma/schema.prisma`. The core chain: **Study** → **Source** → **SourceAnalysis** → **AnalysisVote** for the screening, and **FacetResult** / **FacetKeyword** → **Classification** for the classification.

### Core Entities

- **Study**: A systematic mapping study with title, description, research questions
- **Source**: A research paper or document with metadata and PDF. Its column `search` holds the words of title, abstract and venue as the search in the texts reads them; the database works it out
- **SourceText** / **SourceTextPage**: The text of a paper's stored PDF or web page, kept for the search in the texts: which file it was read from and when, how many pages, why there is no text (a scan) or not all of it; and the text of each page of the PDF, or of each part of the web page, with its words (`search`), which the database works out and indexes
- **Facet**: One question of the classification scheme, with its kind (see below)
- **FacetCategory**: A category of a facet with its definition
- **FacetResult**: What is known of one paper on one facet: assigned, no category fits, not applicable, unclear or failed; the quote, the reasoning, how deep was read, each model's answer, why a person should look at it, and whether a person set or confirmed it
- **Classification**: A paper's place in a category, following from its result
- **FacetKeyword** / **FacetKeywordMapping**: A concept found in a paper, with its quote; and the category a concept belongs to, or that it was set aside
- **SchemeChange**: One change of the scheme or step of the coding: what, when, who, and what is needed to undo it
- **ReferenceClassification**: One person's own answer to a facet of a paper in a sample classified a second time
- **SourceAnalysis**: AI analysis results including inclusion/exclusion reasoning and the vote summary
- **AnalysisVote**: One model's vote on one criterion of one paper: provider, the model that was asked and the version the provider says answered, decision (yes, no or unclear), quote and whether it was found, confidence, reasoning, error, the reply as the model wrote it, stage (`SCREENING` for title and abstract, `FULL_TEXT`), and whether a later screening of the paper has superseded it
- **ImportBatch**: One bulk import: file, database, and counts of records, duplicates and new sources
- **PersonDecision**: A status a person set on a paper, with the status before, what the person had read (title and abstract, or the full text), the criterion and note given as the reason, the time and, on a team server, the person's ORCID iD
- **ScreeningRun**: One screening or classification of a set of papers: stage, what started it, both commits and local changes, the python service's set-up (mode, voting, models with their prices, prompt fingerprint), the criteria as sent, the counts of each outcome, the tokens each model used, the cost and time expected at its start, start, end and status, and on a team server who started it
- **FixedSetup**: The set-up of a screening run that the study fixed, to compare every screening of titles and abstracts with: the run (or the study it was taken over from), its set-up and criteria as recorded, the model versions that answered in it, a note, who fixed it and when, and when it stopped to count
- **ScreeningRunResult**: What one run said about one paper: its verdict and the outcome of each criterion. Kept when the paper is screened again
- **ReferenceDecision**: A person's own decision on a paper (include, uncertain or exclude, with reason, note and reading time), uploaded or made in the app, and the cause noted where the tool and the person differ
- **ReviewSet** / **ReviewSetPaper**: Papers for people to screen or classify on their own: all of the study or a random sample, in a random order that depends only on the seed
- **KnownPaper**: A paper known to be relevant before the search (title, DOI, year, note), for the search check
- **StabilityCheck** / **StabilityPaper**: A sample of screened papers screened once more: the seed, the populations it was drawn from, and for each paper the stored first result and the second
- **AuditDraw**: One draw of the screening's exclusions for a person to check: import, kind (`SAMPLE` or `FULL`), seed, fraction, population and sample size, date. The drawn papers carry the person's verdict (`auditDecision`), its time, a note and, on a team server, who gave it
- **SearchProtocolEntry**: One documented database search, linked to its import
- **MethodNote**: What a person says about one action of the method checklist or one kind of validity
- **SnowballRound** / **SnowballSeed**: One round of snowballing with its directions and years, and the included papers it goes out from, each with what was found, and what may be missing from its lists
- **SnowballCandidate** / **SnowballLink**: A paper a round found, once, with its state (to look at, in the study already, left out with the reason, or taken into the screening), and through which papers it was found, with the sentences around the reference

### The Columns the Database Works Out

`Source.search` and `SourceTextPage.search` are `tsvector` columns that Postgres fills itself (`GENERATED ALWAYS AS (to_tsvector('english', …)) STORED`), with an index on the pages' column. The migration that brings them is written by hand, since Prisma knows no such columns: in `schema.prisma` they stand as `Unsupported("tsvector")? @default(dbgenerated())`, which tells Prisma to leave them to the database, and the client neither reads nor writes them. The search (`lib/services/texts/search.ts`) asks for them in SQL of its own. Both follow from the text beside them, so nothing has to keep them up to date, and an imported study can be searched as soon as its rows are in.

Measured in a test database with made-up texts of the size of two studies (3,000 papers of 15 pages), on two processor cores: the query of a search took 0.04 to 0.35 seconds, the slowest being words that stand on most pages, and the texts took about 0.1 MB per paper in the database.

### Kinds of Facets

| Kind | In the database | Description |
|------|-----------------|-------------|
| **One category** | `CLOSED` | Every paper belongs to one of the categories |
| **Several categories** | `CLOSED`, `multiple` | A paper may belong to more than one |
| **Concepts, coded later** | `OPEN`, and `OPEN_CODED` once it has categories | The papers' own words first, then the categories people make of them |
| **From the record** | `CLOSED`, `metadataField` | Year, type or name of the venue, taken from the record without a model |
