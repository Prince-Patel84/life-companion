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

  /** Optional explicit redirect URI override (defaults to `<origin>/auth/callback`). */
  GOOGLE_REDIRECT_URI?: string;
  /** Optional comma-separated allowlist for Google OAuth Testing mode (e.g. Prince & Vishwa). */
  ALLOWED_EMAILS?: string;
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
