/**
 * Track B — Cloudflare Worker main entrypoint (Issues #20, #9, #10, #23).
 *
 * Routes:
 *   GET    /api/health               Public health & binding readiness check
 *   GET    /auth/login               Start Google OAuth 2.0 flow
 *   GET    /auth/callback            Exchange OAuth code, set signed session + encrypted token cookies
 *   POST   /auth/logout              Clear session cookies
 *   GET    /auth/me                  Return verified user + granted scope names (no tokens)
 *   GET    /api/me                   Protected example route receiving verified `user_id` + D1 probe
 *   GET    /api/settings/gemini-key  Check BYOK Gemini key status (never returns key)
 *   PUT    /api/settings/gemini-key  Save encrypted BYOK Gemini key for current user_id
 *   DELETE /api/settings/gemini-key  Delete current user's BYOK Gemini key
 *   POST   /api/live/session         Mint ephemeral Gemini Live (`gemini-live-1`) auth token
 *   POST   /api/chat                 Quiet keyboard / Web Speech fallback turn
 *   POST   /api/tools/dispatch       Execute validated tool batch & return Activity Trace
 *   *      /api/*                    Protected by session auth middleware
 *   *      (other paths)             Served by Workers Static Assets (src/ui/)
 */

import {
  handleAuthCallback,
  handleAuthLogin,
  handleAuthLogout,
  handleAuthMe,
  isOAuthConfigured,
  OAUTH_SCOPES,
  requireAuth,
} from "./auth.ts";
import { handleByokDelete, handleByokSave, handleByokStatus, resolveGeminiApiKey } from "./byok.ts";
import {
  CALM_QUOTA_FALLBACK_MESSAGE_EN,
  createLiveSession,
  GeminiQuotaError,
  GeminiUpstreamError,
  generateTextFallbackReply,
  type ChatTurn,
} from "./gemini.ts";
import { CALM_RETRY_MESSAGE_EN, calmErrorResponse, CalmNetworkError, jsonResponse } from "./retry.ts";
import { createToolDispatcher } from "./tools.ts";
import type { Env, ToolCallInput } from "./types.ts";

const defaultDispatcher = createToolDispatcher();

