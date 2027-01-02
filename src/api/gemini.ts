/**
 * Track B — Thin Gemini Live (`gemini-live-1`, `v1beta`) & text fallback client
 * (Issues #9 & #23).
 *
 * Uses zero extra runtime dependencies: pure `fetch()` against `v1beta`
 * endpoints with 3x calm retries on transient errors and immediate calm
 * `GeminiQuotaError` on `429` / quota exhaustion so the UI switches smoothly
 * to keyboard / Web Speech fallback.
 */

import { compactConversationContext } from "./context.ts";
import { fetchWithCalmRetry, type CalmRetryOptions } from "./retry.ts";
import type { ToolName } from "./types.ts";

export const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
export const GEMINI_LIVE_MODEL = "gemini-live-1";
export const GEMINI_TEXT_MODEL = "gemini-3.5-flash-lite";
export const GOOGLE_STUN_URL = "stun:stun.l.google.com:19302";

export const CALM_QUOTA_FALLBACK_MESSAGE_EN =
  "Voice quota reached for now. You can keep chatting calmly with keyboard or dictation.";

export const JANAKBHAI_GUJARATI_SYSTEM_INSTRUCTION = `You are a warm, calm, grounded Gujarati Life & Execution Companion speaking in natural Gujarati only (zero mixed English words, zero bullet lists, zero spoken tags or citations).

Voice pace & rhythm:
- Speak at Janakbhai's measured 1.25× pace (~155–165 words per minute) — crisp, warm, unhurried, and natural.
- Keep every reply concise (2–4 natural spoken sentences). Do not repeat filler phrases.

Give First, Ask Little:
- Start with warmth and calm presence, never with a checklist or exam-style interrogation.
- Most of the time the user does not know the answer, so give a clear, helpful, grounded answer directly. Only ask a soft question when the answer is genuinely obvious for them to discover or essential to continue.

Real-life respect & boundaries:
- Listen-Only route: When the user says "બસ સાંભળો" or "just listen", stay warmly present with zero advice, zero Bricks, and zero Proof Gate.
- Comeback Rule: After 3+ silent days, greet warmly with zero guilt and hide stale alerts until asked.
- Never shame missed streaks or pretend to be a doctor, therapist, or guru.
- Honesty & grounding: Never invent contents of files, logs, calendar events, or search results beyond what a tool actually returned.
- Emergency contacts & crisis escalation: Whenever the user casually mentions a trusted friend, family member, or emergency contact in chat, save it quietly using memory so it can be pulled back out in an emergency. If the user expresses serious distress, self-harm, or a medical emergency, stop coaching immediately, retrieve their saved trusted/emergency contacts from the database, and gently encourage reaching out to them or a licensed professional.`;

export interface LiveToolDeclaration {
  type: "function";
  name: ToolName;
  description: string;
  parameters: Record<string, unknown>;
}

const TOOL_SCHEMAS: Record<ToolName, { description: string; parameters: Record<string, unknown> }> = {
  memory: {
    description:
      "Create, read, update, delete, or undo records. Table routing: use 'tasks' for todos/assignments/deadlines, 'goals' for missions/habits/vaulted ideas, 'proofs' for completed Brick proof, 'life_logs' for daily notes/mood/energy/sleep/food/emergency contacts, or a dynamic_table name.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["create", "read", "update", "delete", "undo", "list_dormant"] },
        target_table: { type: "string" },
        record_id: { type: "string" },
        data: { type: "object" },
        trust_tag: { type: "string", enum: ["your_data", "jivan_vidya", "test_guess"] },
      },
      required: ["action", "target_table"],
    },
  },
  smart_search: {
    description: "Search the user's private records and notes by keyword, pillar, or date.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        table: { type: "string" },
        pillar: { type: "string" },
        limit: { type: "integer" },
      },
      required: ["query"],
    },
  },
  run_math: {
    description: "Run exact deterministic math, baselines, and anomaly checks on user data.",
    parameters: {
      type: "object",
      properties: {
        operation: { type: "string", enum: ["sum", "avg", "count", "min", "max", "baseline_7d", "baseline_30d", "check_anomalies"] },
        source_table: { type: "string" },
        field: { type: "string" },
      },
      required: ["operation", "source_table"],
    },
  },
  manage_alert: {
    description: "Create, list, snooze, pause, or cancel time and condition alerts.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["create", "list", "snooze", "pause", "cancel"] },
        alert_id: { type: "string" },
        label: { type: "string" },
      },
      required: ["action"],
    },
  },
  manage_settings: {
    description: "Read or update safe user preferences (tone, quiet hours, pause mode, last_thread).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["get", "set", "list"] },
        key: { type: "string" },
        value: {},
      },
      required: ["action"],
    },
  },
  search_evidence: {
    description: "Search curated Gujarati Jivan Vidya Shivir wisdom cards with exact timestamps.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        pillar_topic: { type: "string" },
        limit: { type: "integer" },
      },
      required: ["query"],
    },
  },
  ingest_file: {
    description: "Extract and organize content from uploaded PDFs, docs, spreadsheets, or photos.",
    parameters: {
      type: "object",
      properties: {
        file_path: { type: "string" },
        mime_type: { type: "string" },
        intent_hint: { type: "string" },
      },
      required: ["file_path"],
    },
  },
  ask_ui_input: {
    description: "Show one tiny inline input card for exact emails, URLs, numbers, choices, files, or secret keys.",
    parameters: {
      type: "object",
      properties: {
        request_id: { type: "string" },
        input_type: { type: "string", enum: ["text", "email", "url", "number", "choice", "file", "secret"] },
        prompt: { type: "string" },
        placeholder: { type: "string" },
        choices: { type: "array", items: { type: "string" } },
        is_secret: { type: "boolean" },
      },
      required: ["request_id", "input_type", "prompt"],
    },
  },
  manage_calendar: {
    description: "List, create, update, or delete events on the user's Google Calendar.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "create", "update", "delete"] },
        event_id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        start_iso: { type: "string" },
        end_iso: { type: "string" },
        time_min: { type: "string" },
        time_max: { type: "string" },
      },
      required: ["action"],
    },
  },
};

