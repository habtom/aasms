# SMS Assistant - Systematic Mapping Study Assistant

An AI-powered research tool for conducting **Systematic Mapping Studies (SMS)** in software engineering and other research domains. This application streamlines the entire SMS workflow, from literature import to analysis and visualization.

## What is a Systematic Mapping Study?

A Systematic Mapping Study is a structured methodology for categorizing and synthesizing existing research in a specific domain. SMS Assistant automates many tedious aspects of this process, including:

- **Literature Collection**: Bulk import from academic databases (IEEE Xplore, ACM Digital Library, Scopus)
- **Screening**: AI-powered inclusion/exclusion evaluation based on your criteria
- **Classification**: Automated categorization of sources according to your classification schema
- **Analysis**: Interactive visualizations and data tables for synthesis

---

## Features

### 📚 Study Management
- Create and manage multiple studies with research questions
- Define inclusion/exclusion criteria for systematic screening
- Set up a classification scheme of facets and categories, with standard facets ready to use
- **Search Protocol**: record each database search (query string, date, publication date range, number of hits, notes) and link it to its import
- Track study progress and status
- **Setup check** (header, and the foot of the sidebar): database, file store, python service, code versions, API keys, each model with its settings, price and rate limits, and the settings for free PDFs, with what to do where something is off. "Test the models" asks each model one real screening question about a made-up paper, shows the answer with its quote and which model version answered, and reads your account's rate limits
- **Export and import a whole study** as one ZIP file, for example to move it from your computer to a team server (see [Moving a Study](#moving-a-study-export-and-import))

### 📥 Source Management
- **Bulk Import**: Import exports from IEEE Xplore (CSV), ACM Digital Library (BibTeX), Scopus (CSV), and any other CSV with a title column, such as a Semantic Scholar export ("Other source (plain CSV)"). Duplicates are detected by DOI, or by title and year for records without a DOI, also within the same file. Every new record is screened during the import
- **Getting the PDFs** of the papers that passed: the free ones by themselves (arXiv, Unpaywall, OpenAlex with its archive, Semantic Scholar), many saved PDFs uploaded at once and matched with their papers, and a list of what is still missing with links to the libraries (see [Getting the PDFs](#getting-the-pdfs))
- **Chrome Extension**: Attach the PDF of the paper you have open in a library with one click, or add a paper with its metadata
- **PDF Upload**: Upload PDFs with automatic text extraction and metadata parsing
- **Web Sources**: Add web pages and grey literature (blogs, technical reports) by URL with the metadata entered by hand, or with the Chrome extension, which extracts it
- **Snowballing** after Wohlin (2014): round by round, what the included papers cite and what cites them, from OpenAlex and Semantic Scholar together, with the sentences around a reference; what is found goes through the same screening, and the app counts the efficiency of each round, draws the citation matrix and says when it is done (see [How Snowballing Works](#how-snowballing-works))

### 🤖 AI-Powered Analysis
- **Inclusion Evaluation**: LLMs judge each source against your inclusion/exclusion criteria, on title and abstract during the import and again on the full text later (see [How Screening Works](#how-screening-works))
- **Multi-LLM Voting**: With two or more API keys, Claude, OpenAI and Gemini models vote on every criterion with yes, no or unclear, and more than half of them decide. A paper left open (unclear, no majority, or failed votes) goes to **Needs review** instead of being excluded
- **Evidence for every vote**: Each vote quotes the words of the paper it rests on. The app looks them up in the title and abstract, marks them there with the criteria they stand for, and warns when they are not in the text
- **Vote Audit Trail**: Every vote is stored with its provider and exact model, and with the reply of the model as it came, before the tool read a vote from it. "Split votes only" on the Sources page lists the papers where the models disagreed, and Export > Export Votes (CSV) downloads all votes
- **Tool and people kept apart**: The screening's own verdict is stored apart from the decisions people make, and every status a person sets is logged with its time
- **Check of the exclusions**: The "Exclusion check" tab draws a random 10% of the exclusions the models agreed on, per import, for a person to read, and all the others of that import if one of them should have been kept. Each draw is logged with its seed
- **Resume**: Papers that a screening did not reach (the computer slept, a service was restarted, a provider's credit was used up) are shown on the Sources page, with the reason, and can be screened with one click. No paper is ever judged without one of the models because its provider did not answer
- **Record of every run**: The Screening page lists each screening with the code version of both services, the models and their settings, a fingerprint of the prompt wording, and the criteria as sent, and downloads the list as JSON. Every vote points to its run
- **Fixed set-up**: Once the screening has been measured against a person, the study fixes the set-up of that run: its models with their settings, the prompts and the criteria; a study whose papers are screened afterwards takes it over. Every screening of titles and abstracts then says before it starts whether it would screen the same way, and starts otherwise only after a yes; the list of runs marks each run, and names a provider that answered with another version of a model than in the fixed run
- **Measured against people**: Upload a person's own decisions (CSV), or let them read the papers in the app, and the Screening page shows recall, precision, Cohen's kappa with 95% intervals, and every paper on which the tool and the person differ, side by side with the quotes, to note why they differ (wording, ambiguous paper, tool or person wrong)
- **Screen again with another wording**: Change the criteria, screen the same papers once more, and compare the runs: the results of every run stay, with the wording it was given. The report for the protocol downloads as Markdown
- **Read papers in the app**: One paper at a time, decided with one key each (include, uncertain, or excluded because of a criterion), saved at once, with a note. For the papers the tool left open, and for reviewers who read the same random set on their own, without seeing the tool's verdict or each other's
- **Two reviewers**: Their table with the cases A to F of Petersen et al. (2015), Cohen's kappa, a page to discuss where they differ, and the decision rule that sends papers on or out
- **Stability check**: Screen a random sample of screened papers once more with the same set-up and see how often the verdicts, the criteria and each model's votes change; the papers themselves are not touched
- **Search check against known papers**: Upload papers known to be relevant before the search (a quasi-gold standard) and the Screening page shows how many the search found, and what the screening decided on them
- **Team server**: HTTPS and ORCID sign-in in front of the app, for the people you list; decisions and runs record who made them (see [Running on a Team Server](#running-on-a-team-server-orcid-sign-in))
- **Version in the app**: The sidebar shows the commit the installation runs, and warns when the two services run different versions or the code has uncommitted changes
- **Classification**: Every included paper is placed on the facets of your scheme by the definitions you wrote, each answer with the words of the paper it rests on, read as deep as needed (abstract, then introduction and conclusion, then the full text). What stays open, rests on words that are not in the paper, or divides the models waits for a person, and no later run changes what a person set or confirmed (see [How Classification Works](#how-classification-works))
- **Standard facets**: Research type, settled by the decision table of Petersen et al. (2015) from six yes or no questions, contribution type, research method, and the topic
- **Keywording and open coding** after Petersen et al. (2008): the papers' own concepts are collected first, each with its quote; people group them into categories with definitions, with suggestions by a model that count only once accepted. Merge, split, set aside and undo; every step is on record
- **A second classification**: Another person, or the same one some weeks later, classifies a random sample without seeing any answer; Cohen's kappa for each facet
- **RQ Answers**: A draft per research question that puts the counts of its facets into words. Every number in a draft is looked up in the tables it was written from, and what is not there is marked (see [How the Analysis Works](#how-the-analysis-works))
- Supports **Claude** (Anthropic), **OpenAI GPT**, and **Google Gemini** models.

### 📊 Analysis & Visualization
- **PRISMA flow diagram**: Databases on one side, snowballing and papers added by hand on the other; what was excluded on title and abstract and what on the full text, by the tool and by people, with the reasons; and what is not decided yet
- **Systematic map** as Petersen et al. (2008) draw it: the topic in rows, the contribution to the left and the research type to the right, or any facets you choose, as bubbles or as a heatmap. Click a bubble to see its papers
- **Distributions, trends and gaps**: Papers per category, per year, and where the map is empty. Each figure says how many papers it rests on and how many are included
- **Method checklist** after Petersen et al. (2015): their 26 actions and five scores, filled in from the study's data and by you, with the threats to validity
- **Tables for the paper**: Everything a mapping study reports, from the search strings to the included and the excluded borderline papers, as LaTeX, Markdown or CSV, with citations that match the BibTeX export
- **Replication package**: One ZIP file to publish beside the paper, with every paper, decision, vote, category, run and prompt, and a README that explains each file and column. Without abstracts and PDFs, and without the names of people unless you want them
- **Exports**: Figures as SVG or PNG, the full dataset as Excel, BibTeX and RIS, and every vote as CSV

### 🔌 Chrome Extension
- Says whether the paper you have open is in the study, and attaches its missing PDF with one click, with your own access to the library
- Knows the paper of a PDF that is open in the browser
- Adds papers and web pages (grey literature) with their title, authors, abstract, DOI and venue
- Reads ACM, IEEE, arXiv, Springer, ScienceDirect, Scopus and every library with the tags of Google Scholar, also through a library's proxy, and a page only when you click it

---

## Architecture

```
aasms/
├── .github/workflows/     # Tests on every push (GitHub Actions)
├── docs/                  # Methodology and workflow notes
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
├── scripts/up.sh          # Builds and starts the whole app in containers
├── .env.example           # Settings for docker-compose.yml (passwords, team server)
└── docker-compose.yml     # The database; profile "app" the whole app; "server" the gate
```

### Technology Stack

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

---

## Prerequisites

- **Docker** with Docker Compose 2.24 or later, and git
- On **Windows**: a WSL 2 terminal, for example Ubuntu, for all commands below, including `git clone`; `scripts/up.sh` does not run in PowerShell or Command Prompt. In Docker Desktop, turn on the integration for that WSL distribution (Settings > Resources > WSL Integration)
- **API Keys**: Anthropic Claude, OpenAI, and/or Google Gemini API keys. With two or more, screening uses multi-LLM voting
- Only to develop without containers: **Node.js** 20.9 or later (Next.js 16 needs it) and npm, **Python** 3.11+, and **uv** ([install uv](https://github.com/astral-sh/uv))

---

## Quick Start with Docker

The whole app runs in containers: the database, the file store, the python service and the frontend. Nothing else needs installing.

```bash
git clone https://github.com/habtom/aasms.git && cd aasms

# Your API keys, as described under "Python Service .env" below
cat > python-service/.env << 'EOF'
ANTHROPIC_API_KEY="..."
OPENAI_API_KEY="..."
GOOGLE_API_KEY="..."
EOF

./scripts/up.sh
```

The first build takes a few minutes. Then open **http://localhost:3000** and the **Setup check** in its header, which shows whether every part works and is set up as a study needs it; "Test the models" there calls each model once. Every port is open on your computer only, not to the network.

- `./scripts/up.sh` again after `git pull` rebuilds and restarts the app. It copies the database to `backups/` first. On start, a short-lived `migrate` container brings the database to the schema of the new version (the migrations in `frontend/prisma/migrations`), so the data stays. If that step fails, the script shows its message. Containers of services the new version no longer has, such as MinIO, are removed.
- `./scripts/up.sh down` stops everything; the data stays in Docker volumes.
- `./scripts/up.sh logs` writes what every part said last to `aasms-logs.txt`, to send with a question.
- The script builds the current commit into both images, so the sidebar and every screening run show it, and it notes uncommitted changes. Started with plain `docker compose --profile app up -d --build`, the app runs the same but shows the version as unknown.
- Optional settings for the containers go in a file `.env` next to `docker-compose.yml`, such as `POSTGRES_PASSWORD`. Set it before the first start; the database keeps the password it was created with.
- PDFs and other files are kept in the Docker volume `files_data`, the database in `postgres_data`.

### When Something Goes Wrong

| What you see | What to do |
|--------------|------------|
| "Something on this page could not be loaded", or "This page may be out of date" | The notice names the reason and stays until everything is there. "Try again" asks once more. An empty list without the notice means that there is nothing yet |
| "The app does not answer" | `./scripts/up.sh` starts it again. On a team server, reload the page: you may have to sign in again |
| "OpenAI does not offer ... to your account, or no longer" before a run | The provider has switched the model off, or your key may not use it. Choose another one, see [Models for a study](#models-for-a-study) |
| "... answers no more", "... does not accept the key", and a screening or classification that stopped | A provider did not answer, for example because the account has no credit left. The page says what to do; **Setup check** > "Test the models" shows whether it worked. Then go on: "Screen them now" on the Sources page takes the papers that are left, and so does another start of the full-text screening or the classification. What was done is stored |
| A screening that stopped without a reason | The computer slept or a service was restarted. "Screen them now" on the Sources page goes on |
| Papers in Needs review because of failed votes | The Screening page says under each run which model failed and what it said, mostly that it [declined to answer](#models-for-a-study). Decide these papers yourself, or choose another model |
| "This page stopped on an error" | "Try again"; if it stays, report the text shown there, with the file that `./scripts/up.sh logs` writes: what every part of the app said last, without the API keys |
| An update or a mistake spoiled the data | `./scripts/restore.sh` with the copy made before the update, see [Backups](#backups) |

---

## Running on a Team Server (ORCID Sign-in)

For a team that works on the same studies from different places. The server runs the same containers, with two more in front: [Caddy](https://caddyserver.com) for HTTPS and [oauth2-proxy](https://oauth2-proxy.github.io/oauth2-proxy/), which lets in only the ORCID iDs you list. Nobody else reaches the app, its API, the python service or the database. On the server, every status change, every verdict of the exclusion check and every screening run records the ORCID iD of the person, shown by name in the app and in the exports.

1. **A machine.** A Linux virtual machine (for example Ubuntu 24.04, 2 CPUs, 8 GB memory, 40 GB disk) with a public IP address, ports 22, 80 and 443 open, and a DNS name pointing to it. Install Docker Engine with the Compose plugin and git.
2. **An ORCID client.** Sign in at orcid.org, open Developer tools and register a public API client: a name such as "AASMS (team)", the website, and the redirect URI `https://<your DNS name>/oauth2/callback`. Note the client ID and secret.
3. **The settings.** On the server:

   ```bash
   git clone https://github.com/habtom/aasms.git && cd aasms
   cp .env.example .env                    # then fill it in: DNS name, ORCID client, cookie secret, names
   cp deploy/allowed-orcids.example.txt deploy/allowed-orcids.txt   # the team's ORCID iDs
   # API keys, as for any installation
   nano python-service/.env
   ```

4. **Start it:** `./scripts/up.sh server`. Caddy gets the certificate within a minute; then open `https://<your DNS name>` and sign in with ORCID.
5. **Updates:** `git pull && ./scripts/up.sh server`. The migrations run by themselves.
6. **Backups:** `./scripts/backup.sh files`, from cron once a day, and copy the folder `backups/` to another machine (see [Backups](#backups)).

To let someone in or out, edit `deploy/allowed-orcids.txt` and run `docker compose restart oauth2-proxy`.

---

## Backups

A study is months of work, and it lives in one database. Two scripts keep it safe:

```bash
./scripts/backup.sh          # the database, to backups/aasms-<date>.dump
./scripts/backup.sh files    # the stored PDFs and web pages as well
./scripts/restore.sh backups/aasms-<date>.dump [backups/aasms-<date>.files.tar]
```

- `./scripts/up.sh` makes a copy of the database by itself before it updates an app that holds studies, and stops when the copy fails. It keeps the last ten of these; copies you make are never deleted.
- A restore replaces everything in the app by what it was at the time of the copy. It asks first, and copies the present state before it changes anything. Then `./scripts/up.sh` brings an older copy up to date.
- Before a step you cannot repeat, such as the screening of a whole population, make a copy. For the replication package or another installation, export the study instead.

---

## Moving a Study (Export and Import)

"Export the whole study" at the bottom of a study's page downloads one ZIP file with everything in it: parameters, papers, the screening's votes and runs, people's decisions, the exclusion check, the reference decisions, classifications and analyses (every row of the study in each table, read as one snapshot), and, unless you untick it, the PDFs and other stored files. "Import Study" on the list of studies imports such a file, in this or another installation.

- An import keeps every id, so the study can be in an installation only once, and its exported CSV files and run ids still match. "Import as a copy" gives every record a new id instead (also where ids appear in file paths and settings) and adds "(copy)" to the title.
- The file names the last database migration of the installation that made it; an installation that lacks it refuses the file until it is updated. An older export imports into a newer installation.
- Export when no screening is running, so that every run in the file is complete; the import says so otherwise.
- To move a study from your computer to the team server: export it here, import it there, check it, and delete it here, so that nobody goes on working in two places.

---

## Getting Started (development without containers)

### 1. Start the Database

```bash
docker compose up -d
```

This starts:
- **PostgreSQL** on `localhost:5432` (user: `sms_user`, password: `sms_password`, db: `sms_db`)

### 2. Setup Frontend

```bash
cd frontend
npm install

# Create .env file with the following content:
cat > .env << 'EOF'
DATABASE_URL="postgresql://sms_user:sms_password@localhost:5432/sms_db"
PYTHON_SERVICE_URL="http://localhost:8000"
EOF

# Create the database tables from the migrations
npx prisma generate
npm run db:deploy

# Start development server
npm run dev
```

Frontend runs on **http://localhost:3000**

### 3. Setup Python Service

```bash
cd python-service
uv sync

# Create .env file with the following content:
cat > .env << 'EOF'
DATABASE_URL="postgresql://sms_user:sms_password@localhost:5432/sms_db"
ANTHROPIC_API_KEY="your-anthropic-key-here"
OPENAI_API_KEY="your-openai-key-here"
GOOGLE_API_KEY="your-google-key-here"
# Model for one-model tasks such as the classification. With two or more keys,
# screening always votes with all configured providers.
LLM_PROVIDER="claude"
# To find free PDFs: your email address for Unpaywall
OA_CONTACT_EMAIL="you@example.org"
# For free PDFs and for snowballing; free, from https://openalex.org/settings/api
OPENALEX_API_KEY=""
# Optional: Elsevier's articles, from https://dev.elsevier.com
ELSEVIER_API_KEY=""
ELSEVIER_INST_TOKEN="" # From your library, for the articles that are not free
EOF

# Start the service
uv run uvicorn src.main:app --reload --port 8000
```

Python service runs on **http://localhost:8000**

### 4. Install Chrome Extension (Optional)

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable **Developer mode** (toggle in top-right corner)
3. Click **Load unpacked**
4. Select the `chrome-extension` directory

### Updating an Existing Installation

With containers: `git pull`, then `./scripts/up.sh`. If you use the Chrome extension, also click its refresh arrow on `chrome://extensions/`.

**An installation from before December 2026** has a database made with `prisma db push`, without migration history, which the migrations cannot update. The start stops at the database step with Prisma's error P3005 ("The database schema is not empty"), and the script shows the way out: start with a new database. That deletes everything in the old one, so keep a copy first if anything in it matters:

```bash
docker compose exec -T postgres pg_dump -U sms_user sms_db > ~/aasms-old-database.sql   # the copy
docker compose --profile app down --volumes --remove-orphans   # deletes the old database
./scripts/up.sh
```

Without containers, `cd frontend && npx prisma migrate reset` does the same. Files the old installation kept in MinIO are not carried over; they stay in the Docker volume `<folder>_minio_data` (for example `aasms_minio_data`) until you remove it with `docker volume rm`.

Without containers, bring the database and both services up to date after pulling:

```bash
git pull
docker compose up -d
cd frontend
npm install
npm run db:deploy      # applies the new migrations
cd ../python-service
uv sync
```

Then restart `npm run dev` and the python service.

---

## Environment Variables

### Frontend `.env`

| Variable | Description | Default |
|----------|-------------|---------|
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://sms_user:sms_password@localhost:5432/sms_db` |
| `FILE_STORE` | Where uploaded and fetched files go: `folder`, or `s3` for an S3-compatible store such as MinIO | `folder` |
| `FILE_STORE_DIR` | The folder, with `FILE_STORE=folder` | `./data/files` |
| `MINIO_ENDPOINT`, `MINIO_PORT`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, `MINIO_USE_SSL` | The store, with `FILE_STORE=s3` (bucket `sms-documents`) | `localhost`, `9000`, `minioadmin`, `minioadmin`, `false` |
| `PYTHON_SERVICE_URL` | Python AI service URL | `http://localhost:8000` |
| `APP_COMMIT`, `APP_COMMIT_DATE` | Only where the code runs without its git folder, as in an image: the commit and its date, shown in the app and stored with every screening run. Otherwise git supplies them | - |

### Docker Compose `.env`

Next to `docker-compose.yml`; `.env.example` lists them.

| Variable | Description | Default |
|----------|-------------|---------|
| `POSTGRES_PASSWORD` | The database password. Set it before the first start: the database keeps it | `sms_password` |
| `AASMS_HOSTNAME` | Team server only: its public DNS name, for the HTTPS certificate | - |
| `ORCID_CLIENT_ID`, `ORCID_CLIENT_SECRET` | Team server only: the ORCID public API client, registered with the redirect URI `https://<AASMS_HOSTNAME>/oauth2/callback` | - |
| `GATE_COOKIE_SECRET` | Team server only: 32 random bytes, base64, that encrypt the sign-in cookie | - |
| `TEAM_MEMBERS` | Team server only: names for ORCID iDs, `0000-0002-1825-0097=Name,...`, shown in the app | - |
| `AASMS_HTTP_PORT`, `AASMS_HTTPS_PORT` | Team server only: the ports Caddy uses. Keep 80 and 443, which the certificate needs | `80`, `443` |

On a team server, `./scripts/up.sh server` also sets `TRUST_GATE_USER=true` for the frontend, which lets it take who is signed in from the gate. Without the gate it stays off, and decisions carry no name.

### Python Service `.env`

| Variable | Description | Default |
|----------|-------------|---------|
| `DATABASE_URL` | PostgreSQL connection string | - |
| `ANTHROPIC_API_KEY` | Anthropic API key for Claude | - |
| `OPENAI_API_KEY` | OpenAI API key for GPT models | - |
| `GOOGLE_API_KEY` | Google API key for Gemini models | - |
| `LLM_PROVIDER` | Provider for one-model tasks (classification, coding, RQ answers, and screening when only one key is set): `claude`, `openai`, `gemini`, or `auto` (the first with a key, in the order Claude, OpenAI, Gemini). With two or more keys, screening always votes with all configured providers | `auto` |
| `CLAUDE_MODEL` | Claude model for classification, coding and single-model full-text analysis | `claude-sonnet-5-5` |
| `CLAUDE_SMALL_MODEL` | Claude model for screening at import and for every inclusion vote | `claude-haiku-5-5` |
| `OPENAI_MODEL` | OpenAI model for classification, coding and single-model full-text analysis | `gpt-6.2-sol` |
| `OPENAI_SMALL_MODEL` | OpenAI model for screening at import and for every inclusion vote | `gpt-6.1-terra` |
| `GEMINI_MODEL` | Gemini model for classification, coding and single-model full-text analysis | `gemini-3.8-flash` |
| `GEMINI_SMALL_MODEL` | Gemini model for screening at import and for every inclusion vote | `gemini-3.8-flash` |
| `GEMINI_THINKING_LEVEL` | Thinking level of Gemini 3 and later models: `low`, `medium` or `high`, for some also `minimal`; empty leaves the model's default (`medium`). Older Gemini models get a thinking budget of 512 tokens instead | `low` |
| `SCREENING_BATCH_CRITERIA` | With multi-LLM voting, evaluate all criteria of a source in one call per provider instead of one call per criterion and provider (the document is sent once, not once per criterion). Off until its decisions have been compared with per-criterion screening | `false` |
| `OPENAI_REASONING_EFFORT` | Reasoning effort for OpenAI's models since GPT-5, e.g. `low` for cheaper, faster calls. Empty keeps each model's default; accepted values differ by model | - |
| `MODEL_PRICES` | Corrections and additions to the list prices (USD per million input and output tokens) the cost estimates and run costs use, as JSON: `{"gpt-6.1-terra": [1.0, 5.0], "my-model": {"input": 0.1, "output": 0.4}}`. A model id with a date suffix takes the price of the id without it | - |
| `OPENAI_RPM`, `OPENAI_TPM`, `ANTHROPIC_RPM`, `ANTHROPIC_TPM`, `GEMINI_RPM`, `GEMINI_TPM` | Rate limits the service keeps to, per minute: requests and tokens. A call to OpenAI or Google counts its prompt and the room for its answer (4,000 tokens), as OpenAI counts it; a call to Anthropic counts what the model writes, as Anthropic does. Unset: 90% of what OpenAI and Anthropic report for your account in their answers (with `RATE_LIMITS_AUTO`), else the defaults in `src/core/rate_limiter.py`. Only the speed depends on them: set too high, the provider refuses some calls, which are repeated after a pause | - |
| `RATE_LIMITS_AUTO` | Read the account's limits from OpenAI's and Anthropic's answers and keep to 90% of them. Google reports none, so Gemini keeps its setting or default | `true` |
| `SCREENING_CONCURRENCY` | Papers the import screening screens at the same time; each sends all its calls at once | `5` |
| `FULL_TEXT_CONCURRENCY` | Papers the full-text screening and the classification work on at the same time | `3` |
| `LLM_TIMEOUT_SECONDS` | Seconds one call to a model may take before it is given up and tried again | `180` |
| `OA_CONTACT_EMAIL` | Your email address, which Unpaywall wants to know. Without it, the search for free PDFs skips Unpaywall | - |
| `OPENALEX_API_KEY` | Free key from https://openalex.org/settings/api, for snowballing and for free PDFs, also from OpenAlex's own archive. Without one, OpenAlex answers only a few calls a day | - |
| `PDF_RETRIEVAL_TIMEOUT_SECONDS` | Timeout per call and download of the search for free PDFs | `30` |
| `PDF_RETRIEVAL_MAX_MB` | Largest PDF that will be downloaded | `50` |
| `SEMANTIC_SCHOLAR_API_KEY` | Optional key from https://www.semanticscholar.org/product/api. Without it, Semantic Scholar throttles batch lookups with HTTP 429 | - |
| `ELSEVIER_API_KEY` | Elsevier developer key (`SCOPUS_API_KEY` works too). Scopus title-to-DOI lookup and Elsevier PDFs; see [Getting the PDFs](#getting-the-pdfs) | - |
| `ELSEVIER_INST_TOKEN` | Institutional token from your library, for paywalled Elsevier articles | - |
| `APP_COMMIT`, `APP_COMMIT_DATE` | As for the frontend: only where the code runs without its git folder | - |
| `E2E_TEST_MODE` | For the automatic tests, and for trying the app out without API keys. Replaces every model with a fake one that answers "yes" to everything, so screening results become meaningless. Never set it in the `.env` of a real study | `false` |
| `E2E_TEST_ANSWERS` | With `E2E_TEST_MODE`: `varied` makes the three fake models give made-up answers that differ by paper, criterion and model, with quotes, unclear answers and a few failures | `yes` |

#### Models for a study

Every vote records the model it came from. Keep the same models for every screening run, from the calibration on: with other models, the agreement you measured no longer holds.

**The defaults** were chosen on 22 December 2026 for how long they stay. All six ids name one fixed version (Claude models since 4.6 and GPT-6 have no date in their id), and no provider had announced an end for any of them; Anthropic keeps Claude Haiku 5.5 at least until October 2027 and Claude Sonnet 5.5 until September 2027.

**When a provider switches a model off**, every vote of it would fail. OpenAI did so with `gpt-5-mini` on 11 December 2026 and Anthropic with `claude-sonnet-4-5` on 30 November, both defaults of earlier versions of this tool. Before every run the app therefore asks each provider whether it still offers the model, which costs nothing, and does not start with one that is gone; the Setup check shows the same. An update of the tool brings models that are still there, but not for a model that a line in `python-service/.env` names: delete the line to follow the tool's choice. Google routes the id of an older model to a newer one instead. A run records the version that each provider's answers named (`served` in its usage), and the Screening page warns when a model answered under another name than the one asked for.

**No temperature.** Models that think before they answer, as all six defaults do, refuse a request that sets a temperature, so none is sent, and a run records that. The same question can get another answer the next time; the stability check measures how often.

**When a model declines to answer.** The newer Claude models run safety checks, which can also stop harmless requests about AI research, for example. Such a vote counts as failed and says why, as in "the model declined to answer (frontier_llm)"; the other models then decide, or the paper goes to Needs review. If the pilot shows more than a few of them, set `CLAUDE_SMALL_MODEL` to `claude-sonnet-5` or `claude-haiku-4-5-20251001` and run the pilot again: Anthropic does not list these two among the models with such checks. (Claude Haiku 4.5 may be switched off with 60 days' notice.)

**When a provider does not answer at all.** Overload, a limit by the minute or a lost connection passes: the call is repeated for some minutes, with growing pauses that are never shorter than the provider asks for. What lasts is not repeated: no credit, a spending limit, a daily quota, a wrong key, a model that is gone. Either way no paper is judged without one of the models, which would change the method in the middle of a study. The paper stays as it was, and the run stops, at once when the trouble lasts and otherwise after five such papers in a row. The run keeps the reason, the pages show it with what to do, and the papers that are left can be screened or classified once it is solved.

**Accounts.** OpenAI and Anthropic want credit on the account, and Google wants a billing account linked to the key's project. Google's keys work without one, and "Test the models" is content with such a key, but it answers only a few calls a day, too few for a pilot.

---

## Project Structure Details

### Frontend (`/frontend`)

```
frontend/
├── app/
│   ├── api/studies/        # REST API routes (studies, sources, import, export)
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
│   ├── pdf_retrieval.py    # Finds free PDFs, and which paper a PDF is
│   ├── scraping.py         # Web scraping endpoints (not implemented yet)
│   └── system.py           # LLM check, version, screening set-up
├── core/
│   ├── config.py           # Settings, read from .env
│   ├── llm_provider.py     # LLM abstraction layer, provider and model choice
│   ├── fake_provider.py    # Fake model for tests (E2E_TEST_MODE)
│   ├── pace.py             # How often each service and site may be asked
│   ├── pricing.py          # List prices of the models, MODEL_PRICES
│   ├── prompts.py          # Prompt templates
│   ├── rate_limiter.py     # Rate limits per provider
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
    ├── paper_match.py                 # Which paper a PDF is, by the DOI or title on its first pages
    ├── pdf_retrieval_service.py       # Free PDFs, and the sites that no program may ask
    ├── made_up_sources.py             # The internet of the test mode
    ├── rq_answer_service.py           # Drafts of RQ answers, and the check of their numbers
    ├── screening_estimate.py          # Cost and time of a screening before it runs
    └── importers/                     # Database-specific importers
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

---

## Data Model

### Core Entities

- **Study**: A systematic mapping study with title, description, research questions
- **Source**: A research paper or document with metadata and PDF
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

### Kinds of Facets

| Kind | In the database | Description |
|------|-----------------|-------------|
| **One category** | `CLOSED` | Every paper belongs to one of the categories |
| **Several categories** | `CLOSED`, `multiple` | A paper may belong to more than one |
| **Concepts, coded later** | `OPEN`, and `OPEN_CODED` once it has categories | The papers' own words first, then the categories people make of them |
| **From the record** | `CLOSED`, `metadataField` | Year, type or name of the venue, taken from the record without a model |

---

## Workflow Overview

The first page of a study shows how far it is on this way, step by step, and leads to what comes next.

1. **Check the Set-up**: The Setup check (in the header) shows whether the database, the file store, the python service, the API keys and the models work; "Test the models" calls each model once
2. **Create Study**: Define research questions, title, and motivation
3. **Configure Parameters**: Set the inclusion and exclusion criteria
4. **Import Sources**: Bulk import from databases or add via Chrome extension. Bulk imports are screened on title and abstract while they run, once you have seen the cost and time estimate
5. **Review**: "Read papers" shows the papers the tool left open one by one, to include, exclude or mark as uncertain with one key. The "Exclusion check" tab on the Sources page draws 10% of the agreed exclusions for a person to read
6. **Measure the Screening** (optional): Let one or two people read a random set on their own under "Read papers" and compare them; on the Screening page, compare the tool with a person's decisions, change the wording and screen again, screen a sample twice (stability check), and check the search against papers known to be relevant. Then fix the set-up of the run that was measured ("Fix this set-up" in its row), so that later screenings say when they would screen otherwise
7. **Get the PDFs**: On the "Needs PDF" tab of the Sources page, "Get the PDFs" finds the free ones, takes those you have saved, and lists what is still missing
8. **Full-Text Screening**: "Screen the full texts" (Sources page, "Pending" tab) screens the papers that passed again, on their full text
9. **Snowball** (optional): On the Snowballing page, look up what the included papers cite and what cites them, leave out what does not belong, and screen the rest; repeat until a round brings nothing new
10. **Set up the Scheme and Classify**: On the Classification page, add the facets, try them on a few papers, classify the included papers and check the answers that wait for you
11. **Group the Concepts**: For a facet that collects concepts, group them into the categories of the map
12. **Classify a Sample Again**: A second person, or you some weeks later, for the agreement on each facet
13. **Analyze Results**: The Analysis page has the flow diagram, the systematic map, distributions, trends and gaps, and drafts of answers to the research questions
14. **Report**: Go through the method checklist, write about the threats to validity, and take the tables and figures into the paper; publish the replication package beside it

## How Screening Works

**Two passes.** Bulk Upload screens every new record on title and abstract once you confirm it ("Checking relevance...", five records at a time); see the cost and time estimate below. Once the screening has started, closing the browser tab does not stop it: the results are saved as long as both services keep running. If it stops before it has finished ([a provider answers no more](#models-for-a-study), the computer slept, a service was restarted) or fails on a paper, the Sources page says how many papers were never screened, with the reason, and offers "Screen them now". Papers that a running screening is still working on are never screened a second time. Later, "Screen the full texts" on the Sources page (tab "Pending", or Batch Actions) screens the papers that passed again, on their text: the stored PDF or web page, three papers at a time (`FULL_TEXT_CONCURRENCY`), in the server, so that the page may be closed. A paper whose text is missing waits for it, since asking the abstract the same questions again would add nothing; see [Getting the PDFs](#getting-the-pdfs). On its own page you can include it without its text, as your decision. A paper on which the models fail stays where it was, to be screened again.

**Decision rule.** Each criterion is judged on its own. With two or more API keys, every configured provider votes with its small model (see the model settings under [Environment Variables](#environment-variables)) and answers "yes", "no" or "unclear" (the text leaves it open); an answer that more than half of the valid votes give decides the criterion. A paper is kept when every inclusion criterion is met and no exclusion criterion is. A criterion without such a majority for yes or no, or with fewer than two valid votes, is undecided: if a decided criterion already rules the paper out, the paper is excluded; otherwise it goes to **Needs review** for a person to decide. With one API key that model decides alone; "unclear" or an answer that cannot be used leaves that criterion undecided, with the same consequence. (A provider that does not answer at all is another matter: the paper is then not judged.) A criterion may say itself how to answer when the text leaves it open; the models then follow it. The full-text screening follows the same rule, whether it runs for all papers or for one after its PDF was uploaded, and each is recorded as a screening run.

**Evidence.** Before it answers, each model copies the words of the paper its answer rests on (at most 40, from one place); after the answer it explains it in one or two sentences. The app looks the quote up in the text the model was given; case, punctuation and typographic variants do not matter, and a long quote may differ in a word or two. The paper page marks the quotes in the abstract with the criteria they stand for. A quote that is not there is flagged, and the vote summary counts such quotes; the vote still counts, so read these papers with care. The models see the title, venue, date and abstract (and the text, for the full-text screening), but not the authors.

**Status after the screenings:**

| Status | On the Sources page | Meaning |
|--------|---------------------|---------|
| `PENDING` | Kept | Passed title and abstract: goes on to the full-text screening |
| `INCLUDED` | Included | Passed on its full text, or included by a person: part of the study |
| `EXCLUDED` | Excluded | Excluded by either screening, or by a person |
| `NEEDS_REVIEW` | Needs review | No decision: at least one criterion stayed open (unclear, no majority, or failed votes) |
| `ANALYZING_INCLUSION` | Not screened yet | Its screening was put off, or a stopped screening left it behind. The Sources page offers to screen it |

**The tool's verdict and people's decisions.** The screening's verdict (`INCLUDE`, `EXCLUDE` or `REVIEW`) is stored in `screeningVerdict`, which people never change. The full-text screening's own verdict is stored apart as well (`fullTextVerdict`). A person decides under "Read papers" or with "Decide" on the paper's page: include, exclude (with a criterion or a note), keep for the full text, or leave open. Each decision is logged as a `PersonDecision` and settles the final decision; moving a paper back to Kept lifts an earlier exclusion. The paper page shows both, with the verdict in plain words under it (which criteria excluded the paper or stayed undecided, and how the models voted on them), and so does the votes CSV (`screening_verdict`, `person_decision`, `person_decided_at`, and on a team server `person_decided_by`, the person's ORCID iD).

**Record of each run.** Every screening, from an import, a resumed screening, a single paper or the full texts, is recorded when it starts: the commit of both services and whether either had uncommitted changes, the python service's set-up (one call per criterion or all criteria in one call, voting or one model, each model with its temperature and reasoning effort), a fingerprint of the screening prompts (a hash of the prompts rendered for a fixed made-up paper, which changes only when their wording or the form of the answers does), and the research questions and criteria exactly as sent to the models. It counts the outcomes as they come and is marked finished, or stopped when fewer papers came back than were sent, and keeps what stopped it or left papers unjudged (`problem`). The Screening page lists the runs, with the votes that failed by model and what the provider said, and downloads them as JSON; the votes CSV names each vote's run (`run_id`). The python service reports the same set-up at `GET /api/screening-config`.

**Cost and time before each run.** Before a screening starts (after an import, for papers left unscreened, and for the full texts), the app shows the criteria every paper will be asked about, as they are saved, with what it should cost and how long it should take, by model, and starts only when you confirm (a study without criteria is not screened); after an import, "Later" leaves the papers unscreened for the Sources page. The python service renders the prompts the papers would get with the set-up of now and counts their tokens (no model is called). The tokens a model writes per call come from earlier finished runs with the same stage, mode and models; without them, from rough figures per provider, which the dialog says, because reasoning models bill their hidden reasoning as output and its length varies. The time is the larger of the rate limits in `python-service/src/core/rate_limiter.py` (counted as each provider counts them) and the papers at the screening's pace (five at once for the import screening, three for the full text, or the pace measured in earlier runs); the dialog names the limit that sets the pace. For the full text, a PDF not read yet counts as the longest text the analysis reads (100,000 characters), so that estimate is an upper bound. Every run records the tokens each model reported, paper by paper (`usage`), and the estimate made when it started (`estimate`); the Screening page shows the cost at the list prices of the run's start next to what was expected, and the progress card shows the cost so far. Prices are the providers' list prices in US dollars, dated in `python-service/src/core/pricing.py`; correct or add one with `MODEL_PRICES`. The python service also answers `POST /api/screening-estimate`.

**Measuring the screening.** Under the runs, the Screening page compares the tool with one person's own decisions on the study's papers, made without the tool: read in the app ("Read papers"), or uploaded as a CSV with a DOI or Title column and a Decision column (include, uncertain or exclude; Reason and Note columns are optional). Against them the page shows recall (the share of the papers the person passed on that the tool passed on too), the share of the person's exclusions the tool passed on anyway, precision, agreement and Cohen's kappa, each with a 95% interval (Wilson for shares, large-sample standard error for kappa), and the full table. A paper sent to review, or that the person was uncertain about, counts as passed on, because a person reads it further. Every paper on which the two differ is listed, those the tool would have lost first; opened, it shows title and abstract with the quotes marked, each model's vote and the person's reason, and takes the cause of the difference (the wording of a criterion, an ambiguous paper, the tool or the person was wrong) with a note. "By model" shows what the same rule would have decided with the votes of each model alone, how often that model answered against the vote, and how many of its votes were unclear or failed: whether the majority is worth its price, and which model misleads it. "Per paper (CSV)" downloads the comparison, "Report for the protocol" the figures, the criteria and the noted differences as Markdown.

**The fixed set-up.** What a calibration measured holds for later screenings only as far as they screen the same way. On the Screening page, "Fix this set-up" in the row of a run fixes the set-up of that run for the study: every model with its settings (temperature, reasoning effort, thinking level), whether the models vote, one call per criterion or all criteria in one call, the fingerprint of the prompts, and the research questions and criteria word for word. From then on:

- *Before a run.* The dialog with the cost and time says "The same set-up as fixed", or lists what the screening would do otherwise (for example another model because of a line in `python-service/.env`, a setting, a criterion with another wording, new prompts after an update of the tool). Such a screening starts only once "Screen with this other set-up all the same" is ticked. The card above the list of runs says the same for a screening started now.
- *On record.* Every screening of titles and abstracts is marked in the list of runs: "Fixed set-up" (the run itself), "Same set-up as fixed" or "Differs from the fixed set-up", with what differs. Runs from before the fix are compared with it too: they led up to it.
- *The version that answered.* A provider can change what a model name stands for. Each run records the model versions the providers named in their answers; a run in which a version answered that the fixed run never had says so, whatever the set-up.

*In another study.* A calibration often runs in a study of its own, apart from the study whose papers are then screened. That study takes the set-up over: its Screening page lists what other studies of the installation have fixed, with "Take it for this study", also before its first screening. The criteria of the calibration come along, so the study's own criteria are compared with them word for word: a slip in a copied criterion shows as a difference before anything is screened. On another computer, import the study of the calibration there first; its export carries what it fixed.

Fixing the set-up of another run puts it in the place of the earlier one, and "Lift" ends the comparison; both ask first, and every fix stays on record with the day it ended. The report for the protocol, `runs.json` (with `fixedSetup` for each run) and `fixed-setups.csv` in the replication package say which set-up was fixed and how each run stood to it. Not compared: the code of the tool apart from its prompts, which may change between runs (each run records its commits), and the full-text screening and the classification, which have no fixed set-up.

**Screening again with another wording.** A pilot is there to improve the criteria. After a change under Parameters > Criteria, that tab and the Screening page say that the papers were screened with the earlier wording, and the Screening page offers "Screen again", which screens all or the chosen papers once more, after the usual cost estimate. The new verdicts replace the old ones on the papers, except where a person has decided; the votes of the earlier run are kept as superseded (Export > Export Votes (CSV) > "Every Run" on the Sources page includes them), and the result of every run on every paper stays. "By run" then shows recall, false alarms and kappa of each run against the same person, with the wording it was given and what changed, and "Show this run" opens the full comparison for it. No new study is needed for a new wording. When such a run stops early, the page says how many papers still have the verdict of an earlier wording and offers to screen them. A screening that stopped and was taken up again with the same models, prompts and criteria counts as one in the comparison, in the report and in the tables for the paper; the list of runs shows its parts.

**Reading papers in the app.** "Read papers" in the sidebar shows one paper at a time with title, venue, year and abstract and saves each decision at once: `I` include, `U` uncertain, `1`, `2`, ... excluded because it does not meet an inclusion criterion or meets an exclusion criterion, `0` another reason, `N` a note, arrow keys to go back and forth. It serves three purposes:

- *Papers the tool left open* (Needs review), with what each model said and the words it quoted. Included and uncertain papers go on to the full text (`PENDING`), excluded ones are out, and the criterion given as the reason counts in the PRISMA diagram.
- *Reviewers on their own*: "Set of all papers" or "Random sample" makes a set that everyone reads in the same random order. A reviewer sees neither the tool's verdict nor anyone else's decisions, and the papers' status does not change. The decisions can then measure the tool on the Screening page.
- *Discussing disagreements* of two reviewers: both decisions side by side with their reasons, and the decision they agree on is stored apart, as "Consensus".

**Two reviewers compared.** Below the sets, "Two reviewers compared" puts any two people who decided on the same papers into the table of Petersen, Vakkalanka and Kuzniarz (2015, Table 6): both include (A), one includes and one is uncertain (B), both uncertain (C), one includes and one excludes (D), one is uncertain and one excludes (E), both exclude (F), with Cohen's kappa on the three answers and on "goes on or excluded". Then choose the decision rule: *most inclusive* (A to E go on, only F is out) or *discuss disagreements* (A to C go on, D and E are discussed first, F is out). "Apply to the papers" sets the status by the rule and logs on each paper who said what. "Per paper (CSV)" downloads both decisions, the case and the outcome.

**Stability check.** Language models do not always answer the same way, so the Screening page can screen a sample of papers twice. "Draw a sample" takes a seeded random sample of the papers screened at title and abstract whose screening analysis is still stored (no full-text analysis replaced it): half from those the screening passed on (kept or left for review) and half from those it excluded, or more from one group when the other has too few. A copy of each paper's stored verdict, criteria and votes is kept with the check. "Screen the sample again" (after the usual cost and time estimate) screens them once more the way the import screening does, recorded as a screening run of its own ("Stability check"); the papers, their status, analysis and votes are not changed. The page shows the share of the papers passed on that were passed on again and of the excluded ones that were excluded again (95% intervals), the same verdict in the sample, agreement and Cohen's kappa on passed on or excluded weighted back to all screened papers (each half by its share), the full table of first against second verdict, and by criterion and by model how often a decision or a vote changed, with every paper whose verdict changed. When the models, the screening mode or the prompt wording differ from those of the runs that cast the first votes, it says so, since a change may then come from the set-up rather than chance. A check stopped halfway (a service restarted) can screen the papers left.

**Checking the search.** Below that, the Screening page takes a CSV of papers known to be relevant before the search (a quasi-gold standard: papers from earlier reviews, a seed set or experts), with a Title or DOI column, or both, and optionally Year and Note. Each is looked for among the study's papers: by DOI, then by title (accents, case and punctuation ignored), then by the start of the title when one title is the other with a subtitle (both at least 25 characters); a title that fits several papers counts as not found. The page shows the share the search found (with its 95% interval), what the title and abstract screening decided on the found papers (kept, to review, excluded) and where they stand now, and lists every known paper with the criteria that excluded it, if any. Papers not found point to gaps in the search string or the sources. A new upload replaces the list; "Per paper (CSV)" downloads the check.

**Checking the exclusions.** The "Exclusion check" tab on the Sources page lists every import. Once its screening has finished, "Draw 10%" picks a random 10% (rounded up) of the exclusions the models agreed on; exclusions with split votes are never drawn, because those are read in full ("Split votes only" on the Excluded tab). On the page of each drawn paper, a person reads title and abstract and clicks "Exclusion is right" or "Should have been kept", with an optional note; keeping a paper moves it back to Pending, for the full-text step. If a drawn paper should have been kept, the tab offers to add all the other agreed exclusions of that import to the check (the batch rule). Each draw is stored with its seed, fraction, population, sample size and date. The draw is reproducible: the papers are sorted by id and a Fisher-Yates shuffle with the seeded mulberry32 generator picks them. The votes CSV has the columns `audit_draw` (`SAMPLE` or `FULL`), `audit_decision` (`EXCLUDE`: the exclusion was right, `INCLUDE`: it should have been kept), `audit_decided_at`, `audit_decided_by` (team server) and `audit_note`.

**What is kept.** Each paper's analysis holds the verdict, the reasoning per criterion and a vote summary. Every single vote is stored as an `AnalysisVote` with its stage, so a full-text screening does not erase the votes of the import screening. The paper page shows each vote with its model, "Split votes only" on the Sources page lists the papers where the valid votes disagreed, and Export > Export Votes (CSV) downloads every vote, one row per vote, with its answer (`yes`, `no`, `unclear` or `failed`), its quote and whether the quote was found. When a paper is screened again, its earlier votes are marked as superseded, not deleted, and each run's result on each paper is stored apart.

**The replies as they came.** What is stored of a vote was read from a reply of a model. The reply itself is kept beside it, exactly as the model wrote it, also one that was cut off or was no answer: so a reader sees what a model wrote and not only what the tool made of it, and the votes can be read again without asking the models again. On the paper page, "The reply as it came" under a vote shows it; the votes file has it in the column `reply`, with the model version that the provider named in its answer in `answered_by`, and the replication package has both in `votes.csv`. When a reply could not be used and the model was asked once more, the reply that is kept is the one the vote was read from. With all criteria in one call (`SCREENING_BATCH_CRITERIA`), every vote of a model on a paper carries its one reply. Replies are kept from the version of 23 December 2026 on, for the screening of titles and abstracts and of full texts by two or more models; votes from before have none. Not kept: the replies of one model that screens alone (it casts no votes), of the second screening of a stability check, and of the classification.

---

## Getting the PDFs

The full-text screening and the classification read the papers' PDFs. "Get the PDFs" on the Sources page (tab "Needs PDF", or Batch Actions) shows how many of the papers that passed title and abstract have theirs, and brings in the others in three ways:

**1. The free ones, by themselves.** "Look for free copies" asks about each paper, until one has it: arXiv, Elsevier's interface (with a key), Unpaywall, OpenAlex, OpenAlex's own archive of open papers (with the free key), Semantic Scholar, and arXiv once more by the title. A PDF is stored only when the title or the DOI of the paper is on its first pages; only a scan, which has no text to compare, is taken as the service names it. The search runs in the server, so the page may be closed, and an import starts it for the papers that passed, unless you untick "Fetch PDFs automatically". A paper that nobody had is asked about again only with "Look again"; one that a service gave no answer on, for example because its free calls for the day were used up, already with the next search.

**2. Those you have saved, all at once.** Drop the PDFs on the page, whatever their names. Each one is matched with its paper by the DOI or the title on its first pages, without a model, and you see the matches before anything is stored. What rests on a similar title or on the file's name is marked, to be looked at; for a PDF that matches none you can name the paper.

**3. What is still missing, as a list** by library, with a link to the page of each paper and a note where it is free to read; also as a table (CSV) and as RIS, for a reference manager with access. With the [Chrome extension](chrome-extension/README.md), one click on that page attaches the PDF.

**Libraries that let no program in.** The terms of ACM, IEEE, Elsevier and Wiley forbid downloads by programs, and ACM may stop them for the whole institution. The tool therefore never opens their sites, not even through a link that an index gives (`BY_HAND` in `python-service/src/services/pdf_retrieval_service.py`). Their papers stay on the list, for you to open one by one with your own access. ACM's have all been free to read since January 2026.

| Setting in `python-service/.env` | Where to get it | What it adds |
|----------------------------------|-----------------|--------------|
| `OA_CONTACT_EMAIL` | Your own email address | Unpaywall, which knows the free copies of papers with a DOI |
| `OPENALEX_API_KEY` | Free at https://openalex.org/settings/api | OpenAlex's own copies of open papers, about 100 a day for free, and more calls a day |
| `SEMANTIC_SCHOLAR_API_KEY` | Free at https://www.semanticscholar.org/product/api, after some days | Faster answers; its links are mostly those of the others |
| `ELSEVIER_API_KEY` | Free at https://dev.elsevier.com | The articles that Elsevier marks as open access, and the DOI of records without one from Scopus |
| `ELSEVIER_INST_TOKEN` | From your library | Elsevier's other articles, as far as your library has them |

The Setup check says which of the first two are missing. Restart the python service after a change (with containers: `./scripts/up.sh`). Earlier versions had the settings `IEEE_API_KEY`, `ACM_DL_COOKIE` and `ACM_DL_USER_AGENT`, which nothing reads any more: delete these lines from `.env`, above all the cookie, which is a login.

## How Snowballing Works

Wohlin (2014) describes snowballing as a search of its own or as a complement to a database search: it finds papers that use other words than the search string, because papers on a topic refer to each other. The Snowballing page follows his procedure.

**The start set** is made of included papers. Snowballing should go out only from papers that are in for good, after their full text was read; otherwise papers found through them have to go out with them later (the page lists such papers when it happens). For the start set the page shows how many venues, years and authors it covers, because papers of one group tend to cite each other.

**A round** looks up what each paper cites (backward), what cites it (forward), or both, in OpenAlex and Semantic Scholar, and puts their lists together; a preprint and its published version count as one paper. The look-up goes on in the server when the page is closed. Neither index is complete: where one did not answer, or no index has a paper's reference list, the page says so under "More", and that list is yours to go through. A year range given at the start leaves out everything else, as do retractions.

**Going through what was found.** Papers that are in the study already, included or not, are set apart, and so are those an earlier round left out. The others are listed with those first that were found through the most papers; opened, each shows its abstract and the sentences in which it is cited. Leave out by language, by kind of publication, or by title, each with its reason on record; when in doubt, leave a paper to the screening. "Take the papers into the screening" makes an import of them ("Snowballing, round 1"), which is screened like any other.

**The next round** goes out from the papers of this one that are included in the end, and starts only when this one has been gone through, so that it stays clear how each paper came into the study. When a round brings no new paper, the snowballing is complete; the page then lists the most active authors, whom Wohlin recommends to ask for missing papers. The table of rounds gives, for each, how many papers were found, new, left out, taken and included, and the efficiency (included for each new paper examined), also apart for references and citations. If later rounds do not bring fewer new papers, the page suggests another search with synonyms.

**The citation matrix** shows which included paper cites which, in the order of publication, with a dash where a paper appeared too late to be cited; it downloads as CSV and LaTeX. Papers that fall into several groups without references between them hint at further groups nobody has found.

OpenAlex needs a free key (`OPENALEX_API_KEY`); Semantic Scholar works without one (`SEMANTIC_SCHOLAR_API_KEY`), more slowly. "Test the citation indexes" on the setup check tries both.

---

## How Classification Works

**The scheme.** The Classification page holds the facets of the study: the questions every included paper is sorted by. A facet has a question and either categories with definitions (a paper takes one, or several), concepts that are coded later, or a field of the record (year, venue, type of venue). "Standard facets" adds the ones most mapping studies need: research type, contribution type, research method and topic. The models are given the question and the definitions exactly as you write them. The scheme may change while you classify, as it should (Petersen et al. 2008): change a definition, add, merge or remove categories at any time. A change that would take papers out of their place says so first, nothing is asked again by itself, and answers given under other words are marked, so that a run can renew just those. "How the scheme came about" lists every change with its date and downloads as CSV for the paper.

**A run.** Choose the papers (the included ones, or also those kept on title and abstract, to try the scheme out), what to ask (what has no answer yet, also what was asked in other words, or everything), how deep to read, and whether one model answers or every configured model votes; the page shows how many papers that takes, what it should cost and how long it should take. All facets of a paper are asked in one call. The run goes on in the server when the page is closed, can be stopped, stops by itself when [a provider answers no more](#models-for-a-study), and is on record like a screening run, with the scheme as it was sent.

**How deep.** "As deep as needed" starts with title and abstract and reads on only for the facets that stay open: first introduction and conclusion, then the full text. Petersen et al. (2008) propose to read this way; most papers need no more than the abstract. Each answer says what it was read from. The other choices read title and abstract only, or every text in full.

**An answer** is one or more categories, "no category fits" (the model then names the missing one), "not applicable", or "unclear"; with the words of the paper it rests on, which the app looks up as it does for the screening, and the reasoning. With several models, each category needs more than half of them. An answer waits for a person when it is unclear, no category fits, the quote is not in the text or missing, the model was unsure, the models differ, or a facet that every paper should have is said not to apply. "Check the answers" goes through these papers one by one, with the quoted words marked in the text: confirm an answer, change it, or say that the paper leaves it open. What a person set or confirmed stays, whatever later runs say; what the tool had said is kept next to it.

**Research type.** Reviewers often disagree on the research types of Wieringa et al. because the definitions overlap. The standard facet therefore asks six yes or no questions (used in practice, novel solution, empirical evaluation, conceptual framework, opinion, authors' experience) and takes the type from the decision table of Petersen, Vakkalanka and Kuzniarz (2015, Table 7). A person who answers by hand gets the same six questions, or picks the type directly.

**Keywording and open coding.** A facet with concepts collects what the papers call things, up to eight concepts each, in their own words and with a quote. "Group them into categories" opens the coding: concepts on the left with the number of papers and their quotes, categories on the right. Mark concepts and make a category of them, put them into one, or set them aside with a reason; give every category a definition; merge and split. Different spellings of a concept count as one. "Suggest places" asks a model for categories and places; nothing counts until a person accepts it. The papers follow the concepts at once. Every step can be undone and is listed under "History", and a curve shows whether the last papers still brought new concepts, which tells when the scheme has settled.

**A second classification.** "Classify a sample a second time" draws a random sample of the included papers. Another person, or you again some weeks later, places them on the facets without seeing any answer. The page then compares any two: the share of equal answers and Cohen's kappa for each facet (pooled over the categories where a paper may have several), with every paper on which they differ. Petersen et al. (2015) count this among the ways to make the extraction reliable.

---

## How the Analysis Works

**What is counted.** Every table and figure counts the papers included in the study, each once per category. A paper can have several categories on a facet that allows it, so the numbers may add up to more than the papers. Under each figure stands its n, the papers with a value there, next to all that are included. Concepts that are not grouped into categories yet can be counted, but not crossed.

**The flow diagram** follows PRISMA 2020. Every paper stands at exactly one step, so the numbers add up from top to bottom. The left column holds the database imports, named as in the search protocol; the right one, when there is one, snowballing and papers added by hand. Papers excluded on title and abstract and on the full text are counted apart, by the tool and by people. When a person decides on a paper, the dialog asks what they read for it; for older decisions it is worked out from how far the paper had come. Each excluded paper counts once, under the first criterion that ruled it out in the order I1, I2, ..., E1, E2, ..., or under the one a person named. What is not decided yet stands in orange and disappears as the study goes on.

**The systematic map** is the bubble plot of Petersen et al. (2008, Figure 3). It starts with the topic in rows, the contribution type to the left and the research type to the right, when the scheme has them. The area of a bubble grows with its papers, not its diameter, and its percentage is of the papers on its side of the map.

**Gaps.** Categories and pairs of categories with few papers or none. An empty cell can be research that is missing, a search that missed something, or a category that does not suit the field; the page cannot tell which. "Other" and "Not stated" are left out.

**Drafts of answers.** For each research question the app counts the facets linked to it, crosses them, and gives the tables to a model with up to two quotes per category. The model puts them into words. Then every number of the draft is looked up: one that is in none of the tables is marked, and so is a paper cited without a quote. Papers are cited as P1, P2 and so on, the numbers of the appendix table, also after papers came in or went. When a question or a number behind the drafts has changed, the page says so. A draft is a start, not a result: a map counts research, it does not weigh evidence.

**The method checklist** has the 26 actions and the five rubrics of Petersen et al. (2015, Tables 8 to 13). The app ticks what it finds in the study's data and says what it found: known papers found by the search, rounds of snowballing, agreement between reviewers, decision rules, a second classification. You tick what happened elsewhere, such as talking to an expert, and can take a tick off. The share of the actions stands next to that of the 52 studies they looked at (median 33%, a quarter above 40%). For the threats to validity, the page lists the study's figures above each field.

**Tables for the paper.** "For the Paper" on the Analysis page lists the tables a mapping study reports: the questions, searches, criteria, known papers, snowballing, flow, reasons, agreement, the calibration of the screening (recall, exclusions passed on and kappa against a person, for the vote of all models and for each alone), scheme (the codebook: every category with its definition and, as an example, the words of an included paper that is in it), model runs and checklist; years, venues and every facet; and the appendix with the included papers, their classification, and the excluded papers that a person or the tool had let pass at first. The LaTeX needs `booktabs`, `tabularx` and `xltabular`; its citations have the keys of the BibTeX export of all papers. Of papers that would share a key, the first in the study keeps it and the others get a letter (`he2024`, `he2024b`), so a key that you cite stays the same when papers are added.

**The replication package.** "Save the package" at the bottom of that tab makes one ZIP file to publish beside the paper, for example on [Zenodo](https://zenodo.org), which gives it a DOI to cite:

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

A paper has the same key in every file. PDFs, their texts and the abstracts are left out, because they belong to the publishers; the "whole study" export (see [Moving a Study](#moving-a-study-export-and-import)) has them and is therefore not for publishing. People are called Reviewer 1, Reviewer 2 and so on, also in the notes, unless you tick "Name the people". Read the notes before you publish them.

## Documentation

- [Methodology Reference](docs/methodology.md): SMS/MLR process summary (Petersen et al. 2008 and 2015, Wohlin 2014, Garousi et al. 2019)
- [Platform Workflows & Gap Analysis](docs/workflows.md): maps methodology phases to platform features

## Current Limitations / Work in Progress

- [ ] Web scraping endpoint (stub exists, not implemented)
- [ ] Grey literature quality assessment
- [ ] Accounts and roles inside the app. A team server lets in the ORCID iDs on its list, and each of them can do everything; reviewers of a set give their name themselves, and only the reading page hides what others decided
- [ ] Full-text search across sources
- [ ] Firefox extension support

Known issues:

- [ ] Papers screened before the screening verdict was stored (December 2026) have none, so the exclusion check does not draw them
- [ ] The Chrome extension cannot sign in, so it sends papers only to an installation on the same computer, not to a team server

---

## Development

### Running Tests

```bash
# Frontend: unit tests (Vitest), type check and lint. Tests named *.db.test.ts run only when
# TEST_DATABASE_URL points to a migrated test database (they write to it and clean up).
cd frontend && npm test && npx tsc --noEmit && npm run lint

# Python service. Needs DATABASE_URL (from .env) but does not connect to it; three
# export tests run only when TEST_DATABASE_URL points to a test database.
cd python-service && uv run pytest && uv run ruff check src tests

# Browser tests (Playwright). Needs `docker compose up -d`. Resets and uses its own
# database sms_db_test, builds the app and starts both services with fake models.
cd frontend && npx playwright install chromium && npm run test:e2e

# The same against an app that runs already with fake models (E2E_TEST_MODE=true),
# for example in its containers. The tests leave their studies behind there. The test of the Chrome extension runs only here,
# since the extension knows the app at port 3000 only.
cd frontend && E2E_BASE_URL=http://localhost:3000 npm run test:e2e
```

GitHub Actions runs on every push and pull request (`.github/workflows/tests.yml`): the Python tests, the type check and the frontend unit tests, and both linters; the migrations, applied to an empty database and compared with the schema, and the tests that need a database run against it; and the whole app built and started in its containers, checked end to end and clicked through in a browser (among others a calibration from the criteria to two reviewers compared), with the sign-in gate in front turning away anyone not signed in.

### Changing the Database Schema

The database is built and updated only from the migrations in `frontend/prisma/migrations`: one starting migration from December 2026 and one per change after it. To change the schema, edit `frontend/prisma/schema.prisma`, then create the migration against your development database and commit both:

```bash
cd frontend && npm run db:migrate -- --name what_changed
```

Installations apply new migrations with `npm run db:deploy`, or by themselves when they run in containers. The CI checks that the migrations apply to an empty database and that they match the schema, so a schema change without its migration fails the build.

A database created before December 2026 with `db push` holds no migration history and cannot be updated: see [Updating an Existing Installation](#updating-an-existing-installation).

### Resetting the Database

```bash
docker compose down -v
docker compose up -d
cd frontend && npm run db:deploy
```

---

## License

License: PolyForm Noncommercial
https://polyformproject.org/licenses/noncommercial/1.0.0/
