import type { OverviewResponse, ProjectOverview, SourceFilter, SparklinePoint } from "../types";

export type HighlightKind =
  | "needs_attention"
  | "top_mover"
  | "ctr_opportunity"
  | "recent_surge"
  | "recent_drop"
  | "bing_standout"
  | "peak_day";

export type HighlightTone = "negative" | "positive" | "opportunity" | "info";

export interface HighlightMetrics {
  clicks?: number;
  prevClicks?: number;
  clicksDelta?: number;
  clicksDeltaPct?: number;
  impressions?: number;
  impressionsDeltaPct?: number;
  ctr?: number;
  ctrDeltaPp?: number;
  position?: number;
  positionDelta?: number;
  recentDailyAvg?: number;
  baselineDailyAvg?: number;
  recentChangePct?: number;
  recentDays?: number;
  bingSharePct?: number;
  bingClicks?: number;
  peakDate?: string;
  peakClicks?: number;
  avgDailyClicks?: number;
  peakAboveAvgPct?: number;
  windowDays?: number;
}

export interface PortfolioHighlight {
  id: string;
  kind: HighlightKind;
  tone: HighlightTone;
  score: number;
  projectId: string | null;
  domain: string | null;
  displayName: string | null;
  metrics: HighlightMetrics;
}

interface DailyClickPoint {
  date: string;
  clicks: number;
}

function getFinalizedProjectClicks(
  project: ProjectOverview,
  source: SourceFilter
): DailyClickPoint[] {
  const result: DailyClickPoint[] = [];
  const hasGsc = Boolean(project.gscSiteUrl) || project.breakdown.gsc.clicks > 0;
  const hasBing = Boolean(project.bingSiteUrl) || project.breakdown.bing.clicks > 0;

  for (const pt of project.sparkline) {
    if (source === "gsc") {
      if (pt.gscPending) continue;
      result.push({ date: pt.date, clicks: pt.gscClicks });
    } else if (source === "bing") {
      if (pt.bingPending) continue;
      result.push({ date: pt.date, clicks: pt.bingClicks });
    } else {
      if ((hasGsc && pt.gscPending) || (hasBing && pt.bingPending)) continue;
      result.push({ date: pt.date, clicks: pt.clicks });
    }
  }
  return result;
}

function getFinalizedPortfolioClicks(
  series: SparklinePoint[],
  source: SourceFilter
): DailyClickPoint[] {
  const result: DailyClickPoint[] = [];
  for (const pt of series) {
    if (source === "gsc") {
      if (pt.gscPending) continue;
      result.push({ date: pt.date, clicks: pt.gscClicks });
    } else if (source === "bing") {
      if (pt.bingPending) continue;
      result.push({ date: pt.date, clicks: pt.bingClicks });
    } else {
      if (pt.gscPending || pt.bingPending) continue;
      result.push({ date: pt.date, clicks: pt.clicks });
    }
  }
  return result;
}

function impactWeight(volume: number): number {
  return Math.log10(Math.max(volume, 10));
}

function detectDrops(projects: ProjectOverview[], windowDays: number): PortfolioHighlight[] {
  const candidates: PortfolioHighlight[] = [];
  for (const p of projects) {
    const clicksDelta = p.clicks - p.prevClicks;
    const lostClicks = -clicksDelta;
    const hasClickDrop =
      p.prevClicks >= 25 &&
      p.clicksDeltaPct !== null &&
      p.clicksDeltaPct <= -6 &&
      lostClicks >= 15;

    const hasPosDrop =
      p.impressions >= 500 &&
      p.position !== null &&
      p.positionDelta !== null &&
      p.positionDelta >= 1.5 &&
      p.clicksDeltaPct !== null &&
      p.clicksDeltaPct < 0;

    if (!hasClickDrop && !hasPosDrop) continue;

    const dropPct = Math.abs(p.clicksDeltaPct ?? 0);
    const posBonus = p.positionDelta !== null && p.positionDelta > 0 ? p.positionDelta * 4 : 0;
    const score = (dropPct + posBonus) * impactWeight(Math.max(p.prevClicks, 25));

    candidates.push({
      id: `needs_attention:${p.id}`,
      kind: "needs_attention",
      tone: "negative",
      score,
      projectId: p.id,
      domain: p.domain,
      displayName: p.displayName,
      metrics: {
        clicks: p.clicks,
        prevClicks: p.prevClicks,
        clicksDelta,
        clicksDeltaPct: p.clicksDeltaPct ?? undefined,
        position: p.position ?? undefined,
        positionDelta: p.positionDelta ?? undefined,
        windowDays,
      },
    });
  }
  return candidates.sort((a, b) => b.score - a.score);
}

