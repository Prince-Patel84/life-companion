import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildLiveToolDeclarations,
  createLiveSession,
  GEMINI_LIVE_MODEL,
  GeminiQuotaError,
  GeminiUpstreamError,
  generateTextFallbackReply,
  GOOGLE_STUN_URL,
  isQuotaErrorPayload,
  JANAKBHAI_GUJARATI_SYSTEM_INSTRUCTION,
} from "./gemini.ts";

const noopSleep = async () => {};

describe("gemini.ts — persona, tool declarations & quota detection", () => {
  it("defines calm 1.25x Gujarati persona without filler spam, answer-first guidance, and emergency contact memory", () => {
    const text = JANAKBHAI_GUJARATI_SYSTEM_INSTRUCTION;
    assert.ok(text.includes("1.25"));
    assert.equal(text.includes("ઠીક છે ને?"), false);
    assert.equal(text.includes("વાત પહોંચે છે?"), false);
    assert.ok(text.includes("બસ સાંભળો"));
    assert.ok(text.toLowerCase().includes("does not know the answer"));
    assert.ok(text.toLowerCase().includes("emergency contact"));
    assert.ok(text.toLowerCase().includes("crisis"));
    assert.ok(text.toLowerCase().includes("give first"));
  });

  it("declares all 9 tool contracts as function declarations", () => {
    const decls = buildLiveToolDeclarations();
    assert.equal(decls.length, 9);
    const names = decls.map((d) => d.name);
    for (const expected of [
      "memory",
      "smart_search",
      "run_math",
      "manage_alert",
      "manage_settings",
      "search_evidence",
      "ingest_file",
      "ask_ui_input",
      "manage_calendar",
    ] as const) {
      assert.ok(names.includes(expected), `missing tool declaration: ${expected}`);
      const d = decls.find((x) => x.name === expected);
      assert.equal(d?.type, "function");
    }
  });

  it("detects quota errors across HTTP status and error payloads", () => {
    assert.equal(isQuotaErrorPayload(429, "{}"), true);
    assert.equal(isQuotaErrorPayload(400, '{"error":{"status":"RESOURCE_EXHAUSTED"}}'), true);
    assert.equal(isQuotaErrorPayload(403, '{"error":{"code":"quota_exceeded"}}'), true);
    assert.equal(isQuotaErrorPayload(500, '{"error":{"message":"internal"}}'), false);
  });
});

