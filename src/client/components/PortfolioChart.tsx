import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  type ChartMetric,
  type ChartSeriesVisibility,
  computeLastReportedIndices,
  computePeriodAverage,
  DEFAULT_CHART_VISIBILITY,
  formatAverageBadgeValue,
  getMetricValue,
  getTotalMetricValue,
  resolveEffectiveVisibility,
} from "../lib/chartMath";
import { formatCompact, formatDateShort, formatNumber } from "../lib/format";
import type { SourceFilter, SparklinePoint } from "../types";

export type { ChartSeriesVisibility };
export { DEFAULT_CHART_VISIBILITY };

export type ChartHighlightSeries = "total" | "gsc" | "bing" | "average" | null;

interface PortfolioChartProps {
  series: SparklinePoint[];
  source: SourceFilter;
  metric: ChartMetric;
  height?: number;
  visibility?: ChartSeriesVisibility;
  highlightedSeries?: ChartHighlightSeries;
}

interface ChartLegendProps {
  series: SparklinePoint[];
  source: SourceFilter;
  metric: ChartMetric;
  visibility: ChartSeriesVisibility;
  onToggle: (key: keyof ChartSeriesVisibility) => void;
  highlightedSeries?: ChartHighlightSeries;
  onHighlightSeries?: (series: ChartHighlightSeries) => void;
  totals?: {
    total: number;
    gsc: number;
    bing: number;
  };
}

function TotalSwatch({ active }: { active: boolean }) {
  return (
    <svg
      width="14"
      height="10"
      viewBox="0 0 14 10"
      aria-hidden="true"
      className={`shrink-0 transition ${
        active ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-400 dark:text-zinc-600"
      }`}
    >
      <line
        x1="1"
        y1="5"
        x2="9"
        y2="5"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeOpacity={active ? 1 : 0.55}
      />
      <circle
        cx="10.5"
        cy="5"
        r="2.3"
        className="fill-white dark:fill-[#111113]"
        stroke="currentColor"
        strokeWidth="1.8"
      />
    </svg>
  );
}

const CHART_VISIBILITY_STORAGE_KEY = "seo_board_chart_visibility_v1";

export function loadChartVisibility(): ChartSeriesVisibility {
  if (typeof window === "undefined") return DEFAULT_CHART_VISIBILITY;
  try {
    const raw = window.localStorage.getItem(CHART_VISIBILITY_STORAGE_KEY);
    if (!raw) return DEFAULT_CHART_VISIBILITY;
    const parsed = JSON.parse(raw) as Partial<ChartSeriesVisibility>;
    return {
      showTotal:
        typeof parsed.showTotal === "boolean"
          ? parsed.showTotal
          : DEFAULT_CHART_VISIBILITY.showTotal,
      showGsc:
        typeof parsed.showGsc === "boolean"
          ? parsed.showGsc
          : DEFAULT_CHART_VISIBILITY.showGsc,
      showBing:
        typeof parsed.showBing === "boolean"
          ? parsed.showBing
          : DEFAULT_CHART_VISIBILITY.showBing,
      showAverage:
        typeof parsed.showAverage === "boolean"
          ? parsed.showAverage
          : DEFAULT_CHART_VISIBILITY.showAverage,
    };
  } catch {
    return DEFAULT_CHART_VISIBILITY;
  }
}

export function saveChartVisibility(visibility: ChartSeriesVisibility): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CHART_VISIBILITY_STORAGE_KEY, JSON.stringify(visibility));
  } catch {
    // ignore storage quota / private mode errors
  }
}

