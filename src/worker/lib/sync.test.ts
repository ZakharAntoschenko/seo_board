import { describe, expect, it } from "vitest";
import type { DailyMetricPoint } from "./gsc";
import {
  BING_RECHECK_TTL_MS,
  SITE_DISCOVERY_TTL_MS,
  computeGscFetchRange,
  computeGscPruneAfterDate,
  diffMetricPoints,
  isMetricPointChanged,
  isTimestampWithin,
  parseSyncMeta,
  rankBingSiteUrl,
  rankGscSiteUrl,
  runWithConcurrency,
  shouldRunSiteDiscovery,
  shouldSkipBingProject,
} from "./sync";

describe("computeGscFetchRange", () => {
  it("uses full lookbackDays ending yesterday UTC on first sync when no existing data", () => {
    expect(
      computeGscFetchRange({
        today: "2026-12-29",
        lookbackDays: 95,
        existingMaxDate: null,
        force: false,
      })
    ).toEqual({ startDate: "2026-09-25", endDate: "2026-12-28" });
  });

  it("uses full lookbackDays ending yesterday UTC when force is true even if data exists", () => {
    expect(
      computeGscFetchRange({
        today: "2026-12-29",
        lookbackDays: 95,
        existingMaxDate: "2026-12-27",
        force: true,
      })
    ).toEqual({ startDate: "2026-09-25", endDate: "2026-12-28" });
  });

  it("shrinks incremental window to finalization overlap when site is recently synced", () => {
    // existingMaxDate = Dec 27 -> overlapFromLatest = Dec 23, recentWindow = Dec 24 -> picks Dec 23
    expect(
      computeGscFetchRange({
        today: "2026-12-29",
        lookbackDays: 30,
        existingMaxDate: "2026-12-27",
        force: false,
      })
    ).toEqual({ startDate: "2026-12-23", endDate: "2026-12-28" });
  });

  it("clamps incremental window to requested lookbackDays for stale low-traffic sites", () => {
    expect(
      computeGscFetchRange({
        today: "2026-12-29",
        lookbackDays: 14,
        existingMaxDate: "2026-10-01",
        force: false,
      })
    ).toEqual({ startDate: "2026-12-15", endDate: "2026-12-28" });
  });
});

describe("computeGscPruneAfterDate", () => {
  const makePt = (date: string): DailyMetricPoint => ({
    date,
    clicks: 10,
    impressions: 100,
    ctr: 0.1,
    position: 5,
  });

  it("returns null in steady state when stored max_date is at or behind latest finalized date", () => {
    expect(
      computeGscPruneAfterDate({
        rangeStartDate: "2026-12-22",
        existingMaxDate: "2026-12-26",
        returnedPoints: [makePt("2026-12-25"), makePt("2026-12-26")],
      })
    ).toBeNull();

    expect(
      computeGscPruneAfterDate({
        rangeStartDate: "2026-12-22",
        existingMaxDate: "2026-12-26",
        returnedPoints: [makePt("2026-12-26"), makePt("2026-12-27")],
      })
    ).toBeNull();

    expect(
      computeGscPruneAfterDate({
        rangeStartDate: "2026-12-22",
        existingMaxDate: null,
        returnedPoints: [makePt("2026-12-26")],
      })
    ).toBeNull();
  });

  it("returns latest finalized date when legacy preliminary rows exist beyond it", () => {
    expect(
      computeGscPruneAfterDate({
        rangeStartDate: "2026-12-24",
        existingMaxDate: "2026-12-29",
        returnedPoints: [makePt("2026-12-24"), makePt("2026-12-26")],
      })
    ).toBe("2026-12-26");
  });

  it("prunes stored rows inside the queried window when GSC returns no finalized rows", () => {
    expect(
      computeGscPruneAfterDate({
        rangeStartDate: "2026-12-24",
        existingMaxDate: "2026-12-28",
        returnedPoints: [],
      })
    ).toBe("2026-12-23");
  });

  it("preserves historical rows older than the queried window when GSC returns no recent rows", () => {
    expect(
      computeGscPruneAfterDate({
        rangeStartDate: "2026-12-24",
        existingMaxDate: "2026-11-15",
        returnedPoints: [],
      })
    ).toBeNull();
  });
});

