import { describe, expect, it } from "vitest";
import type { OverviewResponse, ProjectOverview, SparklinePoint } from "../types";
import { computePortfolioHighlights } from "./highlights";

function makeSeries(
  values: number[],
  options: { startDate?: string; pendingTail?: number; bingRatio?: number } = {}
): SparklinePoint[] {
  const { pendingTail = 0, bingRatio = 0.15 } = options;
  const base = new Date("2026-03-01T00:00:00Z").getTime();
  return values.map((clicks, idx) => {
    const date = new Date(base + idx * 86_400_000).toISOString().slice(0, 10);
    const isPending = idx >= values.length - pendingTail;
    const bingClicks = Math.round(clicks * bingRatio);
    const gscClicks = clicks - bingClicks;
    return {
      date,
      clicks: isPending ? 0 : clicks,
      impressions: isPending ? 0 : clicks * 20,
      gscClicks: isPending ? 0 : gscClicks,
      bingClicks: isPending ? 0 : bingClicks,
      gscImpressions: isPending ? 0 : gscClicks * 20,
      bingImpressions: isPending ? 0 : bingClicks * 20,
      gscPending: isPending,
      bingPending: isPending,
    };
  });
}

function makeProject(overrides: Partial<ProjectOverview> & { id: string }): ProjectOverview {
  const clicks = overrides.clicks ?? 400;
  const bingClicks = overrides.breakdown?.bing.clicks ?? Math.round(clicks * 0.1);
  const gscClicks = overrides.breakdown?.gsc.clicks ?? clicks - bingClicks;
  return {
    id: overrides.id,
    domain: overrides.domain ?? `${overrides.id}.com`,
    displayName: overrides.displayName ?? overrides.id,
    gscSiteUrl: overrides.gscSiteUrl !== undefined ? overrides.gscSiteUrl : `sc-domain:${overrides.id}.com`,
    bingSiteUrl: overrides.bingSiteUrl !== undefined ? overrides.bingSiteUrl : `https://${overrides.id}.com/`,
    isDemo: false,
    clicks,
    prevClicks: overrides.prevClicks ?? 400,
    clicksDeltaPct: overrides.clicksDeltaPct !== undefined ? overrides.clicksDeltaPct : 0,
    impressions: overrides.impressions ?? 10_000,
    prevImpressions: overrides.prevImpressions ?? 10_000,
    impressionsDeltaPct:
      overrides.impressionsDeltaPct !== undefined ? overrides.impressionsDeltaPct : 0,
    ctr: overrides.ctr ?? 0.04,
    prevCtr: overrides.prevCtr ?? 0.04,
    ctrDeltaPp: overrides.ctrDeltaPp ?? 0,
    position: overrides.position !== undefined ? overrides.position : 8.5,
    prevPosition: overrides.prevPosition !== undefined ? overrides.prevPosition : 8.5,
    positionDelta: overrides.positionDelta !== undefined ? overrides.positionDelta : 0,
    breakdown: overrides.breakdown ?? {
      gsc: { clicks: gscClicks, impressions: gscClicks * 25, ctr: 0.04, position: 8.5 },
      bing: { clicks: bingClicks, impressions: bingClicks * 25, ctr: 0.04, position: 9.0 },
    },
    sparkline: overrides.sparkline ?? makeSeries(Array(28).fill(15)),
  };
}

function makeOverview(
  projects: ProjectOverview[],
  overrides: Partial<OverviewResponse> = {}
): OverviewResponse {
  const dailySeries = overrides.portfolio?.dailySeries ?? makeSeries(Array(28).fill(100));
  return {
    days: overrides.days ?? 28,
    source: overrides.source ?? "all",
    dateRange: {
      startDate: "2026-03-01",
      endDate: "2026-03-28",
      prevStartDate: "2026-02-01",
      prevEndDate: "2026-02-28",
    },
    portfolio: {
      clicks: 2800,
      prevClicks: 2700,
      clicksDeltaPct: 3.7,
      impressions: 70_000,
      prevImpressions: 68_000,
      impressionsDeltaPct: 2.9,
      ctr: 0.04,
      prevCtr: 0.0397,
      ctrDeltaPp: 0.03,
      position: 8.2,
      prevPosition: 8.4,
      positionDelta: -0.2,
      gscClicks: 2400,
      bingClicks: 400,
      gscImpressions: 60_000,
      bingImpressions: 10_000,
      dailySeries,
    },
    projects,
    hasDemoData: false,
  };
}

