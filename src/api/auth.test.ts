import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildGoogleAuthUrl,
  decryptTokenBundle,
  encryptTokenBundle,
  getGoogleTokens,
  OAUTH_SCOPES,
  requireAuth,
  SESSION_COOKIE_NAME,
  signSessionToken,
  TOKEN_COOKIE_NAME,
  verifySessionToken,
} from "./auth.ts";
import type { Env, SessionPayload } from "./types.ts";

const SECRET = "test-secret-at-least-32-bytes-long-for-hmac-and-aes";

describe("Google OAuth & session middleware", () => {
  it("requests all required scopes for Sign-In, Calendar, and Drive", () => {
    const url = new URL(buildGoogleAuthUrl("client-123", "https://app.example.com/auth/callback", "state-xyz"));
    const scope = url.searchParams.get("scope") ?? "";
    assert.equal(url.searchParams.get("access_type"), "offline");
    assert.equal(url.searchParams.get("prompt"), "consent");
    assert.equal(url.searchParams.get("state"), "state-xyz");
    for (const s of OAUTH_SCOPES) {
      assert.ok(scope.includes(s), `Missing scope: ${s}`);
    }
  });

  it("signs, verifies, and rejects tampered or expired session tokens", async () => {
    const now = 1_700_000_000;
    const payload: SessionPayload = {
      user_id: "google:12345",
      email: "prince@example.com",
      name: "Prince",
      iat: now,
      exp: now + 60,
    };

    const token = await signSessionToken(payload, SECRET);
    const verified = await verifySessionToken(token, SECRET, now + 30);
    assert.equal(verified?.user_id, "google:12345");

    const expired = await verifySessionToken(token, SECRET, now + 61);
    assert.equal(expired, null);

    const tampered = `${token}x`;
    const bad = await verifySessionToken(tampered, SECRET, now + 10);
    assert.equal(bad, null);
  });

  it("encrypts and decrypts Google OAuth token bundles cleanly", async () => {
    const bundle = {
      access_token: "ya29.fake-access",
      refresh_token: "1//fake-refresh",
      scope: OAUTH_SCOPES.join(" "),
      token_type: "Bearer",
      expires_at: 1_700_003_600,
    };

    const encrypted = await encryptTokenBundle(bundle, SECRET);
    assert.ok(!encrypted.includes("fake-access"));
    assert.ok(!encrypted.includes("fake-refresh"));

    const decrypted = await decryptTokenBundle(encrypted, SECRET);
    assert.deepEqual(decrypted, bundle);
  });

  it("requireAuth returns 401 when cookie is missing and verified user_id when valid", async () => {
    const env = { SESSION_SECRET: SECRET } as Env;

    const missing = await requireAuth(new Request("https://app.example.com/api/me"), env);
    assert.ok("response" in missing);
    assert.equal(missing.response.status, 401);

    const now = Math.floor(Date.now() / 1000);
    const token = await signSessionToken(
      { user_id: "google:999", email: "vishwa@example.com", name: "Vishwa", iat: now, exp: now + 300 },
      SECRET,
    );
    const ok = await requireAuth(
      new Request("https://app.example.com/api/me", {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
      }),
      env,
    );
    assert.ok("user" in ok);
    assert.equal(ok.user.user_id, "google:999");

    // Missing SESSION_SECRET returns 503 auth_not_configured.
    const unconfigured = await requireAuth(new Request("https://app.example.com/api/me"), {} as Env);
    assert.ok("response" in unconfigured);
    assert.equal(unconfigured.response.status, 503);
  });

  it("rejects malformed session payloads and corrupted encrypted token cookies", async () => {
    const valid = await signSessionToken(
      { user_id: "", email: "", name: "", iat: 1, exp: 9_999_999_999 },
      SECRET,
    );
    assert.equal(await verifySessionToken(valid, SECRET), null);
    assert.equal(await verifySessionToken("not-a-token", SECRET), null);
    assert.equal(await verifySessionToken("bad.base64.sig", SECRET), null);

    // Corrupted AES-GCM token bundle returns null instead of throwing.
    assert.equal(await decryptTokenBundle("no-dot-here", SECRET), null);
    assert.equal(await decryptTokenBundle("AAAA.BBBB", SECRET), null);
    const enc = await encryptTokenBundle(
      { access_token: "a", expires_at: 123 },
      SECRET,
    );
    assert.equal(await decryptTokenBundle(enc, "wrong-secret-completely-different!!"), null);
    assert.equal(await decryptTokenBundle(".missing-iv", SECRET), null);
    const [iv, ct] = enc.split(".");
    const flipped = `${iv}.${ct.slice(0, -1)}${ct.endsWith("A") ? "B" : "A"}`;
    assert.equal(await decryptTokenBundle(flipped, SECRET), null);
  });

  it("handles exact expiry boundary, empty token parts, and signature length mismatch", async () => {
    const now = 1_700_000_000;
    const token = await signSessionToken(
      { user_id: "google:edge", email: "e@example.com", name: "Edge", iat: now - 10, exp: now },
      SECRET,
    );
    // Exact boundary exp === nowEpochSec must fail closed.
    assert.equal(await verifySessionToken(token, SECRET, now), null);
    // Valid 1 second earlier.
    assert.equal((await verifySessionToken(token, SECRET, now - 1))?.user_id, "google:edge");
    // Empty body / empty sig / different length sig.
    assert.equal(await verifySessionToken(".sigonly", SECRET, now - 1), null);
    assert.equal(await verifySessionToken("bodyonly.", SECRET, now - 1), null);
    assert.equal(await verifySessionToken(`${token.split(".")[0]}.short`, SECRET, now - 1), null);
  });

  it("requireAuth returns 401 session_expired for expired cookie and getGoogleTokens fails closed", async () => {
    const env = { SESSION_SECRET: SECRET } as Env;
    const past = Math.floor(Date.now() / 1000) - 60;
    const expiredToken = await signSessionToken(
      { user_id: "google:old", email: "old@example.com", name: "Old", iat: past - 60, exp: past },
      SECRET,
    );
    const expRes = await requireAuth(
      new Request("https://app.example.com/api/me", {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(expiredToken)}` },
      }),
      env,
    );
    assert.ok("response" in expRes);
    assert.equal(expRes.response.status, 401);
    const expBody = (await expRes.response.json()) as { error: { code: string } };
    assert.equal(expBody.error.code, "session_expired");

    // getGoogleTokens edge cases: missing secret, missing cookie, malformed percent-encoding.
    assert.equal(await getGoogleTokens(new Request("https://app.example.com/api/me"), {} as Env), null);
    assert.equal(await getGoogleTokens(new Request("https://app.example.com/api/me"), env), null);
    assert.equal(
      await getGoogleTokens(
        new Request("https://app.example.com/api/me", {
          headers: { Cookie: `${TOKEN_COOKIE_NAME}=%E0%A4%A` },
        }),
        env,
      ),
      null,
    );
  });
});
