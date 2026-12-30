import { fetchBingDailyStats, fetchBingSites, type BingSiteEntry } from "./bing";
import { addDaysUTC, displayNameFromDomain, formatDateUTC, normalizeDomain } from "./domain";
import {
  fetchGscDailyStats,
  fetchGscSites,
  getValidGoogleAccessToken,
  type DailyMetricPoint,
} from "./gsc";
import {
  parseGoogleTokensFromMap,
  resolveBingApiKeyFromMap,
  type RuntimeSecrets,
} from "./settings";

export const STALE_SYNC_MS = 5 * 60 * 1000;
export const MANUAL_SYNC_COOLDOWN_MS = 15 * 60 * 1000;
export const SITE_DISCOVERY_TTL_MS = 6 * 60 * 60 * 1000;
export const BING_RECHECK_TTL_MS = 6 * 60 * 60 * 1000;
export const GSC_FINALIZATION_OVERLAP_DAYS = 4;
export const GSC_MIN_RECHECK_DAYS = 5;
export const GSC_CONCURRENCY = 4;
export const BING_CONCURRENCY = 2;
export const MAX_EXTERNAL_FETCHES_PER_RUN = 42;
const SYNC_LOG_RETENTION = 50;
const D1_BATCH_CHUNK_SIZE = 80;

function isRootSiteUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.pathname === "/" || parsed.pathname === "";
  } catch {
    return false;
  }
}

/**
 * Ranks GSC properties for domain deduplication:
 * sc-domain: > root https:// > subpath https:// > root http:// > subpath http://
 */
export function rankGscSiteUrl(siteUrl: string): number {
  if (siteUrl.startsWith("sc-domain:")) return 0;
  const root = isRootSiteUrl(siteUrl);
  if (siteUrl.startsWith("https://")) return root ? 1 : 2;
  if (siteUrl.startsWith("http://")) return root ? 3 : 4;
  return 5;
}

/**
 * Ranks Bing Webmaster properties for domain deduplication:
 * root https:// > subpath https:// > root http:// > subpath http://
 */
export function rankBingSiteUrl(siteUrl: string): number {
  const root = isRootSiteUrl(siteUrl);
  if (siteUrl.startsWith("https://")) return root ? 0 : 1;
  if (siteUrl.startsWith("http://")) return root ? 2 : 3;
  return 4;
}

export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  const concurrency = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  const runners = Array.from({ length: concurrency }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

export interface SyncOptions {
  force?: boolean;
}

export interface SyncResult {
  status: "success" | "partial" | "error" | "skipped";
  reason?: "already_running" | "recently_synced" | "no_integrations";
  gscSitesSynced: number;
  bingSitesSynced: number;
  gscSitesSkipped: number;
  bingSitesSkipped: number;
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
  is_demo: number;
  updated_at: string;
}

interface LatestSyncLogRow {
  id: number;
  status: string;
  started_at: string;
  finished_at: string | null;
}

interface MetricCoverageRow {
  project_id: string;
  source: "gsc" | "bing";
  max_date: string;
}

export interface SyncMeta {
  gscDiscoveryAt?: string;
  bingDiscoveryAt?: string;
  bingCheckedAt?: string;
}

export function parseSyncMeta(raw?: string | null): SyncMeta {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const record = parsed as Record<string, unknown>;
    return {
      gscDiscoveryAt:
        typeof record.gscDiscoveryAt === "string" ? record.gscDiscoveryAt : undefined,
      bingDiscoveryAt:
        typeof record.bingDiscoveryAt === "string" ? record.bingDiscoveryAt : undefined,
      bingCheckedAt:
        typeof record.bingCheckedAt === "string" ? record.bingCheckedAt : undefined,
    };
  } catch {
    return {};
  }
}

export function isTimestampWithin(
  isoTimestamp: string | null | undefined,
  nowMs: number,
  ttlMs: number
): boolean {
  if (!isoTimestamp) return false;
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) return false;
  const age = nowMs - parsed;
  return age >= 0 && age < ttlMs;
}

/**
 * Computes the minimal GSC query window for a project:
 * - Full `lookbackDays` window on forced backfill or first sync (no existing data).
 * - Incremental overlap window on regular manual/cron syncs to cover GSC `dataState: "final"`
 *   finalization lag without re-fetching 90+ days of settled history.
 * - Ends at yesterday UTC because finalized daily data is never available for an in-progress day.
 */
