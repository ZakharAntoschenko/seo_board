# AGENTS.md

Instructions and architectural context for AI coding agents working on **SEO Board** (`ZakharAntoschenko/seo_board`).

## Project Overview

SEO Board is an open-source, self-hosted SEO portfolio dashboard combining **Google Search Console (GSC)** and **Bing Webmaster Tools** on **Cloudflare Workers + D1**.

- **Backend:** Cloudflare Workers, Hono (`src/worker/index.ts`), Cloudflare D1 SQLite (`migrations/`), scheduled daily cron (`0 6 * * *`).
- **Frontend:** React 19, TypeScript (strict), Tailwind CSS v4, Vite (`src/client/`), Lucide Icons.
- **Testing:** Vitest (`src/worker/lib/*.test.ts`).

## Repository Map

- `src/worker/index.ts` — Hono HTTP API (`/api/*`, `/auth/*`), auth middleware, cron handler.
- `src/worker/lib/analytics.ts` — Portfolio and per-project KPI aggregation, period-over-period deltas, freshness & pending-day series.
- `src/worker/lib/sync.ts` — Site discovery, domain merging, batched D1 metric upserts, `sync_logs` tracking.
- `src/worker/lib/gsc.ts` — Google OAuth 2.0 flow, token refresh, GSC API calls (`dataState: "final"`).
- `src/worker/lib/bing.ts` — Bing Webmaster API calls (`GetUserSites`, `GetRankAndTrafficStats`).
- `src/worker/lib/domain.ts` — Domain normalization, display name derivation, Bing WCF date parsing, UTC date helpers.
- `src/worker/lib/crypto.ts` — Web Crypto AES-256-GCM encryption for D1 secrets and HMAC-SHA256 session signing.
- `src/worker/lib/settings.ts` — Secret/setting resolution (env secrets vs encrypted D1 settings) and `ALLOWED_EMAILS` parsing.
- `src/worker/lib/demo.ts` — Demo dataset seeding and cleanup.
- `src/client/App.tsx` — Main dashboard shell, auth gate, KPI strip, toolbar, grid/table views.
- `src/client/components/` — `PortfolioChart.tsx`, `ProjectCard.tsx`, `ProjectDrawer.tsx`, `SettingsModal.tsx`, `Sparkline.tsx`.
- `migrations/0001_init.sql` — Initial D1 schema (`settings`, `projects`, `daily_metrics`, `sync_logs`).
- `wrangler.jsonc` — Public template Worker configuration (placeholder `database_id`).

## Core Rules & Conventions

### Language & Public Open-Source Hygiene
- All code, comments, commit messages, documentation, issues, and PR descriptions must be written in **English** (see `CONTRIBUTING.md`).
- Never commit secrets, `.dev.vars`, `wrangler.local.jsonc`, real Cloudflare `database_id` values, personal emails, or private domain lists.

### TypeScript & Cloudflare Workers
- Strict TypeScript is enforced in both `tsconfig.app.json` and `tsconfig.worker.json`. Avoid `any` and unsafe casts.
- Never hand-edit `worker-configuration.d.ts`. After changing `wrangler.jsonc`, run `npm run cf-typegen`.
- Never store request-scoped state in module-level mutable variables.
- Always pass background async work to `ctx.waitUntil()` (e.g., post-OAuth initial sync, cron sync).
- Use Web Crypto (`crypto.getRandomValues`, `crypto.subtle`) for tokens, encryption, and constant-time comparisons (`timingSafeEqualStrings`).
- Keep structured JSON logging (`console.log(JSON.stringify(...))` / `console.error(JSON.stringify(...))`) for Worker observability.

### Database & Migrations
- Never edit `migrations/0001_init.sql` in place for schema changes; add numbered migrations (`0002_*.sql`, etc.).
- Use parameterized D1 prepared statements (`.bind(...)`) and chunked `db.batch(...)` for bulk upserts.

### Domain & Analytics Invariants
- **Domain merging priority (GSC):** When multiple GSC properties map to the same normalized domain, prefer `sc-domain:` > `https://` > `http://`.
- **Fair period-over-period comparisons:** KPI totals and deltas for each source are anchored to that source's own latest available date so GSC/Bing reporting lags do not produce artificial negative drops.
- **Pending / delayed data:** For real (non-demo) data, chart windows extend at least through yesterday UTC, and dates beyond a source's latest reported date are flagged via `gscPending` / `bingPending` so the UI visually distinguishes them instead of plotting misleading zero drops.
- **GSC OAuth scope:** Always verify granted scopes (`hasSearchConsoleScope`) before treating GSC as connected.

### Frontend & UI Style
- Maintain the restrained editorial light/zinc visual theme (light default + dark mode with `#09090B` / `#111113` surfaces and `zinc` borders).
- Use `tabular-nums` for numeric metrics, counts, and table cells.
- Source color coding: Google = `blue-600`, Bing = `teal-600`.
- Keep client types in `src/client/types.ts` aligned with Worker API responses.

## Verification Checklist

Before committing or opening a PR, run all checks and ensure they pass:

```bash
npm run typecheck
npm test
npm run build
npx wrangler deploy --dry-run
```

If `wrangler.jsonc` was modified, also run `npm run cf-typegen` first.
