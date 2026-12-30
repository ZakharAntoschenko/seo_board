import { addDaysUTC, formatDateUTC } from "./domain";

interface DemoProjectSeed {
  id: string;
  domain: string;
  displayName: string;
  baseGscClicks: number;
  baseBingClicks: number;
  ctrGsc: number;
  ctrBing: number;
  basePos: number;
  trendPerDay: number; // positive = growing, negative = declining
  phase: number;
}

const DEMO_PROJECTS: DemoProjectSeed[] = [
  {
    id: "demo-1",
    domain: "saasmetrics.io",
    displayName: "SaaS Metrics",
    baseGscClicks: 420,
    baseBingClicks: 88,
    ctrGsc: 0.044,
    ctrBing: 0.036,
    basePos: 6.4,
    trendPerDay: 0.0028,
    phase: 0.4,
  },
  {
    id: "demo-2",
    domain: "devcheats.dev",
    displayName: "DevCheats",
    baseGscClicks: 690,
    baseBingClicks: 145,
    ctrGsc: 0.052,
    ctrBing: 0.041,
    basePos: 4.8,
    trendPerDay: 0.0019,
    phase: 1.2,
  },
  {
    id: "demo-3",
    domain: "homecraft.guide",
    displayName: "HomeCraft",
    baseGscClicks: 310,
    baseBingClicks: 28,
    ctrGsc: 0.039,
    ctrBing: 0.029,
    basePos: 8.9,
    trendPerDay: 0.0034,
    phase: 2.1,
  },
  {
    id: "demo-4",
    domain: "fincalc.app",
    displayName: "FinCalc",
    baseGscClicks: 265,
    baseBingClicks: 64,
    ctrGsc: 0.061,
    ctrBing: 0.049,
    basePos: 5.5,
    trendPerDay: -0.0016,
    phase: 0.9,
  },
  {
    id: "demo-5",
    domain: "cloudnotes.co",
    displayName: "CloudNotes",
    baseGscClicks: 195,
    baseBingClicks: 46,
    ctrGsc: 0.034,
    ctrBing: 0.031,
    basePos: 11.2,
    trendPerDay: 0.0042,
    phase: 3.0,
  },
  {
    id: "demo-6",
    domain: "promptcraft.tools",
    displayName: "PromptCraft",
    baseGscClicks: 510,
    baseBingClicks: 132,
    ctrGsc: 0.047,
    ctrBing: 0.039,
    basePos: 7.1,
    trendPerDay: 0.0024,
    phase: 1.8,
  },
  {
    id: "demo-7",
    domain: "travelradar.eu",
    displayName: "TravelRadar",
    baseGscClicks: 150,
    baseBingClicks: 39,
    ctrGsc: 0.028,
    ctrBing: 0.026,
    basePos: 13.7,
    trendPerDay: -0.0022,
    phase: 2.6,
  },
  {
    id: "demo-8",
    domain: "invoicekit.io",
    displayName: "InvoiceKit",
    baseGscClicks: 118,
    baseBingClicks: 34,
    ctrGsc: 0.056,
    ctrBing: 0.044,
    basePos: 6.2,
    trendPerDay: 0.0031,
    phase: 0.2,
  },
];

// Deterministic pseudo-random wave so demo data looks organic and repeatable
function wave(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

export async function seedDemoData(db: D1Database): Promise<{ projects: number; rows: number }> {
  const now = new Date().toISOString();
  const anchorEnd = addDaysUTC(formatDateUTC(new Date()), -2);
  const totalDays = 180;

  await db.batch(
    DEMO_PROJECTS.map((p) =>
      db
        .prepare(
          `INSERT INTO projects (id, domain, display_name, gsc_site_url, bing_site_url, is_active, is_demo, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?)
           ON CONFLICT(domain) DO UPDATE SET
             display_name = excluded.display_name,
             gsc_site_url = excluded.gsc_site_url,
             bing_site_url = excluded.bing_site_url,
             is_active = 1,
             is_demo = 1,
             updated_at = excluded.updated_at
           WHERE projects.is_demo = 1`
        )
        .bind(
          p.id,
          p.domain,
          p.displayName,
          `sc-domain:${p.domain}`,
          `https://${p.domain}/`,
          now,
          now
        )
    )
  );

  // Fetch actual demo project IDs (skips any colliding real project with is_demo = 0)
  const idMap = new Map<string, string>();
  const rowsRes = await db
    .prepare("SELECT id, domain FROM projects WHERE is_demo = 1")
    .all<{ id: string; domain: string }>();
  for (const r of rowsRes.results) {
    idMap.set(r.domain, r.id);
  }

  const metricStmt = db.prepare(
    `INSERT INTO daily_metrics (project_id, source, date, clicks, impressions, ctr, position)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, source, date) DO UPDATE SET
       clicks = excluded.clicks,
       impressions = excluded.impressions,
       ctr = excluded.ctr,
       position = excluded.position`
  );

  const statements: D1PreparedStatement[] = [];
  for (let pIdx = 0; pIdx < DEMO_PROJECTS.length; pIdx += 1) {
    const p = DEMO_PROJECTS[pIdx];
    const projectId = idMap.get(p.domain);
    if (!projectId) continue;

    for (let dayOffset = totalDays - 1; dayOffset >= 0; dayOffset -= 1) {
      const date = addDaysUTC(anchorEnd, -dayOffset);
      const dayIndex = totalDays - 1 - dayOffset;
      const dt = new Date(`${date}T00:00:00Z`);
      const dow = dt.getUTCDay();
      const weekendFactor = dow === 0 || dow === 6 ? 0.78 : 1.04;
      const trendFactor = Math.max(0.45, 1 + p.trendPerDay * (dayIndex - totalDays / 2));

      const noiseG = 0.86 + wave(pIdx * 1000 + dayIndex + p.phase) * 0.28;
      const gClicks = Math.max(5, Math.round(p.baseGscClicks * weekendFactor * trendFactor * noiseG));
      const gCtr = Math.max(0.01, p.ctrGsc * (0.9 + wave(pIdx * 2000 + dayIndex) * 0.2));
      const gImpr = Math.max(gClicks, Math.round(gClicks / gCtr));
      const gPos = Number(
        Math.max(1.2, p.basePos - p.trendPerDay * 220 * (dayIndex / totalDays) + (wave(pIdx * 3000 + dayIndex) - 0.5) * 1.1).toFixed(2)
      );

      const noiseB = 0.82 + wave(pIdx * 4000 + dayIndex + p.phase) * 0.36;
      const bClicks = Math.max(2, Math.round(p.baseBingClicks * weekendFactor * trendFactor * noiseB));
      const bCtr = Math.max(0.008, p.ctrBing * (0.88 + wave(pIdx * 5000 + dayIndex) * 0.24));
      const bImpr = Math.max(bClicks, Math.round(bClicks / bCtr));

      statements.push(
        metricStmt.bind(projectId, "gsc", date, gClicks, gImpr, gClicks / gImpr, gPos),
        metricStmt.bind(projectId, "bing", date, bClicks, bImpr, bClicks / bImpr, null)
      );
    }
  }

  const CHUNK_SIZE = 100;
  for (let i = 0; i < statements.length; i += CHUNK_SIZE) {
    await db.batch(statements.slice(i, i + CHUNK_SIZE));
  }

  return { projects: DEMO_PROJECTS.length, rows: statements.length };
}

export async function clearDemoData(db: D1Database): Promise<void> {
  await db.prepare("DELETE FROM projects WHERE is_demo = 1").run();
}
