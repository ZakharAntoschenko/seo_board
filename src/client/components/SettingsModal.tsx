import {
  Check,
  CheckCircle2,
  Copy,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { formatRelativeTime } from "../lib/format";
import type { ManagedProject, SettingsResponse } from "../types";

interface SettingsModalProps {
  open: boolean;
  settings: SettingsResponse | null;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onToast: (message: string, tone?: "success" | "error") => void;
}

type Tab = "integrations" | "projects" | "sync";

export function SettingsModal({
  open,
  settings,
  onClose,
  onChanged,
  onToast,
}: SettingsModalProps) {
  const [tab, setTab] = useState<Tab>("integrations");
  const [copied, setCopied] = useState(false);

  // Google client credentials form
  const [googleClientId, setGoogleClientId] = useState("");
  const [googleClientSecret, setGoogleClientSecret] = useState("");
  const [savingGoogle, setSavingGoogle] = useState(false);

  // Bing API key form
  const [bingKey, setBingKey] = useState("");
  const [savingBing, setSavingBing] = useState(false);

  // Projects list
  const [projects, setProjects] = useState<ManagedProject[]>([]);
  const [editingNames, setEditingNames] = useState<Record<string, string>>({});

  // Sync / Demo states
  const [busyAction, setBusyAction] = useState<string | null>(null);

  useEffect(() => {
    if (open && settings?.google.clientId) {
      setGoogleClientId(settings.google.clientId);
    }
  }, [open, settings?.google.clientId]);

  useEffect(() => {
    if (!open || tab !== "projects") return;
    fetch("/api/projects")
      .then((r) => r.json() as Promise<{ projects: ManagedProject[] }>)
      .then((data) => {
        setProjects(data.projects ?? []);
        const names: Record<string, string> = {};
        for (const p of data.projects ?? []) {
          names[p.id] = p.display_name;
        }
        setEditingNames(names);
      })
      .catch(() => {
        onToast("Failed to load projects list", "error");
      });
  }, [open, tab, onToast]);

  if (!open) return null;

  const copyRedirectUri = async () => {
    if (!settings?.redirectUri) return;
    await navigator.clipboard.writeText(settings.redirectUri);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSaveGoogleClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGoogle(true);
    try {
      const res = await fetch("/api/settings/google-client", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: googleClientId.trim(),
          clientSecret: googleClientSecret.trim(),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || "Failed to save credentials");
      setGoogleClientSecret("");
      await onChanged();
      onToast("Google OAuth client saved. Click \"Sign in with Google\" to connect.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error saving credentials", "error");
    } finally {
      setSavingGoogle(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    setBusyAction("disconnect-google");
    try {
      await fetch("/api/settings/google/disconnect", { method: "POST" });
      await onChanged();
      onToast("Google Search Console disconnected");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveBing = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBing(true);
    try {
      const res = await fetch("/api/settings/bing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: bingKey.trim() }),
      });
      const data = (await res.json()) as { ok?: boolean; sitesFound?: number; error?: string };
      if (!res.ok) throw new Error(data.error || "Invalid Bing API key");
      setBingKey("");
      await onChanged();
      onToast(`Bing connected! Sites discovered: ${data.sitesFound ?? 0}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error verifying Bing key", "error");
    } finally {
      setSavingBing(false);
    }
  };

  const handleDeleteBing = async () => {
    setBusyAction("delete-bing");
    try {
      await fetch("/api/settings/bing", { method: "DELETE" });
      await onChanged();
      onToast("Bing API key removed");
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleProject = async (project: ManagedProject) => {
    const nextActive = project.is_active === 1 ? false : true;
    await fetch(`/api/projects/${project.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: nextActive }),
    });
    setProjects((prev) =>
      prev.map((p) => (p.id === project.id ? { ...p, is_active: nextActive ? 1 : 0 } : p))
    );
    await onChanged();
  };

  const handleSaveProjectName = async (project: ManagedProject) => {
    const nextName = (editingNames[project.id] ?? "").trim();
    if (!nextName || nextName === project.display_name) return;
    await fetch(`/api/projects/${project.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: nextName }),
    });
    setProjects((prev) =>
      prev.map((p) => (p.id === project.id ? { ...p, display_name: nextName } : p))
    );
    await onChanged();
    onToast("Project name updated");
  };

  const handleSync = async (days: number) => {
    setBusyAction(`sync-${days}`);
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days }),
      });
      const data = (await res.json()) as {
        status?: string;
        gscSitesSynced?: number;
        bingSitesSynced?: number;
        rowsUpserted?: number;
        errors?: string[];
      };
      await onChanged();
      if (data.status === "error") {
        onToast(data.errors?.[0] || "Sync failed", "error");
      } else {
        onToast(
          `Synced: GSC (${data.gscSitesSynced ?? 0}), Bing (${data.bingSitesSynced ?? 0}), rows: ${data.rowsUpserted ?? 0}`
        );
      }
    } catch {
      onToast("Network error during sync", "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSeedDemo = async () => {
    setBusyAction("demo-seed");
    try {
      await fetch("/api/demo/seed", { method: "POST" });
      await onChanged();
      onToast("Loaded 8 demo projects (180 days of GSC + Bing data)");
      onClose();
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearDemo = async () => {
    setBusyAction("demo-clear");
    try {
      await fetch("/api/demo", { method: "DELETE" });
      await onChanged();
      onToast("Demo data cleared");
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-5 w-5 text-sky-400" />
            <h2 className="text-base font-semibold text-white">SEO Board Settings</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close settings"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-b border-slate-800 px-6 pt-2">
          {(
            [
              ["integrations", "Integrations (GSC & Bing)"],
              ["projects", "Projects"],
              ["sync", "Sync & Demo"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`border-b-2 px-3 py-2.5 text-xs font-medium transition ${
                tab === id
                  ? "border-sky-400 text-sky-300"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {tab === "integrations" && (
            <>
              {/* Google Search Console OAuth Card */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Google Search Console (OAuth 2.0)
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Sign in once with your Google account to automatically discover all verified
                      properties.
                    </p>
                  </div>
                  {settings?.google.connected ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {settings.google.email || "Connected"}
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-800 px-2.5 py-1 text-xs text-slate-400">
                      Not connected
                    </span>
                  )}
                </div>

                {/* Redirect URI helper */}
                <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-400">
                      Authorized Redirect URI (add to Google Cloud Console):
                    </span>
                    <button
                      type="button"
                      onClick={copyRedirectUri}
                      className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                    >
                      {copied ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copied ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <code className="mt-1.5 block break-all text-xs text-sky-300">
                    {settings?.redirectUri ?? `${window.location.origin}/auth/google/callback`}
                  </code>
                </div>

                {/* Client ID & Secret form (skipped if set via Worker Secrets) */}
                {settings?.google.clientSource === "env" ? (
                  <div className="mt-3 flex items-center gap-2 rounded-lg bg-emerald-950/30 px-3 py-2 text-xs text-emerald-300 ring-1 ring-emerald-500/20">
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    OAuth Client ID and Secret are configured via Cloudflare Worker Secrets.
                  </div>
                ) : (
                  <form onSubmit={handleSaveGoogleClient} className="mt-4 space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-400">
                          Google OAuth Client ID
                        </label>
                        <input
                          type="text"
                          value={googleClientId}
                          onChange={(e) => setGoogleClientId(e.target.value)}
                          placeholder="123456-abc.apps.googleusercontent.com"
                          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-600 focus:border-sky-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-400">
                          Google OAuth Client Secret
                        </label>
                        <input
                          type="password"
                          value={googleClientSecret}
                          onChange={(e) => setGoogleClientSecret(e.target.value)}
                          placeholder={
                            settings?.google.clientConfigured
                              ? "•••••••• (already saved)"
                              : "GOCSPX-..."
                          }
                          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-600 focus:border-sky-500 focus:outline-none"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={savingGoogle || !googleClientId || !googleClientSecret}
                      className="rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-40"
                    >
                      {savingGoogle ? "Saving..." : "Save Client ID & Secret"}
                    </button>
                  </form>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-4">
                  <a
                    href={settings?.google.clientConfigured ? "/auth/google/start" : undefined}
                    onClick={(e) => {
                      if (!settings?.google.clientConfigured) {
                        e.preventDefault();
                        onToast("Save your Google OAuth Client ID and Secret first", "error");
                      }
                    }}
                    className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
                      settings?.google.clientConfigured
                        ? "bg-sky-500 text-slate-950 hover:bg-sky-400"
                        : "cursor-not-allowed bg-slate-800 text-slate-500"
                    }`}
                  >
                    {settings?.google.connected ? "Reconnect Google" : "Sign in with Google"}
                  </a>
                  {settings?.google.connected && (
                    <button
                      type="button"
                      onClick={handleDisconnectGoogle}
                      disabled={busyAction === "disconnect-google"}
                      className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:border-rose-500/50 hover:text-rose-300"
                    >
                      Disconnect
                    </button>
                  )}
                </div>
              </div>

              {/* Bing Webmaster Tools Card */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">Bing Webmaster Tools</h3>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Generate your key in Bing Webmaster → Settings → API Access → API Key.
                    </p>
                  </div>
                  {settings?.bing.configured ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-500/15 px-2.5 py-1 text-xs font-medium text-teal-300 ring-1 ring-teal-500/30">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {settings.bing.maskedKey}
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-800 px-2.5 py-1 text-xs text-slate-400">
                      Not connected
                    </span>
                  )}
                </div>

                <form onSubmit={handleSaveBing} className="mt-4 flex flex-col gap-2 sm:flex-row">
                  <input
                    type="password"
                    value={bingKey}
                    onChange={(e) => setBingKey(e.target.value)}
                    placeholder="Paste Bing Webmaster API Key..."
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-600 focus:border-teal-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={savingBing || !bingKey.trim()}
                    className="rounded-lg bg-teal-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-teal-400 disabled:opacity-40"
                  >
                    {savingBing ? "Verifying..." : "Verify & Save"}
                  </button>
                  {settings?.bing.configured && settings.bing.source === "db" && (
                    <button
                      type="button"
                      onClick={handleDeleteBing}
                      disabled={busyAction === "delete-bing"}
                      className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:border-rose-500/50 hover:text-rose-300"
                      title="Remove API key"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </form>
              </div>
            </>
          )}

          {tab === "projects" && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                Properties from GSC and Bing are automatically merged by normalized domain. Rename
                projects or hide ones you do not want on the dashboard.
              </p>
              {projects.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                  No projects yet. Connect GSC/Bing and run a sync, or load demo data to preview.
                </div>
              ) : (
                <div className="space-y-2">
                  {projects.map((p) => (
                    <div
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={editingNames[p.id] ?? p.display_name}
                            onChange={(e) =>
                              setEditingNames((prev) => ({ ...prev, [p.id]: e.target.value }))
                            }
                            onBlur={() => handleSaveProjectName(p)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.currentTarget.blur();
                              }
                            }}
                            className="w-44 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-sm font-medium text-white hover:border-slate-700 focus:border-sky-500 focus:bg-slate-950 focus:outline-none"
                          />
                          {p.is_demo === 1 && (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                              DEMO
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 pl-1.5 text-[11px] text-slate-400">
                          {p.domain} ·{" "}
                          <span className={p.gsc_site_url ? "text-sky-400" : "text-slate-600"}>
                            GSC {p.gsc_site_url ? "✓" : "—"}
                          </span>{" "}
                          ·{" "}
                          <span className={p.bing_site_url ? "text-teal-400" : "text-slate-600"}>
                            Bing {p.bing_site_url ? "✓" : "—"}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleProject(p)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                          p.is_active === 1
                            ? "bg-slate-800 text-slate-200 hover:bg-slate-700"
                            : "bg-slate-900 text-slate-500 ring-1 ring-slate-800 hover:text-slate-300"
                        }`}
                      >
                        {p.is_active === 1 ? (
                          <>
                            <Eye className="h-3.5 w-3.5 text-emerald-400" />
                            Visible
                          </>
                        ) : (
                          <>
                            <EyeOff className="h-3.5 w-3.5" />
                            Hidden
                          </>
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "sync" && (
            <div className="space-y-5">
              {/* Manual & Auto sync */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-white">Cloudflare Cron Auto-Sync</h3>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Configured in <code>wrangler.jsonc</code>: runs daily at 06:00 UTC (refreshes
                      the last 14 days).
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleSync(30)}
                      disabled={Boolean(busyAction)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-40"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${busyAction === "sync-30" ? "animate-spin" : ""}`}
                      />
                      Sync (30d)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSync(95)}
                      disabled={Boolean(busyAction)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                    >
                      <Database className="h-3.5 w-3.5" />
                      Backfill (95d)
                    </button>
                  </div>
                </div>
              </div>

              {/* Demo mode */}
              <div className="rounded-xl border border-amber-500/20 bg-amber-950/15 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-amber-200">
                      <Sparkles className="h-4 w-4 text-amber-400" />
                      Demo Mode (8 Projects)
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Seeds D1 with realistic 180-day GSC and Bing data to explore the dashboard
                      before connecting real keys.
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleSeedDemo}
                      disabled={Boolean(busyAction)}
                      className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-300 disabled:opacity-40"
                    >
                      Load Demo
                    </button>
                    <button
                      type="button"
                      onClick={handleClearDemo}
                      disabled={Boolean(busyAction)}
                      className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-40"
                    >
                      Clear Demo
                    </button>
                  </div>
                </div>
              </div>

              {/* Sync history */}
              <div>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Recent Sync Runs
                </h4>
                {!settings?.syncLogs || settings.syncLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">No sync history yet.</p>
                ) : (
                  <div className="overflow-hidden rounded-xl border border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-900/90 text-slate-400">
                        <tr>
                          <th className="px-3 py-2 font-medium">When</th>
                          <th className="px-3 py-2 font-medium">Trigger</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                          <th className="px-3 py-2 font-medium">Sites (G/B)</th>
                          <th className="px-3 py-2 text-right font-medium">Rows</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {settings.syncLogs.map((log) => (
                          <tr key={log.id} className="bg-slate-950/60">
                            <td className="px-3 py-2 text-slate-300">
                              {formatRelativeTime(log.finished_at ?? log.started_at)}
                            </td>
                            <td className="px-3 py-2 text-slate-400">{log.trigger_type}</td>
                            <td className="px-3 py-2">
                              <span
                                title={log.error_message ?? undefined}
                                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                  log.status === "success"
                                    ? "bg-emerald-500/15 text-emerald-300"
                                    : log.status === "partial"
                                      ? "bg-amber-500/15 text-amber-300"
                                      : "bg-rose-500/15 text-rose-300"
                                }`}
                              >
                                {log.status}
                              </span>
                            </td>
                            <td className="px-3 py-2 tabular-nums text-slate-300">
                              {log.gsc_sites_synced} / {log.bing_sites_synced}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-slate-300">
                              {log.rows_upserted}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
