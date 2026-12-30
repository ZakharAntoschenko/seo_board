import {
  ArrowUpDown,
  LayoutGrid,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Table2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HighlightsStrip } from "./components/HighlightsStrip";
import {
  type ChartHighlightSeries,
  ChartLegend,
  type ChartSeriesVisibility,
  loadChartVisibility,
  PortfolioChart,
  saveChartVisibility,
} from "./components/PortfolioChart";
import { DeltaBadge, ProjectCard, SiteFavicon } from "./components/ProjectCard";
import { ProjectDrawer } from "./components/ProjectDrawer";
import { SettingsModal } from "./components/SettingsModal";
import { Sparkline } from "./components/Sparkline";
import { hasBothSourcesInSeries, toggleChartSeries } from "./lib/chartMath";
import { computePortfolioHighlights } from "./lib/highlights";
import {
  formatCompact,
  formatCtr,
  formatDateShort,
  formatNumber,
  formatPosition,
  formatRelativeTime,
} from "./lib/format";
import type {
  OverviewResponse,
  ProjectOverview,
  SettingsResponse,
  SourceFilter,
  SyncResponse,
} from "./types";

type SortKey = "clicks" | "impressions" | "growth" | "position" | "name";
const STALE_RUNNING_SYNC_MS = 5 * 60 * 1000;

function isActivelyRunningSync(sync: SettingsResponse["latestSync"] | undefined): boolean {
  if (!sync || sync.status !== "running") return false;
  const startedMs = Date.parse(sync.started_at);
  if (!Number.isFinite(startedMs)) return false;
  return Date.now() - startedMs < STALE_RUNNING_SYNC_MS;
}

