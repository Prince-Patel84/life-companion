/**
 * Track B — Cloudflare Worker environment bindings & auth/API types.
 * Secrets (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET) MUST be
 * stored strictly in Workers Secrets (`cf deploy --secrets-file ...` or
 * `npx wrangler secret put ...`), never committed to git.
 */

export interface Env {
  /** Workers Static Assets binding serving src/ui/. */
  ASSETS: Fetcher;
  /** Single shared Cloudflare D1 database (free tier, 5 GB); every row is isolated by verified `user_id`. */
  DB: D1Database;

  /** Google OAuth 2.0 Client ID (Workers Secret). */
  GOOGLE_CLIENT_ID?: string;
  /** Google OAuth 2.0 Client Secret (Workers Secret). */
  GOOGLE_CLIENT_SECRET?: string;
  /** 32+ byte random secret for HMAC session signing & AES-GCM token encryption (Workers Secret). */
  SESSION_SECRET?: string;
  /** Optional server-level Gemini API key fallback for dev/testing (Workers Secret). */
  GEMINI_API_KEY?: string;

  /** Optional explicit redirect URI override (defaults to `<origin>/auth/callback`). */
  GOOGLE_REDIRECT_URI?: string;
  /** Optional comma-separated allowlist for Google OAuth Testing mode (e.g. Prince & Vishwa). */
  ALLOWED_EMAILS?: string;
}

export type TrustTag = "your_data" | "jivan_vidya" | "test_guess";

export type ToolName =
  | "memory"
  | "smart_search"
  | "run_math"
  | "manage_alert"
  | "manage_settings"
  | "search_evidence"
  | "ingest_file"
  | "ask_ui_input"
  | "manage_calendar";

export interface ToolActivityItem {
  id: string;
  tool_name: ToolName;
  verb: string;
  target: string;
  summary: string;
  delta?: string | null;
  trust_tag: TrustTag;
  source_url?: string | null;
  timestamp?: string | null;
  duration_ms: number;
  status: "ok" | "error" | "abstained";
  undo_id?: string | null;
}

export interface ToolActivityGroup {
  turn_id: string;
  summary_label: string;
  total_duration_ms: number;
  items: ToolActivityItem[];
}

export interface ToolCallInput {
  call_id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ToolCallResult {
  event_type: "function_result";
  call_id: string;
  name: string;
  is_error: boolean;
  result: Record<string, unknown>;
}

export interface ApiErrorShape {
  code: string;
  message: string;
  recoverable: boolean;
}

export interface VerifiedUser {
  /** Stable per-user identifier isolated across D1 rows (`google:<sub>`). */
  user_id: string;
  email: string;
  name: string;
  picture?: string;
}

export interface SessionPayload extends VerifiedUser {
  /** Issued-at epoch seconds. */
  iat: number;
  /** Expiry epoch seconds. */
  exp: number;
}

export interface GoogleTokenBundle {
  access_token: string;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  expires_at: number;
}
