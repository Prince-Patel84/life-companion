import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildGoogleAuthUrl,
  decryptTokenBundle,
  encryptTokenBundle,
  OAUTH_SCOPES,
  requireAuth,
  SESSION_COOKIE_NAME,
  signSessionToken,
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
  });
});
