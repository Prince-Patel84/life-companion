import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SESSION_COOKIE_NAME, STATE_COOKIE_NAME, TOKEN_COOKIE_NAME, signSessionToken } from "./auth.ts";
import worker from "./index.ts";
import type { Env } from "./types.ts";

const TEST_SECRET = "edge-case-test-secret-with-more-than-32-chars!!";

function makeMockD1(shouldFail = false): D1Database {
  return {
    prepare() {
      return {
        async first() {
          if (shouldFail) throw new Error("D1 internal failure: secret stack info");
          return { ok: 1 };
        },
      };
    },
  } as unknown as D1Database;
}

function makeMockAssets(shouldFail = false): Fetcher {
  return {
    async fetch(req: Request) {
      if (shouldFail) throw new Error("ASSETS exploded: /internal/path/secret.ts:42");
      return new Response(`asset:${new URL(req.url).pathname}`, {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    },
  } as unknown as Fetcher;
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: makeMockD1(false),
    ASSETS: makeMockAssets(false),
    GOOGLE_CLIENT_ID: "test-client-id.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "test-client-secret-never-leak",
    SESSION_SECRET: TEST_SECRET,
    ALLOWED_EMAILS: "prince@example.com,vishwa@example.com",
    ...overrides,
  };
}

function getSetCookies(res: Response): string[] {
  const anyHeaders = res.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof anyHeaders.getSetCookie === "function") return anyHeaders.getSetCookie();
  const single = res.headers.get("Set-Cookie");
  return single ? [single] : [];
}

function extractCookieValue(setCookies: string[], name: string): string | null {
  for (const line of setCookies) {
    if (line.startsWith(`${name}=`)) {
      return decodeURIComponent(line.slice(name.length + 1).split(";")[0]);
    }
  }
  return null;
}

