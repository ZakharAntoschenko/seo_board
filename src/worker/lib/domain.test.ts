import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, signSessionToken, verifySessionToken } from "./crypto";
import { displayNameFromDomain, normalizeDomain, parseBingDate } from "./domain";
import { hasSearchConsoleScope } from "./gsc";
import { parseAllowedEmails } from "./settings";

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

describe("crypto & auth helpers", () => {
  it("encrypts and decrypts secrets with AES-GCM", async () => {
    const secret = "test-app-secret-key-32-chars-min";
    const encrypted = await encryptSecret("my-bing-api-key-12345", secret);
    expect(encrypted.startsWith("enc:v1:")).toBe(true);
    expect(encrypted).not.toContain("my-bing-api-key");

    const decrypted = await decryptSecret(encrypted, secret);
    expect(decrypted).toBe("my-bing-api-key-12345");
  });

  it("signs and verifies password session cookies with expiration", async () => {
    const secret = "cookie-secret";
    const validToken = await signSessionToken(Date.now() + 60_000, secret);
    const verified = await verifySessionToken(validToken, secret);
    expect(verified).toEqual({ valid: true, email: null, kind: "password" });

    const wrongSecret = await verifySessionToken(validToken, "wrong-secret");
    expect(wrongSecret.valid).toBe(false);

    const expiredToken = await signSessionToken(Date.now() - 1000, secret);
    const expired = await verifySessionToken(expiredToken, secret);
    expect(expired.valid).toBe(false);
  });

  it("signs and verifies Google SSO email-scoped session cookies", async () => {
    const secret = "cookie-secret";
    const token = await signSessionToken(Date.now() + 60_000, secret, "Owner@Example.com");
    const verified = await verifySessionToken(token, secret);
    expect(verified).toEqual({ valid: true, email: "owner@example.com", kind: "google" });

    const tampered = token.replace("v2.", "v2.x");
    expect((await verifySessionToken(tampered, secret)).valid).toBe(false);
  });

  it("parses comma and space separated ALLOWED_EMAILS lists", () => {
    expect(parseAllowedEmails("Alice@Example.com, bob@test.io  invalid")).toEqual([
      "alice@example.com",
      "bob@test.io",
    ]);
    expect(parseAllowedEmails(undefined)).toEqual([]);
  });

  it("validates granted Google Search Console OAuth scope", () => {
    expect(
      hasSearchConsoleScope(
        "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/webmasters.readonly"
      )
    ).toBe(true);
    expect(hasSearchConsoleScope("https://www.googleapis.com/auth/webmasters")).toBe(true);
    expect(hasSearchConsoleScope("openid email")).toBe(false);
    expect(hasSearchConsoleScope(undefined)).toBe(false);
  });
});
