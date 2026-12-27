import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { formatCompact, formatCtr, formatPosition } from "../lib/format";
import type { ProjectOverview } from "../types";
import { Sparkline } from "./Sparkline";

interface ProjectCardProps {
  project: ProjectOverview;
  onSelect: (project: ProjectOverview) => void;
}

export function DeltaBadge({
  value,
  suffix = "%",
  invertGood = false,
}: {
  value: number | null;
  suffix?: string;
  invertGood?: boolean;
}) {
  if (value === null || Math.abs(value) < 0.05) {
    return (
      <span className="inline-flex items-center gap-0.5 rounded-full bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-slate-400 tabular-nums">
        <Minus className="h-3 w-3" />
        0{suffix}
      </span>
    );
  }

  const isPositive = value > 0;
  const isGood = invertGood ? !isPositive : isPositive;

  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums ${
        isGood
          ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-inset ring-emerald-500/25"
          : "bg-rose-500/15 text-rose-300 ring-1 ring-inset ring-rose-500/25"
      }`}
    >
      {isPositive ? (
        <ArrowUpRight className="h-3 w-3" />
      ) : (
        <ArrowDownRight className="h-3 w-3" />
      )}
      {isPositive ? "+" : ""}
      {value.toFixed(1)}
      {suffix}
    </span>
  );
}

export function ProjectCard({ project, onSelect }: ProjectCardProps) {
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
      className="group flex flex-col rounded-2xl border border-slate-800/90 bg-slate-900/65 p-5 text-left transition-all duration-150 hover:border-sky-500/40 hover:bg-slate-900 hover:shadow-lg hover:shadow-sky-950/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-xs font-bold text-sky-300 ring-1 ring-slate-700/80">
              {project.displayName.slice(0, 2).toUpperCase()}
            </span>
            <h3 className="truncate text-sm font-semibold text-slate-100 group-hover:text-white">
              {project.displayName}
            </h3>
          </div>
          <p className="mt-1 truncate pl-9 text-xs text-slate-400">{project.domain}</p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <span
            title={project.gscSiteUrl ? `GSC: ${project.gscSiteUrl}` : "GSC not connected"}
            className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
              project.gscSiteUrl
                ? "bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-500/30"
                : "bg-slate-800/60 text-slate-600"
            }`}
          >
            G
          </span>
          <span
            title={project.bingSiteUrl ? `Bing: ${project.bingSiteUrl}` : "Bing not connected"}
            className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
              project.bingSiteUrl
                ? "bg-teal-500/15 text-teal-300 ring-1 ring-inset ring-teal-500/30"
                : "bg-slate-800/60 text-slate-600"
            }`}
          >
            B
          </span>
        </div>
      </div>

      {/* Hero clicks + delta */}
      <div className="mt-4 flex items-baseline justify-between gap-2">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Clicks
          </div>
          <div className="mt-0.5 text-2xl font-bold tracking-tight text-white tabular-nums">
            {formatCompact(project.clicks)}
          </div>
        </div>
        <DeltaBadge value={project.clicksDeltaPct} />
      </div>

      {/* Mini sparkline */}
      <div className="mt-3">
        <Sparkline data={project.sparkline} trend={trend} height={44} />
      </div>

      {/* Secondary metrics */}
      <div className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-800/80 pt-3">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-slate-500">Impressions</div>
          <div className="mt-0.5 text-xs font-semibold text-slate-200 tabular-nums">
            {formatCompact(project.impressions)}
          </div>
          {project.impressionsDeltaPct !== null && (
            <div
              className={`text-[10px] tabular-nums ${
                project.impressionsDeltaPct >= 0 ? "text-emerald-400" : "text-rose-400"
              }`}
            >
              {project.impressionsDeltaPct >= 0 ? "+" : ""}
              {project.impressionsDeltaPct.toFixed(1)}%
            </div>
          )}
        </div>

        <div>
          <div className="text-[10px] uppercase tracking-wider text-slate-500">CTR</div>
          <div className="mt-0.5 text-xs font-semibold text-slate-200 tabular-nums">
            {formatCtr(project.ctr)}
          </div>
          <div
            className={`text-[10px] tabular-nums ${
              project.ctrDeltaPp >= 0 ? "text-emerald-400" : "text-rose-400"
            }`}
          >
            {project.ctrDeltaPp >= 0 ? "+" : ""}
            {project.ctrDeltaPp.toFixed(2)} pp
          </div>
        </div>

        <div>
          <div className="text-[10px] uppercase tracking-wider text-slate-500">Position</div>
          <div className="mt-0.5 text-xs font-semibold text-slate-200 tabular-nums">
            {formatPosition(project.position)}
          </div>
          {project.positionDelta !== null ? (
            <div
              className={`text-[10px] tabular-nums ${
                project.positionDelta <= 0 ? "text-emerald-400" : "text-rose-400"
              }`}
            >
              {project.positionDelta > 0 ? "+" : ""}
              {project.positionDelta.toFixed(1)}
            </div>
          ) : (
            <div className="text-[10px] text-slate-600">GSC</div>
          )}
        </div>
      </div>

      {/* Google vs Bing share bar */}
      <div className="mt-3 pt-1">
        <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
          {gscPct > 0 && (
            <div className="bg-sky-400/90 transition-all" style={{ width: `${gscPct}%` }} />
          )}
          {bingPct > 0 && (
            <div className="bg-teal-400/90 transition-all" style={{ width: `${bingPct}%` }} />
          )}
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400 tabular-nums">
          <span className="flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
            Google {gscPct}%
          </span>
          <span className="flex items-center gap-1">
            Bing {bingPct}%
            <span className="h-1.5 w-1.5 rounded-full bg-teal-400" />
          </span>
        </div>
      </div>
    </button>
  );
}
