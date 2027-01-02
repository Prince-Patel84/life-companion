/**
 * Track B — Cloudflare Worker main entrypoint (Issue #20).
 *
 * Routes:
 *   GET  /api/health      Public health & binding readiness check
 *   GET  /auth/login      Start Google OAuth 2.0 flow (openid email profile, calendar.events, drive.file)
 *   GET  /auth/callback   Exchange OAuth code, set signed session + encrypted token cookies
 *   POST /auth/logout     Clear session cookies
 *   GET  /auth/me         Return verified user + granted scope names (no tokens)
 *   GET  /api/me          Protected example route receiving verified `user_id` + D1 probe
 *   *    /api/*           Protected by session auth middleware
 *   *    (other paths)    Served by Workers Static Assets (src/ui/)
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
import { CALM_RETRY_MESSAGE_EN, calmErrorResponse, CalmNetworkError, jsonResponse } from "./retry.ts";
import type { Env } from "./types.ts";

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
