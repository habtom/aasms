# syntax=docker/dockerfile:1
# The python service: screening, classification, imports and PDF parsing.
# Built from this folder by docker-compose.yml (profile "app").

FROM python:3.11-slim
COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /uvx /bin/
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 \
  UV_LINK_MODE=copy \
  PYTHONUNBUFFERED=1
# Dependencies first, so a code change does not reinstall them
COPY pyproject.toml uv.lock README.md ./
RUN uv sync --locked --no-dev --no-install-project
COPY src ./src
RUN uv sync --locked --no-dev
# The commit is reported to the frontend and stored with every screening run
ARG APP_COMMIT=""
ARG APP_COMMIT_DATE=""
ARG APP_LOCAL_CHANGES=""
ENV APP_COMMIT=$APP_COMMIT \
  APP_COMMIT_DATE=$APP_COMMIT_DATE \
  APP_LOCAL_CHANGES=$APP_LOCAL_CHANGES \
  PATH="/app/.venv/bin:$PATH"
RUN useradd --create-home --uid 1000 app
USER app
EXPOSE 8000
# Idle connections outlive those of the frontend, which then never meets one just closed
CMD ["uvicorn", "src.main:app", "--host", "0.0.0.0", "--port", "8000", "--timeout-keep-alive", "120"]
