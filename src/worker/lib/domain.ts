export function normalizeDomain(rawUrl: string): string {
  const trimmed = rawUrl.trim().toLowerCase();
  if (!trimmed) return "";

  const withoutPrefix = trimmed
    .replace(/^sc-domain:/, "")
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "");

  const hostOnly = withoutPrefix.split("/")[0]?.split("?")[0]?.split("#")[0] ?? "";
  return hostOnly.replace(/\.+$/, "");
}

export function displayNameFromDomain(domain: string): string {
  const clean = normalizeDomain(domain);
  if (!clean) return domain;
  const firstLabel = clean.split(".")[0] ?? clean;
  return firstLabel
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * Parses Bing Webmaster API dates which can arrive as either WCF AJAX JSON format
 * ("/Date(1717200000000-0700)/" or "/Date(1717200000000)/") or ISO-8601 strings.
 */
export function parseBingDate(raw: string): string | null {
  if (!raw || typeof raw !== "string") return null;

  const wcfMatch = raw.match(/\/Date\((-?\d+)([+-]\d{4})?\)\//);
  if (wcfMatch) {
    const ms = Number(wcfMatch[1]);
    if (!Number.isFinite(ms)) return null;
    // Shift by offset if provided so the calendar day matches the source day
    const offsetStr = wcfMatch[2];
    let adjustedMs = ms;
    if (offsetStr) {
      const sign = offsetStr.startsWith("-") ? -1 : 1;
      const hours = Number(offsetStr.slice(1, 3));
      const minutes = Number(offsetStr.slice(3, 5));
      adjustedMs += sign * (hours * 60 + minutes) * 60 * 1000;
    }
    return formatDateUTC(new Date(adjustedMs));
  }

  const isoMatch = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) {
    return isoMatch[1];
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return formatDateUTC(parsed);
}

export function formatDateUTC(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDaysUTC(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return formatDateUTC(dt);
}

export function enumerateDatesUTC(startDate: string, endDate: string): string[] {
  const result: string[] = [];
  let cursor = startDate;
  let guard = 0;
  while (cursor <= endDate && guard < 400) {
    result.push(cursor);
    cursor = addDaysUTC(cursor, 1);
    guard += 1;
  }
  return result;
}
