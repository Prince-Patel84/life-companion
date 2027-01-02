# Track B Worker Test Matrix & Coverage (`Issue #20`)

> **Living document** — updated whenever tests or routes change.
> Run tests: `npm run test:worker`
> Run coverage: `npm run test:coverage`
> Run automated GUI tests (screenshots): `npm run test:gui`

## Latest Measured Coverage (`node --experimental-test-coverage`)
- **Tests:** **20 / 20 passing** (3 suites, ~234 ms)
- **Overall:** **99.36% lines** · **91.84% branches** · **100.00% functions**
  - `src/api/index.ts`: **100.00% lines** · **96.43% branches** · **100.00% funcs**
  - `src/api/auth.ts`: **99.53% lines** · **89.90% branches** · **100.00% funcs** (only unreachable defensive JSON-parse catch at lines `169–170`)
  - `src/api/retry.ts`: **98.08% lines** · **95.00% branches** · **100.00% funcs** (only unreachable post-loop fallback throw at lines `69–70`)

---

## Scenario-by-Scenario Status

### Health Check (`GET /api/health`)
- [x] Reports `ok: true`, `d1_bound: true`, `oauth_configured: false` when secrets are missing (`worker.test.ts`)
- [x] Reports `oauth_configured: true` when secrets are set and **never leaks secret values** (`worker.test.ts`)

### Starting Google Login (`GET /auth/login`)
- [x] Missing OAuth secrets → calm `503 oauth_not_configured` JSON (`worker.test.ts`)
- [x] Valid config → `302` redirect to `accounts.google.com` with `openid email profile`, `calendar.events`, `drive.file`, `access_type=offline`, `prompt=consent` (`auth.test.ts`, `worker.test.ts`)
- [x] Sets CSRF `lc_oauth_state` cookie with `HttpOnly`, `Secure`, `SameSite=Lax` (`worker.test.ts`)

### Returning from Google (`GET /auth/callback`)
- [x] Missing OAuth secrets → calm `503` (`worker.test.ts`)
- [x] User clicked Cancel (`?error=access_denied`) → calm `400 oauth_cancelled` (`worker.test.ts`)
- [x] Missing `code` or `state` → blocked `400 invalid_oauth_state` (`worker.test.ts`)
- [x] CSRF `state` mismatch → blocked `400 invalid_oauth_state` (`worker.test.ts`)
- [x] Token endpoint returns HTTP error (e.g. bad code / secret) → calm `502 oauth_exchange_failed` (`worker.test.ts`)
- [x] Token endpoint returns `200` without `access_token` → calm `502 oauth_missing_token` (`worker.test.ts`)
- [x] Userinfo endpoint returns HTTP error → calm `502 oauth_profile_failed` (`worker.test.ts`)
- [x] Userinfo missing `sub`/`email` → calm `502 oauth_incomplete_profile` (`worker.test.ts`)
- [x] Upstream network drops completely → retries **3 times** (4 total attempts), then returns calm `503 network_retry_exhausted` (`worker.test.ts`)
- [x] Upstream blips once with `503`, then recovers → retries quietly and completes login with `302` (`worker.test.ts`)
- [x] Email not in `ALLOWED_EMAILS` → blocked `403 account_not_allowed` (`worker.test.ts`)
- [x] Invited email succeeds → signs `lc_session`, encrypts `lc_gtok` (AES-256-GCM, zero plaintext tokens), clears `lc_oauth_state`, redirects `302` to `/` (`worker.test.ts`)

### Session Middleware & Protected Routes (`/auth/me`, `/api/me`, `/api/*`)
- [x] Missing `SESSION_SECRET` → calm `503 auth_not_configured` (`auth.test.ts`)
- [x] Missing cookie → `401 unauthorized` (`auth.test.ts`, `worker.test.ts`)
- [x] Tampered signature → `401 session_expired` (`auth.test.ts`, `worker.test.ts`)
- [x] Expired token (> 7 days) → rejected (`auth.test.ts`)
- [x] Malformed session payload / corrupted `lc_gtok` cookie / wrong key → safely returns `null` without throwing (`auth.test.ts`)
- [x] `GET /auth/me` unauthenticated → `401`; authenticated → returns verified `user_id`, granted scope names, `has_refresh_token`, **never returns raw tokens** (`worker.test.ts`)
- [x] `GET /api/me` valid cookie + healthy D1 → `200` with verified `user_id` and `d1_ready: true` (`worker.test.ts`)
- [x] `GET /api/me` valid cookie + failing D1 → `200` with `d1_ready: false`, **no stack trace leaked** (`worker.test.ts`)
- [x] Unknown `/api/*` while logged out → `401` (auth runs first) (`worker.test.ts`)
- [x] Unknown `/api/*` while logged in → `404 not_found` (`worker.test.ts`)

