# Track B Worker Test Matrix & Coverage (`Issues #20, #9, #10, #23`)

> **Living document** — updated whenever tests or routes change.
> Run tests: `npm run test:worker`
> Run coverage: `npm run test:coverage`
> Run automated GUI tests (screenshots): `npm run test:gui`

## Latest Measured Coverage (`node --experimental-test-coverage`)
- **Tests:** **47 / 47 passing** (11 suites, ~361 ms)
- **Overall:** **98.15% lines** · **91.03% branches** · **96.51% functions**
  - `src/api/context.ts`: **100.00% lines** · **94.74% branches** · **100.00% funcs**
  - `src/api/gemini.ts`: **100.00% lines** · **91.67% branches** · **66.67% funcs**
  - `src/api/tools.ts`: **100.00% lines** · **84.21% branches** · **100.00% funcs**
  - `src/api/byok.ts`: **96.74% lines** · **89.80% branches** · **100.00% funcs**
  - `src/api/auth.ts`: **99.53% lines** · **89.90% branches** · **100.00% funcs**
  - `src/api/retry.ts`: **98.06% lines** · **95.00% branches** · **100.00% funcs**
  - `src/api/index.ts`: **86.40% lines** · **86.76% branches** · **100.00% funcs**
- **Playwright GUI + WebRTC Edge-Case Suite (`npm run test:gui`, real `cf dev`):** **26 / 26 passing** (desktop `1280×800` + mobile `390×844` with `.webm` video proofs).
- **Typecheck (`npm run typecheck`):** `0 errors` (`strict: true`).
- **Build (`npm run build` / `cf build`):** **PASSED** on Node `v22.24.0` (`44.87 kB` Worker bundle, gzip `12.77 kB`).
- **Cycle 2 Natural 20-Turn QA Story (`src/api/live-qa-story.mjs`):** **PASSED LIVE (2m32s)** — **9 / 9 tools triggered naturally** (`memory: 3`, `smart_search: 1`, `run_math: 1`, `manage_alert: 2`, `manage_settings: 1`, `search_evidence: 1`, `ingest_file: 1`, `ask_ui_input: 1`, `manage_calendar: 2`), **zero empty replies**, real **`2027-01-02` / `2027-01-08` dates** (no more `2023` hallucination!), and exact Turn 20 recall (`રોહન`, `5 hours`, `સાયબર સિક્યોરિટી લેબ ચાર`).
- **Live Full Verification (`node src/api/live-full-verify.mjs`):** **PASSED LIVE (37s)** — real `gemini-live-1` WebRTC (`HTTP 200`, `dataChannelOpened=true`, `remoteAudioTrackReceived=true`), real **`search_evidence` `function_call` → `function_result` round-trip**, real **206-char live Gujarati transcript**, real `gemini-3.5-flash-lite` Gujarati fallback reply, and real Gujarati TTS voice synthesis (`125,328` audio bytes ready for automated voice-in testing).
- **Real Spoken Voice-In → Voice-Out (`node src/api/live-audio-roundtrip.mjs`):** **PASSED LIVE (28s)** — synthesized real Gujarati speech via TTS (`177,166 B` 24kHz → `118,110 B` 16kHz PCM), streamed into live `gemini-live-1`, verified exact `inputTranscription` (*"નમસ્તે, આજે મારું મન થોડું થાકેલું છે."*), real Gujarati `outputTranscription` (*"નમસ્તે, ક્યારેક આવું અનુભવવું સ્વાભાવિક છે. થોડો આરામ કરો અને મનગમતી પ્રવૃત્તિ કરો, સારું લાગશે."*), and **`331,680 bytes` (~6.9s)** of spoken 24kHz PCM audio returned.
  - *8 real bugs caught & fixed across live testing + code audit + screenshots:*
    1. `getUserMedia()` required a secure origin (`http://127.0.0.1:...` instead of `about:blank`).
    2. `gemini-2.5-flash` returned `HTTP 404` (*"no longer available to new users"*).
    3. `gemini-flash-latest` hung > 120s without timeout → switched `GEMINI_TEXT_MODEL` to fast `gemini-3.5-flash-lite` + added `AbortSignal.timeout(20_000)`.
    4. `live-01-welcome.png` caught missing vertical gap between `#status-banner-out` and `Continue with Google` → fixed with `.welcome-card .banner { margin-bottom: 1rem; }`.
    5. **`output.transcript.delta` omits `source: "model"`** (only sent on `output.transcript.start`) — fixed `src/ui/app.js` to track `transcript_id -> source` Map so live Gujarati transcripts never get dropped.
    6. `fetchGemini()` in `src/api/gemini.ts` had no timeout → added default `AbortSignal.timeout(20_000)`.
    7. `src/ui/live.js` didn't listen to `pc.onconnectionstatechange` → added `onDisconnect` hook so dropped sessions reset `liveClient = null` calmly.
    8. Multi-stream `output.transcript.start` concatenated words with no space (`"છું.જીવન"`) → added space boundary when `activeModelTranscriptId` changes.

