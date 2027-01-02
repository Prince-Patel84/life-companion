/**
 * Google OAuth 2.0 flow + HMAC-SHA256 session middleware + AES-256-GCM token cookies.
 *
 * Scopes (Issue #20):
 *   - openid email profile
 *   - https://www.googleapis.com/auth/calendar.events
 *   - https://www.googleapis.com/auth/drive.file
 *
 * Kept in Google Cloud OAuth "Testing" mode for Prince & Vishwa (free, zero
 * verification wait). Optionally enforce ALLOWED_EMAILS env var.
 */

import { calmErrorResponse, fetchWithCalmRetry, jsonResponse } from "./retry.ts";
import type { Env, GoogleTokenBundle, SessionPayload, VerifiedUser } from "./types.ts";

export const OAUTH_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/drive.file",
] as const;

export const SESSION_COOKIE_NAME = "lc_session";
export const TOKEN_COOKIE_NAME = "lc_gtok";
export const STATE_COOKIE_NAME = "lc_oauth_state";

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const STATE_TTL_SECONDS = 60 * 10; // 10 minutes

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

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

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      // Skip malformed percent-encoded cookie values rather than throwing 500.
      continue;
    }
  }
  return out;
}

function buildCookie(
  name: string,
  value: string,
  maxAge: number,
  isSecure: boolean,
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (isSecure) parts.push("Secure");
  return parts.join("; ");
}

function clearCookie(name: string, isSecure: boolean): string {
  return buildCookie(name, "", 0, isSecure);
}

function isHttpsRequest(request: Request): boolean {
  return new URL(request.url).protocol === "https:";
}

function getRedirectUri(request: Request, env: Env): string {
  if (env.GOOGLE_REDIRECT_URI) return env.GOOGLE_REDIRECT_URI;
  const url = new URL(request.url);
  return `${url.origin}/auth/callback`;
}

export function isOAuthConfigured(env: Env): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.SESSION_SECRET);
}

function isEmailAllowed(email: string, env: Env): boolean {
  const raw = env.ALLOWED_EMAILS?.trim();
  if (!raw) return true;
  const allowlist = raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (allowlist.length === 0) return true;
  return allowlist.includes(email.toLowerCase());
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`lc-gtok:${secret}`));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function signSessionToken(payload: SessionPayload, secret: string): Promise<string> {
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  const sig = toBase64Url(new Uint8Array(sigBuf));
  return `${body}.${sig}`;
}

export async function verifySessionToken(
  token: string,
  secret: string,
  nowEpochSec = Math.floor(Date.now() / 1000),
): Promise<SessionPayload | null> {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!body || !sig) return null;

  try {
    const key = await importHmacKey(secret);
    const expectedBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
    const expectedSig = toBase64Url(new Uint8Array(expectedBuf));
    if (!constantTimeEqual(sig, expectedSig)) return null;

    const payload = JSON.parse(decoder.decode(fromBase64Url(body))) as SessionPayload;
    if (!payload.user_id || !payload.email || typeof payload.exp !== "number") return null;
    if (payload.exp <= nowEpochSec) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function encryptTokenBundle(bundle: GoogleTokenBundle, secret: string): Promise<string> {
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(bundle));
  const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
  return `${toBase64Url(iv)}.${toBase64Url(new Uint8Array(cipherBuf))}`;
}

export async function decryptTokenBundle(
  cookieValue: string,
  secret: string,
): Promise<GoogleTokenBundle | null> {
  const dot = cookieValue.indexOf(".");
  if (dot <= 0) return null;
  try {
    const iv = fromBase64Url(cookieValue.slice(0, dot));
    const ciphertext = fromBase64Url(cookieValue.slice(dot + 1));
    const key = await deriveAesKey(secret);
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      ciphertext as BufferSource,
    );
    return JSON.parse(decoder.decode(plainBuf)) as GoogleTokenBundle;
  } catch {
    return null;
  }
}

export function buildGoogleAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: OAUTH_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

/**
 * Auth middleware: verifies the signed session cookie and returns a verified
 * `user_id` (plus profile metadata), or a calm 401 JSON Response.
 */
export async function requireAuth(
  request: Request,
  env: Env,
): Promise<{ user: VerifiedUser } | { response: Response }> {
  if (!env.SESSION_SECRET) {
    return {
      response: calmErrorResponse(
        "auth_not_configured",
        "Sign-in is not configured on this environment yet.",
        503,
        true,
      ),
    };
  }

  const cookies = parseCookies(request.headers.get("Cookie"));
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) {
    return {
      response: calmErrorResponse("unauthorized", "Please sign in with Google to continue.", 401, true),
    };
  }

  const payload = await verifySessionToken(rawToken, env.SESSION_SECRET);
  if (!payload) {
    return {
      response: calmErrorResponse(
        "session_expired",
        "Your session expired. Please sign in again.",
        401,
        true,
      ),
    };
  }

  return {
    user: {
      user_id: payload.user_id,
      email: payload.email,
      name: payload.name,
      picture: payload.picture,
    },
  };
}

/** Helper for future Calendar/Drive tools to read decrypted Google tokens for the caller. */
export async function getGoogleTokens(request: Request, env: Env): Promise<GoogleTokenBundle | null> {
  if (!env.SESSION_SECRET) return null;
  const cookies = parseCookies(request.headers.get("Cookie"));
  const encrypted = cookies[TOKEN_COOKIE_NAME];
  if (!encrypted) return null;
  return decryptTokenBundle(encrypted, env.SESSION_SECRET);
}