describe("shouldSkipBingProject", () => {
  const nowMs = Date.parse("2026-12-29T12:00:00.000Z");

  it("never skips on first sync or forced backfill", () => {
    expect(
      shouldSkipBingProject({
        yesterdayUtc: "2026-12-28",
        existingMaxDate: null,
        bingCheckedAt: "2026-12-29T11:30:00.000Z",
        nowMs,
        triggerType: "manual",
        force: false,
      })
    ).toBe(false);

    expect(
      shouldSkipBingProject({
        yesterdayUtc: "2026-12-28",
        existingMaxDate: "2026-12-28",
        bingCheckedAt: "2026-12-29T11:30:00.000Z",
        nowMs,
        triggerType: "manual",
        force: true,
      })
    ).toBe(false);
  });

  it("skips when project already has Bing data through yesterday UTC", () => {
    expect(
      shouldSkipBingProject({
        yesterdayUtc: "2026-12-28",
        existingMaxDate: "2026-12-28",
        bingCheckedAt: null,
        nowMs,
        triggerType: "cron",
        force: false,
      })
    ).toBe(true);
  });

  it("skips manual re-checks within Bing recheck TTL even when Bing lags behind yesterday", () => {
    const twoHoursAgo = new Date(nowMs - 2 * 60 * 60 * 1000).toISOString();
    expect(
      shouldSkipBingProject({
        yesterdayUtc: "2026-12-28",
        existingMaxDate: "2026-12-26",
        bingCheckedAt: twoHoursAgo,
        nowMs,
        triggerType: "manual",
        force: false,
      })
    ).toBe(true);
  });

  it("does not skip cron or expired manual re-checks when Bing data is behind yesterday", () => {
    const twoHoursAgo = new Date(nowMs - 2 * 60 * 60 * 1000).toISOString();
    const expired = new Date(nowMs - BING_RECHECK_TTL_MS - 1000).toISOString();

    expect(
      shouldSkipBingProject({
        yesterdayUtc: "2026-12-28",
        existingMaxDate: "2026-12-26",
        bingCheckedAt: twoHoursAgo,
        nowMs,
        triggerType: "cron",
        force: false,
      })
    ).toBe(false);

    expect(
      shouldSkipBingProject({
        yesterdayUtc: "2026-12-28",
        existingMaxDate: "2026-12-26",
        bingCheckedAt: expired,
        nowMs,
        triggerType: "manual",
        force: false,
      })
    ).toBe(false);
  });

  it("handles zero-traffic sites without metrics based on whether Bing was checked after linking", () => {
    const twoHoursAgo = new Date(nowMs - 2 * 60 * 60 * 1000).toISOString();
    const threeHoursAgo = new Date(nowMs - 3 * 60 * 60 * 1000).toISOString();
    const oneHourAgo = new Date(nowMs - 1 * 60 * 60 * 1000).toISOString();

    // Linked 3h ago, Bing checked 2h ago -> already checked and returned 0 rows -> skip on manual
    expect(
      shouldSkipBingProject({
        yesterdayUtc: "2026-12-28",
        existingMaxDate: null,
        bingCheckedAt: twoHoursAgo,
        projectUpdatedAt: threeHoursAgo,
        nowMs,
        triggerType: "manual",
        force: false,
      })
    ).toBe(true);

    // Linked 1h ago (AFTER Bing was checked 2h ago) -> newly linked -> do NOT skip
    expect(
      shouldSkipBingProject({
        yesterdayUtc: "2026-12-28",
        existingMaxDate: null,
        bingCheckedAt: twoHoursAgo,
        projectUpdatedAt: oneHourAgo,
        nowMs,
        triggerType: "manual",
        force: false,
      })
    ).toBe(false);
  });
});

describe("shouldRunSiteDiscovery", () => {
  const nowMs = Date.parse("2026-12-29T12:00:00.000Z");

  it("skips manual discovery when sites exist and discovery TTL is still fresh", () => {
    const oneHourAgo = new Date(nowMs - 60 * 60 * 1000).toISOString();
    expect(
      shouldRunSiteDiscovery({
        lastDiscoveryAt: oneHourAgo,
        existingSiteCount: 5,
        nowMs,
        triggerType: "manual",
        force: false,
      })
    ).toBe(false);
  });

  it("runs discovery when forced, on cron, when 0 sites exist, or when TTL expired", () => {
    const oneHourAgo = new Date(nowMs - 60 * 60 * 1000).toISOString();
    const expired = new Date(nowMs - SITE_DISCOVERY_TTL_MS - 1000).toISOString();

    expect(
      shouldRunSiteDiscovery({
        lastDiscoveryAt: oneHourAgo,
        existingSiteCount: 5,
        nowMs,
        triggerType: "manual",
        force: true,
      })
    ).toBe(true);

    expect(
      shouldRunSiteDiscovery({
        lastDiscoveryAt: oneHourAgo,
        existingSiteCount: 5,
        nowMs,
        triggerType: "cron",
        force: false,
      })
    ).toBe(true);

    expect(
      shouldRunSiteDiscovery({
        lastDiscoveryAt: oneHourAgo,
        existingSiteCount: 0,
        nowMs,
        triggerType: "manual",
        force: false,
      })
    ).toBe(true);

    expect(
      shouldRunSiteDiscovery({
        lastDiscoveryAt: expired,
        existingSiteCount: 5,
        nowMs,
        triggerType: "manual",
        force: false,
      })
    ).toBe(true);
  });
});

