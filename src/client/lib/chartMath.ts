import type { SourceFilter, SparklinePoint } from "../types";

export type ChartMetric = "clicks" | "impressions";

export interface ChartSeriesVisibility {
  showTotal: boolean;
  showGsc: boolean;
  showBing: boolean;
  showAverage: boolean;
}

export const DEFAULT_CHART_VISIBILITY: ChartSeriesVisibility = {
  showTotal: true,
  showGsc: true,
  showBing: true,
  showAverage: true,
};

export interface EffectiveChartVisibility {
  canShowTotal: boolean;
  showTotal: boolean;
  showGsc: boolean;
  showBing: boolean;
  showAverage: boolean;
}

export function getMetricValue(
  point: SparklinePoint,
  source: "gsc" | "bing",
  metric: ChartMetric
): number {
  if (source === "gsc") {
    return metric === "clicks" ? point.gscClicks : point.gscImpressions;
  }
  return metric === "clicks" ? point.bingClicks : point.bingImpressions;
}

export function getTotalMetricValue(point: SparklinePoint, metric: ChartMetric): number {
  const gsc = point.gscPending ? 0 : getMetricValue(point, "gsc", metric);
  const bing = point.bingPending ? 0 : getMetricValue(point, "bing", metric);
  return gsc + bing;
}

/**
 * Returns true when both Google and Bing have at least one finalized positive
 * value for the active metric, meaning a combined Total line is distinct from
 * either individual source line.
 */
export function hasBothSourcesInSeries(
  series: SparklinePoint[],
  metric: ChartMetric
): boolean {
  let hasGsc = false;
  let hasBing = false;
  for (const pt of series) {
    if (!hasGsc && !pt.gscPending && getMetricValue(pt, "gsc", metric) > 0) {
      hasGsc = true;
    }
    if (!hasBing && !pt.bingPending && getMetricValue(pt, "bing", metric) > 0) {
      hasBing = true;
    }
    if (hasGsc && hasBing) return true;
  }
  return false;
}

/**
 * Resolves which lines should actually render given the active source filter,
 * user toggles, and whether both sources have data. Ensures at least one data
 * series remains visible so switching to a single-source project never renders
 * an empty chart.
 */
export function resolveEffectiveVisibility(
  series: SparklinePoint[],
  source: SourceFilter,
  metric: ChartMetric,
  visibility: ChartSeriesVisibility
): EffectiveChartVisibility {
  if (source === "gsc") {
    return {
      canShowTotal: false,
      showTotal: false,
      showGsc: true,
      showBing: false,
      showAverage: visibility.showAverage,
    };
  }

  if (source === "bing") {
    return {
      canShowTotal: false,
      showTotal: false,
      showGsc: false,
      showBing: true,
      showAverage: visibility.showAverage,
    };
  }

  const canShowTotal = hasBothSourcesInSeries(series, metric);
  const showTotal = canShowTotal && visibility.showTotal;
  let showGsc = visibility.showGsc;
  let showBing = visibility.showBing;

  if (!showTotal && !showGsc && !showBing) {
    showGsc = true;
    showBing = true;
  }

  return {
    canShowTotal,
    showTotal,
    showGsc,
    showBing,
    showAverage: visibility.showAverage,
  };
}

/**
 * Computes the last reported (non-pending) index for each series so solid lines
 * never drop artificially to zero or partial totals on lagging days.
 */
export function computeLastReportedIndices(series: SparklinePoint[]): {
  gscLastIdx: number;
  bingLastIdx: number;
  totalLastIdx: number;
} {
  let gscLastIdx = -1;
  let bingLastIdx = -1;
  let totalLastIdx = -1;

  for (let i = 0; i < series.length; i += 1) {
    const pt = series[i];
    if (!pt) continue;
    if (!pt.gscPending) gscLastIdx = i;
    if (!pt.bingPending) bingLastIdx = i;
    if (!pt.gscPending && !pt.bingPending) totalLastIdx = i;
  }

  return { gscLastIdx, bingLastIdx, totalLastIdx };
}

/**
 * Computes the daily average across finalized days matching the active visible
 * scope:
 * - Google-only view -> finalized Google daily average
 * - Bing-only view -> finalized Bing daily average
 * - Combined view (Total enabled, or both Google & Bing enabled) -> finalized
 *   combined (Google + Bing) daily average over days where both sources reported
 */
export function computePeriodAverage(
  series: SparklinePoint[],
  metric: ChartMetric,
  effective: Pick<EffectiveChartVisibility, "showTotal" | "showGsc" | "showBing">
): number | null {
  const onlyGsc = !effective.showTotal && effective.showGsc && !effective.showBing;
  const onlyBing = !effective.showTotal && !effective.showGsc && effective.showBing;

  let sum = 0;
  let count = 0;

  for (const pt of series) {
    if (onlyGsc) {
      if (pt.gscPending) continue;
      sum += getMetricValue(pt, "gsc", metric);
      count += 1;
    } else if (onlyBing) {
      if (pt.bingPending) continue;
      sum += getMetricValue(pt, "bing", metric);
      count += 1;
    } else {
      if (pt.gscPending || pt.bingPending) continue;
      sum += getMetricValue(pt, "gsc", metric) + getMetricValue(pt, "bing", metric);
      count += 1;
    }
  }

  if (count === 0) return null;
  const avg = sum / count;
  return avg > 0 ? avg : null;
}

/**
 * Toggles a single series flag while ensuring at least one data series remains
 * visible when source === "all".
 */
export function toggleChartSeries(
  current: ChartSeriesVisibility,
  key: keyof ChartSeriesVisibility,
  canShowTotal: boolean
): ChartSeriesVisibility {
  if (key === "showAverage") {
    return { ...current, showAverage: !current.showAverage };
  }

  const next = { ...current, [key]: !current[key] };
  const activeCount =
    (canShowTotal && next.showTotal ? 1 : 0) +
    (next.showGsc ? 1 : 0) +
    (next.showBing ? 1 : 0);

  if (activeCount === 0) {
    return current;
  }

  return next;
}

export function formatAverageBadgeValue(avg: number, formatCompactFn: (n: number) => string): string {
  if (avg < 10) {
    return `${avg.toFixed(1)}/d`;
  }
  return `${formatCompactFn(Math.round(avg))}/d`;
}
