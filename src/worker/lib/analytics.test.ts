import { describe, expect, it } from "vitest";
import { resolvePendingFlags } from "./analytics";

describe("resolvePendingFlags", () => {
  it("marks both GSC and Bing pending after their respective finalized dates", () => {
    expect(
      resolvePendingFlags({
        date: "2026-12-26",
        hasGscSource: true,
        hasBingSource: true,
        gscLatestDate: "2026-12-26",
        bingLatestDate: "2026-12-27",
      })
    ).toEqual({ gscPending: false, bingPending: false });

    expect(
      resolvePendingFlags({
        date: "2026-12-27",
        hasGscSource: true,
        hasBingSource: true,
        gscLatestDate: "2026-12-26",
        bingLatestDate: "2026-12-27",
      })
    ).toEqual({ gscPending: true, bingPending: false });

    expect(
      resolvePendingFlags({
        date: "2026-12-28",
        hasGscSource: true,
        hasBingSource: true,
        gscLatestDate: "2026-12-26",
        bingLatestDate: "2026-12-27",
      })
    ).toEqual({ gscPending: true, bingPending: true });
  });

  it("never marks an unconnected source as pending", () => {
    expect(
      resolvePendingFlags({
        date: "2026-12-26",
        hasGscSource: true,
        hasBingSource: false,
        gscLatestDate: "2026-12-26",
        bingLatestDate: null,
      })
    ).toEqual({ gscPending: false, bingPending: false });

    expect(
      resolvePendingFlags({
        date: "2026-12-27",
        hasGscSource: true,
        hasBingSource: false,
        gscLatestDate: "2026-12-26",
        bingLatestDate: null,
      })
    ).toEqual({ gscPending: true, bingPending: false });

    expect(
      resolvePendingFlags({
        date: "2026-12-28",
        hasGscSource: false,
        hasBingSource: true,
        gscLatestDate: null,
        bingLatestDate: "2026-12-27",
      })
    ).toEqual({ gscPending: false, bingPending: true });
  });

  it("marks a connected source with no synced data yet as pending", () => {
    expect(
      resolvePendingFlags({
        date: "2026-12-26",
        hasGscSource: true,
        hasBingSource: false,
        gscLatestDate: null,
        bingLatestDate: null,
      })
    ).toEqual({ gscPending: true, bingPending: false });
  });

  it("does not mark historical dates pending for an empty secondary source when primary source has data", () => {
    expect(
      resolvePendingFlags({
        date: "2026-12-10",
        hasGscSource: true,
        hasBingSource: true,
        gscLatestDate: "2026-12-26",
        bingLatestDate: null,
      })
    ).toEqual({ gscPending: false, bingPending: false });

    expect(
      resolvePendingFlags({
        date: "2026-12-27",
        hasGscSource: true,
        hasBingSource: true,
        gscLatestDate: "2026-12-26",
        bingLatestDate: null,
      })
    ).toEqual({ gscPending: true, bingPending: false });
  });
});