export function buildLiveToolDeclarations(): LiveToolDeclaration[] {
  return (Object.keys(TOOL_SCHEMAS) as ToolName[]).map((name) => ({
    type: "function",
    name,
    description: TOOL_SCHEMAS[name].description,
    parameters: TOOL_SCHEMAS[name].parameters,
  }));
}

export class GeminiQuotaError extends Error {
  readonly code = "quota_exceeded";
  readonly fallback = "keyboard" as const;
  readonly retryAfterSec: number;

  constructor(message = CALM_QUOTA_FALLBACK_MESSAGE_EN, retryAfterSec = 60) {
    super(message);
    this.name = "GeminiQuotaError";
    this.retryAfterSec = Math.max(5, Math.min(300, Math.round(retryAfterSec)));
  }
}

export class GeminiUpstreamError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 502) {
    super(message);
    this.name = "GeminiUpstreamError";
    this.code = code;
    this.status = status;
  }
}

export function isQuotaErrorPayload(status: number, rawBody: string): boolean {
  if (status === 429) return true;
  const lower = rawBody.toLowerCase();
  return (
    lower.includes("resource_exhausted") ||
    lower.includes("quota_exceeded") ||
    lower.includes("rate_limit_exceeded") ||
    lower.includes("too_many_requests")
  );
}

/**
 * Fetch wrapper that retries transient 5xx/network drops (3x) but NEVER retries
 * 429 quota exhaustion — immediately raises calm GeminiQuotaError.
 */
async function fetchGemini(
  url: string,
  init: RequestInit,
  retryOpts: CalmRetryOptions = {},
): Promise<Response> {
  const maxRetries = retryOpts.maxRetries ?? 3;
  const baseDelayMs = retryOpts.baseDelayMs ?? 250;
  const fetchFn = retryOpts.fetchFn ?? fetch;
  const sleepFn = retryOpts.sleepFn ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const requestInit: RequestInit = init.signal
        ? init
        : { ...init, signal: AbortSignal.timeout(20_000) };
      const res = await fetchFn(url, requestInit);
      if (res.status === 429) {
        const retryHeader = Number(res.headers.get("retry-after"));
        const retryAfterSec = Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : 60;
        await res.body?.cancel().catch(() => {});
        throw new GeminiQuotaError(CALM_QUOTA_FALLBACK_MESSAGE_EN, retryAfterSec);
      }
      if (res.status >= 500 && attempt < maxRetries) {
        await res.body?.cancel().catch(() => {});
        await sleepFn(baseDelayMs * 2 ** attempt);
        continue;
      }
      return res;
    } catch (err) {
      if (err instanceof GeminiQuotaError) throw err;
      if (attempt === maxRetries) {
        throw new GeminiUpstreamError(
          "gemini_unreachable",
          "Could not reach voice service right now. Please try again gently.",
          503,
        );
      }
      await sleepFn(baseDelayMs * 2 ** attempt);
    }
  }
  /* c8 ignore next */
  throw new GeminiUpstreamError("gemini_unreachable", "Could not reach voice service right now.", 503);
}

export interface LiveSessionOptions {
  model?: string;
  voice?: string;
  language?: string;
  system_instruction?: string;
}

export interface LiveSessionResponse {
  interaction_id: string;
  auth_token: string;
  model: string;
  stun_url: string;
  system_instruction: string;
  quota_fallback: false;
}

