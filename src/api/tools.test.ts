import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { BYOK_SETTING_KEY } from "./byok.ts";
import { ALL_TOOL_NAMES, createToolDispatcher } from "./tools.ts";

function makeMockSettingsD1() {
  const rows = new Map<string, string>();
  const db = {
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          args = values;
          return stmt;
        },
        async first<T>() {
          if (sql.includes("SELECT value_json FROM settings")) {
            const val = rows.get(`${args[0]}::${args[1]}`);
            return (val !== undefined ? { value_json: val } : null) as T | null;
          }
          return null;
        },
        async all<T>() {
          if (sql.includes("SELECT key, value_json FROM settings")) {
            const prefix = `${args[0]}::`;
            const results = [];
            for (const [k, v] of rows.entries()) {
              if (k.startsWith(prefix)) {
                results.push({ key: k.slice(prefix.length), value_json: v });
              }
            }
            return { results: results as T[] };
          }
          return { results: [] as T[] };
        },
        async run() {
          if (sql.includes("INSERT INTO settings")) {
            rows.set(`${args[0]}::${args[1]}`, String(args[2]));
          }
          return { success: true };
        },
      };
      return stmt;
    },
  };
  return db as unknown as D1Database;
}

describe("tools.ts — 9-tool dispatch registry & Activity Trace", () => {
  it("recognizes all 9 contract tool names", () => {
    assert.equal(ALL_TOOL_NAMES.length, 9);
  });

  it("dispatches multi-intent batch with mocked Track A tools and formats Activity Trace", async () => {
    const seenUsers: string[] = [];
    const dispatch = createToolDispatcher({
      handlers: {
        memory: async (_args, ctx) => {
          seenUsers.push(ctx.userId);
          return {
            ok: true,
            verb: "Logged",
            target: "life_logs",
            summary: "Saved low-energy note",
            trust_tag: "your_data",
            undo_id: "chg_001",
            result: { ok: true, record_id: "log_1" },
          };
        },
        search_evidence: async (_args, ctx) => {
          seenUsers.push(ctx.userId);
          return {
            ok: true,
            verb: "Searched",
            target: "jivan_vidya_kb",
            summary: "Matched reflection on calm attention",
            trust_tag: "jivan_vidya",
            timestamp: "D3 · 01:04:45–01:06:10",
            source_url: "https://www.youtube.com/watch?v=example&t=3885",
            result: { ok: true, cards: [{ id: "jv_d3_1" }] },
          };
        },
      },
    });

    const outcome = await dispatch.executeBatch(
      "turn_1",
      [
        { call_id: "c1", name: "memory", arguments: { action: "create", target_table: "life_logs" } },
        { call_id: "c2", name: "search_evidence", arguments: { query: "thak" } },
      ],
      { userId: "google:verified-user", db: makeMockSettingsD1() },
    );

    assert.deepEqual(seenUsers, ["google:verified-user", "google:verified-user"]);
    assert.equal(outcome.results.length, 2);
    assert.equal(outcome.activity_group.turn_id, "turn_1");
    assert.ok(outcome.activity_group.summary_label.startsWith("Updated 2 things"));
    assert.equal(outcome.activity_group.items[0].undo_id, "chg_001");
    assert.equal(outcome.activity_group.items[1].trust_tag, "jivan_vidya");
    assert.equal(outcome.activity_group.items[1].timestamp, "D3 · 01:04:45–01:06:10");
    assert.ok(outcome.activity_group.items[1].source_url?.startsWith("https://www.youtube.com/"));
  });

  it("scrubs secret values from ask_ui_input responses and Activity Trace", async () => {
    const dispatch = createToolDispatcher({
      handlers: {
        ask_ui_input: async () => ({
          ok: true,
          verb: "Asked UI",
          target: "secret_input",
          summary: "Requested private API key",
          trust_tag: "your_data",
          result: {
            request_id: "req_1",
            submitted: true,
            value: "TOP_SECRET_DO_NOT_LEAK",
            stored_in_keyring: true,
          },
        }),
      },
    });

    const outcome = await dispatch.executeBatch(
      "turn_secret",
      [
        {
          call_id: "c_sec",
          name: "ask_ui_input",
          arguments: { request_id: "req_1", input_type: "secret", prompt: "Paste key", is_secret: true },
        },
      ],
      { userId: "google:verified-user", db: makeMockSettingsD1() },
    );

    const serialized = JSON.stringify(outcome);
    assert.equal(serialized.includes("TOP_SECRET_DO_NOT_LEAK"), false);
    assert.equal((outcome.results[0].result as Record<string, unknown>).value, null);
  });

  it("blocks access to byok_gemini_api_key through manage_settings tool calls", async () => {
    const db = makeMockSettingsD1();
    await db
      .prepare("INSERT INTO settings (user_id, key, value_json, updated_at) VALUES (?, ?, ?, ?)")
      .bind("google:u1", BYOK_SETTING_KEY, '"enc-blob"', "2027-01-01T00:00:00Z")
      .run();

    const dispatch = createToolDispatcher();
    const res = await dispatch.executeBatch(
      "turn_sec",
      [
        { call_id: "c1", name: "manage_settings", arguments: { action: "get", key: BYOK_SETTING_KEY } },
        { call_id: "c2", name: "manage_settings", arguments: { action: "set", key: "tone", value: "calm" } },
        { call_id: "c3", name: "manage_settings", arguments: { action: "list" } },
      ],
      { userId: "google:u1", db },
    );

    assert.equal(res.results[0].is_error, true);
    assert.equal(res.results[1].is_error, false);
    assert.equal(res.results[2].is_error, false);
    const listSerialized = JSON.stringify(res.results[2].result);
    assert.equal(listSerialized.includes("enc-blob"), false);
    assert.equal(listSerialized.includes(BYOK_SETTING_KEY), false);
    assert.equal(listSerialized.includes("calm"), true);
  });

  it("handles unknown tool, unwired tool, and unexpected handler throw calmly", async () => {
    const dispatch = createToolDispatcher({
      handlers: {
        run_math: async () => {
          throw new Error("internal boom stack trace");
        },
      },
    });

    const outcome = await dispatch.executeBatch(
      "turn_err",
      [
        { call_id: "c1", name: "drop_database", arguments: {} },
        { call_id: "c2", name: "manage_alert", arguments: { action: "list" } },
        { call_id: "c3", name: "run_math", arguments: { operation: "avg" } },
      ],
      { userId: "google:u1", db: makeMockSettingsD1() },
    );

    assert.equal(outcome.results[0].is_error, true);
    assert.equal(outcome.results[1].is_error, true);
    assert.equal(outcome.results[2].is_error, true);
    assert.equal(JSON.stringify(outcome).includes("internal boom"), false);
  });

  it("handles manage_settings get, missing key, unsupported action, and missing db", async () => {
    const db = makeMockSettingsD1();
    const dispatch = createToolDispatcher();

    const noDb = await dispatch.executeBatch(
      "t_nodb",
      [{ call_id: "c1", name: "manage_settings", arguments: { action: "list" } }],
      { userId: "google:u1" },
    );
    assert.equal(noDb.results[0].is_error, true);

    await dispatch.executeBatch(
      "t_set",
      [{ call_id: "c1", name: "manage_settings", arguments: { action: "set", key: "day_mode", value: "good" } }],
      { userId: "google:u1", db },
    );

    const res = await dispatch.executeBatch(
      "t_edge",
      [
        { call_id: "c1", name: "manage_settings", arguments: { action: "get", key: "day_mode" } },
        { call_id: "c2", name: "manage_settings", arguments: { action: "get" } },
        { call_id: "c3", name: "manage_settings", arguments: { action: "set" } },
        { call_id: "c4", name: "manage_settings", arguments: { action: "wipe_all" } },
      ],
      { userId: "google:u1", db },
    );
    assert.equal(res.results[0].is_error, false);
    assert.equal((res.results[0].result as Record<string, unknown>).value, "good");
    assert.equal(res.results[1].is_error, true);
    assert.equal(res.results[2].is_error, true);
    assert.equal(res.results[3].is_error, true);
  });

  it("survives corrupted JSON rows in D1 settings without crashing get or list", async () => {
    const db = makeMockSettingsD1();
    await db
      .prepare("INSERT INTO settings (user_id, key, value_json, updated_at) VALUES (?, ?, ?, ?)")
      .bind("google:u1", "bad_row", "{corrupted", "2027-01-01T00:00:00Z")
      .run();
    await db
      .prepare("INSERT INTO settings (user_id, key, value_json, updated_at) VALUES (?, ?, ?, ?)")
      .bind("google:u1", "good_row", '"calm"', "2027-01-01T00:00:00Z")
      .run();

    const dispatch = createToolDispatcher();
    const res = await dispatch.executeBatch(
      "t_corrupt",
      [
        { call_id: "c1", name: "manage_settings", arguments: { action: "get", key: "bad_row" } },
        { call_id: "c2", name: "manage_settings", arguments: { action: "list" } },
      ],
      { userId: "google:u1", db },
    );
    assert.equal(res.results[0].is_error, false);
    assert.equal((res.results[0].result as Record<string, unknown>).value, null);
    assert.equal(res.results[1].is_error, false);
    assert.deepEqual((res.results[1].result as Record<string, unknown>).settings, { good_row: "calm" });
  });
});
