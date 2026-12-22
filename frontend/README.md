# SMS Assistant, the web app

A Next.js app (App Router, TypeScript, Prisma) with the pages and the API of the SMS Assistant. How to set it up, configure and test it is in the main [README](../README.md); the conventions of the code are in [CLAUDE.md](../CLAUDE.md).

```bash
npm install
npx prisma generate
npm run db:deploy      # brings the database to the current schema
npm run dev            # http://localhost:3000
npm test               # unit tests
npm run test:e2e       # browser tests
```
