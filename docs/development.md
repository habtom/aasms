# Development

Part of the [documentation](README.md) of the SMS Assistant. For developers: running the parts without containers, the tests, and changes of the database schema. The conventions of the code (state, requests, forms, names, what belongs where) are in [CLAUDE.md](../CLAUDE.md); [Architecture](architecture.md) says how the parts fit together, and [Extending the Tool](extending.md) where to add things.

## Getting Started (development without containers)

You need Docker for the database, **Node.js** 20.9 or later with npm, **Python** 3.11 or later and **uv** (see [Prerequisites](installation.md#prerequisites)). To only use the tool, start it in containers instead: [Quick Start with Docker](installation.md#quick-start-with-docker).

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

After a `git pull`, see [Updating an Existing Installation](installation.md#updating-an-existing-installation). Every setting of the two `.env` files is in [Configuration](configuration.md).

## Running Tests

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

## Changing the Database Schema

The database is built and updated only from the migrations in `frontend/prisma/migrations`: one starting migration from December 2026 and one per change after it. To change the schema, edit `frontend/prisma/schema.prisma`, then create the migration against your development database and commit both:

```bash
cd frontend && npm run db:migrate -- --name what_changed
```

Installations apply new migrations with `npm run db:deploy`, or by themselves when they run in containers. The CI checks that the migrations apply to an empty database and that they match the schema, so a schema change without its migration fails the build.

Two columns are worked out by the database itself and written by hand in their migration: the words that the search in the texts reads (see [The Columns the Database Works Out](architecture.md#the-columns-the-database-works-out)). `db:migrate` leaves them alone as long as their fields in `schema.prisma` keep `@default(dbgenerated())`. For a new column of this kind Prisma writes a plain column into the migration: replace that line by hand with the `GENERATED ALWAYS AS (…) STORED` form before you commit, and the check of the CI still passes.

A database created before December 2026 with `db push` holds no migration history and cannot be updated: see [Updating an Existing Installation](installation.md#updating-an-existing-installation). `db push` also makes those two columns plain ones, so a database made with it finds nothing in the texts.

## Resetting the Database

```bash
docker compose down -v
docker compose up -d
cd frontend && npm run db:deploy
```

## Changing the Documentation

The [README](../README.md) in the root is the short guide for researchers. Everything else is in `docs/`, one page per topic, listed in [docs/README.md](README.md): when the tool changes, change the page of that topic, and the README only when a step of a study changes. A new page gets a line in both lists.

```bash
python3 scripts/check-docs.py     # every link between the documents, and every heading a link names
```

GitHub Actions runs the same check on every push.
