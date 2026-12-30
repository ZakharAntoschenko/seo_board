# SEO Board

[![CI](https://github.com/ZakharAntoschenko/seo_board/actions/workflows/ci.yml/badge.svg)](https://github.com/ZakharAntoschenko/seo_board/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-serpity.com%2Fdemo-0d9488)](https://serpity.com/demo)
[![License: MIT](https://img.shields.io/badge/License-MIT-sky.svg)](LICENSE)
[![Cloudflare Workers](https://img.shields.io/badge/Deploy-Cloudflare%20Workers%20%2B%20D1-f38020)](https://workers.cloudflare.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178c6)](https://www.typescriptlang.org/)

**Self-hosted, centralized SEO portfolio dashboard for Google Search Console and Bing Webmaster Tools** — built to run 24/7 for free on Cloudflare Workers + D1.

Stop tab-hopping between Google Search Console and Bing Webmaster Tools across a dozen domains. Connect both once and monitor every site on a single screen with automatic domain merging and daily cron sync.

👉 **[Live Interactive Demo → serpity.com/demo](https://serpity.com/demo)**

[![SEO Board Dashboard Preview](docs/dashboard-preview.jpg)](https://serpity.com/demo)

---

## Features

- **Unified Portfolio Overview** — Aggregate clicks, impressions, CTR, and impression-weighted average position across all your websites, with automatic period-over-period deltas (`7d`, `28d`, `90d`) and a combined Google vs. Bing trend chart.
- **Automatic Portfolio Highlights** — Deterministic, noise-filtered highlight strip surfacing up to 3 actionable signals above your sites list (traffic drops, top gainers, CTR opportunities, 7-day finalized momentum shifts, standout Bing share, and period peak days), each opening the site's drilldown drawer in one click.
- **Automatic Domain Merging** — Matches GSC properties (`sc-domain:example.com`, `https://www.example.com/`) with Bing Webmaster URLs (`https://example.com/`) into a single project card.
- **Project Cards, Table View & Drilldown Drawer** — Scan sparklines, traffic share bars (Google vs. Bing), and growth badges at a glance, or click any project for a daily comparison breakdown.
- **One-Time OAuth + API Key Setup** — Sign in once with Google OAuth 2.0 to discover all verified GSC properties automatically; paste your Bing Webmaster API key with instant validation.
- **Daily Cron Auto-Sync** — Scheduled Cloudflare Worker cron (`0 6 * * *`) refreshes data into D1 so dashboard loads stay instant and historical metrics accumulate beyond API retention limits.
- **Built-in Demo Mode** — Explore the **[hosted interactive demo](https://serpity.com/demo)** instantly in your browser, or seed 8 realistic projects (180 days of GSC + Bing data) locally with one click before connecting credentials.
- **Privacy & Security First** — Your search data stays in your own Cloudflare D1 database. Stored tokens and keys are encrypted at rest with AES-GCM (`APP_SECRET`), and built-in **Google SSO** (`ALLOWED_EMAILS`) or password protection (`DASHBOARD_PASSWORD`) locks down public `*.workers.dev` URLs with HttpOnly HMAC-signed cookies.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Runtime & Hosting | [Cloudflare Workers](https://workers.cloudflare.com/) (Static Assets + Cron Triggers) |
| API Framework | [Hono](https://hono.dev/) |
| Database | [Cloudflare D1](https://developers.cloudflare.com/d1/) (SQLite at the edge) |
| Frontend | React 19, TypeScript, Tailwind CSS v4, Vite, Lucide Icons |
| Testing | Vitest |

---

## Quick Start (Local Development)

### Prerequisites
- Node.js 20+
- npm

### 1. Clone and install
```bash
git clone https://github.com/ZakharAntoschenko/seo_board.git
cd seo_board
npm install
```

### 2. Apply local D1 database migrations
```bash
npm run db:migrate:local
```

### 3. Start the full-stack local Worker
```bash
npm run dev
```

Open **http://localhost:8787** in your browser. Click **Try Demo (8 Projects)** to explore the dashboard immediately, or open **Settings** to connect Google Search Console and Bing Webmaster Tools.

> **Tip:** For frontend hot-module reload during active UI development, run `npm run dev:worker` in one terminal and `npm run dev:ui` in another (`http://localhost:5173` proxies `/api` and `/auth` to the local Worker).

---

## Deploy to Cloudflare Workers (Free Tier)

### 1. Authenticate Wrangler and create a D1 database
```bash
npx wrangler login
npx wrangler d1 create seo-board-db
```

Copy the returned `database_id` into `wrangler.jsonc` (replace `00000000-0000-0000-0000-000000000000`) — or copy `wrangler.jsonc` to a gitignored `wrangler.local.jsonc` and pass `-c wrangler.local.jsonc` to Wrangler commands so you never accidentally commit your personal `database_id`. Then apply remote migrations:

```bash
npm run db:migrate:remote
```

### 2. Configure production secrets
```bash
# Encrypts stored OAuth tokens / API keys in D1 and signs session cookies
openssl rand -hex 32 | npx wrangler secret put APP_SECRET

# Option A (Recommended): Restrict access via Google SSO to specific Google email(s)
npx wrangler secret put ALLOWED_EMAILS        # e.g. you@gmail.com
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET

# Option B: Or protect with a shared password
npx wrangler secret put DASHBOARD_PASSWORD
```

*(When `ALLOWED_EMAILS` is enabled, signing in with Google authenticates you into the board **and** automatically connects Google Search Console in a single click using the same OAuth app and callback URL.)*

### 3. Build and deploy
```bash
npm run deploy
```

Your dashboard is now live 24/7 with automatic daily syncs at `06:00 UTC`.

---

## Connecting Data Sources

### Google Search Console (OAuth 2.0)
1. Open [Google Cloud Console](https://console.cloud.google.com/) and create (or select) a project.
2. Go to **APIs & Services → Library** and enable **Google Search Console API**.
3. Go to **APIs & Services → OAuth consent screen**:
   - Choose **External** (you do not need to publish the app for personal use).
   - Add your Google account email under **Test users**.
4. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID → Web application**.
5. Under **Authorized redirect URIs**, add the callback URL shown in SEO Board's Settings modal:
   - Local: `http://localhost:8787/auth/google/callback`
   - Production: `https://seo-board.<your-subdomain>.workers.dev/auth/google/callback`
6. Paste the **Client ID** and **Client Secret** into **Settings → Integrations** (or set them as Worker secrets) and click **Sign in with Google**.

### Bing Webmaster Tools (API Key)
1. Open [Bing Webmaster Tools](https://www.bing.com/webmasters/).
2. Click the gear icon (**Settings**) → **API Access** → **API Key**.
3. Copy your key into **Settings → Integrations → Bing Webmaster Tools** and click **Verify & Save**.

> **Pro tip:** If your sites are already verified in Google Search Console, Bing Webmaster Tools lets you bulk-import up to 100 properties directly from GSC in one click.

---

## Configuration & Environment Variables

See [`.dev.vars.example`](.dev.vars.example) for local environment configuration:

| Secret | Required | Description |
| --- | --- | --- |
| `APP_SECRET` | Required (SSO / prod) | 32-byte secret used to encrypt credentials in D1 (AES-GCM) and sign session cookies (HMAC-SHA256). Required whenever `ALLOWED_EMAILS` is enabled without `DASHBOARD_PASSWORD`. |
| `ALLOWED_EMAILS` | Recommended (prod) | Comma-separated allowlist of verified Google emails permitted to sign in via Google SSO. |
| `DASHBOARD_PASSWORD` | Optional | Enables password login for the dashboard UI and all `/api/*` endpoints. |
| `GOOGLE_CLIENT_ID` | Optional | Google OAuth Client ID (can also be configured in the Settings UI). |
| `GOOGLE_CLIENT_SECRET` | Optional | Google OAuth Client Secret (can also be configured in the Settings UI). |
| `BING_API_KEY` | Optional | Bing Webmaster API Key (can also be configured in the Settings UI). |

---

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Build frontend assets and run the Worker locally with D1 (`localhost:8787`) |
| `npm run dev:worker` | Run only the Cloudflare Worker dev server |
| `npm run dev:ui` | Run Vite dev server with HMR (proxies API/auth to Worker) |
| `npm run build` | Build production frontend assets into `dist/client` |
| `npm run deploy` | Build and deploy to Cloudflare Workers |
| `npm run typecheck` | Run strict TypeScript checks for both client and Worker |
| `npm test` | Run Vitest unit test suite |
| `npm run cf-typegen` | Regenerate `worker-configuration.d.ts` from `wrangler.jsonc` |

---

## Roadmap

Contributions are very welcome! Planned enhancements include:
- [ ] Top queries & top pages breakdown per project (GSC + Bing `GetQueryStats` / `GetPageStats`)
- [ ] Anomaly alerts & weekly digests (Telegram / Slack / Discord webhooks)
- [ ] Google Service Account JSON auth option alongside OAuth 2.0
- [ ] Multi-account support (combine multiple Google / Bing accounts)
- [ ] CSV / JSON export and custom project tags / grouping

---

## Contributing

Please see [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines on setting up the dev environment, coding conventions, and submitting pull requests.

## Security

Please review [SECURITY.md](SECURITY.md) for security architecture notes and responsible vulnerability disclosure.

## License

Released under the [MIT License](LICENSE).
