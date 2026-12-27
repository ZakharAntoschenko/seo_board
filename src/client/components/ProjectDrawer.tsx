import { ExternalLink, X } from "lucide-react";
import { useState } from "react";
import { formatCtr, formatNumber, formatPosition } from "../lib/format";
import type { ProjectOverview } from "../types";
import { PortfolioChart } from "./PortfolioChart";
import { DeltaBadge } from "./ProjectCard";

interface ProjectDrawerProps {
  project: ProjectOverview | null;
  onClose: () => void;
}

export function ProjectDrawer({ project, onClose }: ProjectDrawerProps) {
  const [metric, setMetric] = useState<"clicks" | "impressions">("clicks");

  if (!project) return null;

  const gscExternalUrl = project.gscSiteUrl
    ? `https://search.google.com/search-console/performance/search-analytics?resource_id=${encodeURIComponent(project.gscSiteUrl)}`
    : null;
  const bingExternalUrl = project.bingSiteUrl
    ? `https://www.bing.com/webmasters/searchperformance?siteUrl=${encodeURIComponent(project.bingSiteUrl)}`
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-xl flex-col overflow-y-auto border-l border-slate-800 bg-slate-950 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-800/90 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-white">{project.displayName}</h2>
            <p className="mt-0.5 text-sm text-slate-400">{project.domain}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Summary KPIs */}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
            <div className="text-[11px] text-slate-400">Clicks</div>
            <div className="mt-1 text-lg font-bold text-white tabular-nums">
              {formatNumber(project.clicks)}
            </div>
            <div className="mt-1">
              <DeltaBadge value={project.clicksDeltaPct} />
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
            <div className="text-[11px] text-slate-400">Impressions</div>
            <div className="mt-1 text-lg font-bold text-white tabular-nums">
              {formatNumber(project.impressions)}
            </div>
            <div className="mt-1">
              <DeltaBadge value={project.impressionsDeltaPct} />
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
            <div className="text-[11px] text-slate-400">CTR</div>
            <div className="mt-1 text-lg font-bold text-white tabular-nums">
              {formatCtr(project.ctr)}
            </div>
            <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
              {project.ctrDeltaPp >= 0 ? "+" : ""}
              {project.ctrDeltaPp.toFixed(2)} pp
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
            <div className="text-[11px] text-slate-400">Avg Position (GSC)</div>
            <div className="mt-1 text-lg font-bold text-white tabular-nums">
              {formatPosition(project.position)}
            </div>
            <div className="mt-1">
              <DeltaBadge value={project.positionDelta} suffix="" invertGood />
            </div>
          </div>
        </div>

        {/* Daily chart */}
        <div className="mt-6 rounded-2xl border border-slate-800/90 bg-slate-900/50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-3 text-xs text-slate-400">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-sky-400" />
                Google
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-teal-400" />
                Bing
              </span>
            </div>
            <div className="inline-flex rounded-lg bg-slate-950 p-0.5 text-xs ring-1 ring-slate-800">
              <button
                type="button"
                onClick={() => setMetric("clicks")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  metric === "clicks"
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Clicks
              </button>
              <button
                type="button"
                onClick={() => setMetric("impressions")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  metric === "impressions"
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Impressions
              </button>
            </div>
          </div>
          <PortfolioChart series={project.sparkline} source="all" metric={metric} height={210} />
        </div>

        {/* Source breakdown */}
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-sky-500/20 bg-sky-950/20 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-sky-300">Google Search Console</span>
              {gscExternalUrl && !project.isDemo && (
                <a
                  href={gscExternalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
                >
                  Open <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <dl className="mt-3 space-y-1.5 text-xs tabular-nums">
              <div className="flex justify-between">
                <dt className="text-slate-400">Clicks</dt>
                <dd className="font-semibold text-white">
                  {formatNumber(project.breakdown.gsc.clicks)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-400">Impressions</dt>
                <dd className="font-semibold text-slate-200">
                  {formatNumber(project.breakdown.gsc.impressions)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-400">CTR</dt>
                <dd className="font-semibold text-slate-200">
                  {formatCtr(project.breakdown.gsc.ctr)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-400">Avg Position</dt>
                <dd className="font-semibold text-slate-200">
                  {formatPosition(project.breakdown.gsc.position)}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl border border-teal-500/20 bg-teal-950/20 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-teal-300">Bing Webmaster Tools</span>
              {bingExternalUrl && !project.isDemo && (
                <a
                  href={bingExternalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-teal-400 hover:underline"
                >
                  Open <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <dl className="mt-3 space-y-1.5 text-xs tabular-nums">
              <div className="flex justify-between">
                <dt className="text-slate-400">Clicks</dt>
                <dd className="font-semibold text-white">
                  {formatNumber(project.breakdown.bing.clicks)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-400">Impressions</dt>
                <dd className="font-semibold text-slate-200">
                  {formatNumber(project.breakdown.bing.impressions)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-400">CTR</dt>
                <dd className="font-semibold text-slate-200">
                  {formatCtr(project.breakdown.bing.ctr)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-400">Daily Position</dt>
                <dd className="text-slate-500">N/A in Bing API</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
}
