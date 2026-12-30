import { addDaysUTC, enumerateDatesUTC, formatDateUTC } from "./domain";

export type SourceFilter = "all" | "gsc" | "bing";

export interface SparklinePoint {
  date: string;
  clicks: number;
  impressions: number;
  gscClicks: number;
  bingClicks: number;
  gscImpressions: number;
  bingImpressions: number;
  gscPending: boolean;
  bingPending: boolean;
}

export interface SourceSummary {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
}

export interface ProjectOverview {
  id: string;
  domain: string;
  displayName: string;
  gscSiteUrl: string | null;
  bingSiteUrl: string | null;
  isDemo: boolean;
  clicks: number;
  prevClicks: number;
  clicksDeltaPct: number | null;
  impressions: number;
  prevImpressions: number;
  impressionsDeltaPct: number | null;
  ctr: number;
  prevCtr: number;
  ctrDeltaPp: number;
  position: number | null;
  prevPosition: number | null;
  positionDelta: number | null;
  breakdown: {
    gsc: SourceSummary;
    bing: SourceSummary;
  };
  sparkline: SparklinePoint[];
}

export interface OverviewResponse {
  days: number;
  source: SourceFilter;
  dateRange: {
    startDate: string;
    endDate: string;
    prevStartDate: string;
    prevEndDate: string;
  };
  freshness: {
    gscLatestDate: string | null;
    bingLatestDate: string | null;
  };
  portfolio: {
    clicks: number;
    prevClicks: number;
    clicksDeltaPct: number | null;
    impressions: number;
    prevImpressions: number;
    impressionsDeltaPct: number | null;
    ctr: number;
    prevCtr: number;
    ctrDeltaPp: number;
    position: number | null;
    prevPosition: number | null;
    positionDelta: number | null;
    gscClicks: number;
    bingClicks: number;
    gscImpressions: number;
    bingImpressions: number;
    dailySeries: SparklinePoint[];
  };
  projects: ProjectOverview[];
  hasDemoData: boolean;
}

interface MetricRow {
  project_id: string;
  source: "gsc" | "bing";
  date: string;
  clicks: number;
  impressions: number;
  position: number | null;
}

interface ProjectRow {
  id: string;
  domain: string;
  display_name: string;
  gsc_site_url: string | null;
  bing_site_url: string | null;
  is_demo: number;
}

interface AggBucket {
  clicks: number;
  impressions: number;
  weightedPosSum: number;
  weightedPosDenom: number;
}

function emptyBucket(): AggBucket {
  return { clicks: 0, impressions: 0, weightedPosSum: 0, weightedPosDenom: 0 };
}

function addToBucket(
  bucket: AggBucket,
  clicks: number,
  impressions: number,
  position: number | null
): void {
  bucket.clicks += clicks;
  bucket.impressions += impressions;
  if (position !== null && Number.isFinite(position) && position > 0) {
    const weight = impressions > 0 ? impressions : 1;
    bucket.weightedPosSum += position * weight;
    bucket.weightedPosDenom += weight;
  }
}

function finalizeBucket(bucket: AggBucket): SourceSummary {
  return {
    clicks: bucket.clicks,
    impressions: bucket.impressions,
    ctr: bucket.impressions > 0 ? bucket.clicks / bucket.impressions : 0,
    position:
      bucket.weightedPosDenom > 0
        ? Number((bucket.weightedPosSum / bucket.weightedPosDenom).toFixed(2))
        : null,
  };
}

