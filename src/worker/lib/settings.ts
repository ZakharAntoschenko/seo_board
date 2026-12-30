import { decryptSecret, encryptSecret } from "./crypto";

export interface GoogleTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  email?: string;
}

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE key = ?")
    .bind(key)
    .first<{ value: string }>();
  return row?.value ?? null;
}

export async function getSettingsMap(
  db: D1Database,
  keys: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (keys.length === 0) return map;

  const placeholders = keys.map(() => "?").join(", ");
  const res = await db
    .prepare(`SELECT key, value FROM settings WHERE key IN (${placeholders})`)
    .bind(...keys)
    .all<{ key: string; value: string }>();

  for (const row of res.results) {
    map.set(row.key, row.value);
  }
  return map;
}

export async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
       WHERE settings.value != excluded.value`
    )
    .bind(key, value, now)
    .run();
}

export async function deleteSetting(db: D1Database, key: string): Promise<void> {
  await db.prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
}

export async function decryptOptionalSetting(
  raw: string | null | undefined,
  appSecret?: string,
  keyName?: string
): Promise<string | null> {
  if (!raw) return null;
  try {
    return await decryptSecret(raw, appSecret);
  } catch (err) {
    console.warn(
      JSON.stringify({
        message: "failed to decrypt setting",
        key: keyName ?? "unknown",
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return null;
  }
}

export async function getSecretSetting(
  db: D1Database,
  key: string,
  appSecret?: string
): Promise<string | null> {
  const raw = await getSetting(db, key);
  return decryptOptionalSetting(raw, appSecret, key);
}

export async function setSecretSetting(
  db: D1Database,
  key: string,
  plaintext: string,
  appSecret?: string
): Promise<void> {
  const encrypted = await encryptSecret(plaintext, appSecret);
  await setSetting(db, key, encrypted);
}

export interface RuntimeSecrets {
  APP_SECRET?: string;
  DASHBOARD_PASSWORD?: string;
  ALLOWED_EMAILS?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  BING_API_KEY?: string;
}

export function parseAllowedEmails(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(/[,\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes("@"));
}

export async function resolveGoogleClientConfigFromMap(
  settingsMap: Map<string, string>,
  secrets: RuntimeSecrets
): Promise<{
  clientId: string | null;
  clientSecret: string | null;
  source: "env" | "db" | "none";
}> {
  if (secrets.GOOGLE_CLIENT_ID && secrets.GOOGLE_CLIENT_SECRET) {
    return {
      clientId: secrets.GOOGLE_CLIENT_ID,
      clientSecret: secrets.GOOGLE_CLIENT_SECRET,
      source: "env",
    };
  }
  const clientId = settingsMap.get("google_client_id") ?? null;
  const clientSecret = await decryptOptionalSetting(
    settingsMap.get("google_client_secret"),
    secrets.APP_SECRET
  );
  if (clientId && clientSecret) {
    return { clientId, clientSecret, source: "db" };
  }
  return { clientId, clientSecret: null, source: "none" };
}

export async function resolveGoogleClientConfig(
  db: D1Database,
  secrets: RuntimeSecrets
): Promise<{
  clientId: string | null;
  clientSecret: string | null;
  source: "env" | "db" | "none";
}> {
  if (secrets.GOOGLE_CLIENT_ID && secrets.GOOGLE_CLIENT_SECRET) {
    return {
      clientId: secrets.GOOGLE_CLIENT_ID,
      clientSecret: secrets.GOOGLE_CLIENT_SECRET,
      source: "env",
    };
  }
  const map = await getSettingsMap(db, ["google_client_id", "google_client_secret"]);
  return resolveGoogleClientConfigFromMap(map, secrets);
}

export async function resolveBingApiKeyFromMap(
  settingsMap: Map<string, string>,
  secrets: RuntimeSecrets
): Promise<{ apiKey: string | null; source: "env" | "db" | "none" }> {
  const dbKey = await decryptOptionalSetting(
    settingsMap.get("bing_api_key"),
    secrets.APP_SECRET
  );
  if (dbKey) {
    return { apiKey: dbKey, source: "db" };
  }
  if (secrets.BING_API_KEY) {
    return { apiKey: secrets.BING_API_KEY, source: "env" };
  }
  return { apiKey: null, source: "none" };
}

export async function resolveBingApiKey(
  db: D1Database,
  secrets: RuntimeSecrets
): Promise<{ apiKey: string | null; source: "env" | "db" | "none" }> {
  const dbKey = await getSecretSetting(db, "bing_api_key", secrets.APP_SECRET);
  if (dbKey) {
    return { apiKey: dbKey, source: "db" };
  }
  if (secrets.BING_API_KEY) {
    return { apiKey: secrets.BING_API_KEY, source: "env" };
  }
  return { apiKey: null, source: "none" };
}

export async function parseGoogleTokensFromMap(
  settingsMap: Map<string, string>,
  appSecret?: string
): Promise<GoogleTokens | null> {
  const raw = await decryptOptionalSetting(settingsMap.get("google_oauth_tokens"), appSecret);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as GoogleTokens;
    if (!parsed.refreshToken) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function getGoogleTokens(
  db: D1Database,
  appSecret?: string
): Promise<GoogleTokens | null> {
  const raw = await getSecretSetting(db, "google_oauth_tokens", appSecret);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as GoogleTokens;
    if (!parsed.refreshToken) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function saveGoogleTokens(
  db: D1Database,
  tokens: GoogleTokens,
  appSecret?: string
): Promise<void> {
  await setSecretSetting(db, "google_oauth_tokens", JSON.stringify(tokens), appSecret);
}

export async function clearGoogleTokens(db: D1Database): Promise<void> {
  await deleteSetting(db, "google_oauth_tokens");
}