describe("gemini.ts — createLiveSession (mocked v1beta)", () => {
  it("creates interaction with store=false and mints ephemeral auth_token", async () => {
    const calls: Array<{ url: string; body?: Record<string, unknown>; headers?: Record<string, string> }> = [];
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      calls.push({ url, body, headers });
      if (url.endsWith("/v1beta/interactions")) {
        return new Response(JSON.stringify({ id: "int_abc123" }), { status: 200 });
      }
      if (url.endsWith("/v1beta/interactions/int_abc123/auth_tokens")) {
        return new Response(JSON.stringify({ auth_token: "auth_tokens/ephemeral_xyz" }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const result = await createLiveSession("AIzaSyFakeKey_1234567890", {}, { fetchFn, sleepFn: noopSleep });
    assert.equal(result.interaction_id, "int_abc123");
    assert.equal(result.auth_token, "auth_tokens/ephemeral_xyz");
    assert.equal(result.model, GEMINI_LIVE_MODEL);
    assert.equal(result.stun_url, GOOGLE_STUN_URL);
    assert.equal(result.quota_fallback, false);
    assert.equal(JSON.stringify(result).includes("AIzaSyFakeKey_1234567890"), false);

    assert.equal(calls.length, 2);
    assert.equal(calls[0].body?.model, "gemini-live-1");
    assert.equal(calls[0].body?.store, false);
    const genCfg = calls[0].body?.generation_config as Record<string, unknown>;
    assert.equal(genCfg.thinking_level, "low");
    assert.ok(Array.isArray(genCfg.speech_config));
  });

  it("retries transient 503 up to 3 times and recovers quietly", async () => {
    let attempts = 0;
    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/v1beta/interactions")) {
        attempts += 1;
        if (attempts <= 2) {
          return new Response(JSON.stringify({ error: "unavailable" }), { status: 503 });
        }
        return new Response(JSON.stringify({ id: "int_retry_ok" }), { status: 200 });
      }
      return new Response(JSON.stringify({ auth_token: "auth_tokens/ok" }), { status: 200 });
    };

    const result = await createLiveSession("AIzaSyFakeKey_1234567890", {}, { fetchFn, sleepFn: noopSleep });
    assert.equal(result.interaction_id, "int_retry_ok");
    assert.equal(attempts, 3);
  });

  it("throws calm GeminiQuotaError immediately on 429 without burning retries", async () => {
    let attempts = 0;
    const fetchFn: typeof fetch = async () => {
      attempts += 1;
      return new Response(
        JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "raw quota dump" } }),
        { status: 429 },
      );
    };

    await assert.rejects(
      () => createLiveSession("AIzaSyFakeKey_1234567890", {}, { fetchFn, sleepFn: noopSleep }),
      (err: unknown) => {
        assert.ok(err instanceof GeminiQuotaError);
        assert.equal(err.fallback, "keyboard");
        assert.equal(err.message.includes("raw quota dump"), false);
        return true;
      },
    );
    assert.equal(attempts, 1);
  });

  it("throws calm GeminiUpstreamError when token or id is missing", async () => {
    const fetchFn: typeof fetch = async (input) => {
      if (String(input).endsWith("/v1beta/interactions")) {
        return new Response(JSON.stringify({ id: "int_no_tok" }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    };

    await assert.rejects(
      () => createLiveSession("AIzaSyFakeKey_1234567890", {}, { fetchFn, sleepFn: noopSleep }),
      (err: unknown) => err instanceof GeminiUpstreamError,
    );
  });

  it("handles network failures, missing interaction id, non-quota HTTP errors, and token 429 cleanly", async () => {
    const netFail: typeof fetch = async () => {
      throw new TypeError("network down");
    };
    await assert.rejects(
      () => createLiveSession("AIzaSyFakeKey_1234567890", {}, { fetchFn: netFail, sleepFn: noopSleep }),
      (err: unknown) => err instanceof GeminiUpstreamError && err.code === "gemini_unreachable",
    );

    const noId: typeof fetch = async () => new Response(JSON.stringify({}), { status: 200 });
    await assert.rejects(
      () => createLiveSession("AIzaSyFakeKey_1234567890", {}, { fetchFn: noId, sleepFn: noopSleep }),
      (err: unknown) => err instanceof GeminiUpstreamError && err.code === "live_missing_id",
    );

    const badReq: typeof fetch = async () => new Response(JSON.stringify({ error: "bad key" }), { status: 400 });
    await assert.rejects(
      () => createLiveSession("AIzaSyFakeKey_1234567890", {}, { fetchFn: badReq, sleepFn: noopSleep }),
      (err: unknown) => err instanceof GeminiUpstreamError && err.code === "live_create_failed",
    );

    const tokQuota: typeof fetch = async (input) => {
      if (String(input).endsWith("/v1beta/interactions")) {
        return new Response(JSON.stringify({ id: "int_tq" }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED" } }), { status: 403 });
    };
    await assert.rejects(
      () => createLiveSession("AIzaSyFakeKey_1234567890", {}, { fetchFn: tokQuota, sleepFn: noopSleep }),
      (err: unknown) => err instanceof GeminiQuotaError,
    );

    const chatBad: typeof fetch = async () => new Response("bad", { status: 400 });
    await assert.rejects(
      () => generateTextFallbackReply("AIzaSyFakeKey_1234567890", "hi", [], {}, { fetchFn: chatBad, sleepFn: noopSleep }),
      (err: unknown) => err instanceof GeminiUpstreamError && err.code === "chat_failed",
    );
  });
});

describe("gemini.ts — generateTextFallbackReply (mocked)", () => {
  it("returns Gujarati text reply cleanly and handles 429 quota fallback", async () => {
    const okFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: "બોલો, આજે દિવસ કેવો ગયો?" }],
              },
            },
          ],
        }),
        { status: 200 },
      );

    const reply = await generateTextFallbackReply(
      "AIzaSyFakeKey_1234567890",
      "આજે થોડો થાક લાગ્યો છે.",
      [],
      {},
      { fetchFn: okFetch, sleepFn: noopSleep },
    );
    assert.equal(reply.reply_text, "બોલો, આજે દિવસ કેવો ગયો?");
    assert.equal(reply.fallback_mode, true);

    const quotaFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED" } }), { status: 429 });
    await assert.rejects(
      () =>
        generateTextFallbackReply(
          "AIzaSyFakeKey_1234567890",
          "hello",
          [],
          {},
          { fetchFn: quotaFetch, sleepFn: noopSleep },
        ),
      (err: unknown) => err instanceof GeminiQuotaError,
    );
  });
});
