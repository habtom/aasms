# SMS AI Service

Python FastAPI service for AI-powered analysis of research sources in Systematic Mapping Studies.

## Setup

1. Install dependencies:
```bash
uv sync
```

2. Configure environment variables:
Create a `.env` file with your API keys (see example below).

3. Run the service:
```bash
uv run uvicorn src.main:app --reload --port 8000
```

The service will be available at `http://localhost:8000`

API documentation: `http://localhost:8000/docs`

## Dependencies

- FastAPI: Web framework
- SQLAlchemy: Database ORM
- Anthropic/OpenAI: LLM providers
- PyMuPDF & pdfplumber: PDF text extraction
- BeautifulSoup4 and Trafilatura: the tags and the main text of a web page

## Environment

The settings are read from `.env`; [Configuration](../docs/configuration.md#python-service-env) lists them all with their defaults. The service needs `DATABASE_URL` and at least one API key:

```env
DATABASE_URL=postgresql://sms_user:sms_password@localhost:5432/sms_db
ANTHROPIC_API_KEY=your_anthropic_key
OPENAI_API_KEY=your_openai_key
GOOGLE_API_KEY=your_google_key
```

To check connectivity without exposing keys, call:

```
GET /api/test-llm
```
Response includes `active_provider`, `model`, and `available_providers` without leaking secrets.

## Key endpoints

- `POST /api/import/parse`: reads a database export and returns its records
- `POST /api/import/process-batch-stream`: screens titles and abstracts, with progress as it goes
- `POST /api/analyze-inclusion/file` and `/text`: the criteria against a paper's full text. A PDF without text (a scan, a locked or damaged file) is answered with 422 and `{"code": "no_text", "reason": ...}` before any model is asked
- `POST /api/classify/file` and `/text`: a paper's place on the facets of a scheme
- `POST /api/coding/suggest`: categories and places for the concepts of an open facet
- `POST /api/rq-answers`: drafts of answers to the research questions from the counts given, each number checked against them
- `POST /api/citations/look-up`: what a paper cites and what cites it, from OpenAlex and Semantic Scholar
- `POST /api/parse-pdf`: text and metadata of a PDF
- `POST /api/pdf-pages`: the text of a PDF page by page, tidied for the search in the texts (words joined across line breaks, ligatures spelled out), and whether it is a scan or longer than is read. No model is asked
- `POST /api/scrape-url`: reads the one web page at an address, as far as a program may: what it says of itself in its tags, its text, or the PDF it holds or names (`POST /api/scrape-url/pdf` hands that out). A page that is not read comes back with the reason
- `POST /api/extract-authors`: who wrote a page whose tags do not say it, by one model, only names that stand in the text
- `GET /api/screening-config`, `GET /api/classification-config`: models, settings and prompt fingerprints of now
- `POST /api/screening-estimate`, `POST /api/classification-estimate`: cost and time before a run
- `GET /api/test-llm`: checks the provider set-up without exposing secrets

Replies that take long are kept alive: blanks are sent every 15 seconds until the JSON is ready. A failure then comes as `{"error": "..."}` with status 200.

The prompts are in `src/core/prompts.py`. A change of the screening prompts changes their fingerprint, and results from before and after are no longer comparable.
