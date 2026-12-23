# SMS Assistant, the web app

A Next.js app (App Router, TypeScript, Prisma) with the pages and the API of the SMS Assistant. How to set it up and test it is in [Development](../docs/development.md), its settings are in [Configuration](../docs/configuration.md#frontend-env), and the conventions of the code in [CLAUDE.md](../CLAUDE.md).

```bash
npm install
npx prisma generate
npm run db:deploy      # brings the database to the current schema
npm run dev            # http://localhost:3000
npm test               # unit tests
npm run test:e2e       # browser tests
```