export function ChartLegend({
  series,
  source,
  metric,
  visibility,
  onToggle,
  highlightedSeries = null,
  onHighlightSeries,
  totals,
}: ChartLegendProps) {
  const effective = useMemo(
    () => resolveEffectiveVisibility(series, source, metric, visibility),
    [series, source, metric, visibility]
  );

  const periodAverage = useMemo(
    () => computePeriodAverage(series, metric, effective),
    [series, metric, effective]
  );

  const isMultiToggleable = source === "all";
  const hasSourcePills = source === "all" || source === "gsc" || source === "bing";

  const highlightIf = (enabled: boolean, target: Exclude<ChartHighlightSeries, null>) => {
    if (enabled && onHighlightSeries) {
      onHighlightSeries(target);
    }
  };
  const clearHighlight = () => {
    if (onHighlightSeries) {
      onHighlightSeries(null);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      {effective.canShowTotal && (
        <button
          type="button"
          onClick={() => onToggle("showTotal")}
          onMouseEnter={() => highlightIf(effective.showTotal, "total")}
          onMouseLeave={clearHighlight}
          onFocus={() => highlightIf(effective.showTotal, "total")}
          onBlur={clearHighlight}
          aria-pressed={effective.showTotal}
          title="Toggle combined Google + Bing total line"
          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 tabular-nums transition ${
            effective.showTotal
              ? highlightedSeries === "total"
                ? "border-zinc-400 bg-zinc-100 font-medium text-zinc-950 dark:border-zinc-600 dark:bg-zinc-800 dark:text-white"
                : "border-zinc-300 bg-zinc-100/80 font-medium text-zinc-900 hover:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-100 dark:hover:border-zinc-600"
              : "border-transparent text-zinc-400 hover:bg-zinc-100/60 hover:text-zinc-600 dark:text-zinc-500 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-300"
          }`}
        >
          <TotalSwatch active={effective.showTotal} />
          <span>
            Total
            {totals ? ` (${formatCompact(totals.total)})` : ""}
          </span>
        </button>
      )}

      {effective.canShowTotal && hasSourcePills && (
        <span
          aria-hidden="true"
          className="mx-0.5 hidden h-3.5 w-px bg-zinc-200 sm:inline-block dark:bg-zinc-800"
        />
      )}

      {(source === "all" || source === "gsc") &&
        (isMultiToggleable ? (
          <button
            type="button"
            onClick={() => onToggle("showGsc")}
            onMouseEnter={() => highlightIf(effective.showGsc, "gsc")}
            onMouseLeave={clearHighlight}
            onFocus={() => highlightIf(effective.showGsc, "gsc")}
            onBlur={clearHighlight}
            aria-pressed={effective.showGsc}
            title="Toggle Google Search Console line"
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 tabular-nums transition ${
              effective.showGsc
                ? highlightedSeries === "gsc"
                  ? "border-blue-300 bg-blue-50/60 text-zinc-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-zinc-100"
                  : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-300 dark:hover:border-zinc-700"
                : "border-transparent text-zinc-400 hover:bg-zinc-100/60 hover:text-zinc-600 dark:text-zinc-500 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-300"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full transition ${
                effective.showGsc
                  ? "bg-blue-600"
                  : "border border-blue-600/50 bg-transparent"
              }`}
            />
            <span>
              Google
              {totals ? ` (${formatCompact(totals.gsc)})` : ""}
            </span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-1 py-0.5 text-zinc-600 tabular-nums dark:text-zinc-300">
            <span className="h-2 w-2 rounded-full bg-blue-600" />
            Google
            {totals ? ` (${formatCompact(totals.gsc)})` : ""}
          </span>
        ))}

      {(source === "all" || source === "bing") &&
        (isMultiToggleable ? (
          <button
            type="button"
            onClick={() => onToggle("showBing")}
            onMouseEnter={() => highlightIf(effective.showBing, "bing")}
            onMouseLeave={clearHighlight}
            onFocus={() => highlightIf(effective.showBing, "bing")}
            onBlur={clearHighlight}
            aria-pressed={effective.showBing}
            title="Toggle Bing Webmaster Tools line"
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 tabular-nums transition ${
              effective.showBing
                ? highlightedSeries === "bing"
                  ? "border-teal-300 bg-teal-50/60 text-zinc-900 dark:border-teal-800 dark:bg-teal-950/40 dark:text-zinc-100"
                  : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-300 dark:hover:border-zinc-700"
                : "border-transparent text-zinc-400 hover:bg-zinc-100/60 hover:text-zinc-600 dark:text-zinc-500 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-300"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full transition ${
                effective.showBing
                  ? "bg-teal-600"
                  : "border border-teal-600/50 bg-transparent"
              }`}
            />
            <span>
              Bing
              {totals ? ` (${formatCompact(totals.bing)})` : ""}
            </span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-1 py-0.5 text-zinc-600 tabular-nums dark:text-zinc-300">
            <span className="h-2 w-2 rounded-full bg-teal-600" />
            Bing
            {totals ? ` (${formatCompact(totals.bing)})` : ""}
          </span>
        ))}

      {periodAverage !== null && (
        <>
          <span
            aria-hidden="true"
            className="mx-0.5 hidden h-3.5 w-px bg-zinc-200 sm:inline-block dark:bg-zinc-800"
          />
          <button
            type="button"
            onClick={() => onToggle("showAverage")}
            onMouseEnter={() => highlightIf(effective.showAverage, "average")}
            onMouseLeave={clearHighlight}
            onFocus={() => highlightIf(effective.showAverage, "average")}
            onBlur={clearHighlight}
            aria-pressed={effective.showAverage}
            title="Toggle daily average reference line for finalized days"
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 tabular-nums transition ${
              effective.showAverage
                ? highlightedSeries === "average"
                  ? "border-zinc-300 bg-zinc-100/70 text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-100"
                  : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-300 dark:hover:border-zinc-700"
                : "border-transparent text-zinc-400 hover:bg-zinc-100/60 hover:text-zinc-600 dark:text-zinc-500 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-300"
            }`}
          >
            <span
              className={`w-3 border-t-[1.5px] border-dotted transition ${
                effective.showAverage
                  ? "border-zinc-500 dark:border-zinc-400"
                  : "border-zinc-300 dark:border-zinc-600"
              }`}
            />
            <span>Avg</span>
          </button>
        </>
      )}
    </div>
  );
}

