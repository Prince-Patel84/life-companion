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

  it("GET /auth/callback rejects profile.email_verified === false without setting session cookies", async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (input: string | URL | Request) => {
        if (String(input).includes("oauth2.googleapis.com/token")) {
          return new Response(
            JSON.stringify({ access_token: "ya29.unverified", refresh_token: "1//u", expires_in: 3600 }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            sub: "unverified-1",
            email: "prince@example.com",
            email_verified: false,
            name: "Prince Unverified",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const res = await worker.fetch(
        new Request("https://life.example.com/auth/callback?code=ok&state=su1", {
          headers: { Cookie: `${STATE_COOKIE_NAME}=su1` },
        }),
        makeEnv(),
      );
      assert.equal(res.status, 403);
      const body = (await res.json()) as { error: { code: string; recoverable: boolean } };
      assert.equal(body.error.code, "email_not_verified");
      assert.equal(body.error.recoverable, false);

      const cookies = getSetCookies(res);
      assert.ok(!cookies.some((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`)), "Must not set session cookie");
      assert.ok(!cookies.some((c) => c.startsWith(`${TOKEN_COOKIE_NAME}=`)), "Must not set token cookie");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("GET /auth/callback allows email_verified === true and omitted email_verified, and defaults missing name", async () => {
    const originalFetch = globalThis.fetch;
    try {
      const cases = [
        { email_verified: true, expectedName: "Prince" },
        { email_verified: undefined, expectedName: "prince" },
      ];
      for (const tc of cases) {
        globalThis.fetch = async (input: string | URL | Request) => {
          if (String(input).includes("oauth2.googleapis.com/token")) {
            return new Response(
              JSON.stringify({ access_token: "ya29.ok", expires_in: 3600 }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          const profile: Record<string, unknown> = {
            sub: "p-ver",
            email: "prince@example.com",
          };
          if (tc.email_verified !== undefined) {
            profile.email_verified = tc.email_verified;
            profile.name = tc.expectedName;
          }
          return new Response(JSON.stringify(profile), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        };

        const cb = await worker.fetch(
          new Request("https://life.example.com/auth/callback?code=ok&state=sv", {
            headers: { Cookie: `${STATE_COOKIE_NAME}=sv` },
          }),
          makeEnv(),
        );
        assert.equal(cb.status, 302);
        const sessionCookie = extractCookieValue(getSetCookies(cb), SESSION_COOKIE_NAME)!;
        const me = await worker.fetch(
          new Request("https://life.example.com/auth/me", {
            headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionCookie)}` },
          }),
          makeEnv(),
        );
        assert.equal(me.status, 200);
        const meBody = (await me.json()) as {
          user: { name: string };
          scopes: string[];
          has_refresh_token: boolean;
        };
        assert.equal(meBody.user.name, tc.expectedName);
        assert.deepEqual(meBody.scopes, []);
        assert.equal(meBody.has_refresh_token, false);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("handles malformed percent-encoded cookies calmly (401/400/skip, never 500)", async () => {
    const env = makeEnv();

    // 1. Malformed lc_session on /api/me -> 401 unauthorized (not 500)
    const badSession = await worker.fetch(
      new Request("https://life.example.com/api/me", {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=%E0%A4%A` },
      }),
      env,
    );
    assert.equal(badSession.status, 401);
    assert.equal(((await badSession.json()) as { error: { code: string } }).error.code, "unauthorized");

    // 2. Malformed lc_oauth_state on /auth/callback -> 400 invalid_oauth_state (not 500)
    const badState = await worker.fetch(
      new Request("https://life.example.com/auth/callback?code=c&state=s1", {
        headers: { Cookie: `${STATE_COOKIE_NAME}=%E0%A4%A` },
      }),
      env,
    );
    assert.equal(badState.status, 400);
    assert.equal(((await badState.json()) as { error: { code: string } }).error.code, "invalid_oauth_state");

    // 3. Malformed unrelated cookie alongside valid lc_session -> 200 (valid cookie still works)
    const now = Math.floor(Date.now() / 1000);
    const validCookie = await signSessionToken(
      { user_id: "google:ok", email: "prince@example.com", name: "Prince", iat: now, exp: now + 300 },
      TEST_SECRET,
    );
    const withGarbageSibling = await worker.fetch(
      new Request("https://life.example.com/auth/me", {
        headers: {
          Cookie: `bad=%E0%A4%A; malformed_no_eq; =emptykey; ${SESSION_COOKIE_NAME}=${encodeURIComponent(validCookie)}; ${TOKEN_COOKIE_NAME}=%ZZ`,
        },
      }),
      env,
    );
    assert.equal(withGarbageSibling.status, 200);
    const body = (await withGarbageSibling.json()) as {
      authenticated: boolean;
      user: { user_id: string };
      scopes: string[];
      has_refresh_token: boolean;
    };
    assert.equal(body.authenticated, true);
    assert.equal(body.user.user_id, "google:ok");
    assert.deepEqual(body.scopes, []);
    assert.equal(body.has_refresh_token, false);
  });

  it("supports ALLOWED_EMAILS empty/whitespace, GOOGLE_REDIRECT_URI override, and HTTP non-Secure cookies", async () => {
    // 1. GOOGLE_REDIRECT_URI override + HTTP local request omits Secure flag
    const loginRes = await worker.fetch(
      new Request("http://localhost:5173/auth/login"),
      makeEnv({ GOOGLE_REDIRECT_URI: "https://custom.example.com/oauth/cb" }),
    );
    assert.equal(loginRes.status, 302);
    const loc = new URL(loginRes.headers.get("Location")!);
    assert.equal(loc.searchParams.get("redirect_uri"), "https://custom.example.com/oauth/cb");
    const loginStateCookie = getSetCookies(loginRes)[0];
    assert.ok(!loginStateCookie.includes("; Secure"), "HTTP local dev cookie must omit Secure flag");

    // 2. Empty/whitespace ALLOWED_EMAILS permits any verified user
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (input: string | URL | Request) => {
        if (String(input).includes("oauth2.googleapis.com/token")) {
          return new Response(
            JSON.stringify({ access_token: "ya29.any", expires_in: 3600 }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({ sub: "open-1", email: "anyone@example.org", email_verified: true, name: "Anyone" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const resEmpty = await worker.fetch(
        new Request("https://life.example.com/auth/callback?code=ok&state=sa", {
          headers: { Cookie: `${STATE_COOKIE_NAME}=sa` },
        }),
        makeEnv({ ALLOWED_EMAILS: "   " }),
      );
      assert.equal(resEmpty.status, 302);

      const resCommas = await worker.fetch(
        new Request("https://life.example.com/auth/callback?code=ok&state=sb", {
          headers: { Cookie: `${STATE_COOKIE_NAME}=sb` },
        }),
        makeEnv({ ALLOWED_EMAILS: " , , " }),
      );
      assert.equal(resCommas.status, 302);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