export function computeGscFetchRange(params: {
  today: string;
  lookbackDays: number;
  existingMaxDate: string | null;
  force: boolean;
}): { startDate: string; endDate: string } {
  const endDate = addDaysUTC(params.today, -1);
  const requestedStart = addDaysUTC(params.today, -Math.max(1, params.lookbackDays));
  if (params.force || !params.existingMaxDate) {
    return { startDate: requestedStart, endDate };
  }

  const overlapFromLatest = addDaysUTC(params.existingMaxDate, -GSC_FINALIZATION_OVERLAP_DAYS);
  const recentWindow = addDaysUTC(params.today, -GSC_MIN_RECHECK_DAYS);
  const incrementalStart =
    overlapFromLatest < recentWindow ? overlapFromLatest : recentWindow;
  const startDate = incrementalStart > requestedStart ? incrementalStart : requestedStart;

  return { startDate, endDate };
}

/**
 * Determines whether previously stored GSC rows after the latest finalized date returned
 * by a `dataState: "final"` query should be pruned (for example, legacy preliminary rows
 * written by earlier `dataState: "all"` syncs).
 * Returns an exclusive date threshold (`DELETE ... WHERE date > threshold`), or null when
 * no pruning is required.
 */
export function computeGscPruneAfterDate(params: {
  rangeStartDate: string;
  existingMaxDate: string | null;
  returnedPoints: DailyMetricPoint[];
}): string | null {
  if (!params.existingMaxDate) return null;

  let latestReturned: string | null = null;
  for (const pt of params.returnedPoints) {
    if (!latestReturned || pt.date > latestReturned) {
      latestReturned = pt.date;
    }
  }

  if (latestReturned) {
    return params.existingMaxDate > latestReturned ? latestReturned : null;
  }

  // No finalized rows returned in [rangeStartDate, rangeEndDate]:
  // prune any previously stored rows that fall inside or beyond the queried window.
  return params.existingMaxDate >= params.rangeStartDate
    ? addDaysUTC(params.rangeStartDate, -1)
    : null;
}

/**
 * Determines whether a Bing per-site stats API call can be safely skipped to preserve Bing
 * Webmaster API quota. Bing publishes daily aggregates once per day (at freshest through
 * yesterday UTC), so re-querying a site that already has yesterday's data or was recently
 * checked returns identical history.
 */
export function shouldSkipBingProject(params: {
  yesterdayUtc: string;
  existingMaxDate: string | null;
  bingCheckedAt: string | null | undefined;
  projectUpdatedAt?: string | null;
  nowMs: number;
  triggerType: "manual" | "cron";
  force: boolean;
}): boolean {
  if (params.force) {
    return false;
  }
  if (params.existingMaxDate && params.existingMaxDate >= params.yesterdayUtc) {
    return true;
  }
  if (
    params.triggerType === "manual" &&
    isTimestampWithin(params.bingCheckedAt, params.nowMs, BING_RECHECK_TTL_MS)
  ) {
    // If the site has no metrics yet (e.g. brand-new vs zero-traffic site), only skip if
    // Bing was already checked AFTER this project was last linked/updated.
    if (!params.existingMaxDate) {
      if (!params.projectUpdatedAt || !params.bingCheckedAt) return false;
      const checkedMs = Date.parse(params.bingCheckedAt);
      const updatedMs = Date.parse(params.projectUpdatedAt);
      return Number.isFinite(checkedMs) && Number.isFinite(updatedMs) && checkedMs >= updatedMs;
    }
    return true;
  }
  return false;
}

export function shouldRunSiteDiscovery(params: {
  lastDiscoveryAt: string | null | undefined;
  existingSiteCount: number;
  nowMs: number;
  triggerType: "manual" | "cron";
  force: boolean;
}): boolean {
  if (params.force || params.triggerType === "cron" || params.existingSiteCount === 0) {
    return true;
  }
  return !isTimestampWithin(params.lastDiscoveryAt, params.nowMs, SITE_DISCOVERY_TTL_MS);
}

export function isMetricPointChanged(
  incoming: DailyMetricPoint,
  existing: DailyMetricPoint | undefined
): boolean {
  if (!existing) return true;
  if (existing.clicks !== incoming.clicks) return true;
  if (existing.impressions !== incoming.impressions) return true;
  if (Math.abs(existing.ctr - incoming.ctr) > 1e-6) return true;

  const existingPos = existing.position ?? null;
  const incomingPos = incoming.position ?? null;
  if (existingPos === null && incomingPos === null) return false;
  if (existingPos === null || incomingPos === null) return true;
  return Math.abs(existingPos - incomingPos) > 1e-4;
}

export function diffMetricPoints(
  incoming: DailyMetricPoint[],
  existingByDate: Map<string, DailyMetricPoint>
): DailyMetricPoint[] {
  const changed: DailyMetricPoint[] = [];
  for (const pt of incoming) {
    if (isMetricPointChanged(pt, existingByDate.get(pt.date))) {
      changed.push(pt);
    }
  }
  return changed;
}

