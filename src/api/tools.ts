/**
 * Track B — 9-Tool Dispatch Registry & Activity Trace Formatter (Issue #10).
 *
 * Strictly validates tool names against the locked contracts (`src/contracts/tools.py`),
 * injects the verified session `user_id`, scrubs secrets from `ask_ui_input`,
 * blocks access to `byok_gemini_api_key` through `manage_settings`, and formats
 * compact collapsible Activity Trace receipts (`ToolActivityGroup`).
 */

import { BYOK_SETTING_KEY } from "./byok.ts";
import type {
  ToolActivityGroup,
  ToolActivityItem,
  ToolCallInput,
  ToolCallResult,
  ToolName,
  TrustTag,
} from "./types.ts";

export const ALL_TOOL_NAMES: readonly ToolName[] = [
  "memory",
  "smart_search",
  "run_math",
  "manage_alert",
  "manage_settings",
  "search_evidence",
  "ingest_file",
  "ask_ui_input",
  "manage_calendar",
] as const;

const TOOL_NAME_SET = new Set<string>(ALL_TOOL_NAMES);

export interface ToolContext {
  userId: string;
  db?: D1Database;
}

export interface ToolHandlerOutput {
  ok: boolean;
  verb: string;
  target: string;
  summary: string;
  delta?: string | null;
  trust_tag?: TrustTag;
  source_url?: string | null;
  timestamp?: string | null;
  undo_id?: string | null;
  status?: "ok" | "error" | "abstained";
  result: Record<string, unknown>;
}

export type ToolHandler = (
  args: Record<string, unknown>,
  ctx: ToolContext,
) => Promise<ToolHandlerOutput>;

export interface DispatcherOptions {
  handlers?: Partial<Record<ToolName, ToolHandler>>;
}

