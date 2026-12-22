# syntax=docker/dockerfile:1
# The frontend: the Next.js app, built once and run with its standalone server.
# Built from this folder by docker-compose.yml (profile "app").

FROM node:22-bookworm-slim AS deps
WORKDIR /app
# Prisma's engines need OpenSSL; the same base image runs them later
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

# Applies the database migrations and exits (the "migrate" service)
FROM deps AS migrate
CMD ["npx", "prisma", "migrate", "deploy"]

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Read by nothing at build time, but Prisma's schema names it
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build
RUN npx prisma generate && npm run build

FROM node:22-bookworm-slim AS run
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# Idle connections stay open for 2 minutes, longer than the sign-in gate keeps them (90 s).
# With Node's 5 seconds, a click now and then met a connection that was just being closed
ENV NODE_ENV=production \
  NEXT_TELEMETRY_DISABLED=1 \
  PORT=3000 \
  HOSTNAME=0.0.0.0 \
  KEEP_ALIVE_TIMEOUT=120000
# The commit is shown in the app and stored with every screening run
ARG APP_COMMIT=""
ARG APP_COMMIT_DATE=""
ARG APP_LOCAL_CHANGES=""
ENV APP_COMMIT=$APP_COMMIT \
  APP_COMMIT_DATE=$APP_COMMIT_DATE \
  APP_LOCAL_CHANGES=$APP_LOCAL_CHANGES
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# The file store's folder; a volume mounted here keeps this owner
RUN mkdir -p /data/files && chown node:node /data/files
USER node
EXPOSE 3000
CMD ["node", "server.js"]