---

## Scenario-by-Scenario Status — Issues `#9`, `#10`, `#23` (TDD)

### BYOK Gemini API Key Storage (`src/api/byok.ts`, Issue `#9`)
- [x] `validateGeminiApiKeyFormat()` accepts valid Gemini keys and rejects empty, whitespace, too-short, or control-char keys
- [x] `encryptSecret()` / `decryptSecret()` round-trips AES-256-GCM using domain-separated `lc-byok:` key derivation
- [x] `decryptSecret()` returns `null` on corrupted format, tampered ciphertext, wrong secret, or empty IV (never throws)
- [x] `saveUserGeminiKey()` stores ciphertext only (never plaintext) in D1 `settings` scoped strictly to `user_id`
- [x] `user_id` isolation: User A cannot read, overwrite, or delete User B's BYOK key
- [x] `deleteUserGeminiKey()` removes only the authenticated user's key
- [x] `resolveGeminiApiKey()` prefers user's D1 BYOK key, falls back to `env.GEMINI_API_KEY`, returns `null` if neither set
- [x] `GET /api/settings/gemini-key` returns `{ configured, source }` only — **never returns plaintext or ciphertext key**
- [x] `PUT /api/settings/gemini-key` rejects invalid key (`400`), missing `SESSION_SECRET` (`503`), and never echoes the key in response JSON
- [x] `DELETE /api/settings/gemini-key` clears key and returns `{ ok: true, configured: false }`
- [x] All `/api/settings/gemini-key` routes require auth (`401` when logged out)

### Thin Gemini Live & Fallback Client (`src/api/gemini.ts`, Issues `#9`, `#23`)
- [x] `JANAKBHAI_GUJARATI_SYSTEM_INSTRUCTION` includes natural Gujarati cadence markers (`એટલે`, `ઠીક છે ને?`, `વાત પહોંચે છે?`), `1.25×` pace guidance, Give First / Ask Little, Listen-Only, Comeback Rule, and Crisis Escalation
- [x] `buildLiveToolDeclarations()` emits all 9 tool contracts as `type: "function"` declarations
- [x] `createLiveSession()` calls `POST /v1beta/interactions` (`model: "gemini-live-1"`, `store: false`, `thinking_level: "low"`, `speech_config: [{ voice: "Fola", language: "gu-IN" }]`) and `POST /v1beta/interactions/{id}/auth_tokens`
- [x] `createLiveSession()` returns `{ interaction_id, auth_token, model, stun_url, system_instruction, quota_fallback: false }` and never exposes the API key
- [x] `createLiveSession()` retries transient `503` / network drop up to 3× and succeeds on recovery
- [x] `createLiveSession()` detects `429` / `quota_exceeded` / `RESOURCE_EXHAUSTED` immediately and returns calm `GeminiQuotaError` (`fallback: "keyboard"`, zero raw JSON/stack traces)
- [x] `createLiveSession()` handles missing `interaction.id` or `auth_token` or non-retryable `4xx` cleanly without leaking secrets
- [x] `generateTextFallbackReply()` sends keyboard/Web Speech message to Gemini REST endpoint, extracts reply text, retries transient `503`, and maps `429` to `GeminiQuotaError`
- [x] `POST /api/live/session` requires auth (`401`), returns `400 byok_key_missing` when no key configured, `200` ephemeral token on success, `429` calm quota fallback JSON on quota error
- [x] `POST /api/chat` requires auth (`401`), validates non-empty message (`400`), returns `{ reply_text, fallback_mode: true }` on success, calm `429` notice on quota error

