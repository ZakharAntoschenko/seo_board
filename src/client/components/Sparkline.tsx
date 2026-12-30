import { useId } from "react";
import type { SourceFilter, SparklinePoint } from "../types";

interface SparklineProps {
  data: SparklinePoint[];
  source?: SourceFilter;
  trend?: "up" | "down" | "neutral";
  height?: number;
}

export function Sparkline({
  data,
  source = "all",
  trend = "neutral",
  height = 38,
}: SparklineProps) {
  const gradientId = useId();
  const width = 220;
  const padY = 4;

  if (data.length < 2) {
    return (
      <div
        className="flex items-center justify-center rounded border border-dashed border-zinc-200 text-[11px] text-zinc-400 dark:border-zinc-800 dark:text-zinc-600"
        style={{ height }}
      >
        No data
      </div>
    );
  }

  // Stop solid line at the last complete day for the active source filter
  let lastReportedIdx = -1;
  for (let i = 0; i < data.length; i += 1) {
    const pt = data[i];
    if (!pt) continue;
    const isReported =
      source === "gsc"
        ? !pt.gscPending
        : source === "bing"
          ? !pt.bingPending
          : !pt.gscPending && !pt.bingPending;
    if (isReported) {
      lastReportedIdx = i;
    }
  }

  const reportedSlice = lastReportedIdx >= 0 ? data.slice(0, lastReportedIdx + 1) : [];
  const values = reportedSlice.map((d) => d.clicks);
  const maxVal = Math.max(...values, 1);
  const minVal = Math.min(...values, 0);
  const range = Math.max(maxVal - minVal, 1);

  const coords = reportedSlice.map((pt, idx) => {
    const x = (idx / (data.length - 1)) * width;
    const y = padY + (height - padY * 2) * (1 - (pt.clicks - minVal) / range);
    return { x, y };
  });

  const linePath = coords
    .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ");

  const firstCoord = coords[0];
  const lastCoord = coords[coords.length - 1];
  const areaPath =
    coords.length > 1 && firstCoord && lastCoord
      ? `${linePath} L ${lastCoord.x.toFixed(1)} ${height} L ${firstCoord.x.toFixed(1)} ${height} Z`
      : "";

  const strokeColor =
    trend === "up" ? "#059669" : trend === "down" ? "#e11d48" : "#2563eb";

  return (
    <div className="relative w-full" style={{ height }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block h-full w-full overflow-visible"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.12" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}
        {linePath && (
          <path
            d={linePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {lastCoord && lastReportedIdx < data.length - 1 && (
          <line
            x1={lastCoord.x}
            y1={lastCoord.y}
            x2={width}
            y2={lastCoord.y}
            stroke={strokeColor}
            strokeOpacity="0.4"
            strokeWidth="1.4"
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
    </div>
  );
}
