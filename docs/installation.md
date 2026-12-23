# Installing and Running

Part of the [documentation](README.md) of the SMS Assistant. For whoever starts the tool, on a computer of their own or on a server for a team: starting and updating it, what to do when something goes wrong, the team server, backups, and moving a study. The settings are in [Configuration](configuration.md).

## Prerequisites

- **Docker** with Docker Compose 2.24 or later, and git
- On **Windows**: a WSL 2 terminal, for example Ubuntu, for all commands below, including `git clone`; `scripts/up.sh` does not run in PowerShell or Command Prompt. In Docker Desktop, turn on the integration for that WSL distribution (Settings > Resources > WSL Integration)
- **API Keys**: Anthropic Claude, OpenAI, and/or Google Gemini API keys. With two or more, screening uses multi-LLM voting
- Only to develop without containers: **Node.js** 20.9 or later (Next.js 16 needs it) and npm, **Python** 3.11+, and **uv** ([install uv](https://github.com/astral-sh/uv))

## Quick Start with Docker

The whole app runs in containers: the database, the file store, the python service and the frontend. Nothing else needs installing.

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

- `./scripts/up.sh` again after `git pull` rebuilds and restarts the app. It copies the database to `backups/` first. On start, a short-lived `migrate` container brings the database to the schema of the new version (the migrations in `frontend/prisma/migrations`), so the data stays. If that step fails, the script shows its message. Containers of services the new version no longer has, such as MinIO, are removed.
- `./scripts/up.sh down` stops everything; the data stays in Docker volumes.
- `./scripts/up.sh logs` writes what every part said last to `aasms-logs.txt`, to send with a question.
- The script builds the current commit into both images, so the sidebar and every screening run show it, and it notes uncommitted changes. Started with plain `docker compose --profile app up -d --build`, the app runs the same but shows the version as unknown.
- Optional settings for the containers go in a file `.env` next to `docker-compose.yml`, such as `POSTGRES_PASSWORD`. Set it before the first start; the database keeps the password it was created with.
- PDFs and other files are kept in the Docker volume `files_data`, the database in `postgres_data`.

## Updating an Existing Installation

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

## When Something Goes Wrong

| What you see | What to do |
|--------------|------------|
| "Something on this page could not be loaded", or "This page may be out of date" | The notice names the reason and stays until everything is there. "Try again" asks once more. An empty list without the notice means that there is nothing yet |
| "The app does not answer" | `./scripts/up.sh` starts it again. On a team server, reload the page: you may have to sign in again |
| "OpenAI does not offer ... to your account, or no longer" before a run | The provider has switched the model off, or your key may not use it. Choose another one, see [Models for a study](configuration.md#models-for-a-study) |
| "... answers no more", "... does not accept the key", and a screening or classification that stopped | A provider did not answer, for example because the account has no credit left. The page says what to do; **Setup check** > "Test the models" shows whether it worked. Then go on: "Screen them now" on the Sources page takes the papers that are left, and so does another start of the full-text screening or the classification. What was done is stored |
| A screening that stopped without a reason | The computer slept or a service was restarted. "Screen them now" on the Sources page goes on |
| Papers in Needs review because of failed votes | The Screening page says under each run which model failed and what it said, mostly that it [declined to answer](configuration.md#models-for-a-study). Decide these papers yourself, or choose another model |
| "This page stopped on an error" | "Try again"; if it stays, report the text shown there, with the file that `./scripts/up.sh logs` writes: what every part of the app said last, without the API keys |
| An update or a mistake spoiled the data | `./scripts/restore.sh` with the copy made before the update, see [Backups](#backups) |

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

## Moving a Study (Export and Import)

"Export the whole study" at the bottom of a study's page downloads one ZIP file with everything in it: parameters, papers, the screening's votes and runs, people's decisions, the exclusion check, the reference decisions, classifications and analyses (every row of the study in each table, read as one snapshot), and, unless you untick it, the PDFs and other stored files. "Import Study" on the list of studies imports such a file, in this or another installation.

- The texts that the [search in the texts](text-search.md) has read from the PDFs and pages are in the file too, so a study that was moved can be searched at once, also when it was exported without its PDFs. An export from before the search existed has none: its texts are read the first time the search is switched on.
- An import keeps every id, so the study can be in an installation only once, and its exported CSV files and run ids still match. "Import as a copy" gives every record a new id instead (also where ids appear in file paths and settings) and adds "(copy)" to the title.
- The file names the last database migration of the installation that made it; an installation that lacks it refuses the file until it is updated. An older export imports into a newer installation.
- Export when no screening is running, so that every run in the file is complete; the import says so otherwise.
- To move a study from your computer to the team server: export it here, import it there, check it, and delete it here, so that nobody goes on working in two places.

## The Chrome Extension (optional)

The extension attaches the PDF of the paper that is open in a library, with your own access, or adds a paper with its metadata. It is loaded from the folder `chrome-extension`, without a build step; its [README](../chrome-extension/README.md) says how to install and use it. It knows the app at `http://localhost:3000` only, so it works with an installation on the same computer, not with a team server.