describe("Worker end-to-end edge cases", () => {
  it("GET /api/health reports readiness and NEVER leaks secret values", async () => {
    const resMissing = await worker.fetch(
      new Request("https://life.example.com/api/health"),
      makeEnv({ GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: undefined, SESSION_SECRET: undefined }),
    );
    assert.equal(resMissing.status, 200);
    const bodyMissing = (await resMissing.json()) as Record<string, unknown>;
    assert.equal(bodyMissing.ok, true);
    assert.equal(bodyMissing.d1_bound, true);
    assert.equal(bodyMissing.oauth_configured, false);

    const resReady = await worker.fetch(
      new Request("https://life.example.com/api/health"),
      makeEnv(),
    );
    const raw = await resReady.text();
    assert.equal(resReady.status, 200);
    assert.equal(JSON.parse(raw).oauth_configured, true);
    assert.ok(!raw.includes("test-client-secret-never-leak"));
    assert.ok(!raw.includes(TEST_SECRET));
  });

  it("GET /auth/login returns calm 503 when OAuth secrets are missing", async () => {
    const res = await worker.fetch(
      new Request("https://life.example.com/auth/login"),
      makeEnv({ GOOGLE_CLIENT_SECRET: undefined }),
    );
    assert.equal(res.status, 503);
    const body = (await res.json()) as { error: { code: string; recoverable: boolean } };
    assert.equal(body.error.code, "oauth_not_configured");
    assert.equal(body.error.recoverable, true);
  });

  it("GET /auth/login redirects to Google with CSRF state cookie (HttpOnly, Secure, SameSite=Lax)", async () => {
    const res = await worker.fetch(
      new Request("https://life.example.com/auth/login"),
      makeEnv(),
    );
    assert.equal(res.status, 302);
    const location = new URL(res.headers.get("Location")!);
    assert.equal(location.hostname, "accounts.google.com");
    assert.equal(location.searchParams.get("access_type"), "offline");
    assert.equal(location.searchParams.get("prompt"), "consent");
    assert.ok(location.searchParams.get("scope")!.includes("calendar.events"));
    assert.ok(location.searchParams.get("scope")!.includes("drive.file"));

    const cookies = getSetCookies(res);
    const stateCookie = cookies.find((c) => c.startsWith(`${STATE_COOKIE_NAME}=`));
    assert.ok(stateCookie, "Expected CSRF state cookie");
    assert.ok(stateCookie!.includes("HttpOnly"));
    assert.ok(stateCookie!.includes("Secure"));
    assert.ok(stateCookie!.includes("SameSite=Lax"));
    assert.equal(extractCookieValue(cookies, STATE_COOKIE_NAME), location.searchParams.get("state"));
  });

  it("GET /auth/callback blocks cancelled login, missing code, and CSRF mismatch", async () => {
    const env = makeEnv();

    const cancelled = await worker.fetch(
      new Request("https://life.example.com/auth/callback?error=access_denied"),
      env,
    );
    assert.equal(cancelled.status, 400);
    assert.equal(((await cancelled.json()) as { error: { code: string } }).error.code, "oauth_cancelled");

    const missing = await worker.fetch(
      new Request("https://life.example.com/auth/callback?state=abc"),
      env,
    );
    assert.equal(missing.status, 400);
    assert.equal(((await missing.json()) as { error: { code: string } }).error.code, "invalid_oauth_state");

    const mismatch = await worker.fetch(
      new Request("https://life.example.com/auth/callback?code=123&state=attacker", {
        headers: { Cookie: `${STATE_COOKIE_NAME}=real-state` },
      }),
      env,
    );
    assert.equal(mismatch.status, 400);
    assert.equal(((await mismatch.json()) as { error: { code: string } }).error.code, "invalid_oauth_state");
  });

  it("GET /auth/callback enforces ALLOWED_EMAILS and sets encrypted cookies for allowed user", async () => {
    const originalFetch = globalThis.fetch;
    try {
      // 1. Disallowed email -> 403 account_not_allowed
      globalThis.fetch = async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) {
          return new Response(
            JSON.stringify({ access_token: "ya29.secret-token", refresh_token: "1//secret-refresh", expires_in: 3600 }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({ sub: "outsider-1", email: "stranger@example.com", name: "Stranger" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const denied = await worker.fetch(
        new Request("https://life.example.com/auth/callback?code=good&state=s1", {
          headers: { Cookie: `${STATE_COOKIE_NAME}=s1` },
        }),
        makeEnv(),
      );
      assert.equal(denied.status, 403);
      assert.equal(((await denied.json()) as { error: { code: string } }).error.code, "account_not_allowed");

      // 2. Allowed email -> 302 to / with HttpOnly lc_session & encrypted lc_gtok
      globalThis.fetch = async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) {
          return new Response(
            JSON.stringify({
              access_token: "ya29.secret-token",
              refresh_token: "1//secret-refresh",
              scope: "openid email profile https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/drive.file",
              expires_in: 3600,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({ sub: "prince-42", email: "Prince@example.com", name: "Prince" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const allowed = await worker.fetch(
        new Request("https://life.example.com/auth/callback?code=good&state=s2", {
          headers: { Cookie: `${STATE_COOKIE_NAME}=s2` },
        }),
        makeEnv(),
      );
      assert.equal(allowed.status, 302);
      assert.equal(allowed.headers.get("Location"), "/");

      const cookies = getSetCookies(allowed);
      const sessionVal = extractCookieValue(cookies, SESSION_COOKIE_NAME);
      const gtokVal = extractCookieValue(cookies, TOKEN_COOKIE_NAME);
      assert.ok(sessionVal);
      assert.ok(gtokVal);
      // Confirm raw tokens are NEVER stored in plaintext inside the cookie.
      assert.ok(!gtokVal!.includes("secret-token"));
      assert.ok(!gtokVal!.includes("secret-refresh"));
      // State cookie should be cleared.
      assert.ok(cookies.some((c) => c.startsWith(`${STATE_COOKIE_NAME}=`) && c.includes("Max-Age=0")));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("GET /api/me verifies session, handles tampered cookies, and survives D1 errors calmly", async () => {
    const env = makeEnv();

    const unauth = await worker.fetch(new Request("https://life.example.com/api/me"), env);
    assert.equal(unauth.status, 401);

    const tampered = await worker.fetch(
      new Request("https://life.example.com/api/me", {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=fake.signature` },
      }),
      env,
    );
    assert.equal(tampered.status, 401);

    const now = Math.floor(Date.now() / 1000);
    const validCookie = await signSessionToken(
      { user_id: "google:prince-42", email: "prince@example.com", name: "Prince", iat: now, exp: now + 300 },
      TEST_SECRET,
    );

    const okRes = await worker.fetch(
      new Request("https://life.example.com/api/me", {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(validCookie)}` },
      }),
      env,
    );
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { user_id: string; d1_ready: boolean };
    assert.equal(okBody.user_id, "google:prince-42");
    assert.equal(okBody.d1_ready, true);

    // D1 failure must NOT leak stack traces or internal errors.
    const dbDownRes = await worker.fetch(
      new Request("https://life.example.com/api/me", {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(validCookie)}` },
      }),
      makeEnv({ DB: makeMockD1(true) }),
    );
    const dbDownRaw = await dbDownRes.text();
    assert.equal(dbDownRes.status, 200);
    assert.equal(JSON.parse(dbDownRaw).d1_ready, false);
    assert.ok(!dbDownRaw.includes("secret stack info"));
  });

  it("gates unknown /api/* routes behind auth and returns 404 when authenticated", async () => {
    const env = makeEnv();
    const unauth = await worker.fetch(new Request("https://life.example.com/api/unknown"), env);
    assert.equal(unauth.status, 401);

    const now = Math.floor(Date.now() / 1000);
    const validCookie = await signSessionToken(
      { user_id: "google:u1", email: "prince@example.com", name: "Prince", iat: now, exp: now + 300 },
      TEST_SECRET,
    );
    const auth404 = await worker.fetch(
      new Request("https://life.example.com/api/unknown", {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(validCookie)}` },
      }),
      env,
    );
    assert.equal(auth404.status, 404);
  });

  it("POST /auth/logout clears all session cookies", async () => {
    const res = await worker.fetch(
      new Request("https://life.example.com/auth/logout", { method: "POST" }),
      makeEnv(),
    );
    assert.equal(res.status, 200);
    const cookies = getSetCookies(res);
    for (const name of [SESSION_COOKIE_NAME, TOKEN_COOKIE_NAME, STATE_COOKIE_NAME]) {
      assert.ok(cookies.some((c) => c.startsWith(`${name}=`) && c.includes("Max-Age=0")), `Did not clear ${name}`);
    }
  });

  it("falls through to static assets and catches unexpected throws without leaking stack traces", async () => {
    const assetRes = await worker.fetch(new Request("https://life.example.com/index.html"), makeEnv());
    assert.equal(assetRes.status, 200);
    assert.equal(await assetRes.text(), "asset:/index.html");

    const crashRes = await worker.fetch(
      new Request("https://life.example.com/index.html"),
      makeEnv({ ASSETS: makeMockAssets(true) }),
    );
    const raw = await crashRes.text();
    assert.equal(crashRes.status, 500);
    assert.ok(!raw.includes("ASSETS exploded"));
    assert.ok(!raw.includes("secret.ts:42"));
    assert.equal(JSON.parse(raw).error.recoverable, true);
  });

  it("GET /auth/callback handles missing secrets, bad token exchange, missing access_token, bad userinfo, incomplete profile, and network drop (CalmNetworkError)", async () => {
    const unconf = await worker.fetch(
      new Request("https://life.example.com/auth/callback?code=c&state=s"),
      makeEnv({ GOOGLE_CLIENT_ID: undefined }),
    );
    assert.equal(unconf.status, 503);

    const originalFetch = globalThis.fetch;
    const originalSetTimeout = globalThis.setTimeout;
    // Fast-forward retry backoff timers inside this unit test.
    globalThis.setTimeout = ((fn: () => void) => originalSetTimeout(fn, 0)) as typeof setTimeout;

    const req = () =>
      new Request("https://life.example.com/auth/callback?code=c&state=s1", {
        headers: { Cookie: `${STATE_COOKIE_NAME}=s1` },
      });

    try {
      // 1. Token endpoint returns 400 -> 502 oauth_exchange_failed
      globalThis.fetch = async () => new Response("bad code", { status: 400 });
      const badToken = await worker.fetch(req(), makeEnv());
      assert.equal(badToken.status, 502);
      assert.equal(((await badToken.json()) as { error: { code: string } }).error.code, "oauth_exchange_failed");

      // 2. Token endpoint returns 200 without access_token -> 502 oauth_missing_token
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ expires_in: 3600 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      const noToken = await worker.fetch(req(), makeEnv());
      assert.equal(noToken.status, 502);
      assert.equal(((await noToken.json()) as { error: { code: string } }).error.code, "oauth_missing_token");

      // 3. Token endpoint succeeds, userinfo returns 401 -> 502 oauth_profile_failed
      globalThis.fetch = async (input: string | URL | Request) => {
        if (String(input).includes("oauth2.googleapis.com/token")) {
          return new Response(JSON.stringify({ access_token: "ya29.ok" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("unauthorized", { status: 401 });
      };
      const badProfile = await worker.fetch(req(), makeEnv());
      assert.equal(badProfile.status, 502);
      assert.equal(((await badProfile.json()) as { error: { code: string } }).error.code, "oauth_profile_failed");

      // 4. Userinfo missing sub/email -> 502 oauth_incomplete_profile
      globalThis.fetch = async (input: string | URL | Request) => {
        if (String(input).includes("oauth2.googleapis.com/token")) {
          return new Response(JSON.stringify({ access_token: "ya29.ok" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ name: "No Sub" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      };
      const incomplete = await worker.fetch(req(), makeEnv());
      assert.equal(incomplete.status, 502);
      assert.equal(((await incomplete.json()) as { error: { code: string } }).error.code, "oauth_incomplete_profile");

      // 5. Upstream network completely drops -> 3 retries -> 503 CalmNetworkError (no raw stack trace)
      let netCalls = 0;
      globalThis.fetch = async () => {
        netCalls += 1;
        throw new TypeError("fetch failed: ECONNRESET");
      };
      const dropped = await worker.fetch(req(), makeEnv());
      const droppedBody = (await dropped.json()) as { error: { code: string; recoverable: boolean } };
      assert.equal(dropped.status, 503);
      assert.equal(droppedBody.error.code, "network_retry_exhausted");
      assert.equal(droppedBody.error.recoverable, true);
      assert.equal(netCalls, 4); // 1 initial + 3 retries

      // 6. Token endpoint blips once with 503 then succeeds (proves calm retry works inside callback!)
      let blipCalls = 0;
      globalThis.fetch = async (input: string | URL | Request) => {
        if (String(input).includes("oauth2.googleapis.com/token")) {
          blipCalls += 1;
          if (blipCalls === 1) return new Response("temp down", { status: 503 });
          return new Response(JSON.stringify({ access_token: "ya29.recovered", refresh_token: "1//r" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ sub: "p1", email: "prince@example.com", name: "Prince" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      };
      const recovered = await worker.fetch(req(), makeEnv());
      assert.equal(recovered.status, 302);
      assert.equal(blipCalls, 2);
    } finally {
      globalThis.fetch = originalFetch;
      globalThis.setTimeout = originalSetTimeout;
    }
  });

  it("GET /auth/me returns 401 when unauthenticated and verified user + scope names (no raw tokens) when authenticated", async () => {
    const env = makeEnv();
    const unauth = await worker.fetch(new Request("https://life.example.com/auth/me"), env);
    assert.equal(unauth.status, 401);

    // Run real callback to obtain both signed lc_session and encrypted lc_gtok cookies.
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (input: string | URL | Request) => {
        if (String(input).includes("oauth2.googleapis.com/token")) {
          return new Response(
            JSON.stringify({
              access_token: "ya29.never-return-this",
              refresh_token: "1//never-return-refresh",
              scope: "openid email profile https://www.googleapis.com/auth/calendar.events",
              expires_in: 3600,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ sub: "p9", email: "prince@example.com", name: "Prince" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      };

      const cb = await worker.fetch(
        new Request("https://life.example.com/auth/callback?code=ok&state=s9", {
          headers: { Cookie: `${STATE_COOKIE_NAME}=s9` },
        }),
        env,
      );
      const setCookies = getSetCookies(cb);
      const sessionCookie = extractCookieValue(setCookies, SESSION_COOKIE_NAME)!;
      const gtokCookie = extractCookieValue(setCookies, TOKEN_COOKIE_NAME)!;

      const meRes = await worker.fetch(
        new Request("https://life.example.com/auth/me", {
          headers: {
            Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionCookie)}; ${TOKEN_COOKIE_NAME}=${encodeURIComponent(gtokCookie)}`,
          },
        }),
        env,
      );
      const raw = await meRes.text();
      assert.equal(meRes.status, 200);
      const body = JSON.parse(raw) as {
        authenticated: boolean;
        user: { user_id: string };
        scopes: string[];
        has_refresh_token: boolean;
      };
      assert.equal(body.authenticated, true);
      assert.equal(body.user.user_id, "google:p9");
      assert.equal(body.has_refresh_token, true);
      assert.ok(body.scopes.includes("https://www.googleapis.com/auth/calendar.events"));
      assert.ok(!raw.includes("never-return-this"));
      assert.ok(!raw.includes("never-return-refresh"));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("wires BYOK, Live session (including 429 fallback), Chat fallback, and Tools dispatch behind auth", async () => {
    const now = Math.floor(Date.now() / 1000);
    const validCookie = await signSessionToken(
      { user_id: "google:u_live", email: "prince@example.com", name: "Prince", iat: now, exp: now + 300 },
      TEST_SECRET,
    );
    const authHeader = {
      Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(validCookie)}`,
      "Content-Type": "application/json",
    };

    const settingsStore = new Map<string, string>();
    const db = {
      prepare(sql: string) {
        let args: unknown[] = [];
        const stmt = {
          bind(...vals: unknown[]) {
            args = vals;
            return stmt;
          },
          async first<T>() {
            if (sql.includes("SELECT value_json FROM settings")) {
              const v = settingsStore.get(`${args[0]}::${args[1]}`);
              return (v !== undefined ? { value_json: v } : null) as T | null;
            }
            return { ok: 1 } as T;
          },
          async all<T>() {
            const results: Array<{ key: string; value_json: string }> = [];
            for (const [k, v] of settingsStore.entries()) {
              if (k.startsWith(`${args[0]}::`)) results.push({ key: k.slice(String(args[0]).length + 2), value_json: v });
            }
            return { results: results as T[] };
          },
          async run() {
            if (sql.includes("INSERT INTO settings")) {
              settingsStore.set(`${args[0]}::${args[1]}`, String(args[2]));
            } else if (sql.includes("DELETE FROM settings")) {
              settingsStore.delete(`${args[0]}::${args[1]}`);
            }
            return { success: true };
          },
        };
        return stmt;
      },
    } as unknown as D1Database;

    const env = makeEnv({ DB: db });

    // 1. All new routes require auth (401).
    for (const [path, method] of [
      ["/api/settings/gemini-key", "GET"],
      ["/api/live/session", "POST"],
      ["/api/chat", "POST"],
      ["/api/tools/dispatch", "POST"],
    ]) {
      const r = await worker.fetch(new Request(`https://life.example.com${path}`, { method }), env);
      assert.equal(r.status, 401, `${method} ${path} should require auth`);
    }

    // 2. Missing BYOK key -> 400 byok_key_missing on /api/live/session and /api/chat.
    const noKeyLive = await worker.fetch(
      new Request("https://life.example.com/api/live/session", { method: "POST", headers: authHeader }),
      env,
    );
    assert.equal(noKeyLive.status, 400);

    // 3. Save BYOK key & verify status (never echoes key).
    const fakeKey = "AIzaSyWorkerIntegrationKey_12345";
    const saveRes = await worker.fetch(
      new Request("https://life.example.com/api/settings/gemini-key", {
        method: "PUT",
        headers: authHeader,
        body: JSON.stringify({ api_key: fakeKey }),
      }),
      env,
    );
    assert.equal(saveRes.status, 200);
    assert.equal((await saveRes.text()).includes(fakeKey), false);

    // 4. Mock Gemini Live success + 429 quota fallback + Chat fallback + validation errors.
    const badChatJson = await worker.fetch(
      new Request("https://life.example.com/api/chat", { method: "POST", headers: authHeader, body: "{bad" }),
      env,
    );
    assert.equal(badChatJson.status, 400);

    const emptyChat = await worker.fetch(
      new Request("https://life.example.com/api/chat", {
        method: "POST",
        headers: authHeader,
        body: JSON.stringify({ message: "   " }),
      }),
      env,
    );
    assert.equal(emptyChat.status, 400);

    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (input: string | URL | Request) => {
        const u = String(input);
        if (u.endsWith("/v1beta/interactions")) {
          return new Response(JSON.stringify({ id: "int_worker_1" }), { status: 200 });
        }
        if (u.endsWith("/v1beta/interactions/int_worker_1/auth_tokens")) {
          return new Response(JSON.stringify({ auth_token: "auth_tokens/tok_1" }), { status: 200 });
        }
        if (u.includes(":generateContent")) {
          return new Response(
            JSON.stringify({ candidates: [{ content: { parts: [{ text: "નમસ્તે! બોલો, આજે કેવું છે?" }] } }] }),
            { status: 200 },
          );
        }
        return new Response("not found", { status: 404 });
      };

      const liveOk = await worker.fetch(
        new Request("https://life.example.com/api/live/session", { method: "POST", headers: authHeader }),
        env,
      );
      assert.equal(liveOk.status, 200);
      const liveBody = (await liveOk.json()) as { interaction_id: string; auth_token: string };
      assert.equal(liveBody.interaction_id, "int_worker_1");
      assert.equal(liveBody.auth_token, "auth_tokens/tok_1");

      const chatOk = await worker.fetch(
        new Request("https://life.example.com/api/chat", {
          method: "POST",
          headers: authHeader,
          body: JSON.stringify({ message: "નમસ્તે", history: [{ role: "model", text: "બોલો" }] }),
        }),
        env,
      );
      assert.equal(chatOk.status, 200);
      assert.equal(((await chatOk.json()) as { reply_text: string }).reply_text, "નમસ્તે! બોલો, આજે કેવું છે?");

      // Simulate 429 quota exhaustion.
      globalThis.fetch = async () => new Response(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED" } }), { status: 429 });
      const live429 = await worker.fetch(
        new Request("https://life.example.com/api/live/session", { method: "POST", headers: authHeader }),
        env,
      );
      assert.equal(live429.status, 429);
      const qBody = (await live429.json()) as { error: { fallback: string; code: string } };
      assert.equal(qBody.error.code, "quota_exceeded");
      assert.equal(qBody.error.fallback, "keyboard");
    } finally {
      globalThis.fetch = originalFetch;
    }

    // 5. Tools dispatch ignores client user_id and isolates by verified session user_id.
    const badDispatch = await worker.fetch(
      new Request("https://life.example.com/api/tools/dispatch", {
        method: "POST",
        headers: authHeader,
        body: JSON.stringify({ calls: "not-an-array" }),
      }),
      env,
    );
    assert.equal(badDispatch.status, 400);

    const dispatchRes = await worker.fetch(
      new Request("https://life.example.com/api/tools/dispatch", {
        method: "POST",
        headers: authHeader,
        body: JSON.stringify({
          turn_id: "t_dispatch_1",
          user_id: "google:spoofed_attacker",
          calls: [{ call_id: "c1", name: "manage_settings", arguments: { action: "set", key: "tone", value: "warm" } }],
        }),
      }),
      env,
    );
    assert.equal(dispatchRes.status, 200);
    assert.equal(settingsStore.has("google:spoofed_attacker::tone"), false);
    assert.equal(settingsStore.get("google:u_live::tone"), '"warm"');

    // 6. Delete BYOK key.
    const delRes = await worker.fetch(
      new Request("https://life.example.com/api/settings/gemini-key", { method: "DELETE", headers: authHeader }),
      env,
    );
    assert.equal(delRes.status, 200);
    assert.equal(((await delRes.json()) as { configured: boolean }).configured, false);
  });
});
