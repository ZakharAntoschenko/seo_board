import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { buildPortfolioOverview, type SourceFilter } from "./lib/analytics";
import { fetchBingSites } from "./lib/bing";
import {
  generateRandomToken,
  signSessionToken,
  timingSafeEqualStrings,
  verifySessionToken,
} from "./lib/crypto";
import { clearDemoData, seedDemoData } from "./lib/demo";
import { buildGoogleAuthUrl, exchangeGoogleCode, revokeGoogleToken } from "./lib/gsc";
import {
  clearGoogleTokens,
  deleteSetting,
  getGoogleTokens,
  getSetting,
  parseAllowedEmails,
  parseGoogleTokensFromMap,
  resolveBingApiKeyFromMap,
  resolveGoogleClientConfig,
  resolveGoogleClientConfigFromMap,
  saveGoogleTokens,
  setSecretSetting,
  setSetting,
  type RuntimeSecrets,
} from "./lib/settings";
import { linkDiscoveredBingSites, syncAllSources } from "./lib/sync";

const SESSION_COOKIE = "seoboard_session";
const OAUTH_STATE_COOKIE = "seoboard_oauth_state";
const SESSION_TTL_SECONDS = 14 * 24 * 60 * 60;
const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_RATE_LIMIT_MAX_ATTEMPTS = 10;

function readOptionalSecret(env: Env, key: keyof RuntimeSecrets): string | undefined {
  const value = Reflect.get(env, key);
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function getSecrets(env: Env): RuntimeSecrets {
  return {
    APP_SECRET: readOptionalSecret(env, "APP_SECRET"),
    DASHBOARD_PASSWORD: readOptionalSecret(env, "DASHBOARD_PASSWORD"),
    ALLOWED_EMAILS: readOptionalSecret(env, "ALLOWED_EMAILS"),
    GOOGLE_CLIENT_ID: readOptionalSecret(env, "GOOGLE_CLIENT_ID"),
    GOOGLE_CLIENT_SECRET: readOptionalSecret(env, "GOOGLE_CLIENT_SECRET"),
    BING_API_KEY: readOptionalSecret(env, "BING_API_KEY"),
  };
}

/**
 * Returns the HMAC signing key for session cookies.
 * Fails closed (returns null) instead of falling back to a hardcoded public literal.
 */
function resolveSessionSigningKey(secrets: RuntimeSecrets): string | null {
  return secrets.APP_SECRET || secrets.DASHBOARD_PASSWORD || null;
}

function isSecureRequest(url: string): boolean {
  return new URL(url).protocol === "https:";
}

async function sha256ShortHex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function getClientIp(request: Request): string {
  const cfIp = request.headers.get("CF-Connecting-IP")?.trim();
  if (cfIp) return cfIp;
  const xff = request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim();
  return xff || "local";
}

async function readJsonBody<T>(c: Context): Promise<{ ok: true; data: T } | { ok: false }> {
  try {
    const parsed = (await c.req.json()) as unknown;
    if (!parsed || typeof parsed !== "object") {
      return { ok: false };
    }
    return { ok: true, data: parsed as T };
  } catch {
    return { ok: false };
  }
}

async function evaluateSession(
  cookieVal: string | undefined,
  secrets: RuntimeSecrets
): Promise<{
  authRequired: boolean;
  googleSsoEnabled: boolean;
  passwordRequired: boolean;
  authenticated: boolean;
  userEmail: string | null;
  authMisconfigured: boolean;
}> {
  const allowedEmails = parseAllowedEmails(secrets.ALLOWED_EMAILS);
  const googleSsoEnabled = allowedEmails.length > 0;
  const passwordRequired = Boolean(secrets.DASHBOARD_PASSWORD);
  const authRequired = googleSsoEnabled || passwordRequired;

  if (!authRequired) {
    return {
      authRequired: false,
      googleSsoEnabled: false,
      passwordRequired: false,
      authenticated: true,
      userEmail: null,
      authMisconfigured: false,
    };
  }

  const signingKey = resolveSessionSigningKey(secrets);
  if (!signingKey) {
    return {
      authRequired,
      googleSsoEnabled,
      passwordRequired,
      authenticated: false,
      userEmail: null,
      authMisconfigured: true,
    };
  }

  if (!cookieVal) {
    return {
      authRequired,
      googleSsoEnabled,
      passwordRequired,
      authenticated: false,
      userEmail: null,
      authMisconfigured: false,
    };
  }

  const verified = await verifySessionToken(cookieVal, signingKey);
  if (!verified.valid) {
    return {
      authRequired,
      googleSsoEnabled,
      passwordRequired,
      authenticated: false,
      userEmail: null,
      authMisconfigured: false,
    };
  }

  if (verified.kind === "google") {
    const allowed =
      googleSsoEnabled && verified.email !== null && allowedEmails.includes(verified.email);
    return {
      authRequired,
      googleSsoEnabled,
      passwordRequired,
      authenticated: allowed,
      userEmail: allowed ? verified.email : null,
      authMisconfigured: false,
    };
  }

  if (verified.kind === "password") {
    return {
      authRequired,
      googleSsoEnabled,
      passwordRequired,
      authenticated: passwordRequired,
      userEmail: null,
      authMisconfigured: false,
    };
  }

  return {
    authRequired,
    googleSsoEnabled,
    passwordRequired,
    authenticated: false,
    userEmail: null,
    authMisconfigured: false,
  };
}

const app = new Hono<{ Bindings: Env }>();

// Baseline security headers & no-store caching for API/auth responses
app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (c.req.path.startsWith("/api/") || c.req.path.startsWith("/auth/")) {
    c.header("Cache-Control", "no-store");
  }
});

