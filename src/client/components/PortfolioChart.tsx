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
 * Computes a clean, human-friendly upper bound for the Y-axis divided into 4 equal steps.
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
 * so curves stay visually smooth without ever overshooting below zero.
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

  // Enforce monotonicity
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
  height = 220,
}: PortfolioChartProps) {
  const gscGradId = useId();
  const bingGradId = useId();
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

  const padLeft = 48;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 28;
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
        if (source === "gsc") return getGsc(pt);
        if (source === "bing") return getBing(pt);
        return Math.max(getGsc(pt), getBing(pt));
      })
    );
    const maxY = computeNiceMax(rawMax);
    const baselineY = padTop + plotH;

    const xAt = (idx: number) => padLeft + (idx / (series.length - 1)) * plotW;
    const yAt = (val: number) => padTop + plotH * (1 - Math.max(0, val) / maxY);

    const gscPts = series.map((pt, i) => ({ x: xAt(i), y: yAt(getGsc(pt)) }));
    const bingPts = series.map((pt, i) => ({ x: xAt(i), y: yAt(getBing(pt)) }));

    const gscLine = showGsc ? buildMonotonePath(gscPts) : "";
    const gscArea = showGsc
      ? `${gscLine} L ${gscPts[gscPts.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${gscPts[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`
      : "";

    const bingLine = showBing ? buildMonotonePath(bingPts) : "";
    const bingArea = showBing
      ? `${bingLine} L ${bingPts[bingPts.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${bingPts[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`
      : "";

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
      gscLine,
      gscArea,
      bingLine,
      bingArea,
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
        className="flex items-center justify-center rounded-xl border border-slate-800/70 bg-slate-900/40 text-sm text-slate-500"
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

  const handlePointer = (clientX: number, rect: DOMRect) => {
    const localX = clientX - rect.left;
    const clamped = Math.max(padLeft, Math.min(padLeft + plotW, localX));
    const ratio = (clamped - padLeft) / plotW;
    setHoverIdx(Math.round(ratio * (series.length - 1)));
  };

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
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.26" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.0" />
          </linearGradient>
          <linearGradient id={bingGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2dd4bf" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#2dd4bf" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines & Y-axis labels */}
        {gridTicks.map((t) => {
          const y = padTop + plotH * (1 - t);
          return (
            <g key={t}>
              <line
                x1={padLeft}
                x2={padLeft + plotW}
                y1={y}
                y2={y}
                stroke={t === 0 ? "#334155" : "#1e293b"}
                strokeDasharray={t === 0 ? undefined : "3 4"}
              />
              <text
                x={padLeft - 10}
                y={y + 3.5}
                textAnchor="end"
                className="fill-slate-500 text-[11px] tabular-nums"
              >
                {formatCompact(Math.round(chartData.maxY * t))}
              </text>
            </g>
          );
        })}

        {/* Area fills */}
        {showGsc && <path d={chartData.gscArea} fill={`url(#${gscGradId})`} />}
        {showBing && <path d={chartData.bingArea} fill={`url(#${bingGradId})`} />}

        {/* Lines */}
        {showGsc && (
          <path
            d={chartData.gscLine}
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {showBing && (
          <path
            d={chartData.bingLine}
            fill="none"
            stroke="#2dd4bf"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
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
            className="fill-slate-500 text-[11px]"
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
              stroke="#64748b"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            {showGsc && (
              <>
                <circle
                  cx={hoverX}
                  cy={chartData.gscPts[hoverIdx].y}
                  r="8"
                  fill="#38bdf8"
                  fillOpacity="0.18"
                />
                <circle
                  cx={hoverX}
                  cy={chartData.gscPts[hoverIdx].y}
                  r="4"
                  fill="#38bdf8"
                  stroke="#0f172a"
                  strokeWidth="2"
                />
              </>
            )}
            {showBing && (
              <>
                <circle
                  cx={hoverX}
                  cy={chartData.bingPts[hoverIdx].y}
                  r="8"
                  fill="#2dd4bf"
                  fillOpacity="0.18"
                />
                <circle
                  cx={hoverX}
                  cy={chartData.bingPts[hoverIdx].y}
                  r="4"
                  fill="#2dd4bf"
                  stroke="#0f172a"
                  strokeWidth="2"
                />
              </>
            )}
          </g>
        )}
      </svg>

      {/* Pixel-anchored floating tooltip */}
      {hoverIdx !== null && hovered && (
        <div
          className="pointer-events-none absolute top-2 z-20 min-w-[148px] rounded-xl border border-slate-700/90 bg-slate-900/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-md"
          style={{
            left: tooltipOnLeft ? Math.max(padLeft, hoverX - 166) : Math.min(width - 156, hoverX + 14),
          }}
        >
          <div className="mb-1.5 font-medium text-slate-200">{formatDateShort(hovered.date)}</div>
          {showGsc && (
            <div className="flex items-center justify-between gap-4 tabular-nums">
              <span className="flex items-center gap-1.5 text-slate-400">
                <span className="h-2 w-2 rounded-full bg-sky-400" />
                Google
              </span>
              <span className="font-semibold text-slate-100">
                {formatNumber(chartData.getGsc(hovered))}
              </span>
            </div>
          )}
          {showBing && (
            <div className="mt-0.5 flex items-center justify-between gap-4 tabular-nums">
              <span className="flex items-center gap-1.5 text-slate-400">
                <span className="h-2 w-2 rounded-full bg-teal-400" />
                Bing
              </span>
              <span className="font-semibold text-slate-100">
                {formatNumber(chartData.getBing(hovered))}
              </span>
            </div>
          )}
          {source === "all" && (
            <div className="mt-1.5 flex items-center justify-between gap-4 border-t border-slate-800 pt-1.5 tabular-nums">
              <span className="text-slate-400">Total</span>
              <span className="font-semibold text-white">
                {formatNumber(chartData.getGsc(hovered) + chartData.getBing(hovered))}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
