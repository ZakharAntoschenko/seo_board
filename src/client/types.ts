export type SourceFilter = "all" | "gsc" | "bing";

export interface SparklinePoint {
  date: string;
  clicks: number;
  impressions: number;
  gscClicks: number;
  bingClicks: number;
  gscImpressions: number;
  bingImpressions: number;
  gscPending?: boolean;
  bingPending?: boolean;
}

export interface SourceSummary {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
}

export interface ProjectOverview {
  id: string;
  domain: string;
  displayName: string;
  gscSiteUrl: string | null;
  bingSiteUrl: string | null;
  isDemo: boolean;
  clicks: number;
  prevClicks: number;
  clicksDeltaPct: number | null;
  impressions: number;
  prevImpressions: number;
  impressionsDeltaPct: number | null;
  ctr: number;
  prevCtr: number;
  ctrDeltaPp: number;
  position: number | null;
  prevPosition: number | null;
  positionDelta: number | null;
  breakdown: {
    gsc: SourceSummary;
    bing: SourceSummary;
  };
  sparkline: SparklinePoint[];
}

export interface OverviewResponse {
  days: number;
  source: SourceFilter;
  dateRange: {
    startDate: string;
    endDate: string;
    prevStartDate: string;
    prevEndDate: string;
  };
  freshness?: {
    gscLatestDate: string | null;
    bingLatestDate: string | null;
  };
  portfolio: {
    clicks: number;
    prevClicks: number;
    clicksDeltaPct: number | null;
    impressions: number;
    prevImpressions: number;
    impressionsDeltaPct: number | null;
    ctr: number;
    prevCtr: number;
    ctrDeltaPp: number;
    position: number | null;
    prevPosition: number | null;
    positionDelta: number | null;
    gscClicks: number;
    bingClicks: number;
    gscImpressions: number;
    bingImpressions: number;
    dailySeries: SparklinePoint[];
  };
  projects: ProjectOverview[];
  hasDemoData: boolean;
}

export interface SyncLogRow {
  id: number;
  trigger_type: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  gsc_sites_synced: number;
  bing_sites_synced: number;
  rows_upserted: number;
  error_message: string | null;
}

export interface SettingsResponse {
  redirectUri: string;
  passwordProtected: boolean;
  ssoProtected?: boolean;
  google: {
    clientConfigured: boolean;
    clientSource: "env" | "db" | "none";
    clientId: string | null;
    connected: boolean;
    email: string | null;
  };
  bing: {
    configured: boolean;
    source: "env" | "db" | "none";
    maskedKey: string | null;
  };
  latestSync: SyncLogRow | null;
  syncLogs: SyncLogRow[];
}

export interface ManagedProject {
  id: string;
  domain: string;
  display_name: string;
  gsc_site_url: string | null;
  bing_site_url: string | null;
  is_active: number;
  is_demo: number;
  updated_at: string;
}

export interface SyncResponse {
  status: "success" | "partial" | "error" | "skipped";
  reason?: "already_running" | "recently_synced" | "no_integrations";
  gscSitesSynced: number;
  bingSitesSynced: number;
  gscSitesSkipped?: number;
  bingSitesSkipped?: number;
  rowsUpserted: number;
  errors: string[];
  finishedAt: string;
}