// Cross-site request forgery protection for state-changing /api/* routes
app.use("/api/*", async (c, next) => {
  const method = c.req.method.toUpperCase();
  if (method === "POST" || method === "PATCH" || method === "PUT" || method === "DELETE") {
    const requestOrigin = new URL(c.req.url).origin;
    const originHeader = c.req.header("Origin");
    const fetchSite = c.req.header("Sec-Fetch-Site");

    if (originHeader && originHeader !== requestOrigin) {
      return c.json({ error: "Cross-origin request blocked" }, 403);
    }
    if (fetchSite === "cross-site") {
      return c.json({ error: "Cross-site request blocked" }, 403);
    }
  }
  return next();
});

// Auth status & login (enforced when ALLOWED_EMAILS and/or DASHBOARD_PASSWORD is configured)
app.get("/api/auth/status", async (c) => {
  const secrets = getSecrets(c.env);
  const cookieVal = getCookie(c, SESSION_COOKIE);
  const session = await evaluateSession(cookieVal, secrets);

  let googleClientConfigured = Boolean(secrets.GOOGLE_CLIENT_ID && secrets.GOOGLE_CLIENT_SECRET);
  if (!googleClientConfigured && (session.googleSsoEnabled || session.authenticated)) {
    const googleClient = await resolveGoogleClientConfig(c.env.DB, secrets);
    googleClientConfigured = Boolean(googleClient.clientId && googleClient.clientSecret);
  }

  return c.json({
    ...session,
    googleClientConfigured,
    redirectUri: `${new URL(c.req.url).origin}/auth/google/callback`,
  });
});

