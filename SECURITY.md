# Security Policy

## Security Architecture

SEO Board is designed to be self-hosted on your own Cloudflare account:

- **Zero third-party data sharing**: Search Console and Bing metrics are fetched directly by your Cloudflare Worker and stored only in your private D1 database.
- **Encryption at rest**: When `APP_SECRET` is configured, Google OAuth tokens, OAuth Client Secret, and Bing API keys stored in D1 are encrypted with AES-256-GCM using a random 12-byte IV per write.
- **Authentication**: Setting `ALLOWED_EMAILS` enables built-in Google SSO (verifying Google's `verified_email` claim against the allowlist on both login and every subsequent session check). Alternatively, `DASHBOARD_PASSWORD` enables password login. Both use HMAC-SHA256 signed `HttpOnly` session cookies and constant-time comparison (`crypto.subtle.timingSafeEqual`).
- **OAuth CSRF protection**: Google OAuth flows validate a cryptographic `state` parameter bound to an `HttpOnly`, `SameSite=Lax` cookie.

## Production Recommendations

1. Always configure `APP_SECRET` and enable authentication via `ALLOWED_EMAILS` (Google SSO, recommended) or `DASHBOARD_PASSWORD` via `wrangler secret put` before deploying to a public `*.workers.dev` URL (or put the Worker behind Cloudflare Access).
2. Never commit `.dev.vars`, `wrangler.local.jsonc`, API keys, or real `database_id` values you wish to keep private if forking publicly.

## Reporting a Vulnerability

If you discover a security vulnerability, please **do not** open a public GitHub issue. Instead, report it privately via GitHub Security Advisories on this repository or contact the maintainer directly. Please include steps to reproduce and the potential impact.
