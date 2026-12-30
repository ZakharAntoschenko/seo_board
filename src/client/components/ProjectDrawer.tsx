import { ExternalLink, X } from "lucide-react";
import { useEffect, useState } from "react";
import { hasBothSourcesInSeries, toggleChartSeries } from "../lib/chartMath";
import { formatCtr, formatNumber, formatPosition } from "../lib/format";
import type { ProjectOverview, SourceFilter } from "../types";
import {
  type ChartHighlightSeries,
  ChartLegend,
  type ChartSeriesVisibility,
  DEFAULT_CHART_VISIBILITY,
  PortfolioChart,
} from "./PortfolioChart";
import { DeltaBadge, SiteFavicon } from "./ProjectCard";

interface ProjectDrawerProps {
  project: ProjectOverview | null;
  source?: SourceFilter;
  onClose: () => void;
  chartVisibility?: ChartSeriesVisibility;
  onToggleChartSeries?: (key: keyof ChartSeriesVisibility, canShowTotal: boolean) => void;
}

export function ProjectDrawer({
  project,
  source = "all",
  onClose,
  chartVisibility,
  onToggleChartSeries,
}: ProjectDrawerProps) {
  const [metric, setMetric] = useState<"clicks" | "impressions">("clicks");
  const [localVisibility, setLocalVisibility] = useState<ChartSeriesVisibility>(
    DEFAULT_CHART_VISIBILITY
  );
  const [highlightedSeries, setHighlightedSeries] = useState<ChartHighlightSeries>(null);

  useEffect(() => {
    setHighlightedSeries(null);
  }, [project?.id]);

  if (!project) return null;

  const activeVisibility = chartVisibility ?? localVisibility;
  const canShowTotal = source === "all" && hasBothSourcesInSeries(project.sparkline, metric);
  const handleToggle = (key: keyof ChartSeriesVisibility) => {
    if (onToggleChartSeries) {
      onToggleChartSeries(key, canShowTotal);
    } else {
      setLocalVisibility((prev) => toggleChartSeries(prev, key, canShowTotal));
    }
  };

  const gscExternalUrl = project.gscSiteUrl
    ? `https://search.google.com/search-console/performance/search-analytics?resource_id=${encodeURIComponent(project.gscSiteUrl)}`
    : null;
  const bingExternalUrl = project.bingSiteUrl
    ? `https://www.bing.com/webmasters/searchperformance?siteUrl=${encodeURIComponent(project.bingSiteUrl)}`
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-zinc-950/35 backdrop-blur-[2px] dark:bg-black/65"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-drawer-title"
    >
      <div
        className="flex h-full w-full max-w-xl flex-col overflow-y-auto border-l border-zinc-200 bg-white p-6 shadow-xl dark:border-zinc-800 dark:bg-[#111113]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-zinc-200 pb-4 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <SiteFavicon
              key={project.id}
              domain={project.domain}
              name={project.displayName}
              isDemo={project.isDemo}
            />
            <div>
              <h2
                id="project-drawer-title"
                className="text-base font-semibold text-zinc-950 dark:text-white"
              >
                {project.displayName}
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">{project.domain}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-white"
            aria-label="Close project details"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary KPIs */}
        <div className="mt-5 grid grid-cols-2 divide-y divide-zinc-200 overflow-hidden rounded-lg border border-zinc-200 sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-zinc-800 dark:border-zinc-800">
          <div className="p-3.5">
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Clicks</div>
            <div className="mt-1 text-lg font-semibold text-zinc-950 tabular-nums dark:text-white">
              {formatNumber(project.clicks)}
            </div>
            <div className="mt-0.5">
              <DeltaBadge value={project.clicksDeltaPct} />
            </div>
          </div>

          <div className="p-3.5">
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Impressions</div>
            <div className="mt-1 text-lg font-semibold text-zinc-950 tabular-nums dark:text-white">
              {formatNumber(project.impressions)}
            </div>
            <div className="mt-0.5">
              <DeltaBadge value={project.impressionsDeltaPct} />
            </div>
          </div>

          <div className="p-3.5">
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">CTR</div>
            <div className="mt-1 text-lg font-semibold text-zinc-950 tabular-nums dark:text-white">
              {formatCtr(project.ctr)}
            </div>
            <div className="mt-0.5">
              <DeltaBadge value={project.ctrDeltaPp} suffix=" pp" precision={2} />
            </div>
          </div>

          <div className="p-3.5">
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Avg Pos. (GSC)</div>
            <div className="mt-1 text-lg font-semibold text-zinc-950 tabular-nums dark:text-white">
              {formatPosition(project.position)}
            </div>
            <div className="mt-0.5">
              <DeltaBadge value={project.positionDelta} suffix="" invertGood />
            </div>
          </div>
        </div>

        {/* Daily chart */}
        <div className="mt-5 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <ChartLegend
              series={project.sparkline}
              source={source}
              metric={metric}
              visibility={activeVisibility}
              onToggle={handleToggle}
              highlightedSeries={highlightedSeries}
              onHighlightSeries={setHighlightedSeries}
            />
            <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-50 p-0.5 text-xs dark:border-zinc-800 dark:bg-zinc-900">
              <button
                type="button"
                onClick={() => setMetric("clicks")}
                aria-pressed={metric === "clicks"}
                className={`rounded px-2.5 py-1 font-medium transition ${
                  metric === "clicks"
                    ? "bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-white"
                    : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                Clicks
              </button>
              <button
                type="button"
                onClick={() => setMetric("impressions")}
                aria-pressed={metric === "impressions"}
                className={`rounded px-2.5 py-1 font-medium transition ${
                  metric === "impressions"
                    ? "bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-white"
                    : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                Impressions
              </button>
            </div>
          </div>
          <PortfolioChart
            series={project.sparkline}
            source={source}
            metric={metric}
            height={210}
            visibility={activeVisibility}
            highlightedSeries={highlightedSeries}
          />
        </div>

        {/* Source breakdown */}
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                <span className="h-2 w-2 rounded-full bg-blue-600" />
                Google Search Console
              </span>
              {gscExternalUrl && !project.isDemo && (
                <a
                  href={gscExternalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                >
                  Open <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <dl className="mt-3 space-y-2 text-xs tabular-nums">
              <div className="flex justify-between">
                <dt className="text-zinc-500 dark:text-zinc-400">Clicks</dt>
                <dd className="font-medium text-zinc-950 dark:text-white">
                  {formatNumber(project.breakdown.gsc.clicks)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-zinc-500 dark:text-zinc-400">Impressions</dt>
                <dd className="font-medium text-zinc-700 dark:text-zinc-300">
                  {formatNumber(project.breakdown.gsc.impressions)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-zinc-500 dark:text-zinc-400">CTR</dt>
                <dd className="font-medium text-zinc-700 dark:text-zinc-300">
                  {formatCtr(project.breakdown.gsc.ctr)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-zinc-500 dark:text-zinc-400">Avg Position</dt>
                <dd className="font-medium text-zinc-700 dark:text-zinc-300">
                  {formatPosition(project.breakdown.gsc.position)}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                <span className="h-2 w-2 rounded-full bg-teal-600" />
                Bing Webmaster Tools
              </span>
              {bingExternalUrl && !project.isDemo && (
                <a
                  href={bingExternalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                >
                  Open <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <dl className="mt-3 space-y-2 text-xs tabular-nums">
              <div className="flex justify-between">
                <dt className="text-zinc-500 dark:text-zinc-400">Clicks</dt>
                <dd className="font-medium text-zinc-950 dark:text-white">
                  {formatNumber(project.breakdown.bing.clicks)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-zinc-500 dark:text-zinc-400">Impressions</dt>
                <dd className="font-medium text-zinc-700 dark:text-zinc-300">
                  {formatNumber(project.breakdown.bing.impressions)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-zinc-500 dark:text-zinc-400">CTR</dt>
                <dd className="font-medium text-zinc-700 dark:text-zinc-300">
                  {formatCtr(project.breakdown.bing.ctr)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-zinc-500 dark:text-zinc-400">Daily Position</dt>
                <dd className="text-zinc-400 dark:text-zinc-500">N/A in Bing API</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
}
