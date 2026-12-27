# Contributing to SEO Board

Thank you for considering contributing to **SEO Board**! All contributions — bug reports, documentation improvements, UI polish, and new features — are welcome.

## Language

All code, comments, documentation, issues, and pull requests in this repository must be written in **English**.

## Local Development Setup

1. Fork the repository and clone your fork:
   ```bash
   git clone https://github.com/<your-username>/seo_board.git
   cd seo_board
   npm install
   ```
2. Apply local D1 migrations:
   ```bash
   npm run db:migrate:local
   ```
3. Start the Worker and frontend:
   ```bash
   npm run dev
   ```
   For faster frontend iteration with Vite HMR, run `npm run dev:worker` and `npm run dev:ui` in two terminals.

## Code Guidelines

- **TypeScript strict mode** is enabled for both client (`tsconfig.app.json`) and Worker (`tsconfig.worker.json`). Avoid `any` and unsafe casts.
- **Cloudflare Workers best practices**:
  - Do not hand-edit `worker-configuration.d.ts` — run `npm run cf-typegen` after changing `wrangler.jsonc`.
  - Never commit secrets or `.dev.vars` files.
  - Use Web Crypto (`crypto.getRandomValues`, `crypto.subtle`) for tokens, encryption, and constant-time comparisons.
  - Never store request-scoped state in module-level mutable variables.
  - Always attach background promises to `ctx.waitUntil()`.
- **Database changes**: add numbered SQL migrations in `migrations/` (e.g., `0002_add_queries.sql`) rather than editing `0001_init.sql` in place once released.

## Before Opening a Pull Request

Run all checks locally and make sure they pass:

```bash
npm run typecheck
npm test
npm run build
npx wrangler deploy --dry-run
```

## Pull Request Process

1. Create a focused feature or fix branch from `main`.
2. Add or update tests for new logic whenever practical.
3. Describe **what** changed, **how** it was implemented, and **why** it is needed in the PR description.
