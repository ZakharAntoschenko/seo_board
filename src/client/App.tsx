import {
  Activity,
  ArrowUpDown,
  BarChart3,
  LayoutGrid,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Table2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PortfolioChart } from "./components/PortfolioChart";
import { DeltaBadge, ProjectCard } from "./components/ProjectCard";
import { ProjectDrawer } from "./components/ProjectDrawer";
import { SettingsModal } from "./components/SettingsModal";
import { Sparkline } from "./components/Sparkline";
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
} from "./types";

type SortKey = "clicks" | "impressions" | "growth" | "position" | "name";

export function App() {
  const [authState, setAuthState] = useState<{
    checked: boolean;
    authRequired: boolean;
    googleSsoEnabled: boolean;
    googleClientConfigured: boolean;
    passwordRequired: boolean;
    authenticated: boolean;
    userEmail: string | null;
    redirectUri: string;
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
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");
  const [sortBy, setSortBy] = useState<SortKey>("clicks");
  const [query, setQuery] = useState("");

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [backgroundSyncPolls, setBackgroundSyncPolls] = useState(0);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selectedProject, setSelectedProject] = useState<ProjectOverview | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: "success" | "error" } | null>(null);

  const showToast = useCallback((message: string, tone: "success" | "error" = "success") => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  // Check OAuth / SSO callback query params on initial load
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("google_connected") === "1") {
      showToast("Google Search Console connected! Syncing your sites...");
      setBackgroundSyncPolls(8);
      window.history.replaceState({}, "", "/");
    } else if (params.get("oauth_warning") === "missing_gsc_scope") {
      showToast(
        "Signed in! To sync GSC data, open Settings → Sign in with Google and check the Search Console permission box.",
        "error"
      );
      window.history.replaceState({}, "", "/");
    } else if (params.get("oauth_error")) {
      const code = params.get("oauth_error");
      if (code === "missing_gsc_scope") {
        showToast(
          "Search Console permission was not checked on the Google consent screen. Please reconnect and tick the Search Console box.",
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
      } else {
        setLoginError(`Sign-in error: ${code}`);
      }
      window.history.replaceState({}, "", "/");
    }
  }, [showToast]);

  const checkAuth = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/status");
      const data = (await res.json()) as {
        authRequired: boolean;
        googleSsoEnabled: boolean;
        googleClientConfigured: boolean;
        passwordRequired: boolean;
        authenticated: boolean;
        userEmail: string | null;
        redirectUri: string;
      };
      setAuthState({ checked: true, ...data });
    } catch {
      setAuthState((prev) => ({ ...prev, checked: true, authenticated: true }));
    }
  }, []);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  const loadData = useCallback(async () => {
    if (!authState.authenticated) return;
    setLoading(true);
    try {
      const [overviewRes, settingsRes] = await Promise.all([
        fetch(`/api/overview?days=${days}&source=${source}`),
        fetch("/api/settings"),
      ]);
      if (overviewRes.status === 401 || settingsRes.status === 401) {
        setAuthState((prev) => ({ ...prev, checked: true, authRequired: true, authenticated: false }));
        return;
      }
      const [overviewData, settingsData] = (await Promise.all([
        overviewRes.json(),
        settingsRes.json(),
      ])) as [OverviewResponse, SettingsResponse];
      setOverview(overviewData);
      setSettings(settingsData);
    } catch {
      showToast("Failed to load dashboard data", "error");
    } finally {
      setLoading(false);
    }
  }, [authState.authenticated, days, source, showToast]);

  useEffect(() => {
    if (authState.checked && authState.authenticated) {
      void loadData();
    }
  }, [authState.checked, authState.authenticated, loadData]);

  // Auto-refresh while a post-OAuth background sync is running
  useEffect(() => {
    if (!authState.authenticated) return;
    const isRunning = settings?.latestSync?.status === "running";
    const hasProjects = (overview?.projects.length ?? 0) > 0;
    if (!isRunning && (hasProjects || backgroundSyncPolls <= 0)) {
      if (backgroundSyncPolls > 0) setBackgroundSyncPolls(0);
      return;
    }

    const timer = setTimeout(() => {
      setBackgroundSyncPolls((n) => (n > 0 ? n - 1 : 0));
      void loadData();
    }, 2500);

    return () => clearTimeout(timer);
  }, [
    authState.authenticated,
    settings?.latestSync?.status,
    overview?.projects.length,
    backgroundSyncPolls,
    loadData,
  ]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: passwordInput }),
    });
    if (!res.ok) {
      setLoginError("Invalid password");
      return;
    }
    setPasswordInput("");
    setAuthState((prev) => ({ ...prev, checked: true, authenticated: true }));
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthState((prev) => ({
      ...prev,
      checked: true,
      authenticated: false,
      userEmail: null,
    }));
  };

  const handleQuickSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days: 95 }),
      });
      const data = (await res.json()) as {
        status?: string;
        gscSitesSynced?: number;
        bingSitesSynced?: number;
        errors?: string[];
      };
      await loadData();
      if (data.status === "error") {
        showToast(data.errors?.[0] || "Failed to sync data", "error");
      } else {
        showToast(
          `Synced: Google (${data.gscSitesSynced ?? 0}), Bing (${data.bingSitesSynced ?? 0})`
        );
      }
    } catch {
      showToast("Sync error", "error");
    } finally {
      setSyncing(false);
    }
  };

  const handleLoadDemo = async () => {
    setSyncing(true);
    try {
      await fetch("/api/demo/seed", { method: "POST" });
      await loadData();
      showToast("Loaded 8 demo projects (GSC + Bing)");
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

  if (!authState.checked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-400">
        Loading...
      </div>
    );
  }

  if (authState.authRequired && !authState.authenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/75 p-7 shadow-2xl">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-white">SEO Board</h1>
              <p className="text-xs text-slate-400">
                {authState.googleSsoEnabled
                  ? "Restricted to authorized Google accounts"
                  : "Sign in to protected dashboard"}
              </p>
            </div>
          </div>

          {loginError && (
            <div className="mt-5 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
              {loginError}
            </div>
          )}

          {authState.googleSsoEnabled && (
            <div className="mt-6">
              {authState.googleClientConfigured ? (
                <a
                  href="/auth/login/google"
                  className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 shadow-sm transition hover:bg-slate-100"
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
                <div className="rounded-xl border border-amber-500/25 bg-amber-950/20 p-4 text-xs text-amber-100">
                  <p className="font-semibold text-amber-200">
                    Complete Google OAuth setup to sign in
                  </p>
                  <p className="mt-1.5 text-slate-300">
                    Set <code className="text-sky-300">GOOGLE_CLIENT_ID</code> and{" "}
                    <code className="text-sky-300">GOOGLE_CLIENT_SECRET</code> via Wrangler
                    secrets, and add this Redirect URI in Google Cloud Console:
                  </p>
                  <code className="mt-2 block break-all rounded-lg bg-slate-950/80 px-2.5 py-2 text-[11px] text-sky-300">
                    {authState.redirectUri || `${window.location.origin}/auth/google/callback`}
                  </code>
                </div>
              )}
            </div>
          )}

          {authState.passwordRequired && (
            <form onSubmit={handleLogin} className="mt-5">
              {authState.googleSsoEnabled && (
                <div className="mb-4 flex items-center gap-3 text-[11px] text-slate-500">
                  <div className="h-px flex-1 bg-slate-800" />
                  <span>or password</span>
                  <div className="h-px flex-1 bg-slate-800" />
                </div>
              )}
              <label className="mb-1.5 block text-xs font-medium text-slate-300">Password</label>
              <input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                autoFocus={!authState.googleSsoEnabled}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-sky-500 focus:outline-none"
                placeholder="••••••••"
              />
              <button
                type="submit"
                className="mt-4 w-full rounded-xl bg-sky-500 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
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
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500/25 to-teal-500/20 text-sky-300 ring-1 ring-sky-500/30">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-white">SEO Board</h1>
                {overview?.hasDemoData && (
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                    DEMO
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                {overview
                  ? `${formatDateShort(overview.dateRange.startDate)} – ${formatDateShort(overview.dateRange.endDate)}`
                  : "GSC + Bing Portfolio"}
                {settings?.latestSync?.finished_at && (
                  <span className="hidden sm:inline">
                    {" "}
                    · Synced {formatRelativeTime(settings.latestSync.finished_at)}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Connection Status Pills */}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="hidden items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-1.5 text-xs text-slate-300 hover:border-slate-700 md:flex"
            >
              <span className="flex items-center gap-1.5">
                <span
                  className={`h-2 w-2 rounded-full ${
                    settings?.google.connected ? "bg-emerald-400" : "bg-slate-600"
                  }`}
                />
                GSC
              </span>
              <span className="text-slate-700">|</span>
              <span className="flex items-center gap-1.5">
                <span
                  className={`h-2 w-2 rounded-full ${
                    settings?.bing.configured ? "bg-teal-400" : "bg-slate-600"
                  }`}
                />
                Bing
              </span>
            </button>

            {/* Period selector */}
            <div className="inline-flex rounded-xl bg-slate-900 p-0.5 text-xs ring-1 ring-slate-800">
              {([7, 28, 90] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`rounded-lg px-2.5 py-1.5 font-medium transition ${
                    days === d ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {d}d
                </button>
              ))}
            </div>

            {/* Source filter */}
            <div className="inline-flex rounded-xl bg-slate-900 p-0.5 text-xs ring-1 ring-slate-800">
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
                  className={`rounded-lg px-2.5 py-1.5 font-medium transition ${
                    source === s ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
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
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Sync</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-700 hover:bg-slate-800"
              title="API keys and project settings"
            >
              <Settings className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Settings</span>
            </button>

            {authState.authRequired && (
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-xl border border-slate-800 bg-slate-900 p-2 text-slate-400 hover:text-white"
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
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className="h-52 animate-pulse rounded-2xl border border-slate-800/80 bg-slate-900/50"
              />
            ))}
          </div>
        ) : overview && overview.projects.length === 0 ? (
          /* Empty Onboarding State */
          <div className="mx-auto mt-10 max-w-2xl rounded-3xl border border-slate-800 bg-slate-900/50 p-8 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30">
              <BarChart3 className="h-7 w-7" />
            </div>
            <h2 className="mt-5 text-xl font-bold text-white">
              Connect Google Search Console &amp; Bing Webmaster Tools
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">
              All of your verified sites are automatically discovered and merged by domain into one
              clean portfolio view — clicks, impressions, CTR, positions, and daily cron sync.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
              >
                <Settings className="h-4 w-4" />
                Connect GSC &amp; Bing
              </button>
              <button
                type="button"
                onClick={handleLoadDemo}
                disabled={syncing}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-5 py-2.5 text-sm font-medium text-slate-200 hover:border-amber-500/40 hover:text-amber-200"
              >
                <Sparkles className="h-4 w-4 text-amber-400" />
                Try Demo (8 Projects)
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Portfolio KPI Strip */}
            {portfolio && (
              <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-400">Total Clicks</span>
                    <DeltaBadge value={portfolio.clicksDeltaPct} />
                  </div>
                  <div className="mt-2 text-3xl font-bold tracking-tight text-white tabular-nums">
                    {formatCompact(portfolio.clicks)}
                  </div>
                  <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-400 tabular-nums">
                    <span className="text-sky-300">G: {gscSharePct}%</span>
                    <div className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                      <div className="bg-sky-400" style={{ width: `${gscSharePct}%` }} />
                      <div className="bg-teal-400" style={{ width: `${bingSharePct}%` }} />
                    </div>
                    <span className="text-teal-300">B: {bingSharePct}%</span>
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-400">Total Impressions</span>
                    <DeltaBadge value={portfolio.impressionsDeltaPct} />
                  </div>
                  <div className="mt-2 text-3xl font-bold tracking-tight text-white tabular-nums">
                    {formatCompact(portfolio.impressions)}
                  </div>
                  <div className="mt-3 text-[11px] text-slate-400 tabular-nums">
                    Previous period: {formatCompact(portfolio.prevImpressions)}
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-400">Average CTR</span>
                    <DeltaBadge value={portfolio.ctrDeltaPp} suffix=" pp" />
                  </div>
                  <div className="mt-2 text-3xl font-bold tracking-tight text-white tabular-nums">
                    {formatCtr(portfolio.ctr)}
                  </div>
                  <div className="mt-3 text-[11px] text-slate-400 tabular-nums">
                    Previous period: {formatCtr(portfolio.prevCtr)}
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-400">
                      Avg Position (GSC)
                    </span>
                    <DeltaBadge value={portfolio.positionDelta} suffix="" invertGood />
                  </div>
                  <div className="mt-2 text-3xl font-bold tracking-tight text-white tabular-nums">
                    {formatPosition(portfolio.position)}
                  </div>
                  <div className="mt-3 text-[11px] text-slate-400">
                    Active projects: {overview?.projects.length ?? 0}
                  </div>
                </div>
              </section>
            )}

            {/* Combined Portfolio Trend Chart */}
            {portfolio && (
              <section className="mt-5 rounded-2xl border border-slate-800/90 bg-slate-900/50 p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-white">Portfolio Trend</h2>
                    <div className="mt-1 flex items-center gap-4 text-xs text-slate-400">
                      {(source === "all" || source === "gsc") && (
                        <span className="flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-full bg-sky-400" />
                          Google ({formatCompact(portfolio.gscClicks)} clicks)
                        </span>
                      )}
                      {(source === "all" || source === "bing") && (
                        <span className="flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-full bg-teal-400" />
                          Bing ({formatCompact(portfolio.bingClicks)} clicks)
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="inline-flex rounded-xl bg-slate-950 p-0.5 text-xs ring-1 ring-slate-800">
                    <button
                      type="button"
                      onClick={() => setChartMetric("clicks")}
                      className={`rounded-lg px-3 py-1.5 font-medium transition ${
                        chartMetric === "clicks"
                          ? "bg-slate-800 text-white"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      Clicks
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartMetric("impressions")}
                      className={`rounded-lg px-3 py-1.5 font-medium transition ${
                        chartMetric === "impressions"
                          ? "bg-slate-800 text-white"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      Impressions
                    </button>
                  </div>
                </div>
                <PortfolioChart
                  series={portfolio.dailySeries}
                  source={source}
                  metric={chartMetric}
                  height={200}
                />
              </section>
            )}

            {/* Projects toolbar */}
            <section className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-white">Projects</h2>
                <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs text-slate-400 tabular-nums">
                  {filteredProjects.length}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter domain..."
                    className="w-44 rounded-xl border border-slate-800 bg-slate-900 py-1.5 pl-8 pr-3 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none sm:w-52"
                  />
                </div>

                <div className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300">
                  <ArrowUpDown className="h-3.5 w-3.5 text-slate-500" />
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortKey)}
                    className="bg-transparent text-xs text-slate-200 focus:outline-none"
                  >
                    <option value="clicks" className="bg-slate-900">
                      Clicks ↓
                    </option>
                    <option value="impressions" className="bg-slate-900">
                      Impressions ↓
                    </option>
                    <option value="growth" className="bg-slate-900">
                      Growth % ↓
                    </option>
                    <option value="position" className="bg-slate-900">
                      Position ↑
                    </option>
                    <option value="name" className="bg-slate-900">
                      Name A–Z
                    </option>
                  </select>
                </div>

                <div className="inline-flex rounded-xl bg-slate-900 p-0.5 ring-1 ring-slate-800">
                  <button
                    type="button"
                    onClick={() => setViewMode("grid")}
                    className={`rounded-lg p-1.5 ${
                      viewMode === "grid"
                        ? "bg-slate-800 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                    title="Grid view"
                  >
                    <LayoutGrid className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("table")}
                    className={`rounded-lg p-1.5 ${
                      viewMode === "table"
                        ? "bg-slate-800 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                    title="Table view"
                  >
                    <Table2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </section>

            {/* Projects Cards or Table */}
            {viewMode === "grid" ? (
              <section className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filteredProjects.map((project) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    onSelect={setSelectedProject}
                  />
                ))}
              </section>
            ) : (
              <section className="mt-4 overflow-x-auto rounded-2xl border border-slate-800/90 bg-slate-900/50">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead className="border-b border-slate-800 bg-slate-900/90 text-slate-400">
                    <tr>
                      <th className="px-4 py-3 font-medium">Project</th>
                      <th className="px-4 py-3 font-medium">Sources</th>
                      <th className="px-4 py-3 text-right font-medium">Clicks</th>
                      <th className="px-4 py-3 text-right font-medium">Delta</th>
                      <th className="px-4 py-3 text-right font-medium">Impressions</th>
                      <th className="px-4 py-3 text-right font-medium">CTR</th>
                      <th className="px-4 py-3 text-right font-medium">Position</th>
                      <th className="w-36 px-4 py-3 font-medium">Trend</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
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
                          onClick={() => setSelectedProject(p)}
                          className="cursor-pointer transition hover:bg-slate-800/50"
                        >
                          <td className="px-4 py-3">
                            <div className="font-semibold text-white">{p.displayName}</div>
                            <div className="text-[11px] text-slate-400">{p.domain}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex gap-1">
                              {p.gscSiteUrl && (
                                <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                                  G
                                </span>
                              )}
                              {p.bingSiteUrl && (
                                <span className="rounded bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-teal-300">
                                  B
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-white tabular-nums">
                            {formatNumber(p.clicks)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <DeltaBadge value={p.clicksDeltaPct} />
                          </td>
                          <td className="px-4 py-3 text-right text-slate-300 tabular-nums">
                            {formatCompact(p.impressions)}
                          </td>
                          <td className="px-4 py-3 text-right text-slate-300 tabular-nums">
                            {formatCtr(p.ctr)}
                          </td>
                          <td className="px-4 py-3 text-right text-slate-300 tabular-nums">
                            {formatPosition(p.position)}
                          </td>
                          <td className="px-4 py-2">
                            <Sparkline data={p.sparkline} trend={trend} height={28} />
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
      <ProjectDrawer project={selectedProject} onClose={() => setSelectedProject(null)} />
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onChanged={loadData}
        onToast={showToast}
      />

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-3 text-xs font-medium text-slate-100 shadow-2xl backdrop-blur-md">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                toast.tone === "error" ? "bg-rose-400" : "bg-emerald-400"
              }`}
            />
            <span>{toast.message}</span>
          </div>
        </div>
      )}
    </div>
  );
}
