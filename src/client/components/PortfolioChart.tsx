import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatCompact, formatDateShort, formatNumber } from "../lib/format";
import type { SourceFilter, SparklinePoint } from "../types";

interface PortfolioChartProps {
  series: SparklinePoint[];
  source: SourceFilter;
  metric: "clicks" | "impressions";
  height?: number;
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

  return Math.max(4, Math.ceil(padded / niceStep) * niceStep);
}

/**
 * Builds a smooth SVG path using Fritsch-Carlson monotone cubic interpolation
 * so curves stay smooth without ever overshooting below zero.
 */
function buildMonotonePath(points: Array<{ x: number; y: number }>): string {
  const n = points.length;
  if (n === 0) return "";
  if (n === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  if (n === 2) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)} L ${points[1].x.toFixed(1)} ${points[1].y.toFixed(1)}`;
  }

  const dx: number[] = [];
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const d = points[i + 1].x - points[i].x;
    dx.push(d);
    slopes.push(d !== 0 ? (points[i + 1].y - points[i].y) / d : 0);
  }

  const tangents: number[] = new Array(n).fill(0);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i += 1) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (slopes[i - 1] + slopes[i]) / 2;
    }
  }

  for (let i = 0; i < n - 1; i += 1) {
    if (slopes[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / slopes[i];
      const b = tangents[i + 1] / slopes[i];
      const norm = Math.hypot(a, b);
      if (norm > 3) {
        const scale = 3 / norm;
        tangents[i] = scale * a * slopes[i];
        tangents[i + 1] = scale * b * slopes[i];
      }
    }
  }

  let path = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const h = dx[i] / 3;
    const cp1x = p0.x + h;
    const cp1y = p0.y + tangents[i] * h;
    const cp2x = p1.x - h;
    const cp2y = p1.y - tangents[i + 1] * h;
    path += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }

  return path;
}

export function PortfolioChart({
  series,
  source,
  metric,
  height = 230,
}: PortfolioChartProps) {
  const gscGradId = useId();
  const bingGradId = useId();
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

  const showGsc = source === "all" || source === "gsc";
  const showBing = source === "all" || source === "bing";

  const padLeft = 44;
  const padRight = 10;
  const padTop = 14;
  const padBottom = 26;
  const plotW = Math.max(40, width - padLeft - padRight);
  const plotH = Math.max(40, height - padTop - padBottom);

  const chartData = useMemo(() => {
    if (series.length < 2) return null;

    const getGsc = (pt: SparklinePoint) =>
      metric === "clicks" ? pt.gscClicks : pt.gscImpressions;
    const getBing = (pt: SparklinePoint) =>
      metric === "clicks" ? pt.bingClicks : pt.bingImpressions;

    const rawMax = Math.max(
      0,
      ...series.map((pt) => {
        const g = pt.gscPending ? 0 : getGsc(pt);
        const b = pt.bingPending ? 0 : getBing(pt);
        if (source === "gsc") return g;
        if (source === "bing") return b;
        return Math.max(g, b);
      })
    );
    const maxY = computeNiceMax(rawMax);
    const baselineY = padTop + plotH;

    const xAt = (idx: number) => padLeft + (idx / (series.length - 1)) * plotW;
    const yAt = (val: number) => padTop + plotH * (1 - Math.max(0, val) / maxY);

    // Find last reported day index per source so lines never plunge artificially to zero
    let gscLastIdx = -1;
    let bingLastIdx = -1;
    for (let i = 0; i < series.length; i += 1) {
      if (!series[i].gscPending) gscLastIdx = i;
      if (!series[i].bingPending) bingLastIdx = i;
    }

    const gscPts = series.map((pt, i) => ({ x: xAt(i), y: yAt(getGsc(pt)) }));
    const bingPts = series.map((pt, i) => ({ x: xAt(i), y: yAt(getBing(pt)) }));

    const gscSolidPts = gscLastIdx >= 0 ? gscPts.slice(0, gscLastIdx + 1) : [];
    const bingSolidPts = bingLastIdx >= 0 ? bingPts.slice(0, bingLastIdx + 1) : [];

    const gscLine = showGsc && gscSolidPts.length > 0 ? buildMonotonePath(gscSolidPts) : "";
    const gscArea =
      showGsc && gscSolidPts.length > 1
        ? `${gscLine} L ${gscSolidPts[gscSolidPts.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${gscSolidPts[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`
        : "";

    const bingLine = showBing && bingSolidPts.length > 0 ? buildMonotonePath(bingSolidPts) : "";
    const bingArea =
      showBing && bingSolidPts.length > 1
        ? `${bingLine} L ${bingSolidPts[bingSolidPts.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${bingSolidPts[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`
        : "";

    // Find the first trailing day where any shown source is missing/pending
    let firstPendingIdx: number | null = null;
    for (let i = 0; i < series.length; i += 1) {
      const hasPending =
        (showGsc && Boolean(series[i].gscPending)) ||
        (showBing && Boolean(series[i].bingPending));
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
      gscLastIdx,
      bingLastIdx,
      gscLine,
      gscArea,
      bingLine,
      bingArea,
      firstPendingIdx,
      pendingZoneStartX,
      labelIndices,
      xAt,
      getGsc,
      getBing,
    };
  }, [series, metric, source, showGsc, showBing, width, plotW, plotH]);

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
  const hovered = hoverIdx !== null ? series[hoverIdx] : null;
  const hoverX = hoverIdx !== null ? chartData.xAt(hoverIdx) : 0;
  const tooltipOnLeft = hoverX > padLeft + plotW * 0.62;
  const plotRightX = padLeft + plotW;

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
        {showGsc && chartData.gscArea && (
          <path d={chartData.gscArea} fill={`url(#${gscGradId})`} />
        )}
        {showBing && chartData.bingArea && (
          <path d={chartData.bingArea} fill={`url(#${bingGradId})`} />
        )}

        {/* Solid lines (reported data only) */}
        {showGsc && chartData.gscLine && (
          <path
            d={chartData.gscLine}
            fill="none"
            stroke="#2563eb"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {showBing && chartData.bingLine && (
          <path
            d={chartData.bingLine}
            fill="none"
            stroke="#0d9488"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Dashed continuation tails for lagging sources (prevents fake drop to zero) */}
        {showGsc && chartData.gscLastIdx >= 0 && chartData.gscLastIdx < series.length - 1 && (
          <line
            x1={chartData.gscPts[chartData.gscLastIdx].x}
            y1={chartData.gscPts[chartData.gscLastIdx].y}
            x2={plotRightX}
            y2={chartData.gscPts[chartData.gscLastIdx].y}
            stroke="#2563eb"
            strokeOpacity="0.4"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />
        )}
        {showBing && chartData.bingLastIdx >= 0 && chartData.bingLastIdx < series.length - 1 && (
          <line
            x1={chartData.bingPts[chartData.bingLastIdx].x}
            y1={chartData.bingPts[chartData.bingLastIdx].y}
            x2={plotRightX}
            y2={chartData.bingPts[chartData.bingLastIdx].y}
            stroke="#0d9488"
            strokeOpacity="0.4"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />
        )}

        {/* X-axis date ticks */}
        {chartData.labelIndices.map((idx, i) => (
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
            {formatDateShort(series[idx].date)}
          </text>
        ))}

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
            {showGsc && !hovered.gscPending && (
              <circle
                cx={hoverX}
                cy={chartData.gscPts[hoverIdx].y}
                r="3.8"
                fill="#2563eb"
                className="stroke-white dark:stroke-zinc-950"
                strokeWidth="2"
              />
            )}
            {showGsc && hovered.gscPending && chartData.gscLastIdx >= 0 && (
              <circle
                cx={hoverX}
                cy={chartData.gscPts[chartData.gscLastIdx].y}
                r="3.4"
                className="fill-white stroke-blue-600/60 dark:fill-zinc-950"
                strokeWidth="1.6"
              />
            )}
            {showBing && !hovered.bingPending && (
              <circle
                cx={hoverX}
                cy={chartData.bingPts[hoverIdx].y}
                r="3.8"
                fill="#0d9488"
                className="stroke-white dark:stroke-zinc-950"
                strokeWidth="2"
              />
            )}
            {showBing && hovered.bingPending && chartData.bingLastIdx >= 0 && (
              <circle
                cx={hoverX}
                cy={chartData.bingPts[chartData.bingLastIdx].y}
                r="3.4"
                className="fill-white stroke-teal-600/60 dark:fill-zinc-950"
                strokeWidth="1.6"
              />
            )}
          </g>
        )}
      </svg>

      {/* Pixel-anchored floating tooltip */}
      {hoverIdx !== null && hovered && (
        <div
          className="pointer-events-none absolute top-2 z-20 min-w-[164px] rounded-lg border border-zinc-200 bg-white/95 px-3 py-2 text-xs shadow-md backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/95"
          style={{
            left: tooltipOnLeft
              ? Math.max(padLeft, hoverX - 182)
              : Math.min(width - 172, hoverX + 14),
          }}
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="font-medium text-zinc-900 dark:text-zinc-100">
              {formatDateShort(hovered.date)}
            </span>
            {((showGsc && hovered.gscPending) || (showBing && hovered.bingPending)) && (
              <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                Delayed
              </span>
            )}
          </div>
          {showGsc && (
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
          {showBing && (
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
              <span className="text-zinc-500 dark:text-zinc-400">
                {hovered.gscPending || hovered.bingPending ? "Partial" : "Total"}
              </span>
              {hovered.gscPending && hovered.bingPending ? (
                <span className="italic text-zinc-400 dark:text-zinc-500">Pending</span>
              ) : (
                <span className="font-semibold text-zinc-950 dark:text-white">
                  {formatNumber(
                    (hovered.gscPending ? 0 : chartData.getGsc(hovered)) +
                      (hovered.bingPending ? 0 : chartData.getBing(hovered))
                  )}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
