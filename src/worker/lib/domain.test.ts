import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, signSessionToken, verifySessionToken } from "./crypto";
import { displayNameFromDomain, normalizeDomain, parseBingDate } from "./domain";

describe("domain normalization", () => {
  it("merges GSC sc-domain, https www, and plain http variants to the same domain", () => {
    expect(normalizeDomain("sc-domain:example.com")).toBe("example.com");
    expect(normalizeDomain("https://www.example.com/")).toBe("example.com");
    expect(normalizeDomain("http://example.com/blog")).toBe("example.com");
    expect(normalizeDomain("HTTPS://WWW.Example.COM")).toBe("example.com");
  });

  it("derives readable display names", () => {
    expect(displayNameFromDomain("saas-metrics.io")).toBe("Saas Metrics");
    expect(displayNameFromDomain("homecraft.guide")).toBe("Homecraft");
  });
});

describe("parseBingDate", () => {
  it("parses Bing WCF /Date(ms-offset)/ format", () => {
    // 2024-06-01T00:00:00-07:00 => UTC 2024-06-01T07:00:00Z (1717225200000)
    expect(parseBingDate("/Date(1717225200000-0700)/")).toBe("2024-06-01");
  });

  it("parses plain WCF /Date(ms)/ format", () => {
    expect(parseBingDate("/Date(1717200000000)/")).toBe("2024-06-01");
  });

  it("parses ISO date strings", () => {
    expect(parseBingDate("2026-06-15T00:00:00")).toBe("2026-06-15");
    expect(parseBingDate("2026-06-15")).toBe("2026-06-15");
  });

  it("returns null for invalid dates", () => {
    expect(parseBingDate("")).toBeNull();
    expect(parseBingDate("not-a-date")).toBeNull();
  });
});

describe("crypto helpers", () => {
  it("encrypts and decrypts secrets with AES-GCM", async () => {
    const secret = "test-app-secret-key-32-chars-min";
    const encrypted = await encryptSecret("my-bing-api-key-12345", secret);
    expect(encrypted.startsWith("enc:v1:")).toBe(true);
    expect(encrypted).not.toContain("my-bing-api-key");

    const decrypted = await decryptSecret(encrypted, secret);
    expect(decrypted).toBe("my-bing-api-key-12345");
  });

  it("signs and verifies session cookies with expiration", async () => {
    const secret = "cookie-secret";
    const validToken = await signSessionToken(Date.now() + 60_000, secret);
    expect(await verifySessionToken(validToken, secret)).toBe(true);
    expect(await verifySessionToken(validToken, "wrong-secret")).toBe(false);

    const expiredToken = await signSessionToken(Date.now() - 1000, secret);
    expect(await verifySessionToken(expiredToken, secret)).toBe(false);
  });
});
