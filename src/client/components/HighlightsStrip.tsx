import {
  Activity,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Layers,
  Target,
  TrendingDown,
  TrendingUp,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import { formatCompact, formatCtr, formatDateShort } from "../lib/format";
import type { HighlightKind, PortfolioHighlight } from "../lib/highlights";
import type { ProjectOverview } from "../types";
import { SiteFavicon } from "./ProjectCard";

interface HighlightsStripProps {
  highlights: PortfolioHighlight[];
  projectsById: Map<string, ProjectOverview>;
  onSelectProject: (project: ProjectOverview) => void;
  storageKey?: string;
}

interface HighlightPresentation {
  label: string;
  badge: string;
  summary: string;
  accentText: string;
  badgeSurface: string;
  Icon: typeof TrendingUp;
}

function formatSignedPct(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "0%";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}%`;
}

function formatDailyRate(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "0";
  return value >= 100 ? formatCompact(Math.round(value)) : value.toFixed(1).replace(/\.0$/, "");
}

function presentHighlight(item: PortfolioHighlight): HighlightPresentation {
  const m = item.metrics;
  const windowLabel = m.windowDays ? `${m.windowDays}d` : "period";

  switch (item.kind) {
    case "needs_attention": {
      const lost = m.clicksDelta !== undefined ? Math.abs(m.clicksDelta) : 0;
      const posNote =
        m.positionDelta !== undefined && m.positionDelta >= 1.0
          ? ` · pos +${m.positionDelta.toFixed(1)}`
          : "";
      return {
        label: "Needs attention",
        badge: formatSignedPct(m.clicksDeltaPct),
        summary: `Down ${formatCompact(lost)} clicks (${formatCompact(m.clicks ?? 0)} vs ${formatCompact(m.prevClicks ?? 0)})${posNote}`,
        accentText: "text-rose-600 dark:text-rose-400",
        badgeSurface: "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300",
        Icon: TrendingDown,
      };
    }

    case "top_mover": {
      const gained = m.clicksDelta ?? 0;
      const posNote =
        m.positionDelta !== undefined && m.positionDelta <= -0.8
          ? ` · pos ${m.positionDelta.toFixed(1)}`
          : "";
      return {
        label: "Top gainer",
        badge: formatSignedPct(m.clicksDeltaPct),
        summary: `Up ${formatCompact(gained)} clicks (${formatCompact(m.clicks ?? 0)} vs ${formatCompact(m.prevClicks ?? 0)}) over ${windowLabel}${posNote}`,
        accentText: "text-emerald-700 dark:text-emerald-400",
        badgeSurface: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
        Icon: TrendingUp,
      };
    }

    case "ctr_opportunity": {
      const ctrDelta = m.ctrDeltaPp ?? 0;
      const ctrDeltaText = `${ctrDelta >= 0 ? "+" : ""}${ctrDelta.toFixed(2)} pp`;
      return {
        label: "CTR opportunity",
        badge: `${formatSignedPct(m.impressionsDeltaPct)} impr`,
        summary: `Impressions up, CTR ${ctrDeltaText} (${formatCtr(m.ctr ?? 0)}) — review titles`,
        accentText: "text-amber-700 dark:text-amber-400",
        badgeSurface: "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
        Icon: Target,
      };
    }

    case "recent_surge": {
      return {
        label: "Recent momentum",
        badge: formatSignedPct(m.recentChangePct),
        summary: `Last ${m.recentDays ?? 7}d avg ${formatDailyRate(m.recentDailyAvg)}/day vs ${formatDailyRate(m.baselineDailyAvg)}/day earlier`,
        accentText: "text-emerald-700 dark:text-emerald-400",
        badgeSurface: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
        Icon: Activity,
      };
    }

    case "recent_drop": {
      return {
        label: "Recent slowdown",
        badge: formatSignedPct(m.recentChangePct),
        summary: `Last ${m.recentDays ?? 7}d avg ${formatDailyRate(m.recentDailyAvg)}/day vs ${formatDailyRate(m.baselineDailyAvg)}/day earlier`,
        accentText: "text-rose-600 dark:text-rose-400",
        badgeSurface: "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300",
        Icon: Activity,
      };
    }

    case "bing_standout": {
      return {
        label: "Strong Bing share",
        badge: `${m.bingSharePct ?? 0}% Bing`,
        summary: `${formatCompact(m.bingClicks ?? 0)} of ${formatCompact(m.clicks ?? 0)} clicks came from Bing`,
        accentText: "text-teal-700 dark:text-teal-400",
        badgeSurface: "bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300",
        Icon: Layers,
      };
    }

    case "peak_day": {
      return {
        label: "Period peak",
        badge: `${formatCompact(m.peakClicks ?? 0)} clicks`,
        summary: `Highest day in ${windowLabel} (+${m.peakAboveAvgPct ?? 0}% vs ${formatCompact(m.avgDailyClicks ?? 0)}/day avg)`,
        accentText: "text-blue-700 dark:text-blue-400",
        badgeSurface: "bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300",
        Icon: Zap,
      };
    }
  }
}

function gridClassForCount(count: number): string {
  if (count === 1) return "grid-cols-1 sm:max-w-md";
  if (count === 2) return "grid-cols-1 sm:grid-cols-2";
  return "grid-cols-1 md:grid-cols-3";
}

export function HighlightsStrip({
  highlights,
  projectsById,
  onSelectProject,
  storageKey = "seoboard_highlights_collapsed",
}: HighlightsStripProps) {
  const [collapsed, setCollapsed] = useState(false);

  // Read persisted preference after mount for SSR-safe hydration
  useEffect(() => {
    try {
      if (typeof window !== "undefined" && localStorage.getItem(storageKey) === "1") {
        setCollapsed(true);
      }
    } catch {
      // Ignore storage access errors in restricted environments
    }
  }, [storageKey]);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      if (typeof window !== "undefined") {
        localStorage.setItem(storageKey, next ? "1" : "0");
      }
    } catch {
      // Ignore storage write errors
    }
  };

  if (highlights.length === 0) {
    return null;
  }

  return (
    <section className="mt-5" aria-label="Portfolio highlights">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Highlights
          </h2>
          <span className="text-[11px] text-zinc-400 tabular-nums dark:text-zinc-500">
            {highlights.length}
          </span>
        </div>

        <button
          type="button"
          onClick={toggleCollapsed}
          aria-expanded={!collapsed}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-200"
        >
          {collapsed ? (
            <>
              <span>Show</span>
              <ChevronDown className="h-3 w-3" />
            </>
          ) : (
            <>
              <span>Hide</span>
              <ChevronUp className="h-3 w-3" />
            </>
          )}
        </button>
      </div>

      {!collapsed && (
        <div className={`grid gap-3 ${gridClassForCount(highlights.length)}`}>
          {highlights.map((item) => {
            const view = presentHighlight(item);
            const Icon = view.Icon;
            const project = item.projectId ? projectsById.get(item.projectId) ?? null : null;

            const cardContent = (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${view.accentText}`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{view.label}</span>
                  </span>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${view.badgeSurface}`}
                  >
                    {view.badge}
                  </span>
                </div>

                <div className="mt-2 flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {project ? (
                      <>
                        <SiteFavicon
                          domain={project.domain}
                          name={project.displayName}
                          isDemo={project.isDemo}
                        />
                        <span className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          {project.displayName}
                        </span>
                        <span className="hidden truncate text-xs text-zinc-400 sm:inline dark:text-zinc-500">
                          {project.domain}
                        </span>
                      </>
                    ) : (
                      <span className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        {item.kind === ("peak_day" satisfies HighlightKind) && item.metrics.peakDate
                          ? `Portfolio · ${formatDateShort(item.metrics.peakDate)}`
                          : "Portfolio"}
                      </span>
                    )}
                  </div>
                  {project && (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-300 transition group-hover:translate-x-0.5 group-hover:text-zinc-500 dark:text-zinc-600 dark:group-hover:text-zinc-400" />
                  )}
                </div>

                <p className="mt-1.5 text-xs leading-relaxed text-zinc-500 tabular-nums dark:text-zinc-400">
                  {view.summary}
                </p>
              </>
            );

            if (project) {
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectProject(project)}
                  className="group flex flex-col rounded-lg border border-zinc-200 bg-white px-3.5 py-3 text-left shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-colors hover:border-zinc-300 hover:bg-zinc-50/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 dark:border-zinc-800 dark:bg-[#111113] dark:hover:border-zinc-700 dark:hover:bg-zinc-900/60 dark:focus-visible:ring-zinc-100"
                >
                  {cardContent}
                </button>
              );
            }

            return (
              <div
                key={item.id}
                className="flex flex-col rounded-lg border border-zinc-200 bg-white px-3.5 py-3 text-left shadow-[0_1px_2px_rgba(0,0,0,0.02)] dark:border-zinc-800 dark:bg-[#111113]"
              >
                {cardContent}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
