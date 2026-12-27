const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function generateRandomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  if (typeof crypto.subtle.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(hashA, hashB);
  }
  const viewA = new Uint8Array(hashA);
  const viewB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < viewA.length; i += 1) {
    diff |= viewA[i] ^ viewB[i];
  }
  return diff === 0;
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function encryptSecret(plaintext: string, appSecret?: string): Promise<string> {
  if (!appSecret) {
    return `plain:${plaintext}`;
  }
  const key = await deriveAesKey(appSecret);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(plaintext)
  );
  const payload = new Uint8Array(iv.length + encrypted.byteLength);
  payload.set(iv, 0);
  payload.set(new Uint8Array(encrypted), iv.length);
  return `enc:v1:${bytesToBase64(payload)}`;
}

export async function decryptSecret(stored: string, appSecret?: string): Promise<string> {
  if (stored.startsWith("plain:")) {
    return stored.slice("plain:".length);
  }
  if (!stored.startsWith("enc:v1:")) {
    return stored;
  }
  if (!appSecret) {
    throw new Error("APP_SECRET is required to decrypt stored credentials");
  }
  const raw = base64ToBytes(stored.slice("enc:v1:".length));
  const iv = raw.slice(0, 12);
  const ciphertext = raw.slice(12);
  const key = await deriveAesKey(appSecret);
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return decoder.decode(decrypted);
}

async function hmacHex(data: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface VerifiedSession {
  valid: boolean;
  email: string | null;
  kind: "password" | "google" | null;
}

function toBase64Url(input: string): string {
  return bytesToBase64(encoder.encode(input))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  return decoder.decode(base64ToBytes(padded));
}

export async function signSessionToken(
  expiresAtMs: number,
  secret: string,
  email?: string
): Promise<string> {
  if (email) {
    const emailB64 = toBase64Url(email.trim().toLowerCase());
    const payload = `v2.${emailB64}.${expiresAtMs}`;
    const sig = await hmacHex(payload, secret);
    return `${payload}.${sig}`;
  }
  const payload = `v1.${expiresAtMs}`;
  const sig = await hmacHex(payload, secret);
  return `${payload}.${sig}`;
}

export async function verifySessionToken(
  token: string,
  secret: string
): Promise<VerifiedSession> {
  const parts = token.split(".");
  if (parts.length === 3 && parts[0] === "v1") {
    const expiresAtMs = Number(parts[1]);
    if (!Number.isFinite(expiresAtMs) || Date.now() > expiresAtMs) {
      return { valid: false, email: null, kind: null };
    }
    const expectedSig = await hmacHex(`${parts[0]}.${parts[1]}`, secret);
    const valid = await timingSafeEqualStrings(parts[2], expectedSig);
    return { valid, email: null, kind: valid ? "password" : null };
  }

  if (parts.length === 4 && parts[0] === "v2") {
    const expiresAtMs = Number(parts[2]);
    if (!Number.isFinite(expiresAtMs) || Date.now() > expiresAtMs) {
      return { valid: false, email: null, kind: null };
    }
    const expectedSig = await hmacHex(`${parts[0]}.${parts[1]}.${parts[2]}`, secret);
    const valid = await timingSafeEqualStrings(parts[3], expectedSig);
    if (!valid) {
      return { valid: false, email: null, kind: null };
    }
    try {
      const email = fromBase64Url(parts[1]).trim().toLowerCase();
      return { valid: Boolean(email), email: email || null, kind: email ? "google" : null };
    } catch {
      return { valid: false, email: null, kind: null };
    }
  }

  return { valid: false, email: null, kind: null };
}