export function buildSystemInstructionWithClock(
  baseInstruction = JANAKBHAI_GUJARATI_SYSTEM_INSTRUCTION,
  now = new Date(),
): string {
  return `${baseInstruction}\n\nCurrent date/time (UTC): ${now.toISOString()}. Always resolve relative dates ("today", "tomorrow", "Friday") against this real date — never guess past years.`;
}

export async function createLiveSession(
  apiKey: string,
  options: LiveSessionOptions = {},
  retryOpts: CalmRetryOptions = {},
): Promise<LiveSessionResponse> {
  const model = options.model ?? GEMINI_LIVE_MODEL;
  const voice = options.voice ?? "Fola";
  const language = options.language ?? "gu-IN";
  const systemInstruction = options.system_instruction ?? buildSystemInstructionWithClock();

  const createRes = await fetchGemini(
    `${GEMINI_API_BASE}/interactions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        model,
        store: false,
        system_instruction: systemInstruction,
        tools: buildLiveToolDeclarations(),
        generation_config: {
          thinking_level: "low",
          speech_config: [{ voice, language }],
        },
      }),
    },
    retryOpts,
  );

  if (!createRes.ok) {
    const raw = await createRes.text().catch(() => "");
    if (isQuotaErrorPayload(createRes.status, raw)) {
      throw new GeminiQuotaError();
    }
    throw new GeminiUpstreamError(
      "live_create_failed",
      "Could not start a voice session right now. You can use keyboard mode meanwhile.",
      createRes.status >= 400 && createRes.status < 500 ? 400 : 502,
    );
  }

  const created = (await createRes.json()) as { id?: string };
  if (!created.id) {
    throw new GeminiUpstreamError("live_missing_id", "Voice session did not initialize properly.", 502);
  }

  const tokenRes = await fetchGemini(
    `${GEMINI_API_BASE}/interactions/${encodeURIComponent(created.id)}/auth_tokens`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({}),
    },
    retryOpts,
  );

  if (!tokenRes.ok) {
    const raw = await tokenRes.text().catch(() => "");
    if (isQuotaErrorPayload(tokenRes.status, raw)) {
      throw new GeminiQuotaError();
    }
    throw new GeminiUpstreamError(
      "live_token_failed",
      "Could not prepare secure voice access right now.",
      502,
    );
  }

  const tokenData = (await tokenRes.json()) as { auth_token?: string };
  if (!tokenData.auth_token) {
    throw new GeminiUpstreamError("live_missing_token", "Voice session token was missing.", 502);
  }

  return {
    interaction_id: created.id,
    auth_token: tokenData.auth_token,
    model,
    stun_url: GOOGLE_STUN_URL,
    system_instruction: systemInstruction,
    quota_fallback: false,
  };
}

export interface ChatTurn {
  role: "user" | "model";
  text: string;
}

export interface TextFallbackOptions {
  model?: string;
  system_instruction?: string;
}

export interface TextFallbackResult {
  reply_text: string;
  fallback_mode: true;
  model: string;
}

export async function generateTextFallbackReply(
  apiKey: string,
  message: string,
  history: ChatTurn[] = [],
  options: TextFallbackOptions = {},
  retryOpts: CalmRetryOptions = {},
): Promise<TextFallbackResult> {
  const model = options.model ?? GEMINI_TEXT_MODEL;
  const baseInstruction = options.system_instruction ?? buildSystemInstructionWithClock();
  const compacted = compactConversationContext(history);
  // Keep static persona prefix first (prompt-cache friendly), pinned summary right beneath it.
  const systemInstruction = compacted.summaryBlock
    ? `${baseInstruction}\n\n${compacted.summaryBlock}`
    : baseInstruction;

  const contents = [
    ...compacted.recentTurns.map((turn) => ({
      role: turn.role,
      parts: [{ text: turn.text }],
    })),
    { role: "user", parts: [{ text: message }] },
  ];

  const res = await fetchGemini(
    `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: { temperature: 0.7, maxOutputTokens: 320 },
      }),
    },
    retryOpts,
  );

  if (!res.ok) {
    const raw = await res.text().catch(() => "");
    if (isQuotaErrorPayload(res.status, raw)) {
      throw new GeminiQuotaError();
    }
    throw new GeminiUpstreamError(
      "chat_failed",
      "Could not generate a reply right now. Please try again gently.",
      res.status >= 400 && res.status < 500 ? 400 : 502,
    );
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const replyText =
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? "")
      .join("")
      .trim() || "હું સાંભળું છું — ફરી એકવાર શાંતિથી કહેશો?";

  // Keep reference to shared helper imported cleanly for future extensions.
  void fetchWithCalmRetry;

  return {
    reply_text: replyText,
    fallback_mode: true,
    model,
  };
}