function pctDelta(current: number, previous: number): number | null {
  if (previous <= 0) {
    return current > 0 ? 100 : null;
  }
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

function maxIsoDate(dates: Array<string | null | undefined>): string | null {
  let max: string | null = null;
  for (const d of dates) {
    if (d && (!max || d > max)) {
      max = d;
    }
  }
  return max;
}

export function resolvePendingFlags(params: {
  date: string;
  hasGscSource: boolean;
  hasBingSource: boolean;
  gscLatestDate: string | null;
  bingLatestDate: string | null;
}): { gscPending: boolean; bingPending: boolean } {
  // When one source has finalized data and the other has never reported any rows yet,
  // do not flag the entire historical window as pending (which would hide charts/sparklines/avg).
  const bothEmpty = params.gscLatestDate === null && params.bingLatestDate === null;
  return {
    gscPending:
      params.hasGscSource &&
      (params.gscLatestDate === null ? bothEmpty : params.date > params.gscLatestDate),
    bingPending:
      params.hasBingSource &&
      (params.bingLatestDate === null ? bothEmpty : params.date > params.bingLatestDate),
  };
}

export async function buildPortfolioOverview(
  db: D1Database,
  days: number,
  source: SourceFilter
): Promise<OverviewResponse> {
  const safeDays = Math.min(Math.max(Math.trunc(days), 7), 180);
  const todayUtc = formatDateUTC(new Date());
  const yesterdayUtc = addDaysUTC(todayUtc, -1);

  const [projectsBatch, latestBatch] = await db.batch([
    db.prepare(
      `SELECT id, domain, display_name, gsc_site_url, bing_site_url, is_demo
       FROM projects
       WHERE is_active = 1
       ORDER BY display_name ASC`
    ),
    db.prepare(
      `SELECT m.source, MAX(m.date) AS max_date
       FROM daily_metrics m
       INNER JOIN projects p ON p.id = m.project_id
       WHERE p.is_active = 1 AND m.date <= ?
       GROUP BY m.source`
    ).bind(yesterdayUtc),
  ]);

  const activeProjects = projectsBatch.results as ProjectRow[];
  const hasDemoData = activeProjects.some((p) => p.is_demo === 1);

  let gscLatestDate: string | null = null;
  let bingLatestDate: string | null = null;
  for (const r of latestBatch.results as Array<{ source: "gsc" | "bing"; max_date: string | null }>) {
    if (r.source === "gsc") gscLatestDate = r.max_date;
    if (r.source === "bing") bingLatestDate = r.max_date;
  }

  const relevantLatest =
    source === "gsc"
      ? gscLatestDate
      : source === "bing"
        ? bingLatestDate
        : maxIsoDate([gscLatestDate, bingLatestDate]);

  // For real data, extend the chart window through yesterday UTC so reporting lags
  // from finalized GSC or Bing data are explicitly visible as pending instead of silently hidden.
  const endDate = hasDemoData
    ? (relevantLatest ?? addDaysUTC(todayUtc, -2))
    : yesterdayUtc;

  const startDate = addDaysUTC(endDate, -(safeDays - 1));
  const prevEndDate = addDaysUTC(startDate, -1);
  const prevStartDate = addDaysUTC(prevEndDate, -(safeDays - 1));

  // Per-source KPI windows anchored to each source's latest available date so period-over-period
  // deltas compare equal numbers of reported days (avoiding fake negative drops on lagging days).
  const gscEnd = gscLatestDate ?? endDate;
  const gscStart = addDaysUTC(gscEnd, -(safeDays - 1));
  const gscPrevEnd = addDaysUTC(gscStart, -1);
  const gscPrevStart = addDaysUTC(gscPrevEnd, -(safeDays - 1));

  const bingEnd = bingLatestDate ?? endDate;
  const bingStart = addDaysUTC(bingEnd, -(safeDays - 1));
  const bingPrevEnd = addDaysUTC(bingStart, -1);
  const bingPrevStart = addDaysUTC(bingPrevEnd, -(safeDays - 1));

  const queryMinDate = [prevStartDate, gscPrevStart, bingPrevStart].sort()[0];
  const queryMaxDate = maxIsoDate([endDate, gscEnd, bingEnd]) ?? endDate;
  const dates = enumerateDatesUTC(startDate, endDate);

  const hasAnyMetrics =
    activeProjects.length > 0 && (gscLatestDate !== null || bingLatestDate !== null);

  const metricRows: MetricRow[] = hasAnyMetrics
    ? (
        await db
          .prepare(
            `SELECT m.project_id, m.source, m.date, m.clicks, m.impressions, m.position
             FROM daily_metrics m
             INNER JOIN projects p ON p.id = m.project_id
             WHERE p.is_active = 1 AND m.date >= ? AND m.date <= ?`
          )
          .bind(queryMinDate, queryMaxDate)
          .all<MetricRow>()
      ).results
    : [];

  const curSelected = new Map<string, AggBucket>();
  const prevSelected = new Map<string, AggBucket>();
  const curGsc = new Map<string, AggBucket>();
  const curBing = new Map<string, AggBucket>();
  const projectDaily = new Map<string, Map<string, SparklinePoint>>();

  const portfolioCur = emptyBucket();
  const portfolioPrev = emptyBucket();
  let portfolioGscClicks = 0;
  let portfolioBingClicks = 0;
  let portfolioGscImpressions = 0;
  let portfolioBingImpressions = 0;

  const hasGscProjects =
    activeProjects.some((p) => Boolean(p.gsc_site_url)) || gscLatestDate !== null;
  const hasBingProjects =
    activeProjects.some((p) => Boolean(p.bing_site_url)) || bingLatestDate !== null;

  const portfolioDailyMap = new Map<string, SparklinePoint>();
  for (const d of dates) {
    const pending = resolvePendingFlags({
      date: d,
      hasGscSource: hasGscProjects,
      hasBingSource: hasBingProjects,
      gscLatestDate,
      bingLatestDate,
    });
    portfolioDailyMap.set(d, {
      date: d,
      clicks: 0,
      impressions: 0,
      gscClicks: 0,
      bingClicks: 0,
      gscImpressions: 0,
      bingImpressions: 0,
      gscPending: pending.gscPending,
      bingPending: pending.bingPending,
    });
  }

  for (const p of activeProjects) {
    curSelected.set(p.id, emptyBucket());
    prevSelected.set(p.id, emptyBucket());
    curGsc.set(p.id, emptyBucket());
    curBing.set(p.id, emptyBucket());
    const pHasGsc = Boolean(p.gsc_site_url);
    const pHasBing = Boolean(p.bing_site_url);
    const map = new Map<string, SparklinePoint>();
    for (const d of dates) {
      const pending = resolvePendingFlags({
        date: d,
        hasGscSource: pHasGsc,
        hasBingSource: pHasBing,
        gscLatestDate,
        bingLatestDate,
      });
      map.set(d, {
        date: d,
        clicks: 0,
        impressions: 0,
        gscClicks: 0,
        bingClicks: 0,
        gscImpressions: 0,
        bingImpressions: 0,
        gscPending: pending.gscPending,
        bingPending: pending.bingPending,
      });
    }
    projectDaily.set(p.id, map);
  }

  for (const row of metricRows) {
    const matchesSource = source === "all" || row.source === source;

    // 1. Daily chart series (strictly within the shared chart window [startDate, endDate])
    if (row.date >= startDate && row.date <= endDate) {
      const pDay = projectDaily.get(row.project_id)?.get(row.date);
      const gDay = portfolioDailyMap.get(row.date);
      if (pDay) {
        if (row.source === "gsc") {
          pDay.gscClicks += row.clicks;
          pDay.gscImpressions += row.impressions;
        } else {
          pDay.bingClicks += row.clicks;
          pDay.bingImpressions += row.impressions;
        }
        if (matchesSource) {
          pDay.clicks += row.clicks;
          pDay.impressions += row.impressions;
        }
      }
      if (gDay) {
        if (row.source === "gsc") {
          gDay.gscClicks += row.clicks;
          gDay.gscImpressions += row.impressions;
        } else {
          gDay.bingClicks += row.clicks;
          gDay.bingImpressions += row.impressions;
        }
        if (matchesSource) {
          gDay.clicks += row.clicks;
          gDay.impressions += row.impressions;
        }
      }
    }

    // 2. Fair per-source KPI & delta aggregation (full N available days vs previous N days)
    const srcStart = row.source === "gsc" ? gscStart : bingStart;
    const srcEnd = row.source === "gsc" ? gscEnd : bingEnd;
    const srcPrevStart = row.source === "gsc" ? gscPrevStart : bingPrevStart;
    const srcPrevEnd = row.source === "gsc" ? gscPrevEnd : bingPrevEnd;

    const isSrcCurrent = row.date >= srcStart && row.date <= srcEnd;
    const isSrcPrev = row.date >= srcPrevStart && row.date <= srcPrevEnd;

    if (isSrcCurrent) {
      if (row.source === "gsc") {
        const b = curGsc.get(row.project_id);
        if (b) addToBucket(b, row.clicks, row.impressions, row.position);
        portfolioGscClicks += row.clicks;
        portfolioGscImpressions += row.impressions;
      } else {
        const b = curBing.get(row.project_id);
        if (b) addToBucket(b, row.clicks, row.impressions, row.position);
        portfolioBingClicks += row.clicks;
        portfolioBingImpressions += row.impressions;
      }

      if (matchesSource) {
        const curB = curSelected.get(row.project_id);
        if (curB) addToBucket(curB, row.clicks, row.impressions, row.position);
        addToBucket(portfolioCur, row.clicks, row.impressions, row.position);
      }
    } else if (isSrcPrev && matchesSource) {
      const prevB = prevSelected.get(row.project_id);
      if (prevB) addToBucket(prevB, row.clicks, row.impressions, row.position);
      addToBucket(portfolioPrev, row.clicks, row.impressions, row.position);
    }
  }

  const projects: ProjectOverview[] = activeProjects.map((p) => {
    const cur = finalizeBucket(curSelected.get(p.id) ?? emptyBucket());
    const prev = finalizeBucket(prevSelected.get(p.id) ?? emptyBucket());
    const gsc = finalizeBucket(curGsc.get(p.id) ?? emptyBucket());
    const bing = finalizeBucket(curBing.get(p.id) ?? emptyBucket());
    const dailyMap = projectDaily.get(p.id);

    return {
      id: p.id,
      domain: p.domain,
      displayName: p.display_name,
      gscSiteUrl: p.gsc_site_url,
      bingSiteUrl: p.bing_site_url,
      isDemo: p.is_demo === 1,
      clicks: cur.clicks,
      prevClicks: prev.clicks,
      clicksDeltaPct: pctDelta(cur.clicks, prev.clicks),
      impressions: cur.impressions,
      prevImpressions: prev.impressions,
      impressionsDeltaPct: pctDelta(cur.impressions, prev.impressions),
      ctr: cur.ctr,
      prevCtr: prev.ctr,
      ctrDeltaPp: Number(((cur.ctr - prev.ctr) * 100).toFixed(2)),
      position: cur.position,
      prevPosition: prev.position,
      positionDelta:
        cur.position !== null && prev.position !== null
          ? Number((cur.position - prev.position).toFixed(2))
          : null,
      breakdown: { gsc, bing },
      sparkline: dates.map((d) => dailyMap?.get(d)!),
    };
  });

  projects.sort((a, b) => b.clicks - a.clicks);

  const pCur = finalizeBucket(portfolioCur);
  const pPrev = finalizeBucket(portfolioPrev);

  return {
    days: safeDays,
    source,
    dateRange: {
      startDate,
      endDate,
      prevStartDate,
      prevEndDate,
    },
    freshness: {
      gscLatestDate,
      bingLatestDate,
    },
    portfolio: {
      clicks: pCur.clicks,
      prevClicks: pPrev.clicks,
      clicksDeltaPct: pctDelta(pCur.clicks, pPrev.clicks),
      impressions: pCur.impressions,
      prevImpressions: pPrev.impressions,
      impressionsDeltaPct: pctDelta(pCur.impressions, pPrev.impressions),
      ctr: pCur.ctr,
      prevCtr: pPrev.ctr,
      ctrDeltaPp: Number(((pCur.ctr - pPrev.ctr) * 100).toFixed(2)),
      position: pCur.position,
      prevPosition: pPrev.position,
      positionDelta:
        pCur.position !== null && pPrev.position !== null
          ? Number((pCur.position - pPrev.position).toFixed(2))
          : null,
      gscClicks: portfolioGscClicks,
      bingClicks: portfolioBingClicks,
      gscImpressions: portfolioGscImpressions,
      bingImpressions: portfolioBingImpressions,
      dailySeries: dates.map((d) => portfolioDailyMap.get(d)!),
    },
    projects,
    hasDemoData,
  };
}
