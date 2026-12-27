import { useId, useState } from "react";
import { formatCompact, formatDateShort, formatNumber } from "../lib/format";
import type { SourceFilter, SparklinePoint } from "../types";

interface PortfolioChartProps {
  series: SparklinePoint[];
  source: SourceFilter;
  metric: "clicks" | "impressions";
  height?: number;
}

export function PortfolioChart({
  series,
  source,
  metric,
  height = 200,
}: PortfolioChartProps) {
  const gscGradId = useId();
  const bingGradId = useId();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (series.length < 2) {
    return (
      <div
        className="flex items-center justify-center rounded-xl border border-slate-800/70 bg-slate-900/40 text-sm text-slate-500"
        style={{ height }}
      >
        Not enough data to render chart
      </div>
    );
  }

  const width = 800;
  const padLeft = 48;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const getGsc = (pt: SparklinePoint) => (metric === "clicks" ? pt.gscClicks : pt.gscImpressions);
  const getBing = (pt: SparklinePoint) =>
    metric === "clicks" ? pt.bingClicks : pt.bingImpressions;

  const showGsc = source === "all" || source === "gsc";
  const showBing = source === "all" || source === "bing";

  const maxY = Math.max(
    1,
    ...series.map((pt) => {
      if (source === "gsc") return getGsc(pt);
      if (source === "bing") return getBing(pt);
      return Math.max(getGsc(pt), getBing(pt));
    })
  );

  const xAt = (idx: number) => padLeft + (idx / (series.length - 1)) * plotW;
  const yAt = (val: number) => padTop + plotH * (1 - val / maxY);

  const buildPath = (getter: (pt: SparklinePoint) => number) =>
    series
      .map(
        (pt, i) =>
          `${i === 0 ? "M" : "L"} ${xAt(i).toFixed(1)} ${yAt(getter(pt)).toFixed(1)}`
      )
      .join(" ");

  const gscLine = showGsc ? buildPath(getGsc) : "";
  const gscArea = showGsc
    ? `${gscLine} L ${xAt(series.length - 1).toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${padLeft} ${(padTop + plotH).toFixed(1)} Z`
    : "";

  const bingLine = showBing ? buildPath(getBing) : "";
  const bingArea = showBing
    ? `${bingLine} L ${xAt(series.length - 1).toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${padLeft} ${(padTop + plotH).toFixed(1)} Z`
    : "";

  const gridTicks = [0, 0.5, 1];
  const labelIndices = [
    0,
    Math.floor((series.length - 1) / 3),
    Math.floor(((series.length - 1) * 2) / 3),
    series.length - 1,
  ];

  const hovered = hoverIdx !== null ? series[hoverIdx] : null;

  return (
    <div className="relative select-none">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        style={{ height }}
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * width;
          const clamped = Math.max(padLeft, Math.min(padLeft + plotW, relX));
          const ratio = (clamped - padLeft) / plotW;
          setHoverIdx(Math.round(ratio * (series.length - 1)));
        }}
      >
        <defs>
          <linearGradient id={gscGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.01" />
          </linearGradient>
          <linearGradient id={bingGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2dd4bf" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#2dd4bf" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {gridTicks.map((t) => {
          const y = padTop + plotH * (1 - t);
          return (
            <g key={t}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="#1e293b"
                strokeDasharray={t === 0 ? undefined : "3 4"}
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-500 text-[10px] tabular-nums"
              >
                {formatCompact(Math.round(maxY * t))}
              </text>
            </g>
          );
        })}

        {showGsc && <path d={gscArea} fill={`url(#${gscGradId})`} />}
        {showBing && <path d={bingArea} fill={`url(#${bingGradId})`} />}

        {showGsc && (
          <path
            d={gscLine}
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {showBing && (
          <path
            d={bingLine}
            fill="none"
            stroke="#2dd4bf"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {labelIndices.map((idx, i) => (
          <text
            key={`${idx}-${i}`}
            x={xAt(idx)}
            y={height - 6}
            textAnchor={i === 0 ? "start" : i === labelIndices.length - 1 ? "end" : "middle"}
            className="fill-slate-500 text-[10px]"
          >
            {formatDateShort(series[idx].date)}
          </text>
        ))}

        {hoverIdx !== null && hovered && (
          <g>
            <line
              x1={xAt(hoverIdx)}
              x2={xAt(hoverIdx)}
              y1={padTop}
              y2={padTop + plotH}
              stroke="#475569"
              strokeDasharray="2 2"
            />
            {showGsc && (
              <circle
                cx={xAt(hoverIdx)}
                cy={yAt(getGsc(hovered))}
                r="4"
                fill="#38bdf8"
                stroke="#0f172a"
                strokeWidth="2"
              />
            )}
            {showBing && (
              <circle
                cx={xAt(hoverIdx)}
                cy={yAt(getBing(hovered))}
                r="4"
                fill="#2dd4bf"
                stroke="#0f172a"
                strokeWidth="2"
              />
            )}
          </g>
        )}
      </svg>

      {hoverIdx !== null && hovered && (
        <div
          className="pointer-events-none absolute top-2 z-10 rounded-lg border border-slate-700/80 bg-slate-900/95 px-3 py-2 text-xs shadow-xl backdrop-blur"
          style={{
            left: hoverIdx > series.length * 0.65 ? undefined : `${Math.min(72, (hoverIdx / series.length) * 100 + 4)}%`,
            right: hoverIdx > series.length * 0.65 ? `${Math.min(72, ((series.length - 1 - hoverIdx) / series.length) * 100 + 4)}%` : undefined,
          }}
        >
          <div className="mb-1 font-medium text-slate-200">{formatDateShort(hovered.date)}</div>
          {showGsc && (
            <div className="flex items-center justify-between gap-4 tabular-nums">
              <span className="flex items-center gap-1.5 text-slate-400">
                <span className="h-2 w-2 rounded-full bg-sky-400" />
                Google
              </span>
              <span className="font-semibold text-slate-100">{formatNumber(getGsc(hovered))}</span>
            </div>
          )}
          {showBing && (
            <div className="flex items-center justify-between gap-4 tabular-nums">
              <span className="flex items-center gap-1.5 text-slate-400">
                <span className="h-2 w-2 rounded-full bg-teal-400" />
                Bing
              </span>
              <span className="font-semibold text-slate-100">{formatNumber(getBing(hovered))}</span>
            </div>
          )}
          {source === "all" && (
            <div className="mt-1 flex items-center justify-between gap-4 border-t border-slate-800 pt-1 tabular-nums">
              <span className="text-slate-400">Total</span>
              <span className="font-semibold text-white">
                {formatNumber(getGsc(hovered) + getBing(hovered))}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
