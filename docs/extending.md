# Extending the Tool

Part of the [documentation](README.md) of the SMS Assistant. For developers: where to add a thing, what else has to follow, and which test tells you when something was forgotten. [Architecture](architecture.md) says how the parts fit together, [Development](development.md) how to run and test them; the conventions of the code are in [CLAUDE.md](../CLAUDE.md).

| To add | Go to |
|--------|-------|
| The export format of another database | [Another import format](#another-import-format) |
| Another library for the Chrome extension | [A reader for another site](#a-reader-for-another-site) |
| A facet that many studies need | [A standard facet](#a-standard-facet) |
| A table, a figure, a file to publish | [A table for the paper](#a-table-for-the-paper), [A figure](#a-figure), [A file in the replication package](#a-file-in-the-replication-package) |
| Something new to store | [A table of the database](#a-table-of-the-database) |
| A setting of the models, or other words in a prompt | [A setting that changes what a model answers](#a-setting-that-changes-what-a-model-answers), [A change of a prompt](#a-change-of-a-prompt) |
| Another place to find free PDFs | [Another source of free PDFs](#another-source-of-free-pdfs) |
| Another provider of models, or a local model | [Another model provider](#another-model-provider) |
| A page, a route, work that takes long | [A page, a route, a long run](#a-page-a-route-a-long-run) |

## Before You Change Anything

- **A study that is running.** What a calibration measured holds only as long as the screening asks the same models the same questions. A change of a screening prompt, of the form of the answers or of a setting of the models changes that, and the [fixed set-up](screening.md#the-fixed-set-up) of a study then says so before every run. Make such changes between studies, or keep a study on the commit it was calibrated with.
- **What people decided stays.** No import, run or migration may overwrite a decision or an answer that a person set or confirmed (`isManual`, `checkedAt`, `finalDecision`).
- **Tests come with the change.** Every new feature and endpoint gets tests; [Running Tests](development.md#running-tests) lists the suites, and GitHub Actions runs them on every push.
- **The documents follow.** A change that a researcher can see goes into the page of its topic in `docs/`.

## Another Import Format

An import format is a class of the python service that turns a file into records. Duplicates and the screening during the import work on these records and need nothing.

1. In `python-service/src/services/importers/`, write a class that extends `BaseImporter` (`base_importer.py`): `get_database_name()`, `can_handle()` (does the file have the headers of this format? it catches a file given under the wrong database) and `parse()`, which returns one `ParsedSource` per record: title, authors, abstract, DOI, URL, venue, publication date, keywords, BibTeX, and the raw fields in `database_specific`. `fields.py` cleans DOIs, years and empty cells; `csv_importer.py` is the shortest example.
2. Register it under its name in `ImportOrchestrator.__init__` (`import_orchestrator.py`).
3. In the frontend, add the name to the list and to `getFileTypeHint` in `components/source/forms/bulk-upload-form.tsx`, and to `DATABASE_NAMES` in `lib/study-flow.ts`, which names the database in the flow diagram and in the replication package.
4. Tests: `python-service/tests/test_importers.py`.

## A Reader for Another Site

The Chrome extension reads a page with the first of its readers that knows the site. A reader is a class in `chrome-extension/extractors/` with `canHandle()` and `extractMetadata()`; `springer-extractor.js` is an example. Add it to the list in `extractors/index.js`, before `PaperExtractor`, and to `PAGE_SCRIPTS` in `popup/popup.js`. `frontend/e2e/extension.spec.ts` tests the extension on pages built like those of the libraries. See the [README of the extension](../chrome-extension/README.md).

## A Standard Facet

The facets under "Standard facets" are the entries of `FACET_LIBRARY` in `frontend/lib/facet-library.ts`: key, name, question, kind (one category, several, concepts, or from the record), whether every paper should have it, and the categories with their definitions. The models are given the question and the definitions exactly as they are written there.

The research type is the one facet with rules of its own: its six questions and the decision table stand in `frontend/lib/research-type.ts`, for a person who answers by hand, and in `python-service/src/services/research_type.py`, for the models. Change both; the rules are part of the fingerprint of the classification prompts.

## A Table for the Paper

A table is a function in `frontend/lib/services/paper/study-tables.ts` that returns a `PaperTable` (`lib/latex.ts`: caption, label, columns, rows, a note). Add it to the list in `studyTables()`, at the place where a paper would report it. It then shows under "For the Paper" as LaTeX, Markdown and CSV, and goes into the replication package.

- Count from `loadStudyMap`, as every table does, never with a query of your own.
- Cite a paper by its key from `studyCiteKeys`, which are those of the whole study and match the BibTeX export.
- Set `namesPeople` when a cell names a person: the replication package then says Reviewer 1, Reviewer 2 instead.
- A table without rows is left out.

Tests: `lib/services/paper/paper.db.test.ts`.

## A Figure

Count from `loadStudyMap` and `valuesOf` (`frontend/lib/services/analysis/dimension-utils.ts`): the included papers, each once per value. Draw the figure as SVG inside an element with `data-figure`; `ExportMenu` (`components/analysis/shared/export-menu.tsx`) then saves it as SVG or PNG. Say under it how many papers it rests on.

## A File in the Replication Package

The package is published, so its files have to explain themselves. In `frontend/lib/services/replication/records.ts`, write a function that returns `csvFile(path, about, rows, columns)`, each column with its name, what it holds (`about`) and its value, and add it to `recordFiles`. The README of the package is written from these texts.

- Name a paper by its key (`study.keys`), the same in every file.
- Name a person only through `study.people.who(...)`, and pass free text through `study.people.inWords(...)`.
- No abstracts and no texts of papers: they belong to the publishers.

`lib/services/paper/paper.db.test.ts` checks that the README of the package lists every file.

## A Table of the Database

1. Change `frontend/prisma/schema.prisma` and create the migration (`npm run db:migrate -- --name what_changed`); commit both. See [Changing the Database Schema](development.md#changing-the-database-schema).
2. Add the model to `STUDY_TABLES` in `frontend/lib/services/study-transfer/tables.ts`, after every table it points to, with the filter that finds the rows of one study. The export and the import of a whole study walk this list. `tables.test.ts` fails when a model of the schema is missing or stands before one it points to.
3. If it holds decisions of people or answers of models, give it a file in the replication package (above).
4. List it under [Data Model](architecture.md#data-model) and in the model chain of `CLAUDE.md`.

## A Setting That Changes What a Model Answers

Such a setting is part of the set-up of a screening: it has to be on record with every run, and a study that fixed its set-up has to notice a change.

1. Add it to `python-service/src/core/config.py`, and use it where the request is built (`services/llm_client.py`, `core/model_params.py`).
2. Add it to `_model_entry` in `python-service/src/core/version.py`, so that every run records it with its model.
3. Add it to `SETTINGS` in `frontend/lib/fixed-setup.ts`, so that `setupDifferences` compares it with the fixed set-up and the dialog before a run names it.
4. Add it to the table in [Configuration](configuration.md#python-service-env).

Tests: `python-service/tests/test_version.py`, `frontend/lib/fixed-setup.test.ts`.

## A Change of a Prompt

The prompts are in `python-service/src/core/prompts.py`. The form of the answers and how they are read is in `services/screening_answers.py` and `services/classification_answers.py`. `core/prompt_texts.py` renders the prompts for a made-up paper, and `core/version.py` makes the two fingerprints from that (`prompt_fingerprint`, `classification_fingerprint`): they change with every change of the wording or of the form of the answers. Runs with different fingerprints did not ask the same questions, so their results are not comparable, and a study with a fixed set-up says so before it screens. The replication package publishes the wording under `prompts/`.

Tests: `python-service/tests/test_screening_prompts.py`, `test_screening_answers.py`, `test_classification.py`.

## Another Source of Free PDFs

1. In `PdfRetrievalService` (`python-service/src/services/pdf_retrieval_service.py`), write a method that takes the paper (`PdfQuery`) and returns the copies the service knows (`PdfCandidate`), `None` when there is nothing to ask it about, or raises `NoAnswer` when it did not answer. Add it to `_services()`, at its place in the order, and its name to `NAMES`.
2. Send every request through `self._open(...)`. It never contacts the sites in `BY_HAND` (ACM, IEEE, Elsevier and Wiley forbid programs), not at a redirect either, and it keeps to the pace in `core/pace.py`, where a new service gets its line.
3. Nothing else is needed for the check: a PDF is stored only when `paper_match.py` finds the title or the DOI of the paper on its first pages.
4. A key or an address the service wants goes into `core/config.py` and into [Configuration](configuration.md#python-service-env).

Tests: `python-service/tests/test_pdf_retrieval_service.py`. The browser tests use a made-up internet, `services/made_up_sources.py`.

## Another Model Provider

There is no plug-in point for providers: Claude, OpenAI and Gemini are known by name in the files below. This is also the work behind "Local models" in the [list of gaps](workflows.md#identified-gaps): a model on your own machine needs each of these answers too, with prices of zero.

In `python-service/src/`:

| File | What it needs |
|------|---------------|
| `core/config.py` | The key and the two models (`<provider>_model`, `<provider>_small_model`), and the limits by the minute |
| `core/provider_names.py` | What the provider is called, and the name of its key in `.env` |
| `core/llm_provider.py` | The class of the provider, and its line in `available_providers`, `resolve_provider_name`, `get_voting_providers` and `voting_available` |
| `services/llm_client.py` | The call itself, with its retries: it returns JSON, reports the tokens (`record_usage`) and the reply as it came (`note_reply`), and raises `UnusableReply` for an answer that was declined, malformed or cut off |
| `core/model_params.py` | What a request to its models may set: temperature, thinking |
| `services/provider_trouble.py` | Which of its errors pass (overload, a limit by the minute) and which last (no credit, a wrong key, a model that is gone) |
| `services/model_offers.py` | How to ask whether it still offers a model, which costs nothing |
| `core/rate_limiter.py` | Its limits, how it counts them, and how it reports them in its answers |
| `core/pricing.py` | The list prices of its models |
| `services/screening_estimate.py`, `services/classification_estimate.py` | How many tokens its models write for an answer, for the estimates before a run |
| `core/version.py` | Its entry in `screening_config` and `classification_config`, which every run records |
| `services/setup_check.py` | Its part of the report for the Setup check |

In `frontend/`: its name in `PROVIDER_NAME` (`lib/setup-check.ts`) and its colour and label in `components/source/analysis/inclusion-exclusion-view.tsx`. The voting, the fixed set-up, the comparison by model and the exports take any number of providers.

Tests to extend: `test_llm_client_reliability.py`, `test_provider_trouble.py`, `test_model_offers.py`, `test_model_params.py`, `test_rate_limits.py`, `test_pricing.py`, `test_version.py` and `test_setup_check.py` in `python-service/tests/`.

## A Page, a Route, a Long Run

- **A route** lives under `frontend/app/api/studies/[id]/...` and returns `NextResponse.json()`. Its input is checked with a Zod schema from `lib/validations.ts`, and what it does is in `lib/services/<topic>/`. Test it with Prisma replaced (`vi.mock("@/lib/db")`), or against a test database in a file named `*.db.test.ts`.
- **A page** gets its data through a hook with TanStack Query. Requests go through `lib/client.ts`, never through `fetch` in a component; `lib/query-client.ts` reports every failed load and action. A form opens once everything stored is loaded (`useStoredForm`), so that nothing a person typed is lost.
- **A count of included papers** uses `lib/source-groups.ts`, the one place that says what counts as included. Never test a status directly.
- **Work that takes long** runs in the server, so that the page may be closed: a kind in `RunKind` (`lib/screening-runs.ts`), where `reserveRun` allows one run of a kind per study, and `runInBackground` (`lib/services/screening/background-run.ts`). The pages ask `GET /api/studies/[id]/runs/live` how far it is. If it asks models, record it as a `ScreeningRun`, and let `ProviderTrouble` stop it.
- **A browser test** in `frontend/e2e/` clicks through what a person would do, with made-up models (`python-service/src/core/fake_provider.py`).
