import {
  getGoogleTokens,
  resolveGoogleClientConfig,
  resolveGoogleClientConfigFromMap,
  saveGoogleTokens,
  type GoogleTokens,
  type RuntimeSecrets,
} from "./settings";

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const GSC_API_BASE = "https://www.googleapis.com/webmasters/v3";
const EXTERNAL_FETCH_TIMEOUT_MS = 12_000;

async function fetchWithTimeout(input: string, init: RequestInit = {}): Promise<Response> {
  return fetch(input, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
  });
}

async function parseJsonSafe<T>(res: Response): Promise<{ data: T | null; rawText: string }> {
  const rawText = await res.text();
  if (!rawText) return { data: null, rawText: "" };
  try {
    return { data: JSON.parse(rawText) as T, rawText };
  } catch {
    return { data: null, rawText };
  }
}

export const GSC_OAUTH_SCOPE =
  "openid email https://www.googleapis.com/auth/webmasters.readonly";

export const GOOGLE_LOGIN_SCOPE = "openid email";

export function buildGoogleAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  includeGscScope?: boolean;
  forceConsent?: boolean;
}): string {
  const includeGsc = params.includeGscScope ?? true;
  const forceConsent = params.forceConsent ?? includeGsc;
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", includeGsc ? GSC_OAUTH_SCOPE : GOOGLE_LOGIN_SCOPE);
  if (includeGsc) {
    url.searchParams.set("access_type", "offline");
  }
  url.searchParams.set("prompt", forceConsent ? "consent" : "select_account");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", params.state);
  return url.toString();
}

interface GoogleTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

export function hasSearchConsoleScope(scope?: string): boolean {
  if (!scope) return false;
  const scopes = scope.split(/\s+/);
  return (
    scopes.includes("https://www.googleapis.com/auth/webmasters.readonly") ||
    scopes.includes("https://www.googleapis.com/auth/webmasters")
  );
}

export interface GoogleCodeExchangeResult {
  tokens: GoogleTokens;
  email: string | null;
  emailVerified: boolean;
  hasGscScope: boolean;
}

export async function exchangeGoogleCode(params: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<GoogleCodeExchangeResult> {
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: "authorization_code",
  });

  const res = await fetchWithTimeout(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  const { data, rawText } = await parseJsonSafe<GoogleTokenResponse>(res);
  if (!res.ok || !data?.access_token) {
    throw new Error(
      data?.error_description ||
        data?.error ||
        `Google OAuth token exchange failed (${res.status}): ${rawText.slice(0, 160)}`
    );
  }

  let email: string | null = null;
  let emailVerified = false;
  try {
    const userRes = await fetchWithTimeout("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${data.access_token}` },
    });
    if (userRes.ok) {
      const { data: userJson } = await parseJsonSafe<{ email?: string; verified_email?: boolean }>(
        userRes
      );
      email = userJson?.email ? userJson.email.trim().toLowerCase() : null;
      emailVerified = userJson?.verified_email === true;
    }
  } catch {
    // Handled by caller when email verification is required for SSO
  }

  return {
    tokens: {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? "",
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
      email: email ?? undefined,
    },
    email,
    emailVerified,
    hasGscScope: hasSearchConsoleScope(data.scope),
  };
}

export async function revokeGoogleToken(token: string): Promise<void> {
  if (!token) return;
  try {
    await fetchWithTimeout(GOOGLE_REVOKE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    // Best-effort revocation; local deletion always proceeds
  }
}

export async function getValidGoogleAccessToken(
  db: D1Database,
  secrets: RuntimeSecrets,
  prefetched?: {
    tokens?: GoogleTokens | null;
    settingsMap?: Map<string, string>;
  }
): Promise<string | null> {
  const tokens =
    prefetched && "tokens" in prefetched
      ? (prefetched.tokens ?? null)
      : await getGoogleTokens(db, secrets.APP_SECRET);
  if (!tokens) return null;

  // Return cached token if still valid for > 2 minutes
  if (tokens.accessToken && tokens.expiresAt > Date.now() + 120_000) {
    return tokens.accessToken;
  }

  const clientConfig = prefetched?.settingsMap
    ? await resolveGoogleClientConfigFromMap(prefetched.settingsMap, secrets)
    : await resolveGoogleClientConfig(db, secrets);
  if (!clientConfig.clientId || !clientConfig.clientSecret) {
    throw new Error("Google OAuth Client ID/Secret missing while refreshing token");
  }

  const body = new URLSearchParams({
    client_id: clientConfig.clientId,
    client_secret: clientConfig.clientSecret,
    refresh_token: tokens.refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetchWithTimeout(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  const { data, rawText } = await parseJsonSafe<GoogleTokenResponse>(res);
  if (!res.ok || !data?.access_token) {
    throw new Error(
      data?.error_description ||
        data?.error ||
        `Failed to refresh Google access token (${res.status}): ${rawText.slice(0, 160)}`
    );
  }

  const updated: GoogleTokens = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || tokens.refreshToken,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    email: tokens.email,
  };
  await saveGoogleTokens(db, updated, secrets.APP_SECRET);
  return updated.accessToken;
}

export interface GscSiteEntry {
  siteUrl: string;
  permissionLevel: string;
}

export async function fetchGscSites(accessToken: string): Promise<GscSiteEntry[]> {
  const res = await fetchWithTimeout(`${GSC_API_BASE}/sites`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  const { data, rawText } = await parseJsonSafe<{ siteEntry?: GscSiteEntry[] }>(res);
  if (!res.ok || !data) {
    throw new Error(`GSC sites.list failed (${res.status}): ${rawText.slice(0, 200)}`);
  }

  return (data.siteEntry ?? []).filter(
    (entry) => entry.permissionLevel && entry.permissionLevel !== "siteUnverifiedUser"
  );
}

export interface DailyMetricPoint {
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
}

interface GscQueryResponse {
  rows?: Array<{
    keys?: string[];
    clicks?: number;
    impressions?: number;
    ctr?: number;
    position?: number;
  }>;
}

export async function fetchGscDailyStats(
  accessToken: string,
  siteUrl: string,
  startDate: string,
  endDate: string
): Promise<DailyMetricPoint[]> {
  const url = `${GSC_API_BASE}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      startDate,
      endDate,
      dimensions: ["date"],
      dataState: "final",
      rowLimit: 1000,
    }),
  });

  const { data, rawText } = await parseJsonSafe<GscQueryResponse>(res);
  if (!res.ok || !data) {
    throw new Error(`GSC query failed for ${siteUrl} (${res.status}): ${rawText.slice(0, 200)}`);
  }

  const rows = data.rows ?? [];
  return rows
    .filter((row) => row.keys && row.keys[0])
    .map((row) => ({
      date: row.keys![0],
      clicks: Math.round(row.clicks ?? 0),
      impressions: Math.round(row.impressions ?? 0),
      ctr: row.ctr ?? 0,
      position: typeof row.position === "number" ? row.position : null,
    }));
}
