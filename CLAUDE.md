# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

SMS Assistant (Systematic Mapping Study Assistant) — an AI-powered tool for conducting systematic mapping studies in software engineering. Three components: a Next.js frontend, a FastAPI python-service, and a Chrome extension.

## Development Commands

### Infrastructure
```bash
docker compose up -d                # Start PostgreSQL 16 (required first)
./scripts/up.sh                     # Or: the whole app in containers on localhost:3000
```

### Frontend (Next.js 16+ / TypeScript / React 19)
```bash
cd frontend
npm install
npm run db:generate                 # Generate Prisma client
npm run db:deploy                   # Apply the migrations to the database
npm run dev                         # Dev server on :3000
npm run build                       # Production build
npm run lint                        # ESLint
npm run db:studio                   # Prisma Studio GUI
npm run db:migrate -- --name x      # After a schema change: create its migration (commit it)
```

### Python Service (FastAPI / Python 3.11+)
```bash
cd python-service
uv sync                             # Install dependencies
uv run uvicorn src.main:app --reload --port 8000   # Dev server on :8000
uv run pytest                       # Run tests
uv run pytest tests/test_foo.py     # Run single test file
uv run pytest -k "test_name"        # Run single test by name
```

### Chrome Extension
No build step. Load unpacked from `chrome-extension/` via `chrome://extensions`.

## Architecture

### Three-Service Architecture
- **Frontend** (`frontend/`): Next.js App Router. Serves UI and API routes. Connects to PostgreSQL via Prisma; keeps files in a folder (or an S3 store, `FILE_STORE=s3`).
- **Python Service** (`python-service/`): FastAPI. Handles all AI/LLM operations — inclusion analysis, classification, open coding, PDF parsing, web scraping, bulk imports, drafts of answers. Frontend calls it at `PYTHON_SERVICE_URL`.
- **Chrome Extension** (`chrome-extension/`): Manifest v3. Attaches the PDF of the paper that is open in a library, or adds a paper. Its scripts go into a page only when it is clicked (`PAGE_SCRIPTS` in `popup/popup.js`), and only its background part talks to the frontend API.