async function runChunkedBatch(
  db: D1Database,
  statements: D1PreparedStatement[]
): Promise<void> {
  for (let i = 0; i < statements.length; i += D1_BATCH_CHUNK_SIZE) {
    await db.batch(statements.slice(i, i + D1_BATCH_CHUNK_SIZE));
  }
}

async function linkDiscoveredSites(
  db: D1Database,
  projectsByDomain: Map<string, ExistingProjectRow>,
  field: "gsc_site_url" | "bing_site_url",
  entries: Array<{ domain: string; siteUrl: string }>
): Promise<number> {
  if (entries.length === 0) return 0;

  const now = new Date().toISOString();
  const updateSql =
    field === "gsc_site_url"
      ? "UPDATE projects SET gsc_site_url = ?, is_demo = 0, updated_at = ? WHERE id = ?"
      : "UPDATE projects SET bing_site_url = ?, is_demo = 0, updated_at = ? WHERE id = ?";
  const updateStmt = db.prepare(updateSql);
  const insertSql =
    field === "gsc_site_url"
      ? `INSERT INTO projects (id, domain, display_name, gsc_site_url, bing_site_url, is_active, is_demo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)
         ON CONFLICT(domain) DO UPDATE SET
           gsc_site_url = excluded.gsc_site_url,
           is_demo = 0,
           updated_at = excluded.updated_at`
      : `INSERT INTO projects (id, domain, display_name, gsc_site_url, bing_site_url, is_active, is_demo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)
         ON CONFLICT(domain) DO UPDATE SET
           bing_site_url = excluded.bing_site_url,
           is_demo = 0,
           updated_at = excluded.updated_at`;
  const insertStmt = db.prepare(insertSql);

  const statements: D1PreparedStatement[] = [];

  for (const { domain, siteUrl } of entries) {
    const existing = projectsByDomain.get(domain);
    if (existing) {
      if (existing[field] === siteUrl && existing.is_demo === 0) {
        continue;
      }
      statements.push(updateStmt.bind(siteUrl, now, existing.id));
      existing[field] = siteUrl;
      existing.is_demo = 0;
      existing.updated_at = now;
    } else {
      const id = crypto.randomUUID();
      const displayName = displayNameFromDomain(domain);
      const gscSiteUrl = field === "gsc_site_url" ? siteUrl : null;
      const bingSiteUrl = field === "bing_site_url" ? siteUrl : null;
      statements.push(
        insertStmt.bind(id, domain, displayName, gscSiteUrl, bingSiteUrl, now, now)
      );
      projectsByDomain.set(domain, {
        id,
        domain,
        display_name: displayName,
        gsc_site_url: gscSiteUrl,
        bing_site_url: bingSiteUrl,
        is_active: 1,
        is_demo: 0,
        updated_at: now,
      });
    }
  }

  if (statements.length > 0) {
    await runChunkedBatch(db, statements);
  }
  return statements.length;
}

/**
 * Links already-fetched Bing sites (e.g. from key verification) into `projects`
 * without making an extra Bing API call and without writing unchanged rows.
 * Also records `bingDiscoveryAt` in `sync_meta` so an immediate follow-up sync
 * does not redundantly call `GetUserSites` again.
 */
