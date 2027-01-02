import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BYOK_SETTING_KEY,
  decryptSecret,
  deleteUserGeminiKey,
  encryptSecret,
  handleByokDelete,
  handleByokSave,
  handleByokStatus,
  resolveGeminiApiKey,
  saveUserGeminiKey,
  validateGeminiApiKeyFormat,
} from "./byok.ts";
import type { Env } from "./types.ts";

const TEST_SECRET = "super-secret-session-signing-key-32bytes!";

/** Minimal in-memory D1 mock supporting `settings` table CRUD scoped by user_id. */
function makeMockSettingsD1() {
  const rows = new Map<string, { user_id: string; key: string; value_json: string; updated_at: string }>();
  const keyOf = (userId: string, key: string) => `${userId}::${key}`;

  const db = {
    _rows: rows,
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          args = values;
          return stmt;
        },
        async first<T>() {
          if (sql.includes("SELECT value_json FROM settings")) {
            const row = rows.get(keyOf(String(args[0]), String(args[1])));
            return (row ? { value_json: row.value_json } : null) as T | null;
          }
          if (sql.includes("SELECT 1")) {
            const row = rows.get(keyOf(String(args[0]), String(args[1])));
            return (row ? { present: 1 } : null) as T | null;
          }
          return null;
        },
        async run() {
          if (sql.includes("INSERT INTO settings")) {
            const [userId, key, valueJson, updatedAt] = args.map(String);
            rows.set(keyOf(userId, key), {
              user_id: userId,
              key,
              value_json: valueJson,
              updated_at: updatedAt,
            });
            return { success: true };
          }
          if (sql.includes("DELETE FROM settings")) {
            rows.delete(keyOf(String(args[0]), String(args[1])));
            return { success: true };
          }
          return { success: true };
        },
      };
      return stmt;
    },
  };

  return db as unknown as D1Database & { _rows: typeof rows };
}

function makeEnv(db: D1Database, overrides: Partial<Env> = {}): Env {
  return {
    ASSETS: { fetch: async () => new Response("ok") } as unknown as Fetcher,
    DB: db,
    SESSION_SECRET: TEST_SECRET,
    ...overrides,
  };
}

describe("byok.ts — key validation & AES-256-GCM encryption", () => {
  it("validates Gemini API key format safely", () => {
    assert.equal(validateGeminiApiKeyFormat("AIzaSyD-1234567890abcdef"), true);
    assert.equal(validateGeminiApiKeyFormat(""), false);
    assert.equal(validateGeminiApiKeyFormat("   "), false);
    assert.equal(validateGeminiApiKeyFormat("short"), false);
    assert.equal(validateGeminiApiKeyFormat("AIzaSyD-bad\nkey-1234567890"), false);
    assert.equal(validateGeminiApiKeyFormat(null as unknown as string), false);
  });

  it("encrypts and decrypts secrets and fails closed on tampering or wrong secret", async () => {
    const rawKey = "AIzaSyTestSecretKey_1234567890";
    const encrypted = await encryptSecret(rawKey, TEST_SECRET);
    assert.notEqual(encrypted, rawKey);
    assert.equal(encrypted.includes(rawKey), false);

    assert.equal(await decryptSecret(encrypted, TEST_SECRET), rawKey);
    assert.equal(await decryptSecret(encrypted, "wrong-secret-key-000000000000000"), null);
    assert.equal(await decryptSecret("not-dot-separated", TEST_SECRET), null);
    assert.equal(await decryptSecret(".cipher", TEST_SECRET), null);
    assert.equal(await decryptSecret(`${encrypted}x`, TEST_SECRET), null);
  });
});