describe("diffMetricPoints", () => {
  const basePoint: DailyMetricPoint = {
    date: "2026-12-25",
    clicks: 120,
    impressions: 2400,
    ctr: 0.05,
    position: 8.42,
  };

  it("returns empty list when incoming rows match existing rows within float tolerance", () => {
    const existing = new Map<string, DailyMetricPoint>([
      [
        "2026-12-25",
        {
          ...basePoint,
          ctr: 0.05 + 1e-8,
          position: 8.42 + 1e-6,
        },
      ],
    ]);
    expect(diffMetricPoints([basePoint], existing)).toEqual([]);
  });

  it("returns only new or genuinely changed metric rows", () => {
    const existing = new Map<string, DailyMetricPoint>([
      ["2026-12-25", basePoint],
      [
        "2026-12-26",
        { date: "2026-12-26", clicks: 100, impressions: 2000, ctr: 0.05, position: 9.1 },
      ],
      [
        "2026-12-27",
        { date: "2026-12-27", clicks: 50, impressions: 1000, ctr: 0.05, position: null },
      ],
    ]);

    const incoming: DailyMetricPoint[] = [
      // Unchanged
      { ...basePoint },
      // Updated clicks
      { date: "2026-12-26", clicks: 104, impressions: 2000, ctr: 0.052, position: 9.1 },
      // Unchanged Bing row with null position
      { date: "2026-12-27", clicks: 50, impressions: 1000, ctr: 0.05, position: null },
      // Brand new day
      { date: "2026-12-28", clicks: 80, impressions: 1600, ctr: 0.05, position: 8.9 },
    ];

    const diff = diffMetricPoints(incoming, existing);
    expect(diff.map((d) => d.date)).toEqual(["2026-12-26", "2026-12-28"]);
  });

  it("detects null to numeric position changes", () => {
    expect(
      isMetricPointChanged(
        { date: "2026-12-27", clicks: 10, impressions: 100, ctr: 0.1, position: 5.5 },
        { date: "2026-12-27", clicks: 10, impressions: 100, ctr: 0.1, position: null }
      )
    ).toBe(true);
  });
});

describe("sync meta & timestamp helpers", () => {
  it("parses valid and invalid sync_meta JSON safely", () => {
    expect(
      parseSyncMeta(
        JSON.stringify({
          gscDiscoveryAt: "2026-12-29T06:00:00.000Z",
          bingCheckedAt: "2026-12-29T06:01:00.000Z",
        })
      )
    ).toEqual({
      gscDiscoveryAt: "2026-12-29T06:00:00.000Z",
      bingDiscoveryAt: undefined,
      bingCheckedAt: "2026-12-29T06:01:00.000Z",
    });
    expect(parseSyncMeta("not-json")).toEqual({});
    expect(parseSyncMeta(null)).toEqual({});
  });

  it("evaluates timestamp freshness accurately", () => {
    const nowMs = Date.parse("2026-12-29T12:00:00.000Z");
    expect(isTimestampWithin("2026-12-29T11:50:00.000Z", nowMs, 15 * 60 * 1000)).toBe(true);
    expect(isTimestampWithin("2026-12-29T11:40:00.000Z", nowMs, 15 * 60 * 1000)).toBe(false);
    expect(isTimestampWithin("invalid", nowMs, 15 * 60 * 1000)).toBe(false);
  });
});

describe("runWithConcurrency", () => {
  it("processes all items while never exceeding the concurrency limit", async () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    let inFlight = 0;
    let peakInFlight = 0;
    const processed: number[] = [];

    await runWithConcurrency(items, 3, async (item) => {
      inFlight += 1;
      if (inFlight > peakInFlight) peakInFlight = inFlight;
      await new Promise((resolve) => setTimeout(resolve, 5));
      processed.push(item);
      inFlight -= 1;
    });

    expect(peakInFlight).toBeLessThanOrEqual(3);
    expect(peakInFlight).toBeGreaterThan(1);
    expect(processed.sort((a, b) => a - b)).toEqual(items);
  });

  it("handles empty inputs cleanly", async () => {
    let called = false;
    await runWithConcurrency([], 4, async () => {
      called = true;
    });
    expect(called).toBe(false);
  });
});

describe("property URL priority ranking", () => {
  it("ranks GSC properties sc-domain > root https > subpath https > root http > subpath http", () => {
    const urls = [
      "http://example.com/blog/",
      "https://example.com/blog/",
      "http://example.com/",
      "https://example.com/",
      "sc-domain:example.com",
    ];
    expect([...urls].sort((a, b) => rankGscSiteUrl(a) - rankGscSiteUrl(b))).toEqual([
      "sc-domain:example.com",
      "https://example.com/",
      "https://example.com/blog/",
      "http://example.com/",
      "http://example.com/blog/",
    ]);
  });

  it("ranks Bing properties root https > subpath https > root http > subpath http", () => {
    const urls = [
      "http://example.com/docs/",
      "https://example.com/docs/",
      "http://example.com/",
      "https://example.com/",
    ];
    expect([...urls].sort((a, b) => rankBingSiteUrl(a) - rankBingSiteUrl(b))).toEqual([
      "https://example.com/",
      "https://example.com/docs/",
      "http://example.com/",
      "http://example.com/docs/",
    ]);
  });
});