export async function linkDiscoveredBingSites(
  db: D1Database,
  bingSites: BingSiteEntry[]
): Promise<number> {
  const [projectsBatch, metaBatch] = await db.batch([
    db.prepare(
      "SELECT id, domain, display_name, gsc_site_url, bing_site_url, is_active, is_demo, updated_at FROM projects"
    ),
    db.prepare("SELECT value FROM settings WHERE key = 'sync_meta'"),
  ]);

  const projectsByDomain = new Map<string, ExistingProjectRow>();
  for (const row of projectsBatch.results as ExistingProjectRow[]) {
    projectsByDomain.set(row.domain, row);
  }

  const sortedBingSites = [...bingSites].sort(
    (a, b) => rankBingSiteUrl(a.Url) - rankBingSiteUrl(b.Url)
  );
  const seenDomains = new Set<string>();
  const entries: Array<{ domain: string; siteUrl: string }> = [];
  for (const site of sortedBingSites) {
    const domain = normalizeDomain(site.Url);
    if (!domain || seenDomains.has(domain)) continue;
    seenDomains.add(domain);
    entries.push({ domain, siteUrl: site.Url });
  }

  const changed = await linkDiscoveredSites(db, projectsByDomain, "bing_site_url", entries);

  const now = new Date().toISOString();
  const metaRow = (metaBatch.results as Array<{ value: string }>)[0];
  const syncMeta = parseSyncMeta(metaRow?.value);
  syncMeta.bingDiscoveryAt = now;
  await db
    .prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES ('sync_meta', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
       WHERE settings.value != excluded.value`
    )
    .bind(JSON.stringify(syncMeta), now)
    .run();

  return changed;
}

interface FetchedMetricBatch {
  projectId: string;
  source: "gsc" | "bing";
  points: DailyMetricPoint[];
  hasExistingRows: boolean;
  pruneAfterDate?: string | null;
}

async function upsertChangedMetricsBatch(
  db: D1Database,
  batches: FetchedMetricBatch[]
): Promise<number> {
  const withPoints = batches.filter((b) => b.points.length > 0);
  const toPrune = batches.filter((b) => Boolean(b.pruneAfterDate));
  if (withPoints.length === 0 && toPrune.length === 0) return 0;

  // 1. Read existing rows for all batches that already have history in 1 D1 batch round-trip
  const selectStmt = db.prepare(
    `SELECT date, clicks, impressions, ctr, position
     FROM daily_metrics
     WHERE project_id = ? AND source = ? AND date >= ? AND date <= ?`
  );

  const batchesNeedingDiff: FetchedMetricBatch[] = [];
  const selectStatements: D1PreparedStatement[] = [];

  for (const batch of withPoints) {
    if (!batch.hasExistingRows) continue;
    let minDate = batch.points[0].date;
    let maxDate = batch.points[0].date;
    for (const pt of batch.points) {
      if (pt.date < minDate) minDate = pt.date;
      if (pt.date > maxDate) maxDate = pt.date;
    }
    batchesNeedingDiff.push(batch);
    selectStatements.push(selectStmt.bind(batch.projectId, batch.source, minDate, maxDate));
  }

  const existingMaps = new Map<FetchedMetricBatch, Map<string, DailyMetricPoint>>();
  if (selectStatements.length > 0) {
    for (let i = 0; i < selectStatements.length; i += D1_BATCH_CHUNK_SIZE) {
      const results = await db.batch(selectStatements.slice(i, i + D1_BATCH_CHUNK_SIZE));
      for (let j = 0; j < results.length; j += 1) {
        const batch = batchesNeedingDiff[i + j];
        const byDate = new Map<string, DailyMetricPoint>();
        for (const row of results[j].results as DailyMetricPoint[]) {
          byDate.set(row.date, row);
        }
        existingMaps.set(batch, byDate);
      }
    }
  }

  // 2. Diff all batches in memory and collect only genuinely new or modified rows
  const upsertStmt = db.prepare(
    `INSERT INTO daily_metrics (project_id, source, date, clicks, impressions, ctr, position)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, source, date) DO UPDATE SET
       clicks = excluded.clicks,
       impressions = excluded.impressions,
       ctr = excluded.ctr,
       position = excluded.position
     WHERE daily_metrics.clicks != excluded.clicks
        OR daily_metrics.impressions != excluded.impressions
        OR ABS(daily_metrics.ctr - excluded.ctr) > 1e-6
        OR (daily_metrics.position IS NULL) != (excluded.position IS NULL)
        OR (daily_metrics.position IS NOT NULL AND excluded.position IS NOT NULL AND ABS(daily_metrics.position - excluded.position) > 1e-4)`
  );

  const writeStatements: D1PreparedStatement[] = [];
  let upsertedCount = 0;
  for (const batch of withPoints) {
    const existingByDate = existingMaps.get(batch);
    const toWrite = existingByDate ? diffMetricPoints(batch.points, existingByDate) : batch.points;
    for (const pt of toWrite) {
      writeStatements.push(
        upsertStmt.bind(
          batch.projectId,
          batch.source,
          pt.date,
          pt.clicks,
          pt.impressions,
          pt.ctr,
          pt.position
        )
      );
      upsertedCount += 1;
    }
  }

  // 3. Prune stale unfinalized rows (e.g. legacy dataState: "all" rows beyond latest finalized date)
  if (toPrune.length > 0) {
    const deleteStmt = db.prepare(
      `DELETE FROM daily_metrics
       WHERE project_id = ? AND source = ? AND date > ?`
    );
    for (const batch of toPrune) {
      if (!batch.pruneAfterDate) continue;
      writeStatements.push(deleteStmt.bind(batch.projectId, batch.source, batch.pruneAfterDate));
    }
  }

  if (writeStatements.length === 0) return 0;

  await runChunkedBatch(db, writeStatements);
  return upsertedCount;
}

export async function syncAllSources(
  db: D1Database,
  secrets: RuntimeSecrets,
  triggerType: "manual" | "cron" = "manual",
  lookbackDays = 95,
  options: SyncOptions = {}
): Promise<SyncResult> {
  const force = options.force === true;
  const nowDate = new Date();
  const nowMs = nowDate.getTime();
  const startedAt = nowDate.toISOString();
  const today = formatDateUTC(nowDate);
  const yesterdayUtc = addDaysUTC(today, -1);

  // Pre-flight read (sync_logs + settings first, before scanning daily_metrics)
  const [latestLogRes, settingsRes] = await db.batch([
    db.prepare(
      "SELECT id, status, started_at, finished_at FROM sync_logs ORDER BY id DESC LIMIT 1"
    ),
    db.prepare(
      `SELECT key, value FROM settings
       WHERE key IN ('google_oauth_tokens', 'bing_api_key', 'google_client_id', 'google_client_secret', 'sync_meta')`
    ),
  ]);

  const latestLog = (latestLogRes.results as LatestSyncLogRow[])[0] ?? null;
  const settingsMap = new Map<string, string>();
  for (const row of settingsRes.results as Array<{ key: string; value: string }>) {
    settingsMap.set(row.key, row.value);
  }

  // 1. Prevent overlapping sync runs (0 API calls, 0 D1 writes, 0 metric scans)
  let staleRunningLogId: number | null = null;
  if (latestLog?.status === "running") {
    if (isTimestampWithin(latestLog.started_at, nowMs, STALE_SYNC_MS)) {
      return {
        status: "skipped",
        reason: "already_running",
        gscSitesSynced: 0,
        bingSitesSynced: 0,
        gscSitesSkipped: 0,
        bingSitesSkipped: 0,
        rowsUpserted: 0,
        errors: [],
        finishedAt: startedAt,
      };
    }
    staleRunningLogId = latestLog.id;
  }

  // 2. Check configured credentials from pre-fetched settings before scanning projects/metrics
  const [googleTokens, resolvedBing] = await Promise.all([
    parseGoogleTokensFromMap(settingsMap, secrets.APP_SECRET),
    resolveBingApiKeyFromMap(settingsMap, secrets),
  ]);
  const bingKey = resolvedBing.apiKey;
  const hasGscConfig = Boolean(googleTokens);
  const hasBingConfig = Boolean(bingKey);

  if (!hasGscConfig && !hasBingConfig) {
    return {
      status: "skipped",
      reason: "no_integrations",
      gscSitesSynced: 0,
      bingSitesSynced: 0,
      gscSitesSkipped: 0,
      bingSitesSkipped: 0,
      rowsUpserted: 0,
      errors: ["No Google Search Console or Bing integration configured"],
      finishedAt: startedAt,
    };
  }

  const [projectsRes, coverageRes] = await db.batch([
    db.prepare(
      "SELECT id, domain, display_name, gsc_site_url, bing_site_url, is_active, is_demo, updated_at FROM projects"
    ),
    db.prepare(
      "SELECT project_id, source, MAX(date) AS max_date FROM daily_metrics GROUP BY project_id, source"
    ),
  ]);

  const allProjects = projectsRes.results as ExistingProjectRow[];
  const coverageRows = coverageRes.results as MetricCoverageRow[];

  const projectsByDomain = new Map<string, ExistingProjectRow>();
  for (const p of allProjects) {
    projectsByDomain.set(p.domain, p);
  }

  const coverageMap = new Map<string, MetricCoverageRow>();
  for (const row of coverageRows) {
    coverageMap.set(`${row.project_id}:${row.source}`, row);
  }

  const activeRealBefore = allProjects.filter((p) => p.is_active === 1 && p.is_demo === 0);
  const gscSiteCountBefore = activeRealBefore.filter((p) => p.gsc_site_url).length;
  const bingSiteCountBefore = activeRealBefore.filter((p) => p.bing_site_url).length;
  const syncMeta = parseSyncMeta(settingsMap.get("sync_meta"));

  // 3. Respect manual cooldown unless forced or there are newly linked unsynced projects
  if (triggerType === "manual" && !force) {
    const needsInitialDiscovery =
      (hasGscConfig && gscSiteCountBefore === 0) ||
      (hasBingConfig && bingSiteCountBefore === 0);
    const latestSyncStartedMs = latestLog ? Date.parse(latestLog.started_at) : NaN;
    const hasNewlyLinkedUnsyncedProject = activeRealBefore.some((p) => {
      const missingMetric =
        (hasGscConfig && p.gsc_site_url && !coverageMap.has(`${p.id}:gsc`)) ||
        (hasBingConfig && p.bing_site_url && !coverageMap.has(`${p.id}:bing`));
      if (!missingMetric) return false;
      if (!Number.isFinite(latestSyncStartedMs)) return true;
      const updatedMs = Date.parse(p.updated_at);
      return !Number.isFinite(updatedMs) || updatedMs > latestSyncStartedMs;
    });
    const recentlyFinished =
      latestLog?.status === "success" &&
      isTimestampWithin(latestLog.finished_at ?? latestLog.started_at, nowMs, MANUAL_SYNC_COOLDOWN_MS);

    if (!needsInitialDiscovery && !hasNewlyLinkedUnsyncedProject && recentlyFinished) {
      return {
        status: "skipped",
        reason: "recently_synced",
        gscSitesSynced: 0,
        bingSitesSynced: 0,
        gscSitesSkipped: hasGscConfig ? gscSiteCountBefore : 0,
        bingSitesSkipped: hasBingConfig ? bingSiteCountBefore : 0,
        rowsUpserted: 0,
        errors: [],
        finishedAt: startedAt,
      };
    }
  }

  // If the entire instance missed > lookbackDays (e.g. outage or inactivity pause), expand lookback
  // up to 90 days so incremental GSC sync heals the gap instead of stranding permanent data holes.
  let effectiveLookbackDays = Math.max(1, Math.trunc(lookbackDays));
  if (!force && latestLog?.finished_at) {
    const lastFinishedMs = Date.parse(latestLog.finished_at);
    if (Number.isFinite(lastFinishedMs) && nowMs > lastFinishedMs) {
      const gapDays = Math.ceil((nowMs - lastFinishedMs) / (24 * 60 * 60 * 1000)) + GSC_FINALIZATION_OVERLAP_DAYS;
      if (gapDays > effectiveLookbackDays) {
        effectiveLookbackDays = Math.min(90, gapDays);
      }
    }
  }

  const runGscDiscovery =
    hasGscConfig &&
    shouldRunSiteDiscovery({
      lastDiscoveryAt: syncMeta.gscDiscoveryAt,
      existingSiteCount: gscSiteCountBefore,
      nowMs,
      triggerType,
      force,
    });
  const runBingDiscovery =
    hasBingConfig &&
    shouldRunSiteDiscovery({
      lastDiscoveryAt: syncMeta.bingDiscoveryAt,
      existingSiteCount: bingSiteCountBefore,
      nowMs,
      triggerType,
      force,
    });

  // If no discovery is needed and every active site would be skipped (e.g. Bing-only board already up to date),
  // avoid creating an empty sync_logs entry or calling any external API.
  const willCallGscStats = hasGscConfig && gscSiteCountBefore > 0;
  const willCallBingStats =
    hasBingConfig &&
    activeRealBefore.some((p) => {
      if (!p.bing_site_url) return false;
      const cov = coverageMap.get(`${p.id}:bing`);
      return !shouldSkipBingProject({
        yesterdayUtc,
        existingMaxDate: cov?.max_date ?? null,
        bingCheckedAt: syncMeta.bingCheckedAt,
        projectUpdatedAt: p.updated_at,
        nowMs,
        triggerType,
        force,
      });
    });

  if (!runGscDiscovery && !runBingDiscovery && !willCallGscStats && !willCallBingStats) {
    return {
      status: "skipped",
      reason: "recently_synced",
      gscSitesSynced: 0,
      bingSitesSynced: 0,
      gscSitesSkipped: 0,
      bingSitesSkipped: bingSiteCountBefore,
      rowsUpserted: 0,
      errors: [],
      finishedAt: startedAt,
    };
  }

  // Mark any stale running log as timed out and start the new sync log
  if (staleRunningLogId !== null) {
    await db
      .prepare(
        `UPDATE sync_logs
         SET finished_at = ?, status = 'error', error_message = COALESCE(error_message, 'Timed out or interrupted')
         WHERE id = ?`
      )
      .bind(startedAt, staleRunningLogId)
      .run();
  }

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
  let gscSitesSkipped = 0;
  let bingSitesSkipped = 0;
  let rowsUpserted = 0;
  let projectChanges = 0;
  let syncMetaDirty = false;
  let bingCheckedAny = false;
  let bingHadErrorsOrDeferrals = false;
  let externalFetchCount = 0;

  try {
    // Obtain Google access token lazily (only if we actually need to call GSC)
    let gscToken: string | null = null;
    if (hasGscConfig && (runGscDiscovery || willCallGscStats)) {
      try {
        const needsRefresh = !googleTokens?.accessToken || (googleTokens.expiresAt ?? 0) <= Date.now() + 120_000;
        if (needsRefresh) externalFetchCount += 1;
        gscToken = await getValidGoogleAccessToken(db, secrets, {
          tokens: googleTokens,
          settingsMap,
        });
      } catch (err) {
        errors.push(`Google auth: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 4 & 5. Discover & link GSC and Bing properties concurrently (when needed; 0 no-op writes)
    let gscEntries: Array<{ domain: string; siteUrl: string }> | null = null;
    let bingEntries: Array<{ domain: string; siteUrl: string }> | null = null;

    await Promise.all([
      (async () => {
        if (!gscToken || !runGscDiscovery) return;
        externalFetchCount += 1;
        try {
          const gscSites = await fetchGscSites(gscToken);
          // Prefer sc-domain: > root https:// > subpath https:// > root http:// > subpath http://
          const sorted = [...gscSites].sort(
            (a, b) => rankGscSiteUrl(a.siteUrl) - rankGscSiteUrl(b.siteUrl)
          );
          const seenDomains = new Set<string>();
          const entries: Array<{ domain: string; siteUrl: string }> = [];
          for (const site of sorted) {
            const domain = normalizeDomain(site.siteUrl);
            if (!domain || seenDomains.has(domain)) continue;
            seenDomains.add(domain);
            entries.push({ domain, siteUrl: site.siteUrl });
          }
          gscEntries = entries;
        } catch (err) {
          errors.push(`GSC sites: ${err instanceof Error ? err.message : String(err)}`);
        }
      })(),
      (async () => {
        if (!bingKey || !runBingDiscovery) return;
        externalFetchCount += 1;
        try {
          const bingSites = await fetchBingSites(bingKey);
          const sorted = [...bingSites].sort(
            (a, b) => rankBingSiteUrl(a.Url) - rankBingSiteUrl(b.Url)
          );
          const seenDomains = new Set<string>();
          const entries: Array<{ domain: string; siteUrl: string }> = [];
          for (const site of sorted) {
            const domain = normalizeDomain(site.Url);
            if (!domain || seenDomains.has(domain)) continue;
            seenDomains.add(domain);
            entries.push({ domain, siteUrl: site.Url });
          }
          bingEntries = entries;
        } catch (err) {
          errors.push(`Bing sites: ${err instanceof Error ? err.message : String(err)}`);
        }
      })(),
    ]);

    if (gscEntries) {
      projectChanges += await linkDiscoveredSites(db, projectsByDomain, "gsc_site_url", gscEntries);
      syncMeta.gscDiscoveryAt = new Date().toISOString();
      syncMetaDirty = true;
    }
    if (bingEntries) {
      projectChanges += await linkDiscoveredSites(
        db,
        projectsByDomain,
        "bing_site_url",
        bingEntries
      );
      syncMeta.bingDiscoveryAt = new Date().toISOString();
      syncMetaDirty = true;
    }

    // 6. Pull metrics for active non-demo projects with bounded concurrency & subrequest budget
    // (total simultaneous outbound fetches <= 5; total external fetches <= MAX_EXTERNAL_FETCHES_PER_RUN)
    const activeRealProjects = Array.from(projectsByDomain.values()).filter(
      (p) => p.is_active === 1 && p.is_demo === 0
    );

    const gscTasks: Array<{ project: ExistingProjectRow; siteUrl: string }> = [];
    const bingTasks: Array<{ project: ExistingProjectRow; siteUrl: string }> = [];
    let deferredCount = 0;

    for (const project of activeRealProjects) {
      if (gscToken && project.gsc_site_url) {
        if (externalFetchCount < MAX_EXTERNAL_FETCHES_PER_RUN) {
          externalFetchCount += 1;
          gscTasks.push({ project, siteUrl: project.gsc_site_url });
        } else {
          gscSitesSkipped += 1;
          deferredCount += 1;
        }
      }
      if (bingKey && project.bing_site_url) {
        const cov = coverageMap.get(`${project.id}:bing`);
        const skipBing = shouldSkipBingProject({
          yesterdayUtc,
          existingMaxDate: cov?.max_date ?? null,
          bingCheckedAt: syncMeta.bingCheckedAt,
          projectUpdatedAt: project.updated_at,
          nowMs,
          triggerType,
          force,
        });
        if (skipBing) {
          bingSitesSkipped += 1;
        } else if (externalFetchCount < MAX_EXTERNAL_FETCHES_PER_RUN) {
          externalFetchCount += 1;
          bingTasks.push({ project, siteUrl: project.bing_site_url });
        } else {
          bingSitesSkipped += 1;
          bingHadErrorsOrDeferrals = true;
          deferredCount += 1;
        }
      }
    }

    if (deferredCount > 0) {
      errors.push(
        `Subrequest budget reached (${MAX_EXTERNAL_FETCHES_PER_RUN}); deferred ${deferredCount} site request(s) to next sync`
      );
    }

    const fetchedBatches: FetchedMetricBatch[] = [];
    const gscPoolSize = bingTasks.length > 0 ? Math.min(GSC_CONCURRENCY, 3) : GSC_CONCURRENCY;

    await Promise.all([
      runWithConcurrency(gscTasks, gscPoolSize, async ({ project, siteUrl }) => {
        if (!gscToken) return;
        try {
          const cov = coverageMap.get(`${project.id}:gsc`);
          const range = computeGscFetchRange({
            today,
            lookbackDays: effectiveLookbackDays,
            existingMaxDate: cov?.max_date ?? null,
            force,
          });
          const points = await fetchGscDailyStats(gscToken, siteUrl, range.startDate, range.endDate);
          fetchedBatches.push({
            projectId: project.id,
            source: "gsc",
            points,
            hasExistingRows: Boolean(cov),
            pruneAfterDate: computeGscPruneAfterDate({
              rangeStartDate: range.startDate,
              existingMaxDate: cov?.max_date ?? null,
              returnedPoints: points,
            }),
          });
          gscSitesSynced += 1;
        } catch (err) {
          errors.push(
            `GSC ${project.domain}: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }),
      runWithConcurrency(bingTasks, BING_CONCURRENCY, async ({ project, siteUrl }) => {
        if (!bingKey) return;
        try {
          const cov = coverageMap.get(`${project.id}:bing`);
          const points = await fetchBingDailyStats(bingKey, siteUrl, yesterdayUtc);
          fetchedBatches.push({
            projectId: project.id,
            source: "bing",
            points,
            hasExistingRows: Boolean(cov),
          });
          bingSitesSynced += 1;
          bingCheckedAny = true;
        } catch (err) {
          bingHadErrorsOrDeferrals = true;
          errors.push(
            `Bing ${project.domain}: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }),
    ]);

    // 7. Single batched D1 diff read + chunked write for all changed rows across all sites
    rowsUpserted += await upsertChangedMetricsBatch(db, fetchedBatches);

    const finishedAt = new Date().toISOString();
    if (bingCheckedAny && !bingHadErrorsOrDeferrals) {
      syncMeta.bingCheckedAt = finishedAt;
      syncMetaDirty = true;
    }

    const status: SyncResult["status"] =
      errors.length === 0
        ? "success"
        : gscSitesSynced + bingSitesSynced > 0
          ? "partial"
          : "error";

    const finalizeStatements: D1PreparedStatement[] = [
      db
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
        ),
    ];

    if (syncMetaDirty) {
      finalizeStatements.push(
        db
          .prepare(
            `INSERT INTO settings (key, value, updated_at)
             VALUES ('sync_meta', ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
             WHERE settings.value != excluded.value`
          )
          .bind(JSON.stringify(syncMeta), finishedAt)
      );
    }

    if (logId > SYNC_LOG_RETENTION && logId % 20 === 0) {
      finalizeStatements.push(
        db.prepare("DELETE FROM sync_logs WHERE id <= ?").bind(logId - SYNC_LOG_RETENTION)
      );
    }

    await db.batch(finalizeStatements);

    console.log(
      JSON.stringify({
        message: "sync completed",
        triggerType,
        force,
        status,
        gscSitesSynced,
        bingSitesSynced,
        gscSitesSkipped,
        bingSitesSkipped,
        projectChanges,
        rowsUpserted,
        errorCount: errors.length,
      })
    );

    return {
      status,
      gscSitesSynced,
      bingSitesSynced,
      gscSitesSkipped,
      bingSitesSkipped,
      rowsUpserted,
      errors,
      finishedAt,
    };
  } catch (fatalErr) {
    const msg = fatalErr instanceof Error ? fatalErr.message : String(fatalErr);
    await db
      .prepare(
        `UPDATE sync_logs
         SET finished_at = ?, status = 'error', gsc_sites_synced = ?, bing_sites_synced = ?, rows_upserted = ?, error_message = ?
         WHERE id = ?`
      )
      .bind(
        new Date().toISOString(),
        gscSitesSynced,
        bingSitesSynced,
        rowsUpserted,
        [...errors, msg].join(" | ").slice(0, 2000),
        logId
      )
      .run()
      .catch(() => undefined);
    throw fatalErr;
  }
}