### Database (Prisma schema in `frontend/prisma/schema.prisma`)
Core model chain: **Study** → **Source** → **SourceAnalysis** → **AnalysisVote** (screening) and **FacetResult** / **FacetKeyword** → **Classification** (classification). Studies have **Facets** with **FacetCategories**. Facets come in three types: CLOSED (defined categories, one or `multiple`), OPEN (concepts in the papers' own words) and OPEN_CODED (the same, once people have made categories of the concepts). **SourceText** → **SourceTextPage** hold the text of a paper's stored PDF or page for the search in the texts. **ScreeningRun** records every screening and classification, **FixedSetup** the set-up a study fixed for its screening, **SchemeChange** every change of the scheme. **PersonDecision** logs every decision of a person with what they had read (`stage`); **MethodNote** holds what people say about the method checklist.

### Key Patterns

**Multi-LLM Voting**: When multiple LLM providers are configured (Claude, OpenAI, Gemini), the system runs per-criterion majority voting for inclusion/exclusion decisions. Votes stored in `AnalysisVote`. Configured via `LLM_PROVIDER` env var (`auto` detects available keys).

**LLM Abstraction** (`python-service/src/core/llm_provider.py` + `src/services/llm_client.py`): Unified interface across Claude, OpenAI, and Gemini. All LLM calls go through `generate_json()` which returns structured responses.

**A provider that does not answer** (`python-service/src/services/provider_trouble.py`): after the retries every model call raises `ProviderTrouble`, and nothing may turn that into a failed vote or judge a paper without that model. The run stops (`lasting` trouble, or five papers in a row) and keeps the reason as `ScreeningRun.problem`. An answer that cannot be used (`UnusableReply`: declined, malformed, cut off) is a failed vote.

**The fixed set-up** (`lib/fixed-setup.ts`, `lib/services/screening/fixed-setup.ts`): a study fixes the set-up of the run that was measured against people (`FixedSetup`), or takes over what another study fixed (`takeSetup`). `setupDifferences` lists what another set-up does otherwise; the estimate before every title and abstract screening carries it (`setup`), and both start dialogs wait for a yes (`useSetupConsent`). What is part of a set-up is said once, in `setupDifferences`: a new setting that changes what a model answers goes there and into `_model_entry` of the python service.

**Replies as they came** (`python-service/src/core/replies.py`): every provider notes the text it got (`note_reply`), a vote keeps it (`AnalysisVote.reply`), and it is stored once: `withoutReplies` takes it out of the copy of the votes in the paper's analysis.

**Background runs** (`lib/screening-runs.ts`, `lib/services/screening/background-run.ts`): the full-text screening, the classification and the search for PDFs run in the server and go on when the browser is closed; one run of a kind per study; the pages poll `GET runs/live`. The import screening streams its progress (SSE).

**PDFs** (`python-service/src/services/pdf_retrieval_service.py`, `frontend/lib/services/pdfs/`): every request of the search goes through `_open`, which never contacts the sites in `BY_HAND` (ACM, IEEE, Elsevier, Wiley forbid programs), not at a redirect either, and keeps to `core/pace.py`. A PDF is stored only when `paper_match.py` finds the paper's title or DOI on its first pages, or when it is a scan without text; one that a person uploads is asked about (409 with `doubt`). What is known of a paper's PDF stands in `metadataExtension.pdfRetrieval`.

**A file without text** (`is_scan` in `python-service/src/services/pdf_text.py`, `frontend/lib/services/texts/read.ts`): a full-text verdict never rests on title and abstract alone. `is_scan` is the one measure of a PDF whose pages are pictures; what a library stamps on every page and a cover sheet are no text. `POST /api/analyze-inclusion/file` answers such a file with 422 (`code: "no_text"`) before any model is asked, the app throws `FileWithoutText` and keeps the reason in `SourceText.problem` (`noteNoText`), and the paper waits (`papersWithoutText`, `waitsWithoutText`) until another file is stored or a person decides.

**Web pages** (`python-service/src/services/web_scraper.py`, `web_page.py`, `frontend/lib/services/pages/`): `PageReader` reads the one page a person names and follows no link. Every step of the way goes through `_may_be_asked`: http(s) only, never the sites in `BY_HAND`, never an address inside a private network, and the site's robots.txt (`Robots`, RFC 9309). A refusal is a `PageNotRead` with words for a person. The app reads a page only when the form asks for it (`readPage`), and `takePage` stores the text, or the PDF that the address holds or the page names; a page that only describes a paper (`record_only`) or has hardly any text (`thin`) is not stored as a text. A stored page is shown in a sandboxed frame (`framedPage`), never put into the app's own page.

**The texts and the search in them** (`lib/services/texts/`, `python-service/src/services/pdf_text.py`): a background run (`RunKind` "texts") reads every stored PDF page by page (`POST /api/pdf-pages`, no model) and every stored page in parts, and keeps the text (`SourceText`, `SourceTextPage`). A text is current when it was read from the stored path after the file was stored (`needsReading`, `storedAt`): a PDF that replaces another keeps the path, so whatever stores a file has to record when (`storePdf`, `storePage` do). The words that are searched are two `tsvector` columns that the database works out and keeps (`Source.search`, `SourceTextPage.search`: `GENERATED ALWAYS`, written by hand in the migration, `Unsupported` in the schema); `search.ts` asks for them in raw SQL and never works out the words of a page in a query. A query is taken apart in `query.ts` (no database, also in the browser), and Postgres reads each term (`askQuery`); a condition holds for a paper when any page of its text or its record meets it. The texts go with a study's export and never into the replication package.

**What counts as included** is defined once, in `lib/source-groups.ts` (functions for lists, `INCLUDED_WHERE` for queries). Never test a status directly.

**What people decided stays**: runs never touch a decision or an answer that a person set or confirmed (`isManual`, `checkedAt`, `finalDecision`). `Classification` rows are derived by `rebuildAssignments`, never written by hand.

**Analysis Dimensions** (`frontend/lib/services/analysis/dimension-utils.ts`): All tables and figures count from one list of the included papers (`loadStudyMap`), each paper once per value. Never count classifications with a query of your own.

**Flow diagram** (`lib/study-flow.ts`): `stepOf` puts every paper at exactly one step; tests check that the numbers add up.

**Tables for the paper** (`lib/latex.ts`, `lib/services/paper/`): a table is a `PaperTable`, written as LaTeX, Markdown or CSV. A new table goes into `study-tables.ts`, with `namesPeople` when its cells name people. A paper is cited by its key from `studyCiteKeys`, which are those of the whole study, never by keys worked out for some of its papers. Figures are SVG inside an element with `data-figure`, which `ExportMenu` saves.

**Replication package** (`lib/services/replication/`): CSV files that name what each column holds; the README of the package is written from that. It is published: no abstracts, no texts of papers, and people's names only through `people.who` and `people.inWords`. A new table of the database that holds decisions or answers gets a file in `records.ts`.

**Metadata Binding**: Facets can bind to source metadata fields (publicationDate, venue, venueType), which places papers without LLM calls.

### Frontend Conventions
- **State**: TanStack React Query for server state; React Context for import workflow
- **Requests**: through `lib/client.ts` (`getJson`, `getData`, `sendJson`, `sendForm`, `saveFile`), never `fetch` in a component. `lib/query-client.ts` says every failed load and action; set `meta: { shown: true }` where the page shows the error itself, and show `NotLoaded` where a page has no data
- **Forms**: open once everything stored is loaded (`useStoredForm`), and never set a form from data that arrive later: what a person typed would be lost
- **API routes**: `app/api/studies/[id]/...` — RESTful, return `NextResponse.json()`
- **Hooks**: Custom hooks in `hooks/` encapsulate page-level data fetching and mutations
- **UI**: shadcn/ui (Radix primitives) + Tailwind CSS 4 + Lucide icons + ECharts
- **Validation**: Zod schemas in `lib/validations.ts`
- **DB client**: Singleton in `lib/db.ts`; file store in `lib/file-store.ts`
- **File naming**: kebab-case for files, PascalCase for components

### Python Service Conventions
- **Package manager**: uv (not pip)
- **Routers**: `src/api/routers/` — each router handles a domain (analysis, coding, imports, parsing, scraping)
- **Services**: `src/services/` — business logic separated from routes
- **Config**: pydantic-settings in `src/core/config.py`, reads from `.env`
- **Retry/rate-limit**: tenacity for retries, aiolimiter for API throttling

## Report Writing
- When writing or editing `report/report.tex`, follow the rules in `report/WRITING_RULES.md`
- Track implementation items discovered during writing in `report/BACKLOG.md`

## Documentation
- `README.md` is the short guide for researchers: what the tool does, how to start it, a study step by step. The details are in `docs/`, one page per topic, listed in `docs/README.md`: `screening.md`, `pdfs.md`, `snowballing.md`, `classification.md`, `analysis.md`, `features.md` for researchers; `installation.md`, `configuration.md` for whoever runs it; `architecture.md`, `development.md`, `extending.md` for developers
- A change that a researcher can see goes into the page of its topic, a new setting into `docs/configuration.md`, a new model of the database into `docs/architecture.md`. The README changes only when a step of a study does
- A new page gets a line in `docs/README.md` and in the README. `python3 scripts/check-docs.py` checks that, and every link between the documents; GitHub Actions runs it

## Testing
- **Always** add tests for new features and endpoints
- **Frontend unit tests**: Vitest with jsdom environment. Run `npm run test` in `frontend/`. Test files use `*.test.ts` or `*.test.tsx` suffix
- **Frontend e2e tests**: Playwright specs in `frontend/e2e/`. Run `npm run test:e2e` in `frontend/`. In the test mode the models (`fake_provider.py`) and the internet of the search for PDFs (`made_up_sources.py`) are made up; `extension.spec.ts` loads the Chrome extension
- **Python service tests**: pytest. Run `uv run pytest` in `python-service/`
- **API route tests**: Mock Prisma client via `vi.mock("@/lib/db")` and test request/response behavior

## Git Conventions
- **Never** add "Co-Authored-By" lines to commit messages