function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function defaultManageSettingsHandler(
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolHandlerOutput> {
  if (!ctx.db) {
    return {
      ok: false,
      verb: "Settings",
      target: "settings",
      summary: "Database is not available right now.",
      status: "error",
      result: { ok: false, error: "db_unavailable" },
    };
  }

  const action = String(args.action ?? "");
  const key = typeof args.key === "string" ? args.key.trim() : "";

  if (key === BYOK_SETTING_KEY) {
    return {
      ok: false,
      verb: "Blocked",
      target: "settings",
      summary: "Protected API key cannot be accessed through tool calls.",
      status: "error",
      result: { ok: false, error: "protected_setting" },
    };
  }

  if (action === "get") {
    if (!key) {
      return {
        ok: false,
        verb: "Settings",
        target: "settings",
        summary: "Missing setting key.",
        status: "error",
        result: { ok: false, error: "missing_key" },
      };
    }
    const row = await ctx.db
      .prepare("SELECT value_json FROM settings WHERE user_id = ? AND key = ?")
      .bind(ctx.userId, key)
      .first<{ value_json: string }>();
    const value = row?.value_json ? safeJsonParse(row.value_json) : null;
    return {
      ok: true,
      verb: "Read",
      target: `settings.${key}`,
      summary: value === null ? `No value saved for ${key}` : `Loaded ${key}`,
      result: { ok: true, key, value },
    };
  }

  if (action === "set") {
    if (!key) {
      return {
        ok: false,
        verb: "Settings",
        target: "settings",
        summary: "Missing setting key.",
        status: "error",
        result: { ok: false, error: "missing_key" },
      };
    }
    const nowIso = new Date().toISOString();
    await ctx.db
      .prepare(
        `INSERT INTO settings (user_id, key, value_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .bind(ctx.userId, key, JSON.stringify(args.value ?? null), nowIso)
      .run();
    return {
      ok: true,
      verb: "Updated",
      target: `settings.${key}`,
      summary: `Saved ${key}`,
      result: { ok: true, key, value: args.value ?? null },
    };
  }

  if (action === "list") {
    const res = await ctx.db
      .prepare("SELECT key, value_json FROM settings WHERE user_id = ?")
      .bind(ctx.userId)
      .all<{ key: string; value_json: string }>();
    const settings: Record<string, unknown> = {};
    for (const row of res.results ?? []) {
      if (row.key === BYOK_SETTING_KEY) continue;
      const parsed = safeJsonParse(row.value_json);
      if (parsed !== null) settings[row.key] = parsed;
    }
    return {
      ok: true,
      verb: "Listed",
      target: "settings",
      summary: `Loaded ${Object.keys(settings).length} preferences`,
      result: { ok: true, settings },
    };
  }

  return {
    ok: false,
    verb: "Settings",
    target: "settings",
    summary: `Unsupported settings action: ${action || "none"}`,
    status: "error",
    result: { ok: false, error: "unsupported_action" },
  };
}

function scrubSecretIfNeeded(
  toolName: string,
  args: Record<string, unknown>,
  result: Record<string, unknown>,
): Record<string, unknown> {
  if (toolName === "ask_ui_input" && args.is_secret === true) {
    return {
      ...result,
      value: null,
      stored_in_keyring: Boolean(result.stored_in_keyring ?? true),
    };
  }
  return result;
}

export function createToolDispatcher(options: DispatcherOptions = {}) {
  const registry: Partial<Record<ToolName, ToolHandler>> = {
    manage_settings: defaultManageSettingsHandler,
    ...options.handlers,
  };

  async function executeBatch(
    turnId: string,
    calls: ToolCallInput[],
    ctx: ToolContext,
  ): Promise<{ results: ToolCallResult[]; activity_group: ToolActivityGroup }> {
    const items: ToolActivityItem[] = [];
    const results: ToolCallResult[] = [];
    let totalDurationMs = 0;

    for (let i = 0; i < calls.length; i++) {
      const call = calls[i];
      const start = Date.now();
      const itemId = `${turnId}_${i + 1}`;

      if (!TOOL_NAME_SET.has(call.name)) {
        const duration = Date.now() - start;
        totalDurationMs += duration;
        items.push({
          id: itemId,
          tool_name: "memory",
          verb: "Blocked",
          target: call.name,
          summary: "Unknown tool requested.",
          trust_tag: "your_data",
          duration_ms: duration,
          status: "error",
        });
        results.push({
          event_type: "function_result",
          call_id: call.call_id,
          name: call.name,
          is_error: true,
          result: { ok: false, error: "unknown_tool" },
        });
        continue;
      }

      const toolName = call.name as ToolName;
      const handler = registry[toolName];
      if (!handler) {
        const duration = Date.now() - start;
        totalDurationMs += duration;
        items.push({
          id: itemId,
          tool_name: toolName,
          verb: "Pending",
          target: toolName,
          summary: `${toolName} is not wired yet.`,
          trust_tag: toolName === "search_evidence" ? "jivan_vidya" : "your_data",
          duration_ms: duration,
          status: "error",
        });
        results.push({
          event_type: "function_result",
          call_id: call.call_id,
          name: toolName,
          is_error: true,
          result: { ok: false, error: "tool_not_wired" },
        });
        continue;
      }

      try {
        const out = await handler(call.arguments ?? {}, ctx);
        const duration = Date.now() - start;
        totalDurationMs += duration;
        const safeResult = scrubSecretIfNeeded(toolName, call.arguments ?? {}, out.result);
        const status = out.status ?? (out.ok ? "ok" : "error");
        items.push({
          id: itemId,
          tool_name: toolName,
          verb: out.verb,
          target: out.target,
          summary: out.summary,
          delta: out.delta ?? null,
          trust_tag: out.trust_tag ?? (toolName === "search_evidence" ? "jivan_vidya" : "your_data"),
          source_url: out.source_url ?? null,
          timestamp: out.timestamp ?? null,
          duration_ms: duration,
          status,
          undo_id: out.undo_id ?? null,
        });
        results.push({
          event_type: "function_result",
          call_id: call.call_id,
          name: toolName,
          is_error: status === "error",
          result: safeResult,
        });
      } catch {
        const duration = Date.now() - start;
        totalDurationMs += duration;
        items.push({
          id: itemId,
          tool_name: toolName,
          verb: "Error",
          target: toolName,
          summary: "Tool could not finish right now.",
          trust_tag: toolName === "search_evidence" ? "jivan_vidya" : "your_data",
          duration_ms: duration,
          status: "error",
        });
        results.push({
          event_type: "function_result",
          call_id: call.call_id,
          name: toolName,
          is_error: true,
          result: { ok: false, error: "tool_execution_failed" },
        });
      }
    }

    const okCount = items.filter((item) => item.status === "ok").length;
    const summaryLabel =
      okCount === 1
        ? `Updated 1 thing · ${totalDurationMs}ms`
        : okCount > 1
          ? `Updated ${okCount} things · ${totalDurationMs}ms`
          : `Checked ${items.length} action${items.length === 1 ? "" : "s"} · ${totalDurationMs}ms`;

    return {
      results,
      activity_group: {
        turn_id: turnId,
        summary_label: summaryLabel,
        total_duration_ms: totalDurationMs,
        items,
      },
    };
  }

  return { executeBatch };
}