/**
 * Computes a clean upper bound for the Y-axis divided into 4 equal steps.
 */
function computeNiceMax(rawMax: number): number {
  if (rawMax <= 0) return 4;
  const padded = rawMax * 1.1;
  const roughStep = padded / 4;
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const normalized = roughStep / magnitude;

  let niceStep: number;
  if (normalized <= 1) niceStep = 1 * magnitude;
  else if (normalized <= 2) niceStep = 2 * magnitude;
  else if (normalized <= 2.5) niceStep = 2.5 * magnitude;
  else if (normalized <= 5) niceStep = 5 * magnitude;
  else niceStep = 10 * magnitude;

  const step = niceStep < 1 ? Math.max(1, Math.ceil(niceStep)) : Math.ceil(niceStep);
  return step * 4;
}

/**
 * Builds a smooth SVG path using Fritsch-Carlson monotone cubic interpolation
 * so curves stay smooth without ever overshooting below zero.
 */
function buildMonotonePath(points: Array<{ x: number; y: number }>): string {
  const n = points.length;
  const first = points[0];
  if (n === 0 || !first) return "";
  if (n === 1) return `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  const second = points[1];
  if (n === 2 && second) {
    return `M ${first.x.toFixed(1)} ${first.y.toFixed(1)} L ${second.x.toFixed(1)} ${second.y.toFixed(1)}`;
  }

  const dx: number[] = [];
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const cur = points[i]!;
    const next = points[i + 1]!;
    const d = next.x - cur.x;
    dx.push(d);
    slopes.push(d !== 0 ? (next.y - cur.y) / d : 0);
  }

  const tangents: number[] = new Array(n).fill(0);
  tangents[0] = slopes[0] ?? 0;
  tangents[n - 1] = slopes[n - 2] ?? 0;

  for (let i = 1; i < n - 1; i += 1) {
    const prevSlope = slopes[i - 1] ?? 0;
    const curSlope = slopes[i] ?? 0;
    if (prevSlope * curSlope <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (prevSlope + curSlope) / 2;
    }
  }

  for (let i = 0; i < n - 1; i += 1) {
    const slope = slopes[i] ?? 0;
    if (slope === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = (tangents[i] ?? 0) / slope;
      const b = (tangents[i + 1] ?? 0) / slope;
      const norm = Math.hypot(a, b);
      if (norm > 3) {
        const scale = 3 / norm;
        tangents[i] = scale * a * slope;
        tangents[i + 1] = scale * b * slope;
      }
    }
  }

  let path = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const h = (dx[i] ?? 0) / 3;
    const cp1x = p0.x + h;
    const cp1y = p0.y + (tangents[i] ?? 0) * h;
    const cp2x = p1.x - h;
    const cp2y = p1.y - (tangents[i + 1] ?? 0) * h;
    path += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }

  return path;
}

export function PortfolioChart({
  series,
  source,
  metric,
  height = 230,
  visibility = DEFAULT_CHART_VISIBILITY,
  highlightedSeries = null,
}: PortfolioChartProps) {
  const gscGradId = useId();
  const bingGradId = useId();
  const totalGradId = useId();
  const hatchPatternId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(800);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const next = Math.round(el.clientWidth);
      if (next > 0) setWidth(next);
    };
    update();

    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const effective = useMemo(
    () => resolveEffectiveVisibility(series, source, metric, visibility),
    [series, source, metric, visibility]
  );

  const { showTotal, showGsc, showBing, showAverage } = effective;
  const showGscInTooltip = source === "all" || source === "gsc";
  const showBingInTooltip = source === "all" || source === "bing";

  const padLeft = 44;
  const padRight = 10;
  const padTop = 14;
  const padBottom = 26;
  const plotW = Math.max(40, width - padLeft - padRight);
  const plotH = Math.max(40, height - padTop - padBottom);

  const chartData = useMemo(() => {
    if (series.length < 2) return null;

    const getGsc = (pt: SparklinePoint) => getMetricValue(pt, "gsc", metric);
    const getBing = (pt: SparklinePoint) => getMetricValue(pt, "bing", metric);
    const getTotal = (pt: SparklinePoint) => getTotalMetricValue(pt, metric);

    const periodAverage = computePeriodAverage(series, metric, effective);

    const rawMax = Math.max(
      0,
      showAverage && periodAverage !== null ? periodAverage : 0,
      ...series.map((pt) => {
        const g = showGsc && !pt.gscPending ? getGsc(pt) : 0;
        const b = showBing && !pt.bingPending ? getBing(pt) : 0;
        const t =
          showTotal && !pt.gscPending && !pt.bingPending ? getTotal(pt) : 0;
        return Math.max(g, b, t);
      })
    );
    const maxY = computeNiceMax(rawMax);
    const baselineY = padTop + plotH;

    const xAt = (idx: number) => padLeft + (idx / (series.length - 1)) * plotW;
    const yAt = (val: number) => padTop + plotH * (1 - Math.max(0, val) / maxY);

    const { gscLastIdx, bingLastIdx, totalLastIdx } = computeLastReportedIndices(series);

    const gscPts = series.map((pt, i) => ({ x: xAt(i), y: yAt(getGsc(pt)) }));
    const bingPts = series.map((pt, i) => ({ x: xAt(i), y: yAt(getBing(pt)) }));
    const totalPts = series.map((pt, i) => ({ x: xAt(i), y: yAt(getTotal(pt)) }));

    const gscSolidPts = gscLastIdx >= 0 ? gscPts.slice(0, gscLastIdx + 1) : [];
    const bingSolidPts = bingLastIdx >= 0 ? bingPts.slice(0, bingLastIdx + 1) : [];
    const totalSolidPts = totalLastIdx >= 0 ? totalPts.slice(0, totalLastIdx + 1) : [];

    const gscLine = showGsc && gscSolidPts.length > 0 ? buildMonotonePath(gscSolidPts) : "";
    const gscFirst = gscSolidPts[0];
    const gscLast = gscSolidPts[gscSolidPts.length - 1];
    const gscArea =
      showGsc && gscSolidPts.length > 1 && gscFirst && gscLast
        ? `${gscLine} L ${gscLast.x.toFixed(1)} ${baselineY.toFixed(1)} L ${gscFirst.x.toFixed(1)} ${baselineY.toFixed(1)} Z`
        : "";

    const bingLine = showBing && bingSolidPts.length > 0 ? buildMonotonePath(bingSolidPts) : "";
    const bingFirst = bingSolidPts[0];
    const bingLast = bingSolidPts[bingSolidPts.length - 1];
    const bingArea =
      showBing && bingSolidPts.length > 1 && bingFirst && bingLast
        ? `${bingLine} L ${bingLast.x.toFixed(1)} ${baselineY.toFixed(1)} L ${bingFirst.x.toFixed(1)} ${baselineY.toFixed(1)} Z`
        : "";

    const totalLine =
      showTotal && totalSolidPts.length > 0 ? buildMonotonePath(totalSolidPts) : "";
    const totalFirst = totalSolidPts[0];
    const totalLast = totalSolidPts[totalSolidPts.length - 1];
    const totalArea =
      showTotal && totalSolidPts.length > 1 && totalFirst && totalLast
        ? `${totalLine} L ${totalLast.x.toFixed(1)} ${baselineY.toFixed(1)} L ${totalFirst.x.toFixed(1)} ${baselineY.toFixed(1)} Z`
        : "";

    // Find the first trailing day where any active series is missing/pending
    let firstPendingIdx: number | null = null;
    for (let i = 0; i < series.length; i += 1) {
      const pt = series[i];
      if (!pt) continue;
      const hasPending =
        (showGsc && Boolean(pt.gscPending)) ||
        (showBing && Boolean(pt.bingPending)) ||
        (showTotal && (Boolean(pt.gscPending) || Boolean(pt.bingPending)));
      if (hasPending) {
        firstPendingIdx = i;
        break;
      }
    }

    const pendingZoneStartX =
      firstPendingIdx !== null && firstPendingIdx > 0
        ? xAt(firstPendingIdx - 1)
        : firstPendingIdx === 0
          ? padLeft
          : null;

    const avgY =
      showAverage && periodAverage !== null ? yAt(periodAverage) : null;
    const avgLabel =
      showAverage && periodAverage !== null
        ? `Avg ${formatAverageBadgeValue(periodAverage, formatCompact)}`
        : null;

    const desiredLabels = width < 480 ? 4 : width < 820 ? 5 : 7;
    const labelCount = Math.min(series.length, desiredLabels);
    const labelIndices: number[] = [];
    for (let i = 0; i < labelCount; i += 1) {
      const idx = Math.round((i / (labelCount - 1)) * (series.length - 1));
      if (!labelIndices.includes(idx)) labelIndices.push(idx);
    }

    return {
      maxY,
      baselineY,
      gscPts,
      bingPts,
      totalPts,
      gscLastIdx,
      bingLastIdx,
      totalLastIdx,
      gscLine,
      gscArea,
      bingLine,
      bingArea,
      totalLine,
      totalArea,
      firstPendingIdx,
      pendingZoneStartX,
      periodAverage,
      avgY,
      avgLabel,
      labelIndices,
      xAt,
      getGsc,
      getBing,
      getTotal,
    };
  }, [series, metric, effective, showTotal, showGsc, showBing, showAverage, width, plotW, plotH]);

  if (!chartData) {
    return (
      <div
        ref={containerRef}
        className="flex items-center justify-center rounded-md border border-dashed border-zinc-200 text-xs text-zinc-400 dark:border-zinc-800 dark:text-zinc-500"
        style={{ height }}
      >
        Not enough data to render chart
      </div>
    );
  }

  const gridTicks = [0, 0.25, 0.5, 0.75, 1];
  const hovered = hoverIdx !== null ? series[hoverIdx] ?? null : null;
  const hoverX = hoverIdx !== null ? chartData.xAt(hoverIdx) : 0;
  const tooltipOnLeft = hoverX > padLeft + plotW * 0.62;
  const plotRightX = padLeft + plotW;

  const gscTailPt =
    chartData.gscLastIdx >= 0 ? chartData.gscPts[chartData.gscLastIdx] : undefined;
  const bingTailPt =
    chartData.bingLastIdx >= 0 ? chartData.bingPts[chartData.bingLastIdx] : undefined;
  const totalTailPt =
    chartData.totalLastIdx >= 0 ? chartData.totalPts[chartData.totalLastIdx] : undefined;
  const hoveredGscPt = hoverIdx !== null ? chartData.gscPts[hoverIdx] : undefined;
  const hoveredBingPt = hoverIdx !== null ? chartData.bingPts[hoverIdx] : undefined;
  const hoveredTotalPt = hoverIdx !== null ? chartData.totalPts[hoverIdx] : undefined;

  const handlePointer = (clientX: number, rect: DOMRect) => {
    const localX = clientX - rect.left;
    const clamped = Math.max(padLeft, Math.min(plotRightX, localX));
    const ratio = (clamped - padLeft) / plotW;
    setHoverIdx(Math.round(ratio * (series.length - 1)));
  };

  const pendingZoneWidth =
    chartData.pendingZoneStartX !== null
      ? Math.max(0, plotRightX - chartData.pendingZoneStartX)
      : 0;

  const activeHighlight: ChartHighlightSeries =
    highlightedSeries === "total" && showTotal
      ? "total"
      : highlightedSeries === "gsc" && showGsc
        ? "gsc"
        : highlightedSeries === "bing" && showBing
          ? "bing"
          : highlightedSeries === "average" && showAverage && chartData.avgY !== null
            ? "average"
            : null;

  const hasSubSeries = showGsc || showBing;
  const totalOpacity = activeHighlight && activeHighlight !== "total" ? 0.22 : 1;
  const gscOpacity =
    activeHighlight && activeHighlight !== "gsc"
      ? 0.18
      : showTotal && activeHighlight !== "gsc"
        ? 0.68
        : 1;
  const bingOpacity =
    activeHighlight && activeHighlight !== "bing"
      ? 0.18
      : showTotal && activeHighlight !== "bing"
        ? 0.68
        : 1;
  const avgOpacity = activeHighlight && activeHighlight !== "average" ? 0.22 : 1;

  const totalStrokeWidth = activeHighlight === "total" ? "2.6" : "2.35";
  const gscStrokeWidth =
    !showTotal || activeHighlight === "gsc" ? "1.85" : "1.35";
  const bingStrokeWidth =
    !showTotal || activeHighlight === "bing" ? "1.75" : "1.35";

  const showGscAreaFill = showGsc && Boolean(chartData.gscArea) && (!showTotal || activeHighlight === "gsc");
  const showBingAreaFill = showBing && Boolean(chartData.bingArea) && (!showTotal || activeHighlight === "bing");
  const showTotalAreaFill = showTotal && Boolean(chartData.totalArea);

  const avgLabelY =
    chartData.avgY !== null
      ? chartData.avgY < padTop + 18
        ? chartData.avgY + 12
        : chartData.avgY - 5
      : 0;

  const seriesTransitionStyle = { transition: "opacity 150ms ease" } as const;

  return (
    <div ref={containerRef} className="relative w-full select-none touch-pan-y">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="block w-full cursor-crosshair overflow-visible"
        onPointerLeave={() => setHoverIdx(null)}
        onPointerMove={(e) => handlePointer(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerDown={(e) => handlePointer(e.clientX, e.currentTarget.getBoundingClientRect())}
      >
        <defs>
          <linearGradient id={gscGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2563eb" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#2563eb" stopOpacity="0.0" />
          </linearGradient>
          <linearGradient id={bingGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0d9488" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#0d9488" stopOpacity="0.0" />
          </linearGradient>
          <linearGradient id={totalGradId} x1="0" y1="0" x2="0" y2="1">
            <stop
              offset="0%"
              stopColor="#71717a"
              stopOpacity={hasSubSeries ? "0.10" : "0.14"}
            />
            <stop offset="100%" stopColor="#71717a" stopOpacity="0.0" />
          </linearGradient>
          <pattern
            id={hatchPatternId}
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="6"
              className="stroke-zinc-300/60 dark:stroke-zinc-700/50"
              strokeWidth="1.2"
            />
          </pattern>
        </defs>

        {/* Pending / lagging data shaded zone */}
        {chartData.pendingZoneStartX !== null && pendingZoneWidth > 2 && (
          <g>
            <rect
              x={chartData.pendingZoneStartX}
              y={padTop}
              width={pendingZoneWidth}
              height={plotH}
              fill={`url(#${hatchPatternId})`}
            />
            <line
              x1={chartData.pendingZoneStartX}
              x2={chartData.pendingZoneStartX}
              y1={padTop}
              y2={chartData.baselineY}
              className="stroke-zinc-300 dark:stroke-zinc-700"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
            {pendingZoneWidth >= 46 && (
              <text
                x={plotRightX - 5}
                y={padTop + 12}
                textAnchor="end"
                className="fill-zinc-400 text-[10px] font-medium dark:fill-zinc-500"
              >
                Pending
              </text>
            )}
          </g>
        )}

        {/* Horizontal gridlines & Y-axis labels */}
        {gridTicks.map((t) => {
          const y = padTop + plotH * (1 - t);
          return (
            <g key={t}>
              <line
                x1={padLeft}
                x2={plotRightX}
                y1={y}
                y2={y}
                className={
                  t === 0
                    ? "stroke-zinc-300 dark:stroke-zinc-700"
                    : "stroke-zinc-200/80 dark:stroke-zinc-800/80"
                }
                strokeDasharray={t === 0 ? undefined : "2 3"}
              />
              <text
                x={padLeft - 10}
                y={y + 3.5}
                textAnchor="end"
                className="fill-zinc-400 text-[11px] tabular-nums dark:fill-zinc-500"
              >
                {formatCompact(Math.round(chartData.maxY * t))}
              </text>
            </g>
          );
        })}

        {/* Area fills (reported data only) */}
        {showTotalAreaFill && (
          <path
            d={chartData.totalArea}
            fill={`url(#${totalGradId})`}
            style={{ opacity: totalOpacity, ...seriesTransitionStyle }}
          />
        )}
        {showGscAreaFill && (
          <path
            d={chartData.gscArea}
            fill={`url(#${gscGradId})`}
            style={{ opacity: gscOpacity, ...seriesTransitionStyle }}
          />
        )}
        {showBingAreaFill && (
          <path
            d={chartData.bingArea}
            fill={`url(#${bingGradId})`}
            style={{ opacity: bingOpacity, ...seriesTransitionStyle }}
          />
        )}

        {/* Period daily average horizontal reference line */}
        {chartData.avgY !== null && chartData.avgLabel && (
          <g style={{ opacity: avgOpacity, ...seriesTransitionStyle }}>
            <line
              x1={padLeft}
              x2={plotRightX}
              y1={chartData.avgY}
              y2={chartData.avgY}
              className="stroke-zinc-400/85 dark:stroke-zinc-500/85"
              strokeWidth={activeHighlight === "average" ? "1.5" : "1.15"}
              strokeDasharray="2 3"
            />
            <text
              x={padLeft + 6}
              y={avgLabelY}
              textAnchor="start"
              className="fill-zinc-500 text-[10px] font-medium tabular-nums dark:fill-zinc-400"
            >
              {chartData.avgLabel}
            </text>
          </g>
        )}

        {/* Component lines & pending tails (Google + Bing) */}
        {showGsc && chartData.gscLine && (
          <g style={{ opacity: gscOpacity, ...seriesTransitionStyle }}>
            <path
              d={chartData.gscLine}
              fill="none"
              stroke="#2563eb"
              strokeWidth={gscStrokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {gscTailPt && chartData.gscLastIdx < series.length - 1 && (
              <line
                x1={gscTailPt.x}
                y1={gscTailPt.y}
                x2={plotRightX}
                y2={gscTailPt.y}
                stroke="#2563eb"
                strokeOpacity="0.4"
                strokeWidth="1.4"
                strokeDasharray="4 4"
              />
            )}
          </g>
        )}
        {showBing && chartData.bingLine && (
          <g style={{ opacity: bingOpacity, ...seriesTransitionStyle }}>
            <path
              d={chartData.bingLine}
              fill="none"
              stroke="#0d9488"
              strokeWidth={bingStrokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {bingTailPt && chartData.bingLastIdx < series.length - 1 && (
              <line
                x1={bingTailPt.x}
                y1={bingTailPt.y}
                x2={plotRightX}
                y2={bingTailPt.y}
                stroke="#0d9488"
                strokeOpacity="0.4"
                strokeWidth="1.4"
                strokeDasharray="4 4"
              />
            )}
          </g>
        )}

        {/* Primary Total aggregate line with surface halo & persistent endpoint anchor */}
        {showTotal && chartData.totalLine && (
          <g style={{ opacity: totalOpacity, ...seriesTransitionStyle }}>
            {hasSubSeries && (
              <path
                d={chartData.totalLine}
                fill="none"
                className="stroke-white dark:stroke-[#111113]"
                strokeWidth="4.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            <path
              d={chartData.totalLine}
              fill="none"
              className="stroke-zinc-900 dark:stroke-zinc-100"
              strokeWidth={totalStrokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {totalTailPt && chartData.totalLastIdx < series.length - 1 && (
              <line
                x1={totalTailPt.x}
                y1={totalTailPt.y}
                x2={plotRightX}
                y2={totalTailPt.y}
                className="stroke-zinc-900/35 dark:stroke-zinc-100/35"
                strokeWidth="1.6"
                strokeDasharray="4 4"
              />
            )}
            {totalTailPt && chartData.totalLastIdx >= 0 && (
              <circle
                cx={totalTailPt.x}
                cy={totalTailPt.y}
                r="3.2"
                className="fill-white stroke-zinc-900 dark:fill-[#111113] dark:stroke-zinc-100"
                strokeWidth="2"
              />
            )}
          </g>
        )}

        {/* X-axis date ticks */}
        {chartData.labelIndices.map((idx, i) => {
          const tickPoint = series[idx];
          if (!tickPoint) return null;
          return (
            <text
              key={idx}
              x={chartData.xAt(idx)}
              y={height - 6}
              textAnchor={
                i === 0
                  ? "start"
                  : i === chartData.labelIndices.length - 1
                    ? "end"
                    : "middle"
              }
              className="fill-zinc-400 text-[11px] dark:fill-zinc-500"
            >
              {formatDateShort(tickPoint.date)}
            </text>
          );
        })}

        {/* Interactive crosshair and active point markers */}
        {hoverIdx !== null && hovered && (
          <g>
            <line
              x1={hoverX}
              x2={hoverX}
              y1={padTop}
              y2={chartData.baselineY}
              className="stroke-zinc-400 dark:stroke-zinc-600"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
            {showGsc && !hovered.gscPending && hoveredGscPt && (
              <circle
                cx={hoverX}
                cy={hoveredGscPt.y}
                r="3.4"
                fill="#2563eb"
                className="stroke-white dark:stroke-[#111113]"
                strokeWidth="1.8"
                style={{ opacity: gscOpacity, ...seriesTransitionStyle }}
              />
            )}
            {showGsc && hovered.gscPending && gscTailPt && (
              <circle
                cx={hoverX}
                cy={gscTailPt.y}
                r="3.1"
                className="fill-white stroke-blue-600/60 dark:fill-[#111113]"
                strokeWidth="1.6"
                style={{ opacity: gscOpacity, ...seriesTransitionStyle }}
              />
            )}
            {showBing && !hovered.bingPending && hoveredBingPt && (
              <circle
                cx={hoverX}
                cy={hoveredBingPt.y}
                r="3.4"
                fill="#0d9488"
                className="stroke-white dark:stroke-[#111113]"
                strokeWidth="1.8"
                style={{ opacity: bingOpacity, ...seriesTransitionStyle }}
              />
            )}
            {showBing && hovered.bingPending && bingTailPt && (
              <circle
                cx={hoverX}
                cy={bingTailPt.y}
                r="3.1"
                className="fill-white stroke-teal-600/60 dark:fill-[#111113]"
                strokeWidth="1.6"
                style={{ opacity: bingOpacity, ...seriesTransitionStyle }}
              />
            )}
            {showTotal && !hovered.gscPending && !hovered.bingPending && hoveredTotalPt && (
              <g style={{ opacity: totalOpacity, ...seriesTransitionStyle }}>
                <circle
                  cx={hoverX}
                  cy={hoveredTotalPt.y}
                  r="4.6"
                  className="fill-white stroke-zinc-900 dark:fill-[#111113] dark:stroke-zinc-100"
                  strokeWidth="2.1"
                />
                <circle
                  cx={hoverX}
                  cy={hoveredTotalPt.y}
                  r="1.4"
                  className="fill-zinc-900 dark:fill-zinc-100"
                />
              </g>
            )}
            {showTotal && (hovered.gscPending || hovered.bingPending) && totalTailPt && (
              <circle
                cx={hoverX}
                cy={totalTailPt.y}
                r="3.6"
                className="fill-white stroke-zinc-900/50 dark:fill-[#111113] dark:stroke-zinc-100/50"
                strokeWidth="1.6"
                style={{ opacity: totalOpacity, ...seriesTransitionStyle }}
              />
            )}
          </g>
        )}
      </svg>

      {/* Pixel-anchored floating tooltip */}
      {hoverIdx !== null && hovered && (
        <div
          className="pointer-events-none absolute top-2 z-20 w-44 max-w-[calc(100%-16px)] rounded-lg border border-zinc-200 bg-white/95 px-3 py-2 text-xs shadow-md backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/95"
          style={{
            left: tooltipOnLeft
              ? Math.max(8, hoverX - 188)
              : Math.max(8, Math.min(width - 184, hoverX + 14)),
          }}
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="font-medium text-zinc-900 dark:text-zinc-100">
              {formatDateShort(hovered.date)}
            </span>
            {((showGscInTooltip && hovered.gscPending) ||
              (showBingInTooltip && hovered.bingPending)) && (
              <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                Delayed
              </span>
            )}
          </div>
          {showGscInTooltip && (
            <div className="flex items-center justify-between gap-4 tabular-nums">
              <span className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400">
                <span className="h-2 w-2 rounded-full bg-blue-600" />
                Google
              </span>
              {hovered.gscPending ? (
                <span className="italic text-zinc-400 dark:text-zinc-500">Pending</span>
              ) : (
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                  {formatNumber(chartData.getGsc(hovered))}
                </span>
              )}
            </div>
          )}
          {showBingInTooltip && (
            <div className="mt-0.5 flex items-center justify-between gap-4 tabular-nums">
              <span className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400">
                <span className="h-2 w-2 rounded-full bg-teal-600" />
                Bing
              </span>
              {hovered.bingPending ? (
                <span className="italic text-zinc-400 dark:text-zinc-500">Pending</span>
              ) : (
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                  {formatNumber(chartData.getBing(hovered))}
                </span>
              )}
            </div>
          )}
          {source === "all" && (
            <div className="mt-1.5 flex items-center justify-between gap-4 border-t border-zinc-100 pt-1.5 tabular-nums dark:border-zinc-800">
              <span className="flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-200">
                {showTotal && <TotalSwatch active />}
                {hovered.gscPending || hovered.bingPending ? "Partial" : "Total"}
              </span>
              {hovered.gscPending && hovered.bingPending ? (
                <span className="italic text-zinc-400 dark:text-zinc-500">Pending</span>
              ) : (
                <span className="font-semibold text-zinc-950 dark:text-white">
                  {formatNumber(chartData.getTotal(hovered))}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