function detectTopMovers(projects: ProjectOverview[], windowDays: number): PortfolioHighlight[] {
  const candidates: PortfolioHighlight[] = [];
  for (const p of projects) {
    const clicksDelta = p.clicks - p.prevClicks;
    if (
      p.clicks < 30 ||
      p.prevClicks < 15 ||
      p.clicksDeltaPct === null ||
      p.clicksDeltaPct < 8 ||
      clicksDelta < 15
    ) {
      continue;
    }

    const score = p.clicksDeltaPct * impactWeight(p.clicks);
    candidates.push({
      id: `top_mover:${p.id}`,
      kind: "top_mover",
      tone: "positive",
      score,
      projectId: p.id,
      domain: p.domain,
      displayName: p.displayName,
      metrics: {
        clicks: p.clicks,
        prevClicks: p.prevClicks,
        clicksDelta,
        clicksDeltaPct: p.clicksDeltaPct,
        position: p.position ?? undefined,
        positionDelta: p.positionDelta ?? undefined,
        windowDays,
      },
    });
  }
  return candidates.sort((a, b) => b.score - a.score);
}

function detectCtrOpportunities(
  projects: ProjectOverview[],
  windowDays: number
): PortfolioHighlight[] {
  const candidates: PortfolioHighlight[] = [];
  for (const p of projects) {
    if (p.impressions < 1000 || p.impressionsDeltaPct === null || p.impressionsDeltaPct < 12) {
      continue;
    }

    const ctrLagging =
      p.ctrDeltaPp <= -0.15 ||
      (p.impressionsDeltaPct >= 20 &&
        (p.clicksDeltaPct === null || p.clicksDeltaPct < p.impressionsDeltaPct * 0.45));

    if (!ctrLagging) continue;

    const score =
      (p.impressionsDeltaPct + Math.abs(Math.min(0, p.ctrDeltaPp)) * 20) *
      impactWeight(p.impressions / 10);

    candidates.push({
      id: `ctr_opportunity:${p.id}`,
      kind: "ctr_opportunity",
      tone: "opportunity",
      score,
      projectId: p.id,
      domain: p.domain,
      displayName: p.displayName,
      metrics: {
        impressions: p.impressions,
        impressionsDeltaPct: p.impressionsDeltaPct,
        ctr: p.ctr,
        ctrDeltaPp: p.ctrDeltaPp,
        clicks: p.clicks,
        clicksDeltaPct: p.clicksDeltaPct ?? undefined,
        windowDays,
      },
    });
  }
  return candidates.sort((a, b) => b.score - a.score);
}

