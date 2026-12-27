import { fetchBingDailyStats, fetchBingSites } from "./bing";
import { addDaysUTC, displayNameFromDomain, formatDateUTC, normalizeDomain } from "./domain";
import { fetchGscDailyStats, fetchGscSites, getValidGoogleAccessToken, type DailyMetricPoint } from "./gsc";
import { resolveBingApiKey, type RuntimeSecrets } from "./settings";

export interface SyncResult {
  status: "success" | "partial" | "error";
  gscSitesSynced: number;
  bingSitesSynced: number;
  rowsUpserted: number;
  errors: string[];
  finishedAt: string;
}

interface ExistingProjectRow {
  id: string;
  domain: string;
  display_name: string;
  gsc_site_url: string | null;
  bing_site_url: string | null;
  is_active: number;
}

async function upsertProjectLink(
  db: D1Database,
  domain: string,
  field: "gsc_site_url" | "bing_site_url",
  siteUrl: string
): Promise<string> {
  const now = new Date().toISOString();
  const existing = await db
    .prepare("SELECT id FROM projects WHERE domain = ?")
    .bind(domain)
    .first<{ id: string }>();

  if (existing) {
    const sql =
      field === "gsc_site_url"
        ? "UPDATE projects SET gsc_site_url = ?, is_demo = 0, updated_at = ? WHERE id = ?"
        : "UPDATE projects SET bing_site_url = ?, is_demo = 0, updated_at = ? WHERE id = ?";
    await db.prepare(sql).bind(siteUrl, now, existing.id).run();
    return existing.id;
  }

  const id = crypto.randomUUID();
  const displayName = displayNameFromDomain(domain);
  await db
    .prepare(
      `INSERT INTO projects (id, domain, display_name, gsc_site_url, bing_site_url, is_active, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`
    )
    .bind(
      id,
      domain,
      displayName,
      field === "gsc_site_url" ? siteUrl : null,
      field === "bing_site_url" ? siteUrl : null,
      now,
      now
    )
    .run();
  return id;
}

async function batchUpsertMetrics(
  db: D1Database,
  projectId: string,
  source: "gsc" | "bing",
  points: DailyMetricPoint[]
): Promise<number> {
  if (points.length === 0) return 0;

  const stmt = db.prepare(
    `INSERT INTO daily_metrics (project_id, source, date, clicks, impressions, ctr, position)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, source, date) DO UPDATE SET
       clicks = excluded.clicks,
       impressions = excluded.impressions,
       ctr = excluded.ctr,
       position = excluded.position`
  );

  const CHUNK_SIZE = 80;
  let total = 0;
  for (let i = 0; i < points.length; i += CHUNK_SIZE) {
    const chunk = points.slice(i, i + CHUNK_SIZE);
    await db.batch(
      chunk.map((pt) =>
        stmt.bind(projectId, source, pt.date, pt.clicks, pt.impressions, pt.ctr, pt.position)
      )
    );
    total += chunk.length;
  }
  return total;
}

export async function syncAllSources(
  db: D1Database,
  secrets: RuntimeSecrets,
  triggerType: "manual" | "cron" = "manual",
  lookbackDays = 95
): Promise<SyncResult> {
  const startedAt = new Date().toISOString();
  const logInsert = await db
    .prepare(
      `INSERT INTO sync_logs (trigger_type, started_at, status)
       VALUES (?, ?, 'running')`
    )
    .bind(triggerType, startedAt)
    .run();
  const logId = logInsert.meta.last_row_id;

  const errors: string[] = [];
  let gscSitesSynced = 0;
  let bingSitesSynced = 0;
  let rowsUpserted = 0;

  const today = formatDateUTC(new Date());
  const startDate = addDaysUTC(today, -lookbackDays);

  let gscToken: string | null = null;
  let bingKey: string | null = null;

  try {
    gscToken = await getValidGoogleAccessToken(db, secrets);
  } catch (err) {
    errors.push(`Google auth: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    const resolved = await resolveBingApiKey(db, secrets);
    bingKey = resolved.apiKey;
  } catch (err) {
    errors.push(`Bing config: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 1. Discover & link GSC properties
  if (gscToken) {
    try {
      const gscSites = await fetchGscSites(gscToken);
      // Prefer sc-domain: over URL-prefix when both exist for the same normalized domain
      const sorted = [...gscSites].sort((a, b) => {
        const aIsDomain = a.siteUrl.startsWith("sc-domain:") ? 0 : 1;
        const bIsDomain = b.siteUrl.startsWith("sc-domain:") ? 0 : 1;
        return aIsDomain - bIsDomain;
      });
      const seenDomains = new Set<string>();
      for (const site of sorted) {
        const domain = normalizeDomain(site.siteUrl);
        if (!domain || seenDomains.has(domain)) continue;
        seenDomains.add(domain);
        await upsertProjectLink(db, domain, "gsc_site_url", site.siteUrl);
      }
    } catch (err) {
      errors.push(`GSC sites: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 2. Discover & link Bing properties
  if (bingKey) {
    try {
      const bingSites = await fetchBingSites(bingKey);
      const seenDomains = new Set<string>();
      for (const site of bingSites) {
        const domain = normalizeDomain(site.Url);
        if (!domain || seenDomains.has(domain)) continue;
        seenDomains.add(domain);
        await upsertProjectLink(db, domain, "bing_site_url", site.Url);
      }
    } catch (err) {
      errors.push(`Bing sites: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 3. Pull metrics for all active non-demo projects
  const projectsRes = await db
    .prepare(
      `SELECT id, domain, display_name, gsc_site_url, bing_site_url, is_active
       FROM projects
       WHERE is_active = 1 AND is_demo = 0`
    )
    .all<ExistingProjectRow>();

  for (const project of projectsRes.results) {
    if (gscToken && project.gsc_site_url) {
      try {
        const points = await fetchGscDailyStats(gscToken, project.gsc_site_url, startDate, today);
        rowsUpserted += await batchUpsertMetrics(db, project.id, "gsc", points);
        gscSitesSynced += 1;
      } catch (err) {
        errors.push(
          `GSC ${project.domain}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    if (bingKey && project.bing_site_url) {
      try {
        const points = await fetchBingDailyStats(bingKey, project.bing_site_url);
        rowsUpserted += await batchUpsertMetrics(db, project.id, "bing", points);
        bingSitesSynced += 1;
      } catch (err) {
        errors.push(
          `Bing ${project.domain}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  const finishedAt = new Date().toISOString();
  const status: SyncResult["status"] =
    errors.length === 0
      ? "success"
      : gscSitesSynced + bingSitesSynced > 0
        ? "partial"
        : "error";

  await db
    .prepare(
      `UPDATE sync_logs
       SET finished_at = ?, status = ?, gsc_sites_synced = ?, bing_sites_synced = ?, rows_upserted = ?, error_message = ?
       WHERE id = ?`
    )
    .bind(
      finishedAt,
      status,
      gscSitesSynced,
      bingSitesSynced,
      rowsUpserted,
      errors.length > 0 ? errors.join(" | ").slice(0, 2000) : null,
      logId
    )
    .run();

  console.log(
    JSON.stringify({
      message: "sync completed",
      triggerType,
      status,
      gscSitesSynced,
      bingSitesSynced,
      rowsUpserted,
      errorCount: errors.length,
    })
  );

  return {
    status,
    gscSitesSynced,
    bingSitesSynced,
    rowsUpserted,
    errors,
    finishedAt,
  };
}
