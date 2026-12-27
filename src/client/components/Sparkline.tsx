import { useId } from "react";
import type { SparklinePoint } from "../types";

interface SparklineProps {
  data: SparklinePoint[];
  trend?: "up" | "down" | "neutral";
  height?: number;
}

export function Sparkline({ data, trend = "neutral", height = 44 }: SparklineProps) {
  const gradientId = useId();
  const width = 220;
  const padY = 4;

  if (data.length < 2) {
    return (
      <div
        className="flex items-center justify-center rounded-md bg-slate-900/40 text-xs text-slate-600"
        style={{ height }}
      >
        No data
      </div>
    );
  }

  const values = data.map((d) => d.clicks);
  const maxVal = Math.max(...values, 1);
  const minVal = Math.min(...values, 0);
  const range = Math.max(maxVal - minVal, 1);

  const coords = values.map((v, idx) => {
    const x = (idx / (values.length - 1)) * width;
    const y = padY + (height - padY * 2) * (1 - (v - minVal) / range);
    return { x, y };
  });

  const linePath = coords
    .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ");

  const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;

  const strokeColor =
    trend === "up" ? "#34d399" : trend === "down" ? "#fb7185" : "#38bdf8";

  const last = coords[coords.length - 1];
  const lastTopPct = (last.y / height) * 100;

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
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#${gradientId})`} />
        <path
          d={linePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span
        className="pointer-events-none absolute right-0 h-2 w-2 -translate-y-1/2 translate-x-1/2 rounded-full"
        style={{ top: `${lastTopPct}%`, backgroundColor: strokeColor }}
      />
    </div>
  );
}
