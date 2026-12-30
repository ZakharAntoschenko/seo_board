import { addDaysUTC, formatDateUTC, parseBingDate } from "./domain";
import type { DailyMetricPoint } from "./gsc";

const BING_API_BASE = "https://ssl.bing.com/webmaster/api.svc/json";
const EXTERNAL_FETCH_TIMEOUT_MS = 12_000;

async function parseJsonSafe<T>(res: Response): Promise<{ data: T | null; rawText: string }> {
  const rawText = await res.text();
  if (!rawText) return { data: null, rawText: "" };
  try {
    return { data: JSON.parse(rawText) as T, rawText };
  } catch {
    return { data: null, rawText };
  }
}

export interface BingSiteEntry {
  Url: string;
  IsVerified: boolean;
}

interface BingErrorResponse {
  ErrorCode?: number;
  Message?: string;
}

export async function fetchBingSites(apiKey: string): Promise<BingSiteEntry[]> {
  const url = `${BING_API_BASE}/GetUserSites?apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
  });

  const { data: payload, rawText } = await parseJsonSafe<
    { d?: BingSiteEntry[] } & BingErrorResponse
  >(res);
  if (!res.ok || !payload || payload.Message) {
    throw new Error(
      payload?.Message || `Bing GetUserSites failed (${res.status}): ${rawText.slice(0, 160)}`
    );
  }

  return (payload.d ?? []).filter((site) => site.Url && site.IsVerified !== false);
}

interface BingTrafficRow {
  Clicks?: number;
  Impressions?: number;
  Date?: string;
}

export async function fetchBingDailyStats(
  apiKey: string,
  siteUrl: string,
  maxDate: string = addDaysUTC(formatDateUTC(new Date()), -1)
): Promise<DailyMetricPoint[]> {
  const url = `${BING_API_BASE}/GetRankAndTrafficStats?siteUrl=${encodeURIComponent(siteUrl)}&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
  });

  const { data: payload, rawText } = await parseJsonSafe<
    { d?: BingTrafficRow[] } & BingErrorResponse
  >(res);
  if (!res.ok || !payload || payload.Message) {
    throw new Error(
      payload?.Message ||
        `Bing GetRankAndTrafficStats failed for ${siteUrl} (${res.status}): ${rawText.slice(0, 160)}`
    );
  }

  const byDate = new Map<string, { clicks: number; impressions: number }>();
  for (const row of payload.d ?? []) {
    if (!row.Date) continue;
    const isoDate = parseBingDate(row.Date);
    if (!isoDate || isoDate > maxDate) continue;

    const existing = byDate.get(isoDate) ?? { clicks: 0, impressions: 0 };
    existing.clicks += Math.round(row.Clicks ?? 0);
    existing.impressions += Math.round(row.Impressions ?? 0);
    byDate.set(isoDate, existing);
  }

  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, stats]) => ({
      date,
      clicks: stats.clicks,
      impressions: stats.impressions,
      ctr: stats.impressions > 0 ? stats.clicks / stats.impressions : 0,
      position: null,
    }));
}