### 9-Tool Dispatch Registry & Activity Trace (`src/api/tools.ts`, Issue `#10`)
- [x] Recognizes all 9 contract tools (`memory`, `smart_search`, `run_math`, `manage_alert`, `manage_settings`, `search_evidence`, `ingest_file`, `ask_ui_input`, `manage_calendar`)
- [x] Rejects unknown tool names safely with `status: "error"` and calm message (no stack trace)
- [x] Multi-intent batch dispatch executes multiple tool calls in one turn (mocking Track A tools) and builds `ToolActivityGroup` (`summary_label`, `total_duration_ms`, `items`)
- [x] Activity Trace preserves `trust_tag` (`your_data` / `jivan_vidya` / `test_guess`), clickable `source_url` & `timestamp` (`D3 · 01:04:45–01:06:10`), and `undo_id`
- [x] `ask_ui_input` with `is_secret: true` strictly scrubs `value` to `null` in both response and Activity Trace (`stored_in_keyring: true` / zero secret echo)
- [x] `manage_settings` handler reads/writes/lists D1 `settings` scoped to `user_id` AND blocks reading/writing/listing `byok_gemini_api_key` via tool call (security boundary)
- [x] Default unwired Track A / future Track B tools return calm `status: "error"` (`tool_not_wired`) without crashing
- [x] Unexpected async throw inside a tool handler is caught and returned as calm `status: "error"` (no leaked stack trace)
- [x] `POST /api/tools/dispatch` requires auth (`401`), ignores any client-supplied `user_id` (uses verified session `user_id`), validates payload (`400`)

### Installable PWA, Hold-to-Speak & Fallback GUI (`src/ui/*`, `src/api/gui.spec.ts`, Issue `#23`)
- [x] `manifest.webmanifest` includes valid `name`, `start_url`, `display: "standalone"`, White & Orange colors (`#fffaf5`, `#ea580c`), and `icons` (`icon.svg`)
- [x] `sw.js` caches offline shell assets and explicitly skips caching `/api/*` and `/auth/*`
- [x] `decodeEventFrame()` decodes binary `ArrayBuffer` and `Uint8Array` UTF-8 JSON frames safely and ignores malformed frames
- [x] Desktop (`1280×800`) + Mobile (`390×844`) logged-in state shows Hold-to-Speak button, BYOK Gemini key card, Keyboard fallback input, and collapsible Activity Trace using White & Orange tokens with **English-only UI chrome**
- [x] Zero horizontal overflow and zero console errors on both desktop and mobile
- [x] `429` quota response on `/api/live/session` automatically activates calm keyboard / Web Speech fallback banner with zero raw JSON or stack traces
- [x] Sending a keyboard fallback turn renders the companion's Gujarati reply cleanly and expands Activity Trace with clickable `D3 · 01:05:01` Shivir link

---

## Scenario-by-Scenario Status — Issue `#20` (Existing Baseline)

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
- [x] Expired token (> 7 days) → rejected `401 session_expired` (`auth.test.ts`)
- [x] Malformed session payload / corrupted `lc_gtok` cookie → safely returns `null` without throwing (`auth.test.ts`)
- [x] `GET /auth/me` unauthenticated → `401`; authenticated → returns verified `user_id`, granted scope names, `has_refresh_token`, **never returns raw tokens** (`worker.test.ts`)
- [x] `GET /api/me` valid cookie + healthy D1 → `200` with verified `user_id` and `d1_ready: true` (`worker.test.ts`)
- [x] `GET /api/me` valid cookie + failing D1 → `200` with `d1_ready: false`, **no stack trace leaked** (`worker.test.ts`)
- [x] Unknown `/api/*` while logged out → `401` (auth runs first) (`worker.test.ts`)
- [x] Unknown `/api/*` while logged in → `404 not_found` (`worker.test.ts`)

### Logout, Static Assets & Fault Handling
- [x] `POST /auth/logout` clears all 3 cookies (`Max-Age=0`) (`worker.test.ts`)
- [x] Non-`/api/*` & non-`/auth/*` routes fall through to Workers Static Assets (`worker.test.ts`)
- [x] Unexpected async throw in `env.ASSETS.fetch()` → calm `500 internal_error`, **no stack trace leaked** (`worker.test.ts`)
- [x] Retry helper handles `429`/`503`, ignores `body.cancel()` errors, and returns final `503` after exhausting retries (`retry.test.ts`)

---

## Verified Live vs Mocked / Automated Status
- **Mocked / Automated Verified:** Issues `#9`, `#10`, `#23` (Gemini Live `auth_tokens`, WebRTC helper, `429` fallback, 9-tool dispatch, BYOK encrypted D1 storage, PWA shell).
- **Not Yet Verified Live:** Real Gemini Live (`gemini-live-1`) WebRTC audio session with a live BYOK key on real Android/iOS/desktop devices, and live Track A D1 tool handlers once `#4`/`#5`/`#6`/`#7`/`#19`/`#22` land in Workers.