describe("computePortfolioHighlights", () => {
  it("returns empty array when overview is null or has no projects", () => {
    expect(computePortfolioHighlights(null)).toEqual([]);
    expect(computePortfolioHighlights(makeOverview([]))).toEqual([]);
  });

  it("suppresses noise when traffic changes are tiny or flat", () => {
    const tinyDrop = makeProject({
      id: "tiny",
      clicks: 2,
      prevClicks: 6,
      clicksDeltaPct: -66.7,
    });
    const flatSite = makeProject({
      id: "flat",
      clicks: 500,
      prevClicks: 490,
      clicksDeltaPct: 2.0,
    });

    const highlights = computePortfolioHighlights(makeOverview([tinyDrop, flatSite]));
    expect(highlights).toEqual([]);
  });

  it("picks balanced risk, growth, and opportunity highlights across distinct projects", () => {
    const dropping = makeProject({
      id: "alpha",
      displayName: "Alpha",
      clicks: 420,
      prevClicks: 600,
      clicksDeltaPct: -30.0,
      position: 11.4,
      prevPosition: 8.2,
      positionDelta: 3.2,
    });
    const growing = makeProject({
      id: "beta",
      displayName: "Beta",
      clicks: 820,
      prevClicks: 580,
      clicksDeltaPct: 41.4,
    });
    const ctrGap = makeProject({
      id: "gamma",
      displayName: "Gamma",
      clicks: 310,
      prevClicks: 300,
      clicksDeltaPct: 3.3,
      impressions: 24_000,
      prevImpressions: 15_000,
      impressionsDeltaPct: 60.0,
      ctr: 0.0129,
      prevCtr: 0.02,
      ctrDeltaPp: -0.71,
    });

    const highlights = computePortfolioHighlights(makeOverview([dropping, growing, ctrGap]));

    expect(highlights).toHaveLength(3);
    expect(highlights.map((h) => h.kind)).toEqual([
      "needs_attention",
      "top_mover",
      "ctr_opportunity",
    ]);
    expect(highlights.map((h) => h.projectId)).toEqual(["alpha", "beta", "gamma"]);
  });

  it("ignores trailing pending days so reporting lags do not cause false recent drops", () => {
    const steadyWithPendingTail = makeProject({
      id: "lagged",
      clicks: 700,
      prevClicks: 700,
      clicksDeltaPct: 0,
      sparkline: makeSeries(Array(28).fill(30), { pendingTail: 3 }),
    });

    const highlights = computePortfolioHighlights(makeOverview([steadyWithPendingTail]));
    expect(highlights.find((h) => h.kind === "recent_drop")).toBeUndefined();
  });

  it("detects a recent 7-day surge over the earlier period baseline", () => {
    const values = [...Array(21).fill(20), ...Array(7).fill(36)];
    const surging = makeProject({
      id: "surge",
      clicks: 672,
      prevClicks: 660,
      clicksDeltaPct: 1.8,
      sparkline: makeSeries(values),
    });

    const highlights = computePortfolioHighlights(makeOverview([surging]));
    expect(highlights.some((h) => h.kind === "recent_surge" && h.projectId === "surge")).toBe(true);
  });

  it("detects high Bing share only when source filter is all", () => {
    const bingHeavy = makeProject({
      id: "bingstar",
      clicks: 600,
      prevClicks: 600,
      clicksDeltaPct: 0,
      breakdown: {
        gsc: { clicks: 420, impressions: 10_000, ctr: 0.042, position: 7.0 },
        bing: { clicks: 180, impressions: 4_500, ctr: 0.04, position: 6.2 },
      },
    });

    const allSourceHighlights = computePortfolioHighlights(
      makeOverview([bingHeavy], { source: "all" })
    );
    expect(allSourceHighlights.some((h) => h.kind === "bing_standout")).toBe(true);

    const gscOnlyHighlights = computePortfolioHighlights(
      makeOverview([bingHeavy], { source: "gsc" })
    );
    expect(gscOnlyHighlights.some((h) => h.kind === "bing_standout")).toBe(false);
  });

  it("detects a recent portfolio peak day on 28d+ windows", () => {
    const seriesValues = Array(28).fill(100);
    seriesValues[25] = 165; // recent peak (within last 7 finalized days)

    const steady = makeProject({
      id: "steady",
      clicks: 500,
      prevClicks: 500,
      clicksDeltaPct: 0,
    });

    const highlights = computePortfolioHighlights(
      makeOverview([steady], {
        days: 28,
        portfolio: {
          ...makeOverview([steady]).portfolio,
          dailySeries: makeSeries(seriesValues),
        },
      })
    );

    const peak = highlights.find((h) => h.kind === "peak_day");
    expect(peak).toBeDefined();
    expect(peak?.metrics.peakClicks).toBe(165);
  });
});