### Logout, Static Assets & Fault Handling
- [x] `POST /auth/logout` clears all 3 cookies (`Max-Age=0`) (`worker.test.ts`)
- [x] Non-`/api/*` & non-`/auth/*` routes fall through to Workers Static Assets (`worker.test.ts`)
- [x] Unexpected async throw in `env.ASSETS.fetch()` → calm `500 internal_error`, **no stack trace leaked** *(real bug caught & fixed!)* (`worker.test.ts`)
- [x] Retry helper handles `429`/`503`, ignores `body.cancel()` errors, and returns final `503` after exhausting retries (`retry.test.ts`)

### Verified Live on Local `cf dev` Server (`http://localhost:5173`)
- [x] **Real Google OAuth Consent Flow (Live!):** Verified by Prince (`princegithub84@gmail.com`) against real Google Cloud OAuth 2.0 (`openid email profile`, `calendar.events`, `drive.file`) — caught & fixed `bindings.secret()` requirement in `cloudflare.config.ts`.
- [x] **Real Browser Logged-In View (`src/ui/app.js`):** Real Google login redirects back to `/` and signs in cleanly.
- [x] **Real Browser GUI Check — Desktop (`1280×800`):** `/` (`200`), `styles.css` (`200`), `app.js` (`200`), `manifest.webmanifest` (`200`), zero console errors, zero clipped/overlapping elements.
- [x] **Real Browser GUI Check — Mobile (`390×844`):** `350.4px` card, `20px` horizontal padding, zero horizontal scrollbar, `48px` tap target.
- [x] **Real Browser 3× Retry Banner (`src/ui/app.js`):** Observed 4 total `GET /api/me -> 503` attempts with calm Gujarati banner (*"એક પળ, નેટવર્ક ફરી જોડાઈ રહ્યું છે..."*) settling to gentle fallback message.
- [x] **"Continue with Google" Click (`/auth/login`):** Returned calm `503 oauth_not_configured` when unconfigured, and `HTTP 302` to `accounts.google.com` once declared via `bindings.secret()`.
- [x] **`GET /api/health` on Local Worker:** Returned `200 OK`, `d1_bound: true`, `oauth_configured: true` (after declaring secrets), and all 5 requested scopes.

### Not Yet Tested (Needs Production Deploy)
- [ ] **Real Cloudflare D1 & Deployed HTTPS Worker:** Deployed `cf deploy` smoke test against remote `life-companion-db` (`20459991-fb7e-4eba-ba2a-d6b28ed15a08`).

---

## Textbook Software Testing Types Checklist
- [x] **Unit Testing:** Pure functions in `auth.ts` & `retry.ts` (`auth.test.ts`, `retry.test.ts`).
- [x] **Integration Testing (Mocked Upstreams):** Full `worker.fetch()` HTTP routing + cookies + crypto + mocked D1/Google (`worker.test.ts`).
- [x] **Negative / Security Testing:** CSRF mismatch, tampered/expired/malformed cookies, secret non-leakage, `ALLOWED_EMAILS` gate, auth-before-404.
- [x] **Fault-Injection / Resilience Testing:** Network drops, `429`/`503` retries, `body.cancel()` failure, D1 failure, async `ASSETS` crash.
- [x] **Static Analysis / Type Safety:** `tsc --noEmit` (`strict: true`, 0 errors).
- [x] **Build Verification:** `cf build` (Vite + Cloudflare Workers bundle + static assets).
- [x] **Contract Testing (Python shared schemas):** `pytest` (`4/4` on `src/contracts/*` & `src/db/schema.sql`).
- [x] **Automated Playwright GUI Suite (`npm run test:gui`, `src/ui/gui.spec.ts`):** **6 / 6 passing** (`7.3 s`) — desktop (`1280×800`) + mobile (`390×844`) across **logged-out** (zero console errors, no overflow), **logged-in** (profile card, D1 status, Sign Out click), and **503/offline retry banner** (calm Gujarati text + 4 total attempts), saving 6 screenshots to `test-results/screenshots/`.
- [x] **Frontend GUI Testing (Real Browser + Playwright):** Desktop + mobile visual check, assets, console errors, offline/503 retry banner, login button click, mocked logged-in profile + Sign Out.
- [x] **Live Environment Smoke / Acceptance Testing (Local Google OAuth):** Real Google sign-in verified live on `http://localhost:5173`; remote `cf deploy` + remote D1 smoke test pending.
- [ ] **Load / Performance Testing:** Not needed yet for 2-user private v1 MVP (add before public launch).
