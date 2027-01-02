/**
 * Track B — Per-user encrypted BYOK Gemini API key storage (Issue #9).
 *
 * Stores each authenticated user's Gemini API key AES-256-GCM encrypted in
 * Cloudflare D1 `settings` (`key = 'byok_gemini_api_key'`), strictly isolated
 * by verified `user_id`. Keys are NEVER returned in responses, logged, or
 * echoed back to the LLM transcript.
 */

import { calmErrorResponse, jsonResponse } from "./retry.ts";
import type { Env } from "./types.ts";

export const BYOK_SETTING_KEY = "byok_gemini_api_key";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveByokKey(secret: string): Promise<CryptoKey> {
  // Domain-separated from OAuth token cookie key (`lc-gtok:`).
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`lc-byok:${secret}`));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export function validateGeminiApiKeyFormat(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (trimmed.length < 16 || trimmed.length > 256) return false;
  // Reject whitespace or ASCII control characters.
  return !/[\s\x00-\x1f\x7f]/.test(trimmed);
}

export async function encryptSecret(plaintext: string, secret: string): Promise<string> {
  const key = await deriveByokKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(plaintext));
  return `${toBase64Url(iv)}.${toBase64Url(new Uint8Array(cipherBuf))}`;
}

export async function decryptSecret(encoded: string, secret: string): Promise<string | null> {
  const dot = encoded.indexOf(".");
  if (dot <= 0) return null;
  try {
    const iv = fromBase64Url(encoded.slice(0, dot));
    const ciphertext = fromBase64Url(encoded.slice(dot + 1));
    if (iv.length === 0 || ciphertext.length === 0) return null;
    const key = await deriveByokKey(secret);
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      ciphertext as BufferSource,
    );
    return decoder.decode(plainBuf);
  } catch {
    return null;
  }
}

export async function saveUserGeminiKey(
  db: D1Database,
  userId: string,
  apiKey: string,
  secret: string,
  nowIso = new Date().toISOString(),
): Promise<void> {
  const encrypted = await encryptSecret(apiKey.trim(), secret);
  await db
    .prepare(
      `INSERT INTO settings (user_id, key, value_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    )
    .bind(userId, BYOK_SETTING_KEY, JSON.stringify(encrypted), nowIso)
    .run();
}

export async function getUserGeminiKey(
  db: D1Database,
  userId: string,
  secret: string,
): Promise<string | null> {
  const row = await db
    .prepare("SELECT value_json FROM settings WHERE user_id = ? AND key = ?")
    .bind(userId, BYOK_SETTING_KEY)
    .first<{ value_json: string }>();
  if (!row?.value_json) return null;
  try {
    const encoded = JSON.parse(row.value_json) as unknown;
    if (typeof encoded !== "string") return null;
    return await decryptSecret(encoded, secret);
  } catch {
    return null;
  }
}

export async function deleteUserGeminiKey(db: D1Database, userId: string): Promise<void> {
  await db
    .prepare("DELETE FROM settings WHERE user_id = ? AND key = ?")
    .bind(userId, BYOK_SETTING_KEY)
    .run();
}

export async function resolveGeminiApiKey(
  env: Env,
  userId: string,
): Promise<{ apiKey: string; source: "byok" | "server" } | null> {
  if (env.DB && env.SESSION_SECRET) {
    try {
      const userKey = await getUserGeminiKey(env.DB, userId, env.SESSION_SECRET);
      if (userKey) return { apiKey: userKey, source: "byok" };
    } catch {
      // Fall through cleanly to optional server fallback.
    }
  }
  const fallback = env.GEMINI_API_KEY?.trim();
  if (fallback) {
    return { apiKey: fallback, source: "server" };
  }
  return null;
}

export async function handleByokStatus(env: Env, userId: string): Promise<Response> {
  const resolved = await resolveGeminiApiKey(env, userId);
  return jsonResponse({
    configured: Boolean(resolved),
    source: resolved ? resolved.source : "none",
  });
}

export async function handleByokSave(request: Request, env: Env, userId: string): Promise<Response> {
  if (!env.SESSION_SECRET || !env.DB) {
    return calmErrorResponse(
      "byok_not_configured",
      "Encrypted key storage is not ready on this environment yet.",
      503,
      true,
    );
  }

  let body: { api_key?: unknown };
  try {
    body = (await request.json()) as { api_key?: unknown };
  } catch {
    return calmErrorResponse("invalid_json", "Please provide a valid Gemini API key.", 400, true);
  }

  if (!validateGeminiApiKeyFormat(body.api_key)) {
    return calmErrorResponse(
      "invalid_api_key",
      "That does not look like a valid Gemini API key. Please check and try again.",
      400,
      true,
    );
  }

  await saveUserGeminiKey(env.DB, userId, body.api_key, env.SESSION_SECRET);
  // Never echo the key back.
  return jsonResponse({ ok: true, configured: true, source: "byok" });
}

export async function handleByokDelete(env: Env, userId: string): Promise<Response> {
  if (!env.DB) {
    return calmErrorResponse("db_unavailable", "Database is temporarily unavailable.", 503, true);
  }
  await deleteUserGeminiKey(env.DB, userId);
  return jsonResponse({ ok: true, configured: false, source: "none" });
}