async function checkD1Ready(db: D1Database | undefined): Promise<boolean> {
  if (!db) return false;
  try {
    const row = await db.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    return row?.ok === 1;
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    try {
      // Public health check (never reveals secret values or internal stack traces).
      if (pathname === "/api/health" && method === "GET") {
        return jsonResponse({
          ok: true,
          service: "life-companion",
          d1_bound: Boolean(env.DB),
          oauth_configured: isOAuthConfigured(env),
          requested_scopes: OAUTH_SCOPES,
        });
      }

      // Google OAuth 2.0 routes.
      if (pathname === "/auth/login" && method === "GET") {
        return await handleAuthLogin(request, env);
      }
      if (pathname === "/auth/callback" && method === "GET") {
        return await handleAuthCallback(request, env);
      }
      if (pathname === "/auth/logout" && method === "POST") {
        return handleAuthLogout(request);
      }
      if (pathname === "/auth/me" && method === "GET") {
        return await handleAuthMe(request, env);
      }

      // All remaining /api/* routes require a verified user_id from session middleware.
      if (pathname.startsWith("/api/")) {
        const auth = await requireAuth(request, env);
        if ("response" in auth) return auth.response;

        const { user } = auth;

        if (pathname === "/api/me" && method === "GET") {
          const d1Ready = await checkD1Ready(env.DB);
          return jsonResponse({
            user_id: user.user_id,
            email: user.email,
            name: user.name,
            picture: user.picture ?? null,
            d1_ready: d1Ready,
          });
        }

        // BYOK Gemini API key endpoints (Issue #9).
        if (pathname === "/api/settings/gemini-key" && method === "GET") {
          return await handleByokStatus(env, user.user_id);
        }
        if (pathname === "/api/settings/gemini-key" && method === "PUT") {
          return await handleByokSave(request, env, user.user_id);
        }
        if (pathname === "/api/settings/gemini-key" && method === "DELETE") {
          return await handleByokDelete(env, user.user_id);
        }

        // Gemini Live ephemeral session token endpoint (Issue #23).
        if (pathname === "/api/live/session" && method === "POST") {
          const resolved = await resolveGeminiApiKey(env, user.user_id);
          if (!resolved) {
            return calmErrorResponse(
              "byok_key_missing",
              "Please add your Gemini API key first to start voice mode.",
              400,
              true,
            );
          }
          try {
            const session = await createLiveSession(resolved.apiKey);
            return jsonResponse(session);
          } catch (err) {
            if (err instanceof GeminiQuotaError) {
              return jsonResponse(
                {
                  error: {
                    code: err.code,
                    message: CALM_QUOTA_FALLBACK_MESSAGE_EN,
                    recoverable: true,
                    fallback: err.fallback,
                    retry_after_sec: err.retryAfterSec,
                  },
                },
                429,
                { "Retry-After": String(err.retryAfterSec) },
              );
            }
            if (err instanceof GeminiUpstreamError) {
              return calmErrorResponse(err.code, err.message, err.status, true);
            }
            throw err;
          }
        }

        // Calm keyboard / Web Speech fallback turn (Issues #10 & #23).
        if (pathname === "/api/chat" && method === "POST") {
          let body: { message?: unknown; history?: unknown };
          try {
            body = (await request.json()) as { message?: unknown; history?: unknown };
          } catch {
            return calmErrorResponse("invalid_json", "Please type a short message and try again.", 400, true);
          }
          const message = typeof body.message === "string" ? body.message.trim() : "";
          if (!message) {
            return calmErrorResponse("empty_message", "Please type a short message first.", 400, true);
          }
          const resolved = await resolveGeminiApiKey(env, user.user_id);
          if (!resolved) {
            return calmErrorResponse(
              "byok_key_missing",
              "Please add your Gemini API key first to start chatting.",
              400,
              true,
            );
          }
          const history: ChatTurn[] = Array.isArray(body.history)
            ? body.history
                .filter(
                  (t): t is ChatTurn =>
                    Boolean(t) &&
                    typeof t === "object" &&
                    ((t as ChatTurn).role === "user" || (t as ChatTurn).role === "model") &&
                    typeof (t as ChatTurn).text === "string",
                )
                .slice(-40)
            : [];
          try {
            const reply = await generateTextFallbackReply(resolved.apiKey, message, history);
            return jsonResponse(reply);
          } catch (err) {
            if (err instanceof GeminiQuotaError) {
              return jsonResponse(
                {
                  error: {
                    code: err.code,
                    message: CALM_QUOTA_FALLBACK_MESSAGE_EN,
                    recoverable: true,
                    fallback: err.fallback,
                    retry_after_sec: err.retryAfterSec,
                  },
                },
                429,
                { "Retry-After": String(err.retryAfterSec) },
              );
            }
            if (err instanceof GeminiUpstreamError) {
              return calmErrorResponse(err.code, err.message, err.status, true);
            }
            throw err;
          }
        }

        // 9-tool dispatch orchestration endpoint (Issue #10).
        if (pathname === "/api/tools/dispatch" && method === "POST") {
          let body: { turn_id?: unknown; calls?: unknown };
          try {
            body = (await request.json()) as { turn_id?: unknown; calls?: unknown };
          } catch {
            return calmErrorResponse("invalid_json", "Invalid tool dispatch request.", 400, true);
          }
          if (!Array.isArray(body.calls)) {
            return calmErrorResponse("invalid_calls", "Tool calls must be a list.", 400, true);
          }
          const turnId =
            typeof body.turn_id === "string" && body.turn_id.trim()
              ? body.turn_id.trim()
              : `turn_${Date.now()}`;
          const calls: ToolCallInput[] = body.calls.filter(
            (c): c is ToolCallInput =>
              Boolean(c) &&
              typeof c === "object" &&
              typeof (c as ToolCallInput).call_id === "string" &&
              typeof (c as ToolCallInput).name === "string",
          );
          // Always inject verified session `user_id` — ignore any client-supplied user_id.
          const outcome = await defaultDispatcher.executeBatch(turnId, calls, {
            userId: user.user_id,
            db: env.DB,
          });
          return jsonResponse(outcome);
        }

        return calmErrorResponse("not_found", "That endpoint does not exist yet.", 404, false);
      }

      // Serve static PWA shell via Workers Static Assets.
      return await env.ASSETS.fetch(request);
    } catch (err) {
      if (err instanceof CalmNetworkError) {
        return calmErrorResponse(err.code, err.message, 503, true);
      }
      // Never leak raw stack traces or internal errors to the client.
      return calmErrorResponse("internal_error", CALM_RETRY_MESSAGE_EN, 500, true);
    }
  },
} satisfies ExportedHandler<Env>;