export function App() {
  const [isDark, setIsDark] = useState<boolean>(() =>
    document.documentElement.classList.contains("dark")
  );

  const toggleTheme = () => {
    const next = !isDark;
    setIsDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("seoboard_theme", next ? "dark" : "light");
    } catch {
      // Ignore storage errors in restricted environments
    }
  };

  const [authState, setAuthState] = useState<{
    checked: boolean;
    authRequired: boolean;
    googleSsoEnabled: boolean;
    googleClientConfigured: boolean;
    passwordRequired: boolean;
    authenticated: boolean;
    userEmail: string | null;
    redirectUri: string;
    authMisconfigured?: boolean;
  }>({
    checked: false,
    authRequired: false,
    googleSsoEnabled: false,
    googleClientConfigured: false,
    passwordRequired: false,
    authenticated: true,
    userEmail: null,
    redirectUri: "",
  });
  const [passwordInput, setPasswordInput] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);

  const [days, setDays] = useState<7 | 28 | 90>(28);
  const [source, setSource] = useState<SourceFilter>("all");
  const [chartMetric, setChartMetric] = useState<"clicks" | "impressions">("clicks");
  const [chartVisibility, setChartVisibility] = useState<ChartSeriesVisibility>(() =>
    loadChartVisibility()
  );
  const [highlightedChartSeries, setHighlightedChartSeries] =
    useState<ChartHighlightSeries>(null);
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");
  const [sortBy, setSortBy] = useState<SortKey>("clicks");
  const [query, setQuery] = useState("");

  const handleToggleChartSeries = useCallback(
    (key: keyof ChartSeriesVisibility, canShowTotal: boolean) => {
      setChartVisibility((prev) => {
        const next = toggleChartSeries(prev, key, canShowTotal);
        saveChartVisibility(next);
        return next;
      });
    },
    []
  );

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [backgroundSyncPolls, setBackgroundSyncPolls] = useState(0);

  const overviewCacheRef = useRef<Map<string, OverviewResponse>>(new Map());
  const overviewAbortRef = useRef<AbortController | null>(null);
  const overviewReqIdRef = useRef(0);
  const wasBackgroundRunningRef = useRef(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: "success" | "error" } | null>(null);

  const selectedProject = useMemo<ProjectOverview | null>(() => {
    if (!selectedProjectId || !overview) return null;
    return overview.projects.find((p) => p.id === selectedProjectId) ?? null;
  }, [overview, selectedProjectId]);

  const showToast = useCallback((message: string, tone: "success" | "error" = "success") => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!selectedProjectId && !settingsOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (settingsOpen) setSettingsOpen(false);
        else if (selectedProjectId) setSelectedProjectId(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedProjectId, settingsOpen]);

  // Check OAuth / SSO callback query params on initial load
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("google_connected") === "1") {
      showToast("Google Search Console connected. Syncing your sites...");
      setBackgroundSyncPolls(8);
      window.history.replaceState({}, "", "/");
    } else if (params.get("oauth_warning") === "missing_gsc_scope") {
      showToast(
        "Signed in! To sync GSC data, open Settings → Connect Google and check the Search Console permission box.",
        "error"
      );
      window.history.replaceState({}, "", "/");
    } else if (params.get("oauth_warning") === "no_refresh_token") {
      showToast(
        "Signed in! Google did not return a refresh token — open Settings → Connect Google to authorize Search Console sync.",
        "error"
      );
      window.history.replaceState({}, "", "/");
    } else if (params.get("oauth_error")) {
      const code = params.get("oauth_error");
      if (code === "missing_gsc_scope") {
        showToast(
          "Search Console permission was not checked on the Google consent screen. Please reconnect and tick the checkbox.",
          "error"
        );
      } else {
        showToast(`Google OAuth error: ${code}`, "error");
      }
      window.history.replaceState({}, "", "/");
    } else if (params.get("auth_error")) {
      const code = params.get("auth_error");
      if (code === "not_authorized") {
        setLoginError("Access denied: this Google account is not authorized for this board.");
      } else if (code === "google_client_not_configured") {
        setLoginError("Google OAuth Client ID & Secret are not configured on the Worker yet.");
      } else if (code === "missing_app_secret") {
        setLoginError("Server misconfigured: set APP_SECRET on the Worker to enable Google SSO.");
      } else {
        setLoginError(`Sign-in error: ${code}`);
      }
      window.history.replaceState({}, "", "/");
    }
  }, [showToast]);

  const checkAuth = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/status");
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        authRequired: boolean;
        googleSsoEnabled: boolean;
        googleClientConfigured: boolean;
        passwordRequired: boolean;
        authenticated: boolean;
        userEmail: string | null;
        redirectUri: string;
        authMisconfigured?: boolean;
      };
      setAuthState({ checked: true, ...data });
      if (data.authMisconfigured) {
        setLoginError("Server misconfigured: set APP_SECRET on the Worker to sign sessions.");
      }
    } catch {
      setAuthState((prev) => ({ ...prev, checked: true, authenticated: false }));
      showToast("Unable to reach server. Please refresh.", "error");
    }
  }, [showToast]);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  const handleUnauthorized = useCallback(() => {
    overviewCacheRef.current.clear();
    setAuthState((prev) => ({
      ...prev,
      checked: true,
      authRequired: true,
      authenticated: false,
    }));
  }, []);

  const loadSettings = useCallback(async (): Promise<SettingsResponse | null> => {
    if (!authState.authenticated) return null;
    try {
      const res = await fetch("/api/settings");
      if (res.status === 401) {
        handleUnauthorized();
        return null;
      }
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as SettingsResponse;
      setSettings(data);
      return data;
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to load settings", "error");
      return null;
    }
  }, [authState.authenticated, handleUnauthorized, showToast]);

  const loadOverview = useCallback(
    async (bypassCache = false) => {
      if (!authState.authenticated) return;
      const cacheKey = `${days}:${source}`;
      if (!bypassCache) {
        const cached = overviewCacheRef.current.get(cacheKey);
        if (cached) {
          overviewAbortRef.current?.abort();
          setOverview(cached);
          setLoading(false);
          return;
        }
      }

      overviewAbortRef.current?.abort();
      const controller = new AbortController();
      overviewAbortRef.current = controller;
      const reqId = ++overviewReqIdRef.current;

      setLoading(true);
      try {
        const res = await fetch(`/api/overview?days=${days}&source=${source}`, {
          signal: controller.signal,
        });
        if (reqId !== overviewReqIdRef.current || controller.signal.aborted) return;
        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || `HTTP ${res.status}`);
        }
        const data = (await res.json()) as OverviewResponse;
        if (reqId !== overviewReqIdRef.current || controller.signal.aborted) return;
        overviewCacheRef.current.set(cacheKey, data);
        setOverview(data);
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
          return;
        }
        showToast(err instanceof Error ? err.message : "Failed to load dashboard data", "error");
      } finally {
        if (reqId === overviewReqIdRef.current) {
          setLoading(false);
        }
      }
    },
    [authState.authenticated, days, source, handleUnauthorized, showToast]
  );

  const reloadAllData = useCallback(async () => {
    overviewCacheRef.current.clear();
    await Promise.all([loadOverview(true), loadSettings()]);
  }, [loadOverview, loadSettings]);

  // Load settings once when authenticated (not on every days/source toggle)
  useEffect(() => {
    if (authState.checked && authState.authenticated) {
      void loadSettings();
    }
  }, [authState.checked, authState.authenticated, loadSettings]);

  // Load overview when authenticated or when period/source changes (served from cache if seen)
  useEffect(() => {
    if (authState.checked && authState.authenticated) {
      void loadOverview(false);
    }
    return () => {
      overviewAbortRef.current?.abort();
    };
  }, [authState.checked, authState.authenticated, loadOverview]);

  // Poll lightweight /api/settings while a post-OAuth background sync is running;
  // only refresh /api/overview once the background sync finishes.
  useEffect(() => {
    if (!authState.authenticated) return;
    const latestSync = settings?.latestSync;
    const isRunning = isActivelyRunningSync(latestSync);
    const hasProjects = (overview?.projects.length ?? 0) > 0;

    if (isRunning) {
      wasBackgroundRunningRef.current = true;
    } else if (wasBackgroundRunningRef.current) {
      wasBackgroundRunningRef.current = false;
      overviewCacheRef.current.clear();
      void loadOverview(true);
      if (backgroundSyncPolls > 0) setBackgroundSyncPolls(0);
      return;
    } else if (
      backgroundSyncPolls > 0 &&
      !hasProjects &&
      latestSync &&
      (latestSync.status === "success" || latestSync.status === "partial") &&
      latestSync.gsc_sites_synced + latestSync.bing_sites_synced > 0
    ) {
      // Background sync finished before our first poll observed 'running'
      overviewCacheRef.current.clear();
      void loadOverview(true);
      setBackgroundSyncPolls(0);
      return;
    }

    if (!isRunning && (hasProjects || backgroundSyncPolls <= 0)) {
      if (backgroundSyncPolls > 0) setBackgroundSyncPolls(0);
      return;
    }

    const timer = setTimeout(() => {
      setBackgroundSyncPolls((n) => (n > 0 ? n - 1 : 0));
      void loadSettings();
    }, 2500);

    return () => clearTimeout(timer);
  }, [
    authState.authenticated,
    settings?.latestSync,
    overview?.projects.length,
    backgroundSyncPolls,
    loadSettings,
    loadOverview,
  ]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: passwordInput }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        setLoginError(errData.error || "Invalid password");
        return;
      }
      setPasswordInput("");
      setAuthState((prev) => ({ ...prev, checked: true, authenticated: true }));
    } catch {
      setLoginError("Network error while signing in");
    }
  };

  const handleLogout = async () => {
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (!res.ok) throw new Error("Logout failed");
      overviewCacheRef.current.clear();
      setAuthState((prev) => ({
        ...prev,
        checked: true,
        authenticated: false,
        userEmail: null,
      }));
    } catch {
      showToast("Failed to sign out", "error");
    }
  };

  const handleQuickSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days: 14, force: false }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as Partial<SyncResponse> & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Sync failed (${res.status})`);
      }
      if (data.status === "skipped") {
        if (data.reason === "already_running") {
          showToast("Sync is already running in the background");
        } else if (data.reason === "no_integrations") {
          showToast("Connect Google Search Console or Bing in Settings first", "error");
        } else {
          showToast("Already up to date (synced recently)");
        }
        return;
      }

      await reloadAllData();
      if (data.status === "error") {
        showToast(data.errors?.[0] || "Failed to sync data", "error");
      } else {
        const gscSynced = data.gscSitesSynced ?? 0;
        const bingSynced = data.bingSitesSynced ?? 0;
        const rowsUpserted = data.rowsUpserted ?? 0;
        const bingNote =
          data.bingSitesSkipped && data.bingSitesSkipped > 0
            ? `${bingSynced} (${data.bingSitesSkipped} fresh)`
            : `${bingSynced}`;
        const rowNote = rowsUpserted > 0 ? `${rowsUpserted} updated rows` : "no changes";
        showToast(`Synced Google (${gscSynced}), Bing (${bingNote}) · ${rowNote}`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Sync error", "error");
    } finally {
      setSyncing(false);
    }
  };

  const handleLoadDemo = async () => {
    setSyncing(true);
    try {
      const res = await fetch("/api/demo/seed", { method: "POST" });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Failed to load demo projects");
      }
      await reloadAllData();
      showToast("Loaded 8 demo projects");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to load demo projects", "error");
    } finally {
      setSyncing(false);
    }
  };

  const filteredProjects = useMemo(() => {
    const list = overview?.projects ?? [];
    const q = query.trim().toLowerCase();
    const filtered = q
      ? list.filter(
          (p) =>
            p.displayName.toLowerCase().includes(q) || p.domain.toLowerCase().includes(q)
        )
      : list;

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case "clicks":
          return b.clicks - a.clicks;
        case "impressions":
          return b.impressions - a.impressions;
        case "growth":
          return (b.clicksDeltaPct ?? -9999) - (a.clicksDeltaPct ?? -9999);
        case "position":
          return (a.position ?? 999) - (b.position ?? 999);
        case "name":
          return a.displayName.localeCompare(b.displayName);
      }
    });
  }, [overview?.projects, query, sortBy]);

  const highlights = useMemo(() => computePortfolioHighlights(overview), [overview]);

  const projectsById = useMemo(() => {
    const map = new Map<string, ProjectOverview>();
    for (const p of overview?.projects ?? []) {
      map.set(p.id, p);
    }
    return map;
  }, [overview?.projects]);

  if (!authState.checked) {
    return (
      <div className="flex min-h-screen items-center justify-center text-xs text-zinc-400">
        Loading...
      </div>
    );
  }

  if (authState.authRequired && !authState.authenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <div className="w-full max-w-sm rounded-xl border border-zinc-200 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-[#111113]">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-base font-semibold tracking-tight text-zinc-950 dark:text-white">
                SEO Board
              </h1>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                {authState.googleSsoEnabled
                  ? "Restricted to authorized Google accounts"
                  : "Sign in to continue"}
              </p>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              aria-label="Toggle theme"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>

          {loginError && (
            <div className="mt-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
              {loginError}
            </div>
          )}

          {authState.googleSsoEnabled && (
            <div className="mt-5">
              {authState.googleClientConfigured ? (
                <a
                  href="/auth/login/google"
                  className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-900 shadow-2xs transition hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white dark:hover:bg-zinc-800"
                >
                  <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                    />
                    <path
                      fill="#34A853"
                      d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                    />
                  </svg>
                  Continue with Google
                </a>
              ) : (
                <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3.5 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
                  <p className="font-medium text-zinc-900 dark:text-zinc-100">
                    Google OAuth secrets not configured
                  </p>
                  <p className="mt-1">
                    Set <code className="font-mono">GOOGLE_CLIENT_ID</code> and{" "}
                    <code className="font-mono">GOOGLE_CLIENT_SECRET</code> via Wrangler secrets.
                  </p>
                  <code className="mt-2 block break-all rounded border border-zinc-200 bg-white px-2 py-1.5 font-mono text-[11px] text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
                    {authState.redirectUri || `${window.location.origin}/auth/google/callback`}
                  </code>
                </div>
              )}
            </div>
          )}

          {authState.passwordRequired && (
            <form onSubmit={handleLogin} className="mt-4">
              {authState.googleSsoEnabled && (
                <div className="mb-3 flex items-center gap-2 text-[11px] text-zinc-400">
                  <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
                  <span>or</span>
                  <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
                </div>
              )}
              <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Password
              </label>
              <input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                autoFocus={!authState.googleSsoEnabled}
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-white dark:focus:border-zinc-400"
                placeholder="••••••••"
              />
              <button
                type="submit"
                className="mt-3 w-full rounded-lg bg-zinc-900 py-2 text-sm font-medium text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                Sign in
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const portfolio = overview?.portfolio;
  const totalPortfolioSplit = (portfolio?.gscClicks ?? 0) + (portfolio?.bingClicks ?? 0);
  const gscSharePct =
    totalPortfolioSplit > 0
      ? Math.round(((portfolio?.gscClicks ?? 0) / totalPortfolioSplit) * 100)
      : 0;
  const bingSharePct = totalPortfolioSplit > 0 ? 100 - gscSharePct : 0;

  return (
    <div className="min-h-screen">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 backdrop-blur-sm dark:border-zinc-800 dark:bg-[#09090B]/95">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-white">
              SEO Board
            </span>
            {overview?.hasDemoData && (
              <span className="rounded border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                DEMO
              </span>
            )}
            <span className="hidden text-xs text-zinc-400 sm:inline dark:text-zinc-500">
              {overview
                ? `${formatDateShort(overview.dateRange.startDate)} – ${formatDateShort(overview.dateRange.endDate)}`
                : ""}
              {settings?.latestSync?.finished_at &&
                ` · Synced ${formatRelativeTime(settings.latestSync.finished_at)}`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Compact connection status */}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="hidden items-center gap-2.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 md:flex dark:border-zinc-800 dark:bg-[#111113] dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
            >
              <span className="flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    settings?.google.connected ? "bg-blue-600" : "bg-zinc-300 dark:bg-zinc-700"
                  }`}
                />
                GSC
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    settings?.bing.configured ? "bg-teal-600" : "bg-zinc-300 dark:bg-zinc-700"
                  }`}
                />
                Bing
              </span>
            </button>

            {/* Period selector */}
            <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-50 p-0.5 text-xs dark:border-zinc-800 dark:bg-zinc-900">
              {([7, 28, 90] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`rounded px-2 py-1 font-medium transition ${
                    days === d
                      ? "bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-white"
                      : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                  }`}
                >
                  {d}d
                </button>
              ))}
            </div>

            {/* Source filter */}
            <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-50 p-0.5 text-xs dark:border-zinc-800 dark:bg-zinc-900">
              {(
                [
                  ["all", "All"],
                  ["gsc", "Google"],
                  ["bing", "Bing"],
                ] as const
              ).map(([s, label]) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSource(s)}
                  className={`rounded px-2 py-1 font-medium transition ${
                    source === s
                      ? "bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-white"
                      : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleQuickSync}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Sync</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:border-zinc-300 hover:text-zinc-950 dark:border-zinc-800 dark:bg-[#111113] dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:text-white"
              title="Settings"
            >
              <Settings className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Settings</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-md border border-zinc-200 bg-white p-1.5 text-zinc-500 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800 dark:bg-[#111113] dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-white"
              title={isDark ? "Switch to light mode" : "Switch to dark mode"}
              aria-label="Toggle theme"
            >
              {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            {authState.authRequired && (
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-md border border-zinc-200 bg-white p-1.5 text-zinc-500 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800 dark:bg-[#111113] dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-white"
                title={authState.userEmail ? `Sign out (${authState.userEmail})` : "Sign out"}
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {loading && !overview ? (
          <div className="space-y-5">
            <div className="h-72 animate-pulse rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#111113]" />
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="h-44 animate-pulse rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#111113]"
                />
              ))}
            </div>
          </div>
        ) : overview && overview.projects.length === 0 ? (
          /* Empty Onboarding State */
          <div className="mx-auto mt-12 max-w-lg rounded-xl border border-zinc-200 bg-white p-8 text-center dark:border-zinc-800 dark:bg-[#111113]">
            <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
              Connect Google Search Console &amp; Bing
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Verified properties are discovered automatically and merged by domain into one
              portfolio view with daily cron sync.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="rounded-md bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                Open Settings
              </button>
              <button
                type="button"
                onClick={handleLoadDemo}
                disabled={syncing}
                className="rounded-md border border-zinc-300 bg-white px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Load 8 Demo Projects
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Unified KPI + Chart Panel (Plausible / Vercel style) */}
            {portfolio && (
              <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)] dark:border-zinc-800 dark:bg-[#111113]">
                <div className="grid grid-cols-2 divide-y divide-zinc-200 border-b border-zinc-200 sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-zinc-800 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setChartMetric("clicks")}
                    className={`relative p-4 text-left transition hover:bg-zinc-50/80 dark:hover:bg-zinc-900/50 ${
                      chartMetric === "clicks" ? "bg-zinc-50/70 dark:bg-zinc-900/40" : ""
                    }`}
                  >
                    {chartMetric === "clicks" && (
                      <span className="absolute inset-x-0 top-0 h-0.5 bg-zinc-900 dark:bg-white" />
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                        Total Clicks
                      </span>
                      <DeltaBadge value={portfolio.clicksDeltaPct} />
                    </div>
                    <div className="mt-1.5 text-2xl font-semibold tracking-tight text-zinc-950 tabular-nums dark:text-white">
                      {formatCompact(portfolio.clicks)}
                    </div>
                    <div className="mt-1 text-[11px] text-zinc-400 tabular-nums dark:text-zinc-500">
                      {source === "all"
                        ? `Google ${gscSharePct}% · Bing ${bingSharePct}%`
                        : `Prev: ${formatCompact(portfolio.prevClicks)}`}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setChartMetric("impressions")}
                    className={`relative p-4 text-left transition hover:bg-zinc-50/80 dark:hover:bg-zinc-900/50 ${
                      chartMetric === "impressions" ? "bg-zinc-50/70 dark:bg-zinc-900/40" : ""
                    }`}
                  >
                    {chartMetric === "impressions" && (
                      <span className="absolute inset-x-0 top-0 h-0.5 bg-zinc-900 dark:bg-white" />
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                        Total Impressions
                      </span>
                      <DeltaBadge value={portfolio.impressionsDeltaPct} />
                    </div>
                    <div className="mt-1.5 text-2xl font-semibold tracking-tight text-zinc-950 tabular-nums dark:text-white">
                      {formatCompact(portfolio.impressions)}
                    </div>
                    <div className="mt-1 text-[11px] text-zinc-400 tabular-nums dark:text-zinc-500">
                      Prev: {formatCompact(portfolio.prevImpressions)}
                    </div>
                  </button>

                  <div className="p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                        Average CTR
                      </span>
                      <DeltaBadge value={portfolio.ctrDeltaPp} suffix=" pp" precision={2} />
                    </div>
                    <div className="mt-1.5 text-2xl font-semibold tracking-tight text-zinc-950 tabular-nums dark:text-white">
                      {formatCtr(portfolio.ctr)}
                    </div>
                    <div className="mt-1 text-[11px] text-zinc-400 tabular-nums dark:text-zinc-500">
                      Prev: {formatCtr(portfolio.prevCtr)}
                    </div>
                  </div>

                  <div className="p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                        Avg Position (GSC)
                      </span>
                      <DeltaBadge value={portfolio.positionDelta} suffix="" invertGood />
                    </div>
                    <div className="mt-1.5 text-2xl font-semibold tracking-tight text-zinc-950 tabular-nums dark:text-white">
                      {formatPosition(portfolio.position)}
                    </div>
                    <div className="mt-1 text-[11px] text-zinc-400 tabular-nums dark:text-zinc-500">
                      {overview?.projects.length ?? 0} active sites
                    </div>
                  </div>
                </div>

                {/* Chart area */}
                <div className="p-4 sm:p-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <ChartLegend
                      series={portfolio.dailySeries}
                      source={source}
                      metric={chartMetric}
                      visibility={chartVisibility}
                      onToggle={(key) =>
                        handleToggleChartSeries(
                          key,
                          source === "all" &&
                            hasBothSourcesInSeries(portfolio.dailySeries, chartMetric)
                        )
                      }
                      highlightedSeries={highlightedChartSeries}
                      onHighlightSeries={setHighlightedChartSeries}
                      totals={{
                        total:
                          chartMetric === "clicks"
                            ? portfolio.clicks
                            : portfolio.impressions,
                        gsc:
                          chartMetric === "clicks"
                            ? portfolio.gscClicks
                            : portfolio.gscImpressions,
                        bing:
                          chartMetric === "clicks"
                            ? portfolio.bingClicks
                            : portfolio.bingImpressions,
                      }}
                    />
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400 dark:text-zinc-500">
                      {overview?.freshness &&
                        (overview.freshness.gscLatestDate || overview.freshness.bingLatestDate) && (
                          <span className="tabular-nums">
                            Latest data:
                            {overview.freshness.gscLatestDate &&
                              ` GSC ${formatDateShort(overview.freshness.gscLatestDate)}`}
                            {overview.freshness.gscLatestDate &&
                              overview.freshness.bingLatestDate &&
                              " ·"}
                            {overview.freshness.bingLatestDate &&
                              ` Bing ${formatDateShort(overview.freshness.bingLatestDate)}`}
                          </span>
                        )}
                      {portfolio.dailySeries.some(
                        (pt) =>
                          ((source === "all" || source === "gsc") && pt.gscPending) ||
                          ((source === "all" || source === "bing") && pt.bingPending)
                      ) && (
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className="h-2.5 w-3.5 rounded-[2px] border border-zinc-300 dark:border-zinc-700"
                            style={{
                              backgroundImage:
                                "repeating-linear-gradient(45deg, transparent, transparent 2px, rgba(161,161,170,0.45) 2px, rgba(161,161,170,0.45) 3px)",
                            }}
                          />
                          Pending
                        </span>
                      )}
                    </div>
                  </div>

                  <PortfolioChart
                    series={portfolio.dailySeries}
                    source={source}
                    metric={chartMetric}
                    height={230}
                    visibility={chartVisibility}
                    highlightedSeries={highlightedChartSeries}
                  />
                </div>
              </section>
            )}

            {/* Portfolio Highlights */}
            <HighlightsStrip
              highlights={highlights}
              projectsById={projectsById}
              onSelectProject={(p) => setSelectedProjectId(p.id)}
            />

            {/* Projects toolbar */}
            <section className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-baseline gap-2">
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">Projects</h2>
                <span className="text-xs text-zinc-400 tabular-nums dark:text-zinc-500">
                  {filteredProjects.length}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter domain..."
                    aria-label="Filter projects by name or domain"
                    className="w-44 rounded-md border border-zinc-200 bg-white py-1.5 pl-8 pr-3 text-xs text-zinc-900 placeholder-zinc-400 focus:border-zinc-400 focus:outline-none sm:w-52 dark:border-zinc-800 dark:bg-[#111113] dark:text-white dark:placeholder-zinc-500 dark:focus:border-zinc-600"
                  />
                </div>

                <div className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-[#111113] dark:text-zinc-300">
                  <ArrowUpDown className="h-3.5 w-3.5 text-zinc-400" />
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortKey)}
                    aria-label="Sort projects"
                    className="bg-transparent text-xs focus:outline-none"
                  >
                    <option value="clicks" className="bg-white dark:bg-zinc-900">
                      Clicks ↓
                    </option>
                    <option value="impressions" className="bg-white dark:bg-zinc-900">
                      Impressions ↓
                    </option>
                    <option value="growth" className="bg-white dark:bg-zinc-900">
                      Growth % ↓
                    </option>
                    <option value="position" className="bg-white dark:bg-zinc-900">
                      Position ↑
                    </option>
                    <option value="name" className="bg-white dark:bg-zinc-900">
                      Name A–Z
                    </option>
                  </select>
                </div>

                <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
                  <button
                    type="button"
                    onClick={() => setViewMode("grid")}
                    aria-label="Grid view"
                    aria-pressed={viewMode === "grid"}
                    className={`rounded p-1.5 ${
                      viewMode === "grid"
                        ? "bg-white text-zinc-900 shadow-2xs dark:bg-zinc-800 dark:text-white"
                        : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                    }`}
                    title="Grid view"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("table")}
                    aria-label="Table view"
                    aria-pressed={viewMode === "table"}
                    className={`rounded p-1.5 ${
                      viewMode === "table"
                        ? "bg-white text-zinc-900 shadow-2xs dark:bg-zinc-800 dark:text-white"
                        : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                    }`}
                    title="Table view"
                  >
                    <Table2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </section>

            {/* Projects Cards or Table */}
            {filteredProjects.length === 0 ? (
              <section className="mt-3.5 flex flex-col items-center justify-center rounded-lg border border-dashed border-zinc-200 bg-white px-4 py-10 text-center dark:border-zinc-800 dark:bg-[#111113]">
                <p className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
                  No projects match &ldquo;{query.trim()}&rdquo;
                </p>
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="mt-2.5 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Clear filter
                </button>
              </section>
            ) : viewMode === "grid" ? (
              <section className="mt-3.5 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filteredProjects.map((project) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    source={source}
                    onSelect={(p) => setSelectedProjectId(p.id)}
                  />
                ))}
              </section>
            ) : (
              <section className="mt-3.5 overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#111113]">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-400">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Project</th>
                      <th className="px-4 py-2.5 font-medium">Sources</th>
                      <th className="px-4 py-2.5 text-right font-medium">Clicks</th>
                      <th className="px-4 py-2.5 text-right font-medium">Delta</th>
                      <th className="px-4 py-2.5 text-right font-medium">Impressions</th>
                      <th className="px-4 py-2.5 text-right font-medium">CTR</th>
                      <th className="px-4 py-2.5 text-right font-medium">Position</th>
                      <th className="w-36 px-4 py-2.5 font-medium">Trend</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                    {filteredProjects.map((p) => {
                      const trend =
                        p.clicksDeltaPct === null || Math.abs(p.clicksDeltaPct) < 1
                          ? "neutral"
                          : p.clicksDeltaPct > 0
                            ? "up"
                            : "down";
                      return (
                        <tr
                          key={p.id}
                          tabIndex={0}
                          onClick={() => setSelectedProjectId(p.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setSelectedProjectId(p.id);
                            }
                          }}
                          className="cursor-pointer transition hover:bg-zinc-50 focus:bg-zinc-50 focus:outline-none dark:hover:bg-zinc-900/60 dark:focus:bg-zinc-900/60"
                        >
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-2.5">
                              <SiteFavicon
                                domain={p.domain}
                                name={p.displayName}
                                isDemo={p.isDemo}
                              />
                              <div>
                                <div className="font-medium text-zinc-950 dark:text-white">
                                  {p.displayName}
                                </div>
                                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                                  {p.domain}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex gap-1">
                              {p.gscSiteUrl && (
                                <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                                  G
                                </span>
                              )}
                              {p.bingSiteUrl && (
                                <span className="rounded bg-teal-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
                                  B
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold text-zinc-950 tabular-nums dark:text-white">
                            {formatNumber(p.clicks)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <DeltaBadge value={p.clicksDeltaPct} />
                          </td>
                          <td className="px-4 py-2.5 text-right text-zinc-600 tabular-nums dark:text-zinc-300">
                            {formatCompact(p.impressions)}
                          </td>
                          <td className="px-4 py-2.5 text-right text-zinc-600 tabular-nums dark:text-zinc-300">
                            {formatCtr(p.ctr)}
                          </td>
                          <td className="px-4 py-2.5 text-right text-zinc-600 tabular-nums dark:text-zinc-300">
                            {formatPosition(p.position)}
                          </td>
                          <td className="px-4 py-2">
                            <Sparkline data={p.sparkline} source={source} trend={trend} height={26} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </section>
            )}
          </>
        )}
      </main>

      {/* Modals & Drawers */}
      <ProjectDrawer
        project={selectedProject}
        source={source}
        onClose={() => setSelectedProjectId(null)}
        chartVisibility={chartVisibility}
        onToggleChartSeries={handleToggleChartSeries}
      />
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onChanged={reloadAllData}
        onToast={showToast}
      />

      {/* Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-sm rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-900 shadow-lg dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
        >
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                toast.tone === "error" ? "bg-rose-500" : "bg-emerald-500"
              }`}
            />
            <span>{toast.message}</span>
          </div>
        </div>
      )}
    </div>
  );
}
