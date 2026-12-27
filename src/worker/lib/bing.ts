import { parseBingDate } from "./domain";
import type { DailyMetricPoint } from "./gsc";

const BING_API_BASE = "https://ssl.bing.com/webmaster/api.svc/json";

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
  });

  const payload = (await res.json()) as { d?: BingSiteEntry[] } & BingErrorResponse;
  if (!res.ok || payload.Message) {
    throw new Error(payload.Message || `Bing GetUserSites failed (${res.status})`);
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
  siteUrl: string
): Promise<DailyMetricPoint[]> {
  const url = `${BING_API_BASE}/GetRankAndTrafficStats?siteUrl=${encodeURIComponent(siteUrl)}&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
  });

  const payload = (await res.json()) as { d?: BingTrafficRow[] } & BingErrorResponse;
  if (!res.ok || payload.Message) {
    throw new Error(
      payload.Message || `Bing GetRankAndTrafficStats failed for ${siteUrl} (${res.status})`
    );
  }

  const byDate = new Map<string, { clicks: number; impressions: number }>();
  for (const row of payload.d ?? []) {
    if (!row.Date) continue;
    const isoDate = parseBingDate(row.Date);
    if (!isoDate) continue;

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
