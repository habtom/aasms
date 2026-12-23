# Configuration

Part of the [documentation](README.md) of the SMS Assistant. Every setting, with its default. There are three files, none of which is ever committed:

- `python-service/.env`: the API keys and the models. The only one a simple installation needs.
- `.env` next to `docker-compose.yml`: the database password, and what a team server needs.
- `frontend/.env`: only to develop without containers.

After a change, start the app again (with containers: `./scripts/up.sh`). The Setup check in the app shows what is set and what is missing, without showing a key.

## Frontend `.env`

| Variable | Description | Default |
|----------|-------------|---------|
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://sms_user:sms_password@localhost:5432/sms_db` |
| `FILE_STORE` | Where uploaded and fetched files go: `folder`, or `s3` for an S3-compatible store such as MinIO | `folder` |
| `FILE_STORE_DIR` | The folder, with `FILE_STORE=folder` | `./data/files` |
| `MINIO_ENDPOINT`, `MINIO_PORT`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, `MINIO_USE_SSL` | The store, with `FILE_STORE=s3` (bucket `sms-documents`) | `localhost`, `9000`, `minioadmin`, `minioadmin`, `false` |
| `PYTHON_SERVICE_URL` | Python AI service URL | `http://localhost:8000` |
| `APP_COMMIT`, `APP_COMMIT_DATE` | Only where the code runs without its git folder, as in an image: the commit and its date, shown in the app and stored with every screening run. Otherwise git supplies them | - |

## Docker Compose `.env`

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

## Python Service `.env`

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
| `OA_CONTACT_EMAIL` | Your email address, which Unpaywall wants to know. Without it, the search for free PDFs skips Unpaywall. Every request for a PDF or a web page names it, so that a site knows whom to write to | - |
| `OPENALEX_API_KEY` | Free key from https://openalex.org/settings/api, for snowballing and for free PDFs, also from OpenAlex's own archive. Without one, OpenAlex answers only a few calls a day | - |
| `PDF_RETRIEVAL_TIMEOUT_SECONDS` | Timeout per call and download of the search for free PDFs, and for reading a web page | `30` |
| `PDF_RETRIEVAL_MAX_MB` | Largest PDF that will be downloaded. A web page is read up to 5 MB | `50` |
| `SEMANTIC_SCHOLAR_API_KEY` | Optional key from https://www.semanticscholar.org/product/api. Without it, Semantic Scholar throttles batch lookups with HTTP 429 | - |
| `ELSEVIER_API_KEY` | Elsevier developer key (`SCOPUS_API_KEY` works too). Scopus title-to-DOI lookup and Elsevier PDFs; see [Getting the PDFs](pdfs.md) | - |
| `ELSEVIER_INST_TOKEN` | Institutional token from your library, for paywalled Elsevier articles | - |
| `APP_COMMIT`, `APP_COMMIT_DATE` | As for the frontend: only where the code runs without its git folder | - |
| `E2E_TEST_MODE` | For the automatic tests, and for trying the app out without API keys. Replaces every model with a fake one that answers "yes" to everything, so screening results become meaningless. Never set it in the `.env` of a real study | `false` |
| `E2E_TEST_ANSWERS` | With `E2E_TEST_MODE`: `varied` makes the three fake models give made-up answers that differ by paper, criterion and model, with quotes, unclear answers and a few failures | `yes` |

## Models for a study

Every vote records the model it came from. Keep the same models for every screening run, from the calibration on: with other models, the agreement you measured no longer holds.

**The defaults** were chosen on 22 December 2026 for how long they stay. All six ids name one fixed version (Claude models since 4.6 and GPT-6 have no date in their id), and no provider had announced an end for any of them; Anthropic keeps Claude Haiku 5.5 at least until October 2027 and Claude Sonnet 5.5 until September 2027.

**When a provider switches a model off**, every vote of it would fail. OpenAI did so with `gpt-5-mini` on 11 December 2026 and Anthropic with `claude-sonnet-4-5` on 30 November, both defaults of earlier versions of this tool. Before every run the app therefore asks each provider whether it still offers the model, which costs nothing, and does not start with one that is gone; the Setup check shows the same. An update of the tool brings models that are still there, but not for a model that a line in `python-service/.env` names: delete the line to follow the tool's choice. Google routes the id of an older model to a newer one instead. A run records the version that each provider's answers named (`served` in its usage), and the Screening page warns when a model answered under another name than the one asked for.

**No temperature.** Models that think before they answer, as all six defaults do, refuse a request that sets a temperature, so none is sent, and a run records that. The same question can get another answer the next time; the stability check measures how often.

**When a model declines to answer.** The newer Claude models run safety checks, which can also stop harmless requests about AI research, for example. Such a vote counts as failed and says why, as in "the model declined to answer (frontier_llm)"; the other models then decide, or the paper goes to Needs review. If the pilot shows more than a few of them, set `CLAUDE_SMALL_MODEL` to `claude-sonnet-5` or `claude-haiku-4-5-20251001` and run the pilot again: Anthropic does not list these two among the models with such checks. (Claude Haiku 4.5 may be switched off with 60 days' notice.)

**When a provider does not answer at all.** Overload, a limit by the minute or a lost connection passes: the call is repeated for some minutes, with growing pauses that are never shorter than the provider asks for. What lasts is not repeated: no credit, a spending limit, a daily quota, a wrong key, a model that is gone. Either way no paper is judged without one of the models, which would change the method in the middle of a study. The paper stays as it was, and the run stops, at once when the trouble lasts and otherwise after five such papers in a row. The run keeps the reason, the pages show it with what to do, and the papers that are left can be screened or classified once it is solved.

**Accounts.** OpenAI and Anthropic want credit on the account, and Google wants a billing account linked to the key's project. Google's keys work without one, and "Test the models" is content with such a key, but it answers only a few calls a day, too few for a pilot.
