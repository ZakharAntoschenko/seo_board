import {
  Check,
  Copy,
  Database,
  Eye,
  EyeOff,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { formatRelativeTime } from "../lib/format";
import type { ManagedProject, SettingsResponse, SyncResponse } from "../types";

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

  const [googleClientId, setGoogleClientId] = useState("");
  const [googleClientSecret, setGoogleClientSecret] = useState("");
  const [savingGoogle, setSavingGoogle] = useState(false);

  const [bingKey, setBingKey] = useState("");
  const [savingBing, setSavingBing] = useState(false);

  const [projects, setProjects] = useState<ManagedProject[]>([]);
  const [editingNames, setEditingNames] = useState<Record<string, string>>({});
  const [busyAction, setBusyAction] = useState<string | null>(null);

  useEffect(() => {
    if (open && settings?.google.clientId) {
      setGoogleClientId(settings.google.clientId);
    }
  }, [open, settings?.google.clientId]);

  useEffect(() => {
    if (!open || tab !== "projects") return;
    const controller = new AbortController();
    fetch("/api/projects", { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) {
          throw new Error(`HTTP ${r.status}`);
        }
        return (await r.json()) as { projects?: ManagedProject[] };
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        const list = data.projects ?? [];
        setProjects(list);
        const names: Record<string, string> = {};
        for (const p of list) {
          names[p.id] = p.display_name;
        }
        setEditingNames(names);
      })
      .catch((err) => {
        if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
          return;
        }
        onToast("Failed to load projects list", "error");
      });
    return () => controller.abort();
  }, [open, tab, onToast]);

  if (!open) return null;

  const copyRedirectUri = async () => {
    if (!settings?.redirectUri) return;
    try {
      await navigator.clipboard.writeText(settings.redirectUri);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onToast("Could not copy to clipboard", "error");
    }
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
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || "Failed to save credentials");
      setGoogleClientSecret("");
      await onChanged();
      onToast("Google OAuth client saved.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error saving credentials", "error");
    } finally {
      setSavingGoogle(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    setBusyAction("disconnect-google");
    try {
      const res = await fetch("/api/settings/google/disconnect", { method: "POST" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Failed to disconnect Google");
      }
      await onChanged();
      onToast("Google Search Console disconnected");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error disconnecting Google", "error");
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
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        sitesFound?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Invalid Bing API key");
      setBingKey("");
      await onChanged();
      onToast(`Bing connected — ${data.sitesFound ?? 0} sites discovered`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error verifying Bing key", "error");
    } finally {
      setSavingBing(false);
    }
  };

  const handleDeleteBing = async () => {
    setBusyAction("delete-bing");
    try {
      const res = await fetch("/api/settings/bing", { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Failed to remove Bing API key");
      }
      await onChanged();
      onToast("Bing API key removed");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error removing Bing key", "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleProject = async (project: ManagedProject) => {
    const nextActive = project.is_active === 1 ? false : true;
    try {
      const res = await fetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: nextActive }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Failed to update project visibility");
      }
      setProjects((prev) =>
        prev.map((p) => (p.id === project.id ? { ...p, is_active: nextActive ? 1 : 0 } : p))
      );
      await onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error updating project", "error");
    }
  };

  const handleSaveProjectName = async (project: ManagedProject) => {
    const nextName = (editingNames[project.id] ?? "").trim();
    if (!nextName || nextName === project.display_name) return;
    try {
      const res = await fetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: nextName }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Failed to rename project");
      }
      setProjects((prev) =>
        prev.map((p) => (p.id === project.id ? { ...p, display_name: nextName } : p))
      );
      await onChanged();
      onToast("Project name updated");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error renaming project", "error");
    }
  };

  const handleSync = async (days: number, force: boolean) => {
    setBusyAction(`sync-${days}-${force ? "force" : "smart"}`);
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days, force }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<SyncResponse> & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Sync failed (${res.status})`);
      }
      if (data.status === "skipped") {
        if (data.reason === "already_running") {
          onToast("Sync is already running in the background");
        } else if (data.reason === "no_integrations") {
          onToast("Connect Google Search Console or Bing first", "error");
        } else {
          onToast("Already up to date (use Force Backfill 95d to override)");
        }
        return;
      }

      await onChanged();
      if (data.status === "error") {
        onToast(data.errors?.[0] || "Sync failed", "error");
      } else {
        const gscSynced = data.gscSitesSynced ?? 0;
        const bingSynced = data.bingSitesSynced ?? 0;
        const rowsUpserted = data.rowsUpserted ?? 0;
        const bingNote =
          data.bingSitesSkipped && data.bingSitesSkipped > 0
            ? `${bingSynced} (${data.bingSitesSkipped} fresh)`
            : `${bingSynced}`;
        const rowNote = rowsUpserted > 0 ? `${rowsUpserted} updated rows` : "no changes";
        onToast(`Synced GSC (${gscSynced}), Bing (${bingNote}) · ${rowNote}`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Network error during sync", "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSeedDemo = async () => {
    setBusyAction("demo-seed");
    try {
      const res = await fetch("/api/demo/seed", { method: "POST" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Failed to load demo data");
      }
      await onChanged();
      onToast("Loaded 8 demo projects");
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error loading demo data", "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearDemo = async () => {
    setBusyAction("demo-clear");
    try {
      const res = await fetch("/api/demo", { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Failed to clear demo data");
      }
      await onChanged();
      onToast("Demo data cleared");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error clearing demo data", "error");
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/40 p-4 backdrop-blur-[2px] dark:bg-black/70"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-[#111113]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <h2 id="settings-modal-title" className="text-sm font-semibold text-zinc-950 dark:text-white">
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-white"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-5 border-b border-zinc-200 px-5 dark:border-zinc-800">
          {(
            [
              ["integrations", "Integrations"],
              ["projects", "Projects"],
              ["sync", "Sync & Demo"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`border-b-2 py-2.5 text-xs font-medium transition ${
                tab === id
                  ? "border-zinc-900 text-zinc-950 dark:border-white dark:text-white"
                  : "border-transparent text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {tab === "integrations" && (
            <>
              {/* Google Search Console */}
              <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Google Search Console
                    </h3>
                    <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                      OAuth 2.0 connection — discovers all verified properties in your account.
                    </p>
                  </div>
                  {settings?.google.connected ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
                      {settings.google.email || "Connected"}
                    </span>
                  ) : (
                    <span className="text-xs text-zinc-400 dark:text-zinc-500">Not connected</span>
                  )}
                </div>

                {/* Redirect URI */}
                <div className="mt-3.5 rounded-md border border-zinc-200 bg-zinc-50 p-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      Authorized Redirect URI
                    </span>
                    <button
                      type="button"
                      onClick={copyRedirectUri}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white"
                    >
                      {copied ? (
                        <Check className="h-3 w-3 text-emerald-600" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copied ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <code className="mt-1 block break-all font-mono text-[11px] text-zinc-800 dark:text-zinc-200">
                    {settings?.redirectUri ?? `${window.location.origin}/auth/google/callback`}
                  </code>
                </div>

                {settings?.google.clientSource === "env" ? (
                  <div className="mt-3 flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                    <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    Client ID &amp; Secret configured via Cloudflare Worker Secrets.
                  </div>
                ) : (
                  <form onSubmit={handleSaveGoogleClient} className="mt-3.5 space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                          Client ID
                        </label>
                        <input
                          type="text"
                          value={googleClientId}
                          onChange={(e) => setGoogleClientId(e.target.value)}
                          placeholder="123456-abc.apps.googleusercontent.com"
                          className="w-full rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-900 placeholder-zinc-400 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-white dark:focus:border-zinc-400"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                          Client Secret
                        </label>
                        <input
                          type="password"
                          value={googleClientSecret}
                          onChange={(e) => setGoogleClientSecret(e.target.value)}
                          placeholder={
                            settings?.google.clientConfigured
                              ? "•••••••• (saved)"
                              : "GOCSPX-..."
                          }
                          className="w-full rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-900 placeholder-zinc-400 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-white dark:focus:border-zinc-400"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={savingGoogle || !googleClientId || !googleClientSecret}
                      className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      {savingGoogle ? "Saving..." : "Save credentials"}
                    </button>
                  </form>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-3.5 dark:border-zinc-800">
                  <a
                    href={settings?.google.clientConfigured ? "/auth/google/start" : undefined}
                    onClick={(e) => {
                      if (!settings?.google.clientConfigured) {
                        e.preventDefault();
                        onToast("Save your Google OAuth Client ID and Secret first", "error");
                      }
                    }}
                    className={`inline-flex items-center rounded-md px-3.5 py-1.5 text-xs font-medium transition ${
                      settings?.google.clientConfigured
                        ? "bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                        : "cursor-not-allowed bg-zinc-200 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-500"
                    }`}
                  >
                    {settings?.google.connected ? "Reconnect Google" : "Connect Google"}
                  </a>
                  {settings?.google.connected && (
                    <button
                      type="button"
                      onClick={handleDisconnectGoogle}
                      disabled={busyAction === "disconnect-google"}
                      className="rounded-md border border-zinc-200 px-3 py-1.5 text-xs text-zinc-600 hover:border-rose-300 hover:text-rose-600 dark:border-zinc-700 dark:text-zinc-400 dark:hover:border-rose-800 dark:hover:text-rose-400"
                    >
                      Disconnect
                    </button>
                  )}
                </div>
              </div>

              {/* Bing Webmaster Tools */}
              <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Bing Webmaster Tools
                    </h3>
                    <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                      Settings → API Access → API Key in Bing Webmaster Tools.
                    </p>
                  </div>
                  {settings?.bing.configured ? (
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs text-teal-700 dark:text-teal-400">
                      <span className="h-1.5 w-1.5 rounded-full bg-teal-600 dark:bg-teal-400" />
                      {settings.bing.maskedKey}
                    </span>
                  ) : (
                    <span className="text-xs text-zinc-400 dark:text-zinc-500">Not connected</span>
                  )}
                </div>

                <form onSubmit={handleSaveBing} className="mt-3.5 flex flex-col gap-2 sm:flex-row">
                  <input
                    type="password"
                    value={bingKey}
                    onChange={(e) => setBingKey(e.target.value)}
                    placeholder="Paste Bing Webmaster API Key..."
                    className="flex-1 rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-900 placeholder-zinc-400 focus:border-zinc-900 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-white dark:focus:border-zinc-400"
                  />
                  <button
                    type="submit"
                    disabled={savingBing || !bingKey.trim()}
                    className="rounded-md bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-40 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    {savingBing ? "Verifying..." : "Verify & Save"}
                  </button>
                  {settings?.bing.configured && settings.bing.source === "db" && (
                    <button
                      type="button"
                      onClick={handleDeleteBing}
                      disabled={busyAction === "delete-bing"}
                      className="rounded-md border border-zinc-200 px-2.5 py-1.5 text-zinc-500 hover:border-rose-300 hover:text-rose-600 dark:border-zinc-700 dark:text-zinc-400"
                      title="Remove API key"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </form>
              </div>
            </>
          )}

          {tab === "projects" && (
            <div className="space-y-3">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Properties from GSC and Bing are merged automatically by domain. Click a name to
                rename or toggle visibility on the dashboard.
              </p>
              {projects.length === 0 ? (
                <div className="rounded-lg border border-dashed border-zinc-200 p-8 text-center text-xs text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
                  No projects synced yet.
                </div>
              ) : (
                <div className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 dark:divide-zinc-800/80 dark:border-zinc-800">
                  {projects.map((p) => (
                    <div
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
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
                              if (e.key === "Enter") e.currentTarget.blur();
                            }}
                            className="w-48 rounded border border-transparent bg-transparent px-1 py-0.5 text-sm font-medium text-zinc-900 hover:border-zinc-200 focus:border-zinc-400 focus:bg-white focus:outline-none dark:text-zinc-100 dark:hover:border-zinc-700 dark:focus:bg-zinc-950"
                          />
                          {p.is_demo === 1 && (
                            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                              DEMO
                            </span>
                          )}
                        </div>
                        <div className="pl-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                          {p.domain} · GSC {p.gsc_site_url ? "✓" : "—"} · Bing{" "}
                          {p.bing_site_url ? "✓" : "—"}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleProject(p)}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                          p.is_active === 1
                            ? "border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                            : "border-zinc-200/70 bg-zinc-50 text-zinc-400 hover:text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-500"
                        }`}
                      >
                        {p.is_active === 1 ? (
                          <>
                            <Eye className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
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
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Scheduled Sync
                  </h3>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    Cloudflare Cron runs daily at 06:00 UTC (incremental, writes changed rows only).
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleSync(30, false)}
                    disabled={Boolean(busyAction)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-40 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${busyAction === "sync-30-smart" ? "animate-spin" : ""}`}
                    />
                    Smart Sync
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSync(95, true)}
                    disabled={Boolean(busyAction)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    <Database
                      className={`h-3.5 w-3.5 ${busyAction === "sync-95-force" ? "animate-pulse" : ""}`}
                    />
                    Force Backfill 95d
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Demo Dataset
                  </h3>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    Seed 8 sample projects (180 days of GSC + Bing data) for testing.
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleSeedDemo}
                    disabled={Boolean(busyAction)}
                    className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    Load Demo
                  </button>
                  <button
                    type="button"
                    onClick={handleClearDemo}
                    disabled={Boolean(busyAction)}
                    className="rounded-md border border-zinc-200 px-3 py-1.5 text-xs text-zinc-500 hover:border-rose-300 hover:text-rose-600 disabled:opacity-40 dark:border-zinc-800 dark:text-zinc-400"
                  >
                    Clear Demo
                  </button>
                </div>
              </div>

              <div>
                <h4 className="mb-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Recent Sync Runs
                </h4>
                {!settings?.syncLogs || settings.syncLogs.length === 0 ? (
                  <p className="text-xs text-zinc-400 dark:text-zinc-500">No sync history yet.</p>
                ) : (
                  <div className="overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400">
                        <tr>
                          <th className="px-3 py-2 font-medium">When</th>
                          <th className="px-3 py-2 font-medium">Trigger</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                          <th className="px-3 py-2 font-medium">Sites (G/B)</th>
                          <th className="px-3 py-2 text-right font-medium">Rows</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                        {settings.syncLogs.map((log) => (
                          <tr key={log.id}>
                            <td className="px-3 py-2 text-zinc-700 dark:text-zinc-300">
                              {formatRelativeTime(log.finished_at ?? log.started_at)}
                            </td>
                            <td className="px-3 py-2 text-zinc-500 dark:text-zinc-400">
                              {log.trigger_type}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                title={log.error_message ?? undefined}
                                className={`font-medium ${
                                  log.status === "success"
                                    ? "text-emerald-700 dark:text-emerald-400"
                                    : log.status === "partial"
                                      ? "text-amber-600 dark:text-amber-400"
                                      : "text-rose-600 dark:text-rose-400"
                                }`}
                              >
                                {log.status}
                              </span>
                            </td>
                            <td className="px-3 py-2 tabular-nums text-zinc-700 dark:text-zinc-300">
                              {log.gsc_sites_synced} / {log.bing_sites_synced}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-zinc-700 dark:text-zinc-300">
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
