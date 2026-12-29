import { describe, expect, it } from "vitest";
import type { SparklinePoint } from "../types";
import {
  computeLastReportedIndices,
  computePeriodAverage,
  DEFAULT_CHART_VISIBILITY,
  formatAverageBadgeValue,
  hasBothSourcesInSeries,
  resolveEffectiveVisibility,
  toggleChartSeries,
} from "./chartMath";

function makePoint(overrides: Partial<SparklinePoint> & { date: string }): SparklinePoint {
  const gscClicks = overrides.gscClicks ?? 0;
  const bingClicks = overrides.bingClicks ?? 0;
  const gscImpressions = overrides.gscImpressions ?? 0;
  const bingImpressions = overrides.bingImpressions ?? 0;
  return {
    date: overrides.date,
    clicks: overrides.clicks ?? gscClicks + bingClicks,
    impressions: overrides.impressions ?? gscImpressions + bingImpressions,
    gscClicks,
    bingClicks,
    gscImpressions,
    bingImpressions,
    gscPending: overrides.gscPending ?? false,
    bingPending: overrides.bingPending ?? false,
  };
}

describe("chartMath", () => {
  const dualSeries: SparklinePoint[] = [
    makePoint({ date: "2026-12-20", gscClicks: 100, bingClicks: 20, gscImpressions: 1000, bingImpressions: 200 }),
    makePoint({ date: "2026-12-21", gscClicks: 140, bingClicks: 40, gscImpressions: 1200, bingImpressions: 300 }),
    makePoint({ date: "2026-12-22", gscClicks: 120, bingClicks: 0, gscImpressions: 1100, bingImpressions: 0, bingPending: true }),
    makePoint({ date: "2026-12-23", gscClicks: 0, bingClicks: 0, gscPending: true, bingPending: true }),
  ];

  it("detects when both sources have finalized positive values", () => {
    expect(hasBothSourcesInSeries(dualSeries, "clicks")).toBe(true);

    const gscOnlySeries = [
      makePoint({ date: "2026-12-20", gscClicks: 100, bingClicks: 0 }),
      makePoint({ date: "2026-12-21", gscClicks: 120, bingClicks: 0 }),
    ];
    expect(hasBothSourcesInSeries(gscOnlySeries, "clicks")).toBe(false);
  });

  it("stops totalLastIdx at the last day where both sources are finalized", () => {
    const indices = computeLastReportedIndices(dualSeries);
    expect(indices).toEqual({
      gscLastIdx: 2,
      bingLastIdx: 1,
      totalLastIdx: 1,
    });
  });

  it("computes combined period average strictly over days where both sources reported", () => {
    // Day 1: 120, Day 2: 180 -> avg 150 (excludes Day 3 partial and Day 4 pending)
    const avg = computePeriodAverage(dualSeries, "clicks", {
      showTotal: true,
      showGsc: true,
      showBing: true,
    });
    expect(avg).toBe(150);
  });

  it("computes single-source period average when only Google or Bing is active", () => {
    // Google finalized days: 100, 140, 120 -> avg 120
    const gscAvg = computePeriodAverage(dualSeries, "clicks", {
      showTotal: false,
      showGsc: true,
      showBing: false,
    });
    expect(gscAvg).toBe(120);

    // Bing finalized days: 20, 40 -> avg 30
    const bingAvg = computePeriodAverage(dualSeries, "clicks", {
      showTotal: false,
      showGsc: false,
      showBing: true,
    });
    expect(bingAvg).toBe(30);
  });

  it("falls back to showing sources if only Total was toggled on and project has one source", () => {
    const gscOnlySeries = [
      makePoint({ date: "2026-12-20", gscClicks: 100, bingClicks: 0 }),
      makePoint({ date: "2026-12-21", gscClicks: 120, bingClicks: 0 }),
    ];
    const effective = resolveEffectiveVisibility(gscOnlySeries, "all", "clicks", {
      showTotal: true,
      showGsc: false,
      showBing: false,
      showAverage: true,
    });
    expect(effective.canShowTotal).toBe(false);
    expect(effective.showTotal).toBe(false);
    expect(effective.showGsc).toBe(true);
    expect(effective.showBing).toBe(true);
  });

  it("prevents toggling off the last remaining active series while allowing Avg toggle", () => {
    const onlyTotal = {
      ...DEFAULT_CHART_VISIBILITY,
      showTotal: true,
      showGsc: false,
      showBing: false,
    };
    expect(toggleChartSeries(onlyTotal, "showTotal", true)).toEqual(onlyTotal);
    expect(toggleChartSeries(onlyTotal, "showAverage", true).showAverage).toBe(false);
    expect(toggleChartSeries(DEFAULT_CHART_VISIBILITY, "showTotal", true).showTotal).toBe(false);
  });

  it("formats compact daily average labels", () => {
    expect(formatAverageBadgeValue(4.26, (n) => String(n))).toBe("4.3/d");
    expect(formatAverageBadgeValue(412.4, (n) => String(n))).toBe("412/d");
  });
});