function detectRecentMomentum(
  projects: ProjectOverview[],
  source: SourceFilter,
  windowDays: number
): { surges: PortfolioHighlight[]; drops: PortfolioHighlight[] } {
  const surges: PortfolioHighlight[] = [];
  const drops: PortfolioHighlight[] = [];
  if (windowDays < 14) {
    return { surges, drops };
  }

  const recentDays = 7;
  for (const p of projects) {
    const finalized = getFinalizedProjectClicks(p, source);
    if (finalized.length < 14) continue;

    const recentSlice = finalized.slice(-recentDays);
    const baselineSlice = finalized.slice(0, -recentDays);
    if (baselineSlice.length < 7) continue;

    const recentTotal = recentSlice.reduce((sum, pt) => sum + pt.clicks, 0);
    const baselineTotal = baselineSlice.reduce((sum, pt) => sum + pt.clicks, 0);

    const recentDailyAvg = recentTotal / recentSlice.length;
    const baselineDailyAvg = baselineTotal / baselineSlice.length;

    if (baselineDailyAvg < 5 && recentTotal < 35) continue;
    if (baselineDailyAvg <= 0) continue;

    const recentChangePct = Number(
      (((recentDailyAvg - baselineDailyAvg) / baselineDailyAvg) * 100).toFixed(1)
    );
    const expectedRecentTotal = baselineDailyAvg * recentSlice.length;
    const absoluteSwing = Math.abs(recentTotal - expectedRecentTotal);

    if (Math.abs(recentChangePct) < 16 || absoluteSwing < 25) continue;

    const score = Math.abs(recentChangePct) * impactWeight(Math.max(recentTotal, expectedRecentTotal));
    const isSurge = recentChangePct > 0;

    const item: PortfolioHighlight = {
      id: `${isSurge ? "recent_surge" : "recent_drop"}:${p.id}`,
      kind: isSurge ? "recent_surge" : "recent_drop",
      tone: isSurge ? "positive" : "negative",
      score,
      projectId: p.id,
      domain: p.domain,
      displayName: p.displayName,
      metrics: {
        recentDailyAvg: Number(recentDailyAvg.toFixed(1)),
        baselineDailyAvg: Number(baselineDailyAvg.toFixed(1)),
        recentChangePct,
        recentDays,
        windowDays,
      },
    };

    if (isSurge) {
      surges.push(item);
    } else {
      drops.push(item);
    }
  }

  surges.sort((a, b) => b.score - a.score);
  drops.sort((a, b) => b.score - a.score);
  return { surges, drops };
}

function detectBingStandouts(
  projects: ProjectOverview[],
  source: SourceFilter,
  windowDays: number
): PortfolioHighlight[] {
  if (source !== "all") return [];

  const candidates: PortfolioHighlight[] = [];
  for (const p of projects) {
    const gscClicks = p.breakdown.gsc.clicks;
    const bingClicks = p.breakdown.bing.clicks;
    const combined = gscClicks + bingClicks;
    if (gscClicks <= 0 || bingClicks < 50 || combined <= 0) continue;

    const bingSharePct = Math.round((bingClicks / combined) * 100);
    if (bingSharePct < 18) continue;

    const score = bingSharePct * impactWeight(bingClicks);
    candidates.push({
      id: `bing_standout:${p.id}`,
      kind: "bing_standout",
      tone: "info",
      score,
      projectId: p.id,
      domain: p.domain,
      displayName: p.displayName,
      metrics: {
        bingSharePct,
        bingClicks,
        clicks: combined,
        windowDays,
      },
    });
  }
  return candidates.sort((a, b) => b.score - a.score);
}

function detectPortfolioPeakDay(overview: OverviewResponse): PortfolioHighlight | null {
  if (overview.days < 28) return null;
  const finalized = getFinalizedPortfolioClicks(overview.portfolio.dailySeries, overview.source);
  if (finalized.length < 14) return null;

  let peak = finalized[0];
  if (!peak) return null;
  let peakIndex = 0;
  let totalClicks = 0;

  for (let i = 0; i < finalized.length; i++) {
    const pt = finalized[i];
    if (!pt) continue;
    totalClicks += pt.clicks;
    if (pt.clicks > peak.clicks) {
      peak = pt;
      peakIndex = i;
    }
  }

  // Only surface if the period peak happened recently (within the last 7 finalized days)
  const isRecentPeak = peakIndex >= finalized.length - 7;
  const avgDailyClicks = totalClicks / finalized.length;
  if (!isRecentPeak || peak.clicks < 25 || avgDailyClicks <= 0) return null;

  const peakAboveAvgPct = Number((((peak.clicks - avgDailyClicks) / avgDailyClicks) * 100).toFixed(0));
  if (peakAboveAvgPct < 15) return null;

  return {
    id: `peak_day:${peak.date}`,
    kind: "peak_day",
    tone: "positive",
    score: peakAboveAvgPct * impactWeight(peak.clicks),
    projectId: null,
    domain: null,
    displayName: null,
    metrics: {
      peakDate: peak.date,
      peakClicks: peak.clicks,
      avgDailyClicks: Math.round(avgDailyClicks),
      peakAboveAvgPct,
      windowDays: overview.days,
    },
  };
}