export async function handleAuthLogin(request: Request, env: Env): Promise<Response> {
  if (!isOAuthConfigured(env)) {
    return calmErrorResponse(
      "oauth_not_configured",
      "Google OAuth secrets are not configured yet. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and SESSION_SECRET as Workers Secrets.",
      503,
      true,
    );
  }

  const stateBytes = crypto.getRandomValues(new Uint8Array(24));
  const state = toBase64Url(stateBytes);
  const redirectUri = getRedirectUri(request, env);
  const authUrl = buildGoogleAuthUrl(env.GOOGLE_CLIENT_ID!, redirectUri, state);

  const headers = new Headers({ Location: authUrl, "Cache-Control": "no-store" });
  headers.append("Set-Cookie", buildCookie(STATE_COOKIE_NAME, state, STATE_TTL_SECONDS, isHttpsRequest(request)));
  return new Response(null, { status: 302, headers });
}

export async function handleAuthCallback(request: Request, env: Env): Promise<Response> {
  if (!isOAuthConfigured(env)) {
    return calmErrorResponse("oauth_not_configured", "Google OAuth secrets are not configured yet.", 503, true);
  }

  const isSecure = isHttpsRequest(request);
  const url = new URL(request.url);
  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    return calmErrorResponse("oauth_cancelled", "Google sign-in was cancelled. You can try again anytime.", 400, true);
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookies = parseCookies(request.headers.get("Cookie"));
  const expectedState = cookies[STATE_COOKIE_NAME];

  if (!code || !state || !expectedState || !constantTimeEqual(state, expectedState)) {
    return calmErrorResponse("invalid_oauth_state", "Sign-in check expired. Please try signing in again.", 400, true);
  }

  const redirectUri = getRedirectUri(request, env);

  // Exchange authorization code for tokens (3x calm retries on transient failures).
  const tokenRes = await fetchWithCalmRetry(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });

  if (!tokenRes.ok) {
    return calmErrorResponse("oauth_exchange_failed", "Could not finish Google sign-in right now. Please try again.", 502, true);
  }

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    token_type?: string;
  };

  if (!tokenData.access_token) {
    return calmErrorResponse("oauth_missing_token", "Google did not return an access token. Please try again.", 502, true);
  }

  // Fetch verified user profile via OpenID userinfo endpoint.
  const userInfoRes = await fetchWithCalmRetry(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });

  if (!userInfoRes.ok) {
    return calmErrorResponse("oauth_profile_failed", "Could not load your Google profile. Please try again.", 502, true);
  }

  const profile = (await userInfoRes.json()) as {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };

  if (!profile.sub || !profile.email) {
    return calmErrorResponse("oauth_incomplete_profile", "Your Google profile was missing required details.", 502, true);
  }

  if (profile.email_verified === false) {
    return calmErrorResponse(
      "email_not_verified",
      "Please verify your Google email address before signing in.",
      403,
      false,
    );
  }

  if (!isEmailAllowed(profile.email, env)) {
    return calmErrorResponse(
      "account_not_allowed",
      "This private preview is limited to invited test accounts.",
      403,
      false,
    );
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const sessionPayload: SessionPayload = {
    user_id: `google:${profile.sub}`,
    email: profile.email,
    name: profile.name ?? profile.email.split("@")[0],
    picture: profile.picture,
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };

  const sessionToken = await signSessionToken(sessionPayload, env.SESSION_SECRET!);
  const tokenBundle: GoogleTokenBundle = {
    access_token: tokenData.access_token,
    refresh_token: tokenData.refresh_token,
    scope: tokenData.scope,
    token_type: tokenData.token_type,
    expires_at: nowSec + (tokenData.expires_in ?? 3600),
  };
  const encryptedTokens = await encryptTokenBundle(tokenBundle, env.SESSION_SECRET!);

  const headers = new Headers({ Location: "/", "Cache-Control": "no-store" });
  headers.append("Set-Cookie", clearCookie(STATE_COOKIE_NAME, isSecure));
  headers.append("Set-Cookie", buildCookie(SESSION_COOKIE_NAME, sessionToken, SESSION_TTL_SECONDS, isSecure));
  headers.append("Set-Cookie", buildCookie(TOKEN_COOKIE_NAME, encryptedTokens, SESSION_TTL_SECONDS, isSecure));
  return new Response(null, { status: 302, headers });
}

export function handleAuthLogout(request: Request): Response {
  const isSecure = isHttpsRequest(request);
  const headers = new Headers();
  headers.append("Set-Cookie", clearCookie(SESSION_COOKIE_NAME, isSecure));
  headers.append("Set-Cookie", clearCookie(TOKEN_COOKIE_NAME, isSecure));
  headers.append("Set-Cookie", clearCookie(STATE_COOKIE_NAME, isSecure));
  return jsonResponse({ ok: true }, 200, headers);
}

export async function handleAuthMe(request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if ("response" in auth) return auth.response;

  const tokens = await getGoogleTokens(request, env);
  return jsonResponse({
    authenticated: true,
    user: auth.user,
    scopes: tokens?.scope ? tokens.scope.split(" ") : [],
    has_refresh_token: Boolean(tokens?.refresh_token),
  });
}
