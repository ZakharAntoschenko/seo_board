import { useState } from "react";
import { formatCompact, formatCtr, formatPosition } from "../lib/format";
import type { ProjectOverview, SourceFilter } from "../types";
import { Sparkline } from "./Sparkline";

interface ProjectCardProps {
  project: ProjectOverview;
  source?: SourceFilter;
  onSelect: (project: ProjectOverview) => void;
}

export function SiteFavicon({
  domain,
  name,
  isDemo = false,
}: {
  domain: string;
  name: string;
  isDemo?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  if (isDemo || failed) {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-zinc-200 bg-zinc-100 text-[10px] font-semibold text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
        {name.slice(0, 1).toUpperCase()}
      </span>
    );
  }

  return (
    <img
      src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`}
      alt=""
      width={18}
      height={18}
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-[18px] w-[18px] shrink-0 rounded-sm object-contain"
    />
  );
}

export function DeltaBadge({
  value,
  suffix = "%",
  invertGood = false,
  precision = 1,
}: {
  value: number | null;
  suffix?: string;
  invertGood?: boolean;
  precision?: number;
}) {
  if (value === null || !Number.isFinite(value)) {
    return (
      <span className="text-xs font-medium text-zinc-400 tabular-nums dark:text-zinc-500">
        —
      </span>
    );
  }

  const threshold = 0.5 / Math.pow(10, precision);
  if (Math.abs(value) < threshold) {
    return (
      <span className="text-xs font-medium text-zinc-400 tabular-nums dark:text-zinc-500">
        0{suffix}
      </span>
    );
  }

  const isPositive = value > 0;
  const isGood = invertGood ? !isPositive : isPositive;

  return (
    <span
      className={`text-xs font-medium tabular-nums ${
        isGood
          ? "text-emerald-700 dark:text-emerald-400"
          : "text-rose-600 dark:text-rose-400"
      }`}
    >
      {isPositive ? "+" : ""}
      {value.toFixed(precision)}
      {suffix}
    </span>
  );
}

export function ProjectCard({ project, source = "all", onSelect }: ProjectCardProps) {
  const totalSplitClicks = project.breakdown.gsc.clicks + project.breakdown.bing.clicks;
  const gscPct =
    totalSplitClicks > 0 ? Math.round((project.breakdown.gsc.clicks / totalSplitClicks) * 100) : 0;
  const bingPct = totalSplitClicks > 0 ? 100 - gscPct : 0;

  const trend: "up" | "down" | "neutral" =
    project.clicksDeltaPct === null || Math.abs(project.clicksDeltaPct) < 1
      ? "neutral"
      : project.clicksDeltaPct > 0
        ? "up"
        : "down";

  return (
    <button
      type="button"
      onClick={() => onSelect(project)}
      className="group flex flex-col rounded-lg border border-zinc-200 bg-white p-4 text-left shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-colors hover:border-zinc-300 hover:bg-zinc-50/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 dark:border-zinc-800 dark:bg-[#111113] dark:hover:border-zinc-700 dark:hover:bg-zinc-900/60 dark:focus-visible:ring-zinc-100"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <SiteFavicon
              domain={project.domain}
              name={project.displayName}
              isDemo={project.isDemo}
            />
            <h3 className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {project.displayName}
            </h3>
          </div>
          <p className="mt-0.5 truncate pl-[26px] text-xs text-zinc-500 dark:text-zinc-400">
            {project.domain}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1 pt-0.5">
          <span
            title={project.gscSiteUrl ? `GSC: ${project.gscSiteUrl}` : "GSC not connected"}
            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
              project.gscSiteUrl
                ? "bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
                : "bg-zinc-100 text-zinc-400 dark:bg-zinc-800/70 dark:text-zinc-600"
            }`}
          >
            G
          </span>
          <span
            title={project.bingSiteUrl ? `Bing: ${project.bingSiteUrl}` : "Bing not connected"}
            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
              project.bingSiteUrl
                ? "bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300"
                : "bg-zinc-100 text-zinc-400 dark:bg-zinc-800/70 dark:text-zinc-600"
            }`}
          >
            B
          </span>
        </div>
      </div>

      {/* Primary metric */}
      <div className="mt-4 flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-1.5">
          <span className="text-2xl font-semibold tracking-tight text-zinc-950 tabular-nums dark:text-white">
            {formatCompact(project.clicks)}
          </span>
          <span className="text-xs text-zinc-400 dark:text-zinc-500">clicks</span>
        </div>
        <DeltaBadge value={project.clicksDeltaPct} />
      </div>

      {/* Sparkline */}
      <div className="mt-2.5">
        <Sparkline data={project.sparkline} source={source} trend={trend} height={36} />
      </div>

      {/* Secondary metrics */}
      <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800/80">
        <div>
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Impr.</div>
          <div className="mt-0.5 text-xs font-medium text-zinc-900 tabular-nums dark:text-zinc-100">
            {formatCompact(project.impressions)}
          </div>
          {project.impressionsDeltaPct !== null ? (
            <div
              className={`text-[11px] tabular-nums ${
                Math.abs(project.impressionsDeltaPct) < 0.05
                  ? "text-zinc-400 dark:text-zinc-500"
                  : project.impressionsDeltaPct > 0
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
              }`}
            >
              {Math.abs(project.impressionsDeltaPct) < 0.05
                ? "0%"
                : `${project.impressionsDeltaPct > 0 ? "+" : ""}${project.impressionsDeltaPct.toFixed(1)}%`}
            </div>
          ) : (
            <div className="text-[11px] text-zinc-400 dark:text-zinc-600">—</div>
          )}
        </div>

        <div>
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">CTR</div>
          <div className="mt-0.5 text-xs font-medium text-zinc-900 tabular-nums dark:text-zinc-100">
            {formatCtr(project.ctr)}
          </div>
          <div
            className={`text-[11px] tabular-nums ${
              Math.abs(project.ctrDeltaPp) < 0.005
                ? "text-zinc-400 dark:text-zinc-500"
                : project.ctrDeltaPp > 0
                  ? "text-emerald-700 dark:text-emerald-400"
                  : "text-rose-600 dark:text-rose-400"
            }`}
          >
            {Math.abs(project.ctrDeltaPp) < 0.005
              ? "0 pp"
              : `${project.ctrDeltaPp > 0 ? "+" : ""}${project.ctrDeltaPp.toFixed(2)} pp`}
          </div>
        </div>

        <div>
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Pos.</div>
          <div className="mt-0.5 text-xs font-medium text-zinc-900 tabular-nums dark:text-zinc-100">
            {formatPosition(project.position)}
          </div>
          {project.positionDelta !== null ? (
            <div
              className={`text-[11px] tabular-nums ${
                Math.abs(project.positionDelta) < 0.05
                  ? "text-zinc-400 dark:text-zinc-500"
                  : project.positionDelta < 0
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
              }`}
            >
              {Math.abs(project.positionDelta) < 0.05
                ? "0"
                : `${project.positionDelta > 0 ? "+" : ""}${project.positionDelta.toFixed(1)}`}
            </div>
          ) : (
            <div className="text-[11px] text-zinc-400 dark:text-zinc-600">—</div>
          )}
        </div>
      </div>

      {/* Subtle Google vs Bing proportion bar */}
      <div className="mt-3">
        <div className="flex h-1 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
          {gscPct > 0 && <div className="bg-blue-600" style={{ width: `${gscPct}%` }} />}
          {bingPct > 0 && <div className="bg-teal-600" style={{ width: `${bingPct}%` }} />}
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-500 tabular-nums dark:text-zinc-400">
          <span>G {gscPct}%</span>
          <span>B {bingPct}%</span>
        </div>
      </div>
    </button>
  );
}