describe("byok.ts — D1 per-user isolation & resolution", () => {
  it("stores encrypted key in D1 and isolates strictly by user_id", async () => {
    const db = makeMockSettingsD1();
    const keyA = "AIzaSyUserA_Key_1234567890";
    const keyB = "AIzaSyUserB_Key_0987654321";

    await saveUserGeminiKey(db, "google:userA", keyA, TEST_SECRET, "2027-01-01T00:00:00Z");
    await saveUserGeminiKey(db, "google:userB", keyB, TEST_SECRET, "2027-01-01T00:00:00Z");

    const rawRowA = db._rows.get(`google:userA::${BYOK_SETTING_KEY}`);
    assert.ok(rawRowA);
    assert.equal(rawRowA.value_json.includes(keyA), false);

    const resolvedA = await resolveGeminiApiKey(makeEnv(db), "google:userA");
    const resolvedB = await resolveGeminiApiKey(makeEnv(db), "google:userB");
    assert.deepEqual(resolvedA, { apiKey: keyA, source: "byok" });
    assert.deepEqual(resolvedB, { apiKey: keyB, source: "byok" });

    // Deleting User A's key does not affect User B.
    await deleteUserGeminiKey(db, "google:userA");
    assert.equal(await resolveGeminiApiKey(makeEnv(db), "google:userA"), null);
    assert.deepEqual(await resolveGeminiApiKey(makeEnv(db), "google:userB"), {
      apiKey: keyB,
      source: "byok",
    });
  });

  it("falls back to env.GEMINI_API_KEY when user has no BYOK key", async () => {
    const db = makeMockSettingsD1();
    const env = makeEnv(db, { GEMINI_API_KEY: "AIzaSyServerFallback_123456789" });
    const resolved = await resolveGeminiApiKey(env, "google:userC");
    assert.deepEqual(resolved, { apiKey: "AIzaSyServerFallback_123456789", source: "server" });
  });
});

describe("byok.ts — HTTP route handlers (never echo keys)", () => {
  it("supports status, save, and delete without returning key material", async () => {
    const db = makeMockSettingsD1();
    const env = makeEnv(db);
    const userId = "google:prince";
    const secretKey = "AIzaSyPrincePrivateKey_99999999";

    const beforeRes = await handleByokStatus(env, userId);
    assert.equal(beforeRes.status, 200);
    assert.deepEqual(await beforeRes.json(), { configured: false, source: "none" });

    const invalidRes = await handleByokSave(
      new Request("https://example.com/api/settings/gemini-key", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: "tiny" }),
      }),
      env,
      userId,
    );
    assert.equal(invalidRes.status, 400);

    const badJsonRes = await handleByokSave(
      new Request("https://example.com/api/settings/gemini-key", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: "{bad-json",
      }),
      env,
      userId,
    );
    assert.equal(badJsonRes.status, 400);

    const saveRes = await handleByokSave(
      new Request("https://example.com/api/settings/gemini-key", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: secretKey }),
      }),
      env,
      userId,
    );
    assert.equal(saveRes.status, 200);
    const saveText = await saveRes.text();
    assert.equal(saveText.includes(secretKey), false);
    assert.deepEqual(JSON.parse(saveText), { ok: true, configured: true, source: "byok" });

    const afterRes = await handleByokStatus(env, userId);
    const afterText = await afterRes.text();
    assert.equal(afterText.includes(secretKey), false);
    assert.deepEqual(JSON.parse(afterText), { configured: true, source: "byok" });

    const delRes = await handleByokDelete(env, userId);
    assert.equal(delRes.status, 200);
    assert.deepEqual(await delRes.json(), { ok: true, configured: false, source: "none" });
  });

  it("fails closed with 503 when SESSION_SECRET is missing", async () => {
    const db = makeMockSettingsD1();
    const env = makeEnv(db, { SESSION_SECRET: undefined });
    const res = await handleByokSave(
      new Request("https://example.com/api/settings/gemini-key", {
        method: "PUT",
        body: JSON.stringify({ api_key: "AIzaSyValidKey_1234567890" }),
      }),
      env,
      "google:prince",
    );
    assert.equal(res.status, 503);
  });
});