app.post("/api/auth/login", async (c) => {
  const secrets = getSecrets(c.env);
  if (!secrets.DASHBOARD_PASSWORD) {
    return c.json({ error: "Password login is not enabled" }, 400);
  }

  const signingKey = resolveSessionSigningKey(secrets);
  if (!signingKey) {
    return c.json({ error: "Server misconfigured: set APP_SECRET" }, 500);
  }

  const nowMs = Date.now();
  const rlKey = `auth_rl:${await sha256ShortHex(`${signingKey}:${getClientIp(c.req.raw)}`)}`;
  let rlState: { windowStart: number; count: number } | null = null;
  try {
    const raw = await getSetting(c.env.DB, rlKey);
    if (raw) {
      const parsed = JSON.parse(raw) as { windowStart?: unknown; count?: unknown };
      if (typeof parsed.windowStart === "number" && typeof parsed.count === "number") {
        if (nowMs - parsed.windowStart < LOGIN_RATE_LIMIT_WINDOW_MS) {
          rlState = { windowStart: parsed.windowStart, count: parsed.count };
        }
      }
    }
  } catch {
    rlState = null;
  }

  if (rlState && rlState.count >= LOGIN_RATE_LIMIT_MAX_ATTEMPTS) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((rlState.windowStart + LOGIN_RATE_LIMIT_WINDOW_MS - nowMs) / 1000)
    );
    c.header("Retry-After", String(retryAfterSec));
    return c.json({ error: "Too many failed login attempts. Try again later." }, 429);
  }

  const parsed = await readJsonBody<{ password?: string }>(c);
  if (!parsed.ok) {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const ok = await timingSafeEqualStrings(parsed.data.password ?? "", secrets.DASHBOARD_PASSWORD);
  if (!ok) {
    const nextState = rlState
      ? { windowStart: rlState.windowStart, count: rlState.count + 1 }
      : { windowStart: nowMs, count: 1 };
    await setSetting(c.env.DB, rlKey, JSON.stringify(nextState)).catch(() => undefined);
    return c.json({ error: "Invalid password" }, 401);
  }

  if (rlState) {
    await deleteSetting(c.env.DB, rlKey).catch(() => undefined);
  }

  const expiresAt = nowMs + SESSION_TTL_SECONDS * 1000;
  const token = await signSessionToken(expiresAt, signingKey);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: isSecureRequest(c.req.url),
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  return c.json({ ok: true });
});