function pickFirstUnused(
  list: PortfolioHighlight[],
  usedProjects: Set<string>,
  usedKinds: Set<HighlightKind>,
  allowProjectReuse = false
): PortfolioHighlight | null {
  for (const item of list) {
    if (usedKinds.has(item.kind)) continue;
    if (!allowProjectReuse && item.projectId && usedProjects.has(item.projectId)) continue;
    return item;
  }
  return null;
}

const DISPLAY_ORDER: Record<HighlightKind, number> = {
  needs_attention: 0,
  recent_drop: 1,
  top_mover: 2,
  recent_surge: 3,
  ctr_opportunity: 4,
  bing_standout: 5,
  peak_day: 6,
};

/**
 * Deterministically extracts up to `maxCount` actionable, non-obvious SEO highlights
 * from an OverviewResponse without extra API or D1 queries.
 */
export function computePortfolioHighlights(
  overview: OverviewResponse | null,
  maxCount = 3
): PortfolioHighlight[] {
  if (!overview || overview.projects.length === 0 || maxCount <= 0) {
    return [];
  }

  const { projects, source, days } = overview;

  const drops = detectDrops(projects, days);
  const topMovers = detectTopMovers(projects, days);
  const ctrOpportunities = detectCtrOpportunities(projects, days);
  const { surges: recentSurges, drops: recentDrops } = detectRecentMomentum(
    projects,
    source,
    days
  );
  const bingStandouts = detectBingStandouts(projects, source, days);
  const peakDay = detectPortfolioPeakDay(overview);

  // Merge negative & positive pools by highest priority within each bucket
  const riskPool = [...drops, ...recentDrops].sort((a, b) => b.score - a.score);
  const growthPool = [...topMovers, ...recentSurges, ...(peakDay ? [peakDay] : [])].sort(
    (a, b) => b.score - a.score
  );
  const insightPool = [...ctrOpportunities, ...bingStandouts].sort((a, b) => b.score - a.score);

  const selected: PortfolioHighlight[] = [];
  const usedProjects = new Set<string>();
  const usedKinds = new Set<HighlightKind>();

  const accept = (item: PortfolioHighlight | null) => {
    if (!item || selected.length >= maxCount) return;
    selected.push(item);
    usedKinds.add(item.kind);
    if (item.projectId) {
      usedProjects.add(item.projectId);
    }
  };

  // Balanced pass: 1 risk, 1 growth/momentum, 1 opportunity/cross-engine signal
  accept(pickFirstUnused(riskPool, usedProjects, usedKinds));
  accept(pickFirstUnused(growthPool, usedProjects, usedKinds));
  accept(pickFirstUnused(insightPool, usedProjects, usedKinds));

  // Backfill remaining slots (if any bucket was empty) with distinct projects first
  if (selected.length < maxCount) {
    const remainingPool = [...riskPool, ...growthPool, ...insightPool].sort(
      (a, b) => b.score - a.score
    );
    while (selected.length < maxCount) {
      const next = pickFirstUnused(remainingPool, usedProjects, usedKinds, false);
      if (!next) break;
      accept(next);
    }
  }

  // Only allow reusing a project (with a distinct kind) if the portfolio has 1 site or very few distinct signals
  if (selected.length < Math.min(2, maxCount)) {
    const remainingPool = [...riskPool, ...growthPool, ...insightPool].sort(
      (a, b) => b.score - a.score
    );
    while (selected.length < Math.min(2, maxCount)) {
      const next = pickFirstUnused(remainingPool, usedProjects, usedKinds, true);
      if (!next) break;
      accept(next);
    }
  }

  return selected.sort((a, b) => DISPLAY_ORDER[a.kind] - DISPLAY_ORDER[b.kind]);
}