app.post("/api/auth/logout", (c) => {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

// Protect all other /api/* routes when authentication is enabled
app.use("/api/*", async (c, next) => {
  if (c.req.path.startsWith("/api/auth/")) {
    return next();
  }
  const secrets = getSecrets(c.env);
  const session = await evaluateSession(getCookie(c, SESSION_COOKIE), secrets);
  if (session.authMisconfigured) {
    return c.json({ error: "Server misconfigured: set APP_SECRET when ALLOWED_EMAILS is enabled" }, 500);
  }
  if (!session.authenticated) {
    return c.json({ error: "Authentication required" }, 401);
  }
  return next();
});

// Portfolio overview
app.get("/api/overview", async (c) => {
  const daysParam = Number(c.req.query("days") ?? "28");
  const sourceParam = (c.req.query("source") ?? "all") as SourceFilter;
  const source: SourceFilter =
    sourceParam === "gsc" || sourceParam === "bing" ? sourceParam : "all";
  const days = Number.isFinite(daysParam) ? Math.trunc(daysParam) : 28;

  const overview = await buildPortfolioOverview(c.env.DB, days, source);
  return c.json(overview);
});

// Integrations status & settings
app.get("/api/settings", async (c) => {
  const secrets = getSecrets(c.env);
  const [settingsBatch, syncLogsBatch] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT key, value FROM settings
       WHERE key IN ('google_client_id', 'google_client_secret', 'google_oauth_tokens', 'bing_api_key')`
    ),
    c.env.DB.prepare("SELECT * FROM sync_logs ORDER BY id DESC LIMIT 10"),
  ]);

  const settingsMap = new Map<string, string>();
  for (const row of settingsBatch.results as Array<{ key: string; value: string }>) {
    settingsMap.set(row.key, row.value);
  }

  const [googleClient, googleTokens, bing] = await Promise.all([
    resolveGoogleClientConfigFromMap(settingsMap, secrets),
    parseGoogleTokensFromMap(settingsMap, secrets.APP_SECRET),
    resolveBingApiKeyFromMap(settingsMap, secrets),
  ]);

  const syncLogs = syncLogsBatch.results;
  const latestSync = syncLogs[0] ?? null;

  const origin = new URL(c.req.url).origin;
  const maskedBing = bing.apiKey
    ? `${bing.apiKey.slice(0, 4)}••••${bing.apiKey.slice(-4)}`
    : null;

  return c.json({
    redirectUri: `${origin}/auth/google/callback`,
    passwordProtected: Boolean(secrets.DASHBOARD_PASSWORD),
    ssoProtected: parseAllowedEmails(secrets.ALLOWED_EMAILS).length > 0,
    google: {
      clientConfigured: Boolean(googleClient.clientId && googleClient.clientSecret),
      clientSource: googleClient.source,
      clientId: googleClient.source === "db" ? googleClient.clientId : null,
      connected: Boolean(googleTokens),
      email: googleTokens?.email ?? null,
    },
    bing: {
      configured: Boolean(bing.apiKey),
      source: bing.source,
      maskedKey: maskedBing,
    },
    latestSync,
    syncLogs,
  });
});

// Save Google OAuth Client credentials (optional UI path if not using Worker Secrets)
app.post("/api/settings/google-client", async (c) => {
  const secrets = getSecrets(c.env);
  const parsed = await readJsonBody<{ clientId?: string; clientSecret?: string }>(c);
  if (!parsed.ok) {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const clientId = typeof parsed.data.clientId === "string" ? parsed.data.clientId.trim() : "";
  const clientSecret =
    typeof parsed.data.clientSecret === "string" ? parsed.data.clientSecret.trim() : "";

  if (!clientId || !clientSecret) {
    return c.json({ error: "Both Client ID and Client Secret are required" }, 400);
  }

  await Promise.all([
    setSetting(c.env.DB, "google_client_id", clientId),
    setSecretSetting(c.env.DB, "google_client_secret", clientSecret, secrets.APP_SECRET),
  ]);

  return c.json({ ok: true });
});

app.post("/api/settings/google/disconnect", async (c) => {
  const secrets = getSecrets(c.env);
  const existingTokens = await getGoogleTokens(c.env.DB, secrets.APP_SECRET);
  if (existingTokens?.refreshToken) {
    c.executionCtx.waitUntil(revokeGoogleToken(existingTokens.refreshToken));
  }
  await clearGoogleTokens(c.env.DB);
  return c.json({ ok: true });
});

// Save & validate Bing Webmaster API Key
app.post("/api/settings/bing", async (c) => {
  const secrets = getSecrets(c.env);
  const parsed = await readJsonBody<{ apiKey?: string }>(c);
  if (!parsed.ok) {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const apiKey = typeof parsed.data.apiKey === "string" ? parsed.data.apiKey.trim() : "";
  if (!apiKey) {
    return c.json({ error: "Bing API key cannot be empty" }, 400);
  }

  try {
    const sites = await fetchBingSites(apiKey);
    await setSecretSetting(c.env.DB, "bing_api_key", apiKey, secrets.APP_SECRET);
    await linkDiscoveredBingSites(c.env.DB, sites);
    return c.json({ ok: true, sitesFound: sites.length });
  } catch (err) {
    return c.json(
      {
        error: `Failed to verify Bing API key: ${err instanceof Error ? err.message : String(err)}`,
      },
      400
    );
  }
});

app.delete("/api/settings/bing", async (c) => {
  await deleteSetting(c.env.DB, "bing_api_key");
  return c.json({ ok: true });
});

// Google SSO Login Start (public when ALLOWED_EMAILS is configured)
app.get("/auth/login/google", async (c) => {
  const secrets = getSecrets(c.env);
  const allowedEmails = parseAllowedEmails(secrets.ALLOWED_EMAILS);
  if (allowedEmails.length === 0) {
    return c.redirect("/?auth_error=sso_not_enabled");
  }

  if (!resolveSessionSigningKey(secrets)) {
    return c.redirect("/?auth_error=missing_app_secret");
  }

  const client = await resolveGoogleClientConfig(c.env.DB, secrets);
  if (!client.clientId || !client.clientSecret) {
    return c.redirect("/?auth_error=google_client_not_configured");
  }

  const existingGscTokens = await getGoogleTokens(c.env.DB, secrets.APP_SECRET);
  const state = `login:${generateRandomToken(24)}`;
  setCookie(c, OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "Lax",
    secure: isSecureRequest(c.req.url),
    path: "/auth/google",
    maxAge: 600,
  });

  const redirectUri = `${new URL(c.req.url).origin}/auth/google/callback`;
  const authUrl = buildGoogleAuthUrl({
    clientId: client.clientId,
    redirectUri,
    state,
    includeGscScope: !existingGscTokens,
    forceConsent: !existingGscTokens,
  });
  return c.redirect(authUrl);
});

// Google Search Console OAuth Start (requires active session when auth is enabled)
app.get("/auth/google/start", async (c) => {
  const secrets = getSecrets(c.env);
  const session = await evaluateSession(getCookie(c, SESSION_COOKIE), secrets);
  if (!session.authenticated) {
    return c.redirect("/?auth_error=auth_required");
  }

  const client = await resolveGoogleClientConfig(c.env.DB, secrets);
  if (!client.clientId || !client.clientSecret) {
    return c.redirect("/?oauth_error=google_client_not_configured");
  }

  const state = `gsc:${generateRandomToken(24)}`;
  setCookie(c, OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "Lax",
    secure: isSecureRequest(c.req.url),
    path: "/auth/google",
    maxAge: 600,
  });

  const redirectUri = `${new URL(c.req.url).origin}/auth/google/callback`;
  const authUrl = buildGoogleAuthUrl({
    clientId: client.clientId,
    redirectUri,
    state,
    includeGscScope: true,
    forceConsent: true,
  });
  return c.redirect(authUrl);
});

// Shared Google OAuth Callback (handles both SSO login and GSC connection)
app.get("/auth/google/callback", async (c) => {
  const secrets = getSecrets(c.env);
  const error = c.req.query("error");
  if (error) {
    return c.redirect(`/?oauth_error=${encodeURIComponent(error)}`);
  }

  const code = c.req.query("code");
  const returnedState = c.req.query("state");
  const expectedState = getCookie(c, OAUTH_STATE_COOKIE);
  deleteCookie(c, OAUTH_STATE_COOKIE, { path: "/auth/google" });

  if (!code || !returnedState || !expectedState) {
    return c.redirect("/?oauth_error=invalid_state");
  }

  const stateMatches = await timingSafeEqualStrings(returnedState, expectedState);
  if (!stateMatches) {
    return c.redirect("/?oauth_error=state_mismatch");
  }

  const isLoginFlow = returnedState.startsWith("login:");
  const client = await resolveGoogleClientConfig(c.env.DB, secrets);
  if (!client.clientId || !client.clientSecret) {
    return c.redirect("/?oauth_error=missing_client");
  }

  try {
    const redirectUri = `${new URL(c.req.url).origin}/auth/google/callback`;
    const result = await exchangeGoogleCode({
      code,
      clientId: client.clientId,
      clientSecret: client.clientSecret,
      redirectUri,
    });

    if (isLoginFlow) {
      const signingKey = resolveSessionSigningKey(secrets);
      if (!signingKey) {
        return c.redirect("/?auth_error=missing_app_secret");
      }

      const allowedEmails = parseAllowedEmails(secrets.ALLOWED_EMAILS);
      if (
        !result.emailVerified ||
        !result.email ||
        !allowedEmails.includes(result.email)
      ) {
        console.warn(
          JSON.stringify({
            message: "google sso access denied",
            email: result.email,
            emailVerified: result.emailVerified,
          })
        );
        return c.redirect("/?auth_error=not_authorized");
      }

      const expiresAt = Date.now() + SESSION_TTL_SECONDS * 1000;
      const sessionToken = await signSessionToken(
        expiresAt,
        signingKey,
        result.email
      );
      setCookie(c, SESSION_COOKIE, sessionToken, {
        httpOnly: true,
        sameSite: "Lax",
        secure: isSecureRequest(c.req.url),
        path: "/",
        maxAge: SESSION_TTL_SECONDS,
      });

      // If this first-time SSO login also granted GSC scope + refresh token, auto-connect GSC
      const existingGsc = await getGoogleTokens(c.env.DB, secrets.APP_SECRET);
      if (!existingGsc) {
        if (result.hasGscScope && result.tokens.refreshToken) {
          await saveGoogleTokens(c.env.DB, result.tokens, secrets.APP_SECRET);
          c.executionCtx.waitUntil(
            syncAllSources(c.env.DB, secrets, "manual", 95, { force: true }).catch((err) => {
              console.error(
                JSON.stringify({
                  message: "post-sso initial sync failed",
                  error: err instanceof Error ? err.message : String(err),
                })
              );
            })
          );
          return c.redirect("/?google_connected=1");
        }
        if (!result.hasGscScope) {
          return c.redirect("/?oauth_warning=missing_gsc_scope");
        }
        if (!result.tokens.refreshToken) {
          return c.redirect("/?oauth_warning=no_refresh_token");
        }
      }

      return c.redirect("/");
    }

    // GSC connection flow: verify user session when auth is enabled
    const session = await evaluateSession(getCookie(c, SESSION_COOKIE), secrets);
    if (!session.authenticated) {
      return c.redirect("/?auth_error=auth_required");
    }

    if (!result.hasGscScope) {
      return c.redirect("/?oauth_error=missing_gsc_scope");
    }

    if (!result.tokens.refreshToken) {
      return c.redirect("/?oauth_error=no_refresh_token");
    }
    await saveGoogleTokens(c.env.DB, result.tokens, secrets.APP_SECRET);

    // Kick off initial sync in the background after redirect
    c.executionCtx.waitUntil(
      syncAllSources(c.env.DB, secrets, "manual", 95, { force: true }).catch((err) => {
        console.error(
          JSON.stringify({
            message: "post-oauth sync failed",
            error: err instanceof Error ? err.message : String(err),
          })
        );
      })
    );

    return c.redirect("/?google_connected=1");
  } catch (err) {
    const msg = err instanceof Error ? err.message : "oauth_failed";
    console.error(JSON.stringify({ message: "google oauth callback error", error: msg }));
    return c.redirect(`/?oauth_error=${encodeURIComponent(msg.slice(0, 120))}`);
  }
});

// Trigger manual sync (incremental by default; pass force: true for full backfill)
app.post("/api/sync", async (c) => {
  const secrets = getSecrets(c.env);
  const parsed = await readJsonBody<{ days?: number; force?: boolean }>(c);
  const body = parsed.ok ? parsed.data : { days: undefined, force: false };
  const force = body.force === true;
  const defaultDays = force ? 95 : 14;
  const rawDays =
    typeof body.days === "number" && Number.isFinite(body.days)
      ? Math.trunc(body.days)
      : defaultDays;
  const days = rawDays >= 7 && rawDays <= 180 ? rawDays : defaultDays;
  const result = await syncAllSources(c.env.DB, secrets, "manual", days, { force });
  return c.json(result);
});

// Manage projects (list all including hidden, rename, toggle active, link URLs)
app.get("/api/projects", async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT id, domain, display_name, gsc_site_url, bing_site_url, is_active, is_demo, updated_at
     FROM projects
     ORDER BY is_active DESC, display_name ASC`
  ).all();
  return c.json({ projects: res.results });
});

app.patch("/api/projects/:id", async (c) => {
  const id = c.req.param("id");
  const parsed = await readJsonBody<{
    displayName?: unknown;
    isActive?: unknown;
    gscSiteUrl?: unknown;
    bingSiteUrl?: unknown;
  }>(c);
  if (!parsed.ok) {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const body = parsed.data;

  if (body.displayName !== undefined && typeof body.displayName !== "string") {
    return c.json({ error: "displayName must be a string" }, 400);
  }
  if (body.isActive !== undefined && typeof body.isActive !== "boolean") {
    return c.json({ error: "isActive must be a boolean" }, 400);
  }
  if (
    body.gscSiteUrl !== undefined &&
    body.gscSiteUrl !== null &&
    typeof body.gscSiteUrl !== "string"
  ) {
    return c.json({ error: "gscSiteUrl must be a string or null" }, 400);
  }
  if (
    body.bingSiteUrl !== undefined &&
    body.bingSiteUrl !== null &&
    typeof body.bingSiteUrl !== "string"
  ) {
    return c.json({ error: "bingSiteUrl must be a string or null" }, 400);
  }

  const existing = await c.env.DB.prepare(
    "SELECT id, display_name, is_active, gsc_site_url, bing_site_url FROM projects WHERE id = ?"
  )
    .bind(id)
    .first<{
      id: string;
      display_name: string;
      is_active: number;
      gsc_site_url: string | null;
      bing_site_url: string | null;
    }>();

  if (!existing) {
    return c.json({ error: "Project not found" }, 404);
  }

  const trimmedName = typeof body.displayName === "string" ? body.displayName.trim().slice(0, 120) : "";
  const nextName = trimmedName || existing.display_name;
  const nextActive = typeof body.isActive === "boolean" ? (body.isActive ? 1 : 0) : existing.is_active;
  const nextGsc =
    body.gscSiteUrl !== undefined
      ? body.gscSiteUrl === null
        ? null
        : body.gscSiteUrl.trim().slice(0, 512) || null
      : existing.gsc_site_url;
  const nextBing =
    body.bingSiteUrl !== undefined
      ? body.bingSiteUrl === null
        ? null
        : body.bingSiteUrl.trim().slice(0, 512) || null
      : existing.bing_site_url;

  if (
    nextName === existing.display_name &&
    nextActive === existing.is_active &&
    nextGsc === existing.gsc_site_url &&
    nextBing === existing.bing_site_url
  ) {
    return c.json({ ok: true, changed: false });
  }

  await c.env.DB.prepare(
    `UPDATE projects
     SET display_name = ?, is_active = ?, gsc_site_url = ?, bing_site_url = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(nextName, nextActive, nextGsc, nextBing, new Date().toISOString(), id)
    .run();

  return c.json({ ok: true, changed: true });
});

app.delete("/api/projects/:id", async (c) => {
  const id = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

// Demo mode controls
app.post("/api/demo/seed", async (c) => {
  const result = await seedDemoData(c.env.DB);
  return c.json({ ok: true, ...result });
});

app.delete("/api/demo", async (c) => {
  await clearDemoData(c.env.DB);
  return c.json({ ok: true });
});

// Fallback for unknown /api routes
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

// Global error handler with structured JSON logging
app.onError((err, c) => {
  console.error(
    JSON.stringify({
      message: "unhandled worker error",
      path: new URL(c.req.url).pathname,
      error: err instanceof Error ? err.message : String(err),
    })
  );
  return c.json({ error: "Internal server error" }, 500);
});

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> | Response {
    return app.fetch(request, env, ctx);
  },
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    console.log(JSON.stringify({ message: "cron sync triggered", cron: controller.cron }));
    const secrets = getSecrets(env);
    ctx.waitUntil(
      syncAllSources(env.DB, secrets, "cron", 14).catch((err) => {
        console.error(
          JSON.stringify({
            message: "cron sync failed",
            error: err instanceof Error ? err.message : String(err),
          })
        );
      })
    );
  },
} satisfies ExportedHandler<Env>;
