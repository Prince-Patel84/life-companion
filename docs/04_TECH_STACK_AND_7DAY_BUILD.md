# 04 — Tech Stack & 7-Day Laptop MVP Build Plan

> **Status:** Drafted (Sections 1–4 drafted)

## Sections to Draft & Review
1. [x] **Minimal Laptop Tech Stack** (Backend, Local SQLCipher DB, LLM Provider/BYOK, Voice + Typing UI)
2. [x] **Repository Folder Layout & Module Boundaries**
3. [x] **Co-Builder Split (2-Person Parallel Workstreams)**
4. [x] **Day 1–7 Build Checklist & Dogfood Rubric**

---

## 1. Minimal Laptop Tech Stack (Gemini Live + Minimal Code Constraints + 8-Tool AI Belt)

Goal: Reuse mature existing libraries to stay tiny and shippable in **1 week** on two students' laptops. **No rigid product/workflow constraints in code** — the AI and the user decide pillars, trackers, alerts, and rules dynamically. Code enforces *only* the non-negotiable floor from `NON_NEGOTIABLES.md` (local encryption, no raw SQL corruption, undo history, exact math tool, crisis/dual-use safety).

| Layer | Week 1 Choice | Why |
|---|---|---|
| **Backend API** | **Python 3.11+ & FastAPI** | Fast to build, strict JSON/tool validation (`pydantic`), serves local WebSocket/ephemeral token for Gemini Live. |
| **Voice (Primary)** | **Gemini Live (`@google/genai` / `google-genai`) + Typing Fallback** | Natural real-time bidirectional voice + native tool calling. Fallback: quiet keyboard / Web Speech API. |
| **Local Encrypted DB** | **SQLCipher (`sqlcipher3-binary` / AES-256) + FTS5** | Satisfies `NON_NEGOTIABLES.md` (`life.db` in OS app-data) + built-in instant keyword `smart_search`. |
| **OS Key Storage (BYOK)** | **`keyring` (Python library)** | First-run BYOK setup (via `ask_ui_input` with `is_secret: true`): user pastes their own Gemini API key, stored in Windows Credential Manager / macOS Keychain / Linux Secret Service — never `.env`, never plain text, swappable/deletable anytime. |
| **Diagnostics & Logging** | **Local rotating JSONL (`<app-data>/logs/app.jsonl`)** | Structured logs for bugs & tuning: timestamp, event/tool name, duration (`ms`), status (`ok`/`error`), error type, token/latency counts, model name. **Privacy rule:** *never* log API keys, DB keys, raw voice transcripts, file contents, or `life.db` records. Includes 1-click "Clear Logs" + "Export Debug Report". |
| **Document Parsing** | **`pymupdf` (PDF), `python-docx` (Word), `openpyxl`/`csv` (Excel/CSV)** | Extracts text & tables locally from dropped files into `dynamic_tables` + FTS5 search index. |
| **Alerts & Scheduler** | **Local scheduler (`APScheduler` or lightweight asyncio loop)** | Runs time-based & data-condition alerts locally (quiet hours & limits controlled by voice). |
| **UI (1-Screen Voice View)** | **Lightweight HTML / CSS / Vanilla JS** on `127.0.0.1` | Voice-first orb/button + drag-and-drop files/photos + **inline `ask_ui_input` cards (voice continues!)** + **collapsible Antigravity-style Tool Activity Trace** (`Updated 3 things · 2s ▾` + `Undo`). |
| **Evidence KB** | **Curated `kb/jivan_vidya_kb.json` + FTS5** | Jivan Vidya upfront as the default wisdom layer (separate peer-reviewed science `research` KB deferred post-Week 1). Read-only local lookup via `search_evidence`. |

### The 8-Tool AI Belt (`src/tools/`)
1. **`memory`** — Create/update/soft-delete across `goals`, `tasks`, `life_logs`, `proofs`, and AI-created `dynamic_tables` (logs every write to `change_log` for undo).
2. **`smart_search`** — SQLite FTS5 keyword + date/pillar/table filter across all local records & imported files.
3. **`run_math`** — Deterministic local math (`sum`, `avg`, `count`, rolling 7/30-day baselines, trends).
4. **`manage_alert`** — Create, list, snooze, or cancel time & condition alerts (fully voice-controlled).
5. **`manage_settings`** — Voice-controlled preferences (tone, quiet hours, `pause_mode`, dormant trackers, backup/export trigger).
6. **`search_evidence`** — Retrieve-first lookup against local `evidence_kb.json` for `"Why?"` receipts.
7. **`ingest_file`** — Handles **PDF, DOCX, Excel/CSV, TXT/MD, and Photos/Screenshots** (extracts text/tables locally or sends images to vision model; tags estimates `[Test / Guess]`).
8. **`ask_ui_input`** — Pops **1 tiny inline UI card** for things awkward to speak (**email, URL, exact number/amount, file/photo upload, quick choice, or `is_secret` key/password**) *without interrupting Gemini Live voice*. Secret values route straight to OS keyring and are **never** echoed back to the LLM transcript.

> **Swap-Friendly Note:** If you and your co-builder strongly prefer TypeScript/Node (`better-sqlite3-multiple-ciphers`), we can swap the backend before unlocking the coding gate — the DB schema, 8 tools, and 7-day plan stay identical.

---

## 2. Repository Folder Layout & Module Boundaries

Keep modules small, single-purpose, and cleanly separated so both co-builders can edit without merge conflicts:

```text
life-companion/
├── docs/                     # Locked PDD & specs (this folder)
├── kb/
│   └── evidence_kb.json      # Curated local peer-reviewed cards (~10–12)
├── src/
│   ├── db/
│   │   ├── connection.py     # SQLCipher open/close, WAL, keyring key loading
│   │   ├── schema.sql        # 4 core tables + dynamic_tables + indexes
│   │   ├── repository.py     # CRUD + Proof Gate transaction + backups/export/wipe
│   │   └── calibration.py    # Reality Calibration rules (Doc 01, Sec 4)
│   ├── engine/
│   │   ├── auto_tagger.py    # Voice/text → Task Behavior Profile JSON + Vault route
│   │   ├── playbooks.py      # Whole-Life Pillar playbooks & safety boundaries
│   │   ├── brick_engine.py   # 10-min Brick picker, Smaller, Stuck (coach-not-doer)
│   │   ├── anomalies.py      # Deterministic Burnout Drift, Deadline Collision, Avoidance Loop
│   │   ├── tone.py           # Good / Normal / Bad-Day mode adaptation
│   │   └── receipts.py       # Retrieve-first KB lookup + 3-tag "Why?" receipts + experiments
│   ├── llm/
│   │   └── client.py         # Thin BYOK LLM wrapper + strict JSON validation
│   ├── api/
│   │   └── app.py            # FastAPI routes serving UI + local JSON API
│   └── ui/
│       ├── index.html        # Single-screen layout
│       ├── styles.css        # Clean, calm, low-clutter styling
│       └── app.js            # Voice/text input, Brick, Proof Gate, Wall, Vault, Dynamic Tables
├── tests/
│   ├── test_db_proof_gate.py # Proof Gate transaction & 1-mission-per-pillar invariant
│   ├── test_calibration.py   # Reality Calibration edge cases
│   ├── test_anomalies.py     # Deterministic baseline & threshold checks
│   └── test_receipts.py      # Hard abstention & KB lookup checks
└── README.md                 # 3-command local run instructions
```

---

## 3. Co-Builder Split & GitHub + Antigravity Parallel Workflow

Designed for **2 co-builders both using Antigravity** so your two agents never fight over the same files:

| Workstream | Owner | Folders Owned (Strict Lane) | Core Deliverable |
|---|---|---|---|
| **A — Data, Tools & Trust** | **`@Vishwa7399`** | `src/db/*`, `src/tools/memory.py`, `src/tools/smart_search.py`, `src/tools/run_math.py`, `src/tools/manage_alert.py`, `src/tools/search_evidence.py`, `src/logging/*`, `kb/evidence_kb.json`, `tests/*` | SQLCipher + FTS5 + `dynamic_tables`, `change_log` (undo), `alerts`, `settings`, privacy-safe rotating JSONL logger, exact math tool, vetted KB, unit tests. |
| **B — Gemini Live, Inputs & UI** | **`@Prince-Patel84`** | `src/llm/*`, `src/tools/ingest_file.py`, `src/tools/manage_settings.py`, `src/tools/ask_ui_input.py`, `src/api/*`, `src/ui/*` | BYOK keyring setup, Gemini Live bidirectional voice + tool-calling loop, `ingest_file` (PDF/DOCX/Excel/Photo), `ask_ui_input` inline pop-ins, 1-screen UI + collapsible Antigravity-style Activity Trace. |

### GitHub Workflow (Fast & Conflict-Free)
- **Branches:** Protect `main` (always runnable). Every task gets a short-lived branch: `feat/a-<topic>`, `feat/b-<topic>`, or `fix/<topic>`. Squash-merge via **Pull Request** after a 2-minute check from your co-builder.
- **Milestones & Issues:** Create 1 milestone (`Week 1 MVP`) with small 1-session Issues using labels: `stream-a`, `stream-b`, `shared-contract`, `bug`, `dogfood`. Link PRs with `Closes #<issue>`.
- **Day 1 Shared Contract PR (Both Review First):** Lock `src/db/schema.sql`, the **8 tool JSON schemas**, and local API/WebSocket event shapes in **one small PR** before splitting off. After that, Stream B can mock Stream A's tool responses (and vice versa) until integration.
- **Antigravity Lane Rule:** When kicking off a session in Antigravity, paste: *"Work on Issue #X on branch `feat/...`. Only edit files inside Stream [A/B]'s lane. Do not touch the other stream's files."*
- **Repo Hygiene (`.gitignore` Day 1):** Never commit `life.db`, `life.db-*`, `logs/*.jsonl`, backups, exported JSON, `.env`, or API keys.

---

## 4. Day 1–7 Build Checklist & Dogfood Rubric

- **Day 1 — Foundation:** Project skeleton, `life.db` with SQLCipher + OS keyring, `schema.sql` (4 core tables + `dynamic_tables` + indexes), basic CRUD + unit test for Proof Gate & 1-mission-per-pillar invariant.
- **Day 2 — Auto-Tagger & Vault:** `llm/client.py` + `auto_tagger.py` (natural text → validated Profile JSON + Idea Vault routing + confidence abstention question) + dynamic table row creation.
- **Day 3 — Brick Engine & Proof Gate:** `brick_engine.py` (`Next Brick`, `Smaller`, `Stuck` coach-not-doer), `playbooks.py` (Career, Health, Communication), transactional Proof Gate + `actual_minutes` calibration.
- **Day 4 — 1-Screen Local UI:** Connect FastAPI to `src/ui/` — Active Missions by Pillar, Current 10-Min Brick, Proof submitter, Shipped Wall, Idea Vault, read-only Dynamic Tables view + CSV/JSON export.
- **Day 5 — Voice + Keyboard Fallback:** Laptop mic input + spoken responses (Web Speech API) alongside frictionless typing fallback; quick voice-note proof option.
- **Day 6 — Anomalies, Receipts & Tone:** Wire the 3 deterministic Anomaly Checks (`Burnout Drift`, `Deadline Collision`, `Avoidance Loop` + Quiet Pillar), `evidence_kb.json` (~10–12 cards), 3-tag `"Why?"` receipts, 5–7 day experiment log, Good/Normal/Bad-Day tone, and crisis safety escalation.
- **Day 7 — Real Dogfood Day (Both Co-Builders):** Each co-builder uses the app for a full real day on their own Career, Health, and Communication tasks — no fake demo data.

### Day 7 Dogfood Pass/Fail Rubric
A successful Week 1 MVP hits **all 5**:
1. **Zero Forms:** Both users logged ≥ 5 real voice/text updates without editing manual forms.
2. **Real Shipping:** Both completed ≥ 3 real 10-min Bricks **with proof** on the Shipped Wall (zero hollow checkboxes).
3. **Honest Trust:** Asking `"Why?"` separated `[Your Data]`, `[Research]`, and `[Test / Guess]` cleanly (and abstained when thin).
4. **Early Warning:** At least 1 deterministic anomaly check (or clean abstention if < 5 days of logs) behaved accurately.
5. **Privacy Check:** `life.db` is unreadable without the keyring key; full export and wipe work cleanly.

### Deliberately Cut From Week 1
No mobile app, no cloud sync/login (beyond optional encrypted folder mirror), no OAuth integrations, no social feed/leaderboards, no webcam tracking, no 2D/3D avatar animations, no separate peer-reviewed science `research` KB (deferred post-MVP in favor of Jivan Vidya upfront).

---

## 5. Jivan Vidya KB Curation, `life.db` Pairing & Live WebRTC Notes
- **Extraction:** Pull timestamped Gujarati (`gu`, `asr`) transcripts offline via `youtube-transcript-api` from playlist `PLdhOr7qp9L-s` (11 videos, ~30+ hours). Reuses the existing `search_evidence` tool (`TrustTag`: `"your_data" | "jivan_vidya" | "test_guess"`).
- **No Blind Fixed-Time Chunks:** Production `kb/jivan_vidya_kb.json` **must be chunked by complete topic/idea boundary** so a teaching never gets sliced mid-thought and changes meaning.
- **Strict Cleaning Pass Before Indexing:**
  - Remove non-teaching noise: mic/audio checks, coughing/silence tags (`[ગળું સાફ કરે છે]`), break/logistics announcements, and ASR stutters.
  - Exclude unproductive derailments (e.g., off-track objections trying to falsify a point without engaging with its meaning).
  - Preserve **complete Q&A / analogy arcs**, faithful Gujarati wording, bilingual (`gu` + English/Gujlish) keywords for FTS5, and exact `start_sec`–`end_sec` YouTube URLs.
  - Lightweight **human spot-check** before promoting cleaned cards into `kb/`.
- **Tool-Scoped `life.db` Pairing:** Live turns combine **encrypted local `life.db` context** (via `memory`, `smart_search`, `run_math` — never raw SQL or full DB dumps) with **cleaned Jivan Vidya cards** (`search_evidence`) so advice connects directly to the user's real patterns. **Mid-turn tool calls are intentionally kept** (small voice latency is accepted to guarantee every reply stays grounded).
- **Hybrid Semantic Retrieval (Zero Vector DB):** Pure FTS5 struggles with Gujarati dialect and English/Gujlish queries. Compute **local embeddings once offline** for `jivan_vidya_kb.json` (and cached per `life.db` note) using plain **Python + NumPy cosine similarity** (`< 5 ms`), paired with FTS5 as fallback.
- **Conversation-First Pacing:** Let the natural Gujarati dialogue breathe first — do **not** force a Brick or heavy auto-tagging on every turn. Surface a tiny daily step only when it fits naturally, and write `life.db` updates lightly without interrupting the human flow.
- **Gemini Live (`gemini-live-1`) SDK & WebRTC Notes (Track B, Verified Live):**
  - Pin **`google-genai >= 3.7.0`** (replaces raw `urllib` glue; required for native Live Interactions API + `auth_tokens`).
  - Configure Google STUN (`stun:stun.l.google.com:19302`) and wait for ICE gathering before sending `offer_sdp`.
  - Decode binary UTF-8 **`ArrayBuffer`** frames on the `'events'` DataChannel with `TextDecoder('utf-8')` before `JSON.parse()` so live transcripts and `function_call` events work.
  - Listen on both client-created (`ordered: true`) and remote-opened (`pc.ondatachannel`) DataChannels, and wrap REST calls in 3-try retries for transient `WinError 10054` SSL resets.
  - **Calm Network-Drop Recovery:** Never flash raw red JSON stack traces during a conversation; retry quietly 3× and show one gentle message (*"એક પળ, નેટવર્ક ફરી જોડાઈ રહ્યું છે..."*).
  - Steer Janakbhai's measured **`1.25×` pace (`~155–165 WPM`)**, rhythm markers, and Socratic turn-taking via `system_instruction` (no numeric speaking-rate slider in `speech_config`).

---

## 6. v1 Cloud Pivot (Option A) — 24/7 Cloudflare + Google Calendar + Mobile PWA

Supersedes the laptop-only SQLCipher/FastAPI runtime for v1 so both co-builders can use it **24/7 free from both phone and laptop**.

| Layer | v1 Choice (Free Tier) | Why |
|---|---|---|
| **Runtime & Frontend** | **Cloudflare Workers + Workers Static Assets** (`cf` CLI) | 24/7 free HTTPS, serves API + **Installable Mobile/Desktop PWA** (Android, iOS, laptop from 1 codebase). |
| **Database** | **Cloudflare D1** (SQLite + FTS5 + `user_id` isolation) | Free tier (5 GB), mirrors our exact `schema.sql` (`goals`, `tasks`, `life_logs`, `proofs`, `dynamic_tables`, `dynamic_rows`, `nishkarsh`, `embeddings`, `alerts`, `settings`, `change_log`). |
| **File & Photo Storage** | **User's Own Google Drive** (`drive.file` scope + compression) | Zero R2 needed — users own their own files inside one app folder (15 GB free). Photos auto-compress (`WebP`/resized) and docs compress (`gzip`/`zip`) before upload. |
| **Auth & Calendar** | **Google OAuth 2.0** (`openid email profile` + `calendar.events` + `drive.file`) | One-tap **Google Login** + **full Google Calendar CRUD** (`manage_calendar` 9th tool) + **Drive file storage** (kept in Testing mode for co-builders = free, zero verification wait). |
| **Voice & Quota Safety** | **Gemini Live (`gemini-live-1`) — Push-to-Talk Default** | Adopted from `@Vishwa7399` (Issue #10): push-to-talk default prevents burning free-tier quota on silence; auto-fallback to **keyboard / Web Speech** on `429`/quota errors; **mocked LLM in tests**. |
| **Wisdom KB** | **Full 11-Video Curated Jivan Vidya KB** | All 11 Gujarati Shivir videos (`PLdhOr7qp9L-s`) pulled via `youtube-transcript-api`, semantically cleaned & topic-boundary chunked, hybrid cosine + FTS5 search. |
| **Scheduled Checks** | **Workers Cron Triggers** | Runs deterministic anomaly checks & scheduled alerts 24/7 free. |

### Revised 2-Week v1 Build Plan (Realistic for 2 Builders)
- **Week 1 (Core Live Product):** Scaffold Worker (`cf init`) + D1 schema (with `user_id`), Google OAuth Login (Calendar + Drive scopes), **Installable PWA** shell, **Push-to-Talk Gemini Live** (`429` fallback + mocked tests), **compressed doc/photo uploads** to user's Google Drive + AI ingestion, core memory & `nishkarsh`, **full 11-video curated Jivan Vidya KB**.
- **Week 2 (Calendar, Anomalies & Dogfood):** **Full Google Calendar CRUD (`manage_calendar`)**, 3 deterministic anomaly checks via Cron Triggers, **real daily dogfooding on both mobile & laptop** (Prince & Vishwa).

### Complete Issue Execution Sequence (`#1`–`#23`, Parallel & Zero Blocking)

| Step | Track A (`@Vishwa7399`) | Track B (`@Prince-Patel84`) | Status / Notes |
|---|---|---|---|
| **Done** | **#1** Shared contracts (closed, PR #16) | **#1** Shared contracts (closed, PR #16) | Base schema & 8-tool contracts locked |
| **0 (First)** | Review & merge **PR #24**; decide on **PR #17** (**#2**) | Review & merge **PR #24**; decide on **PR #17** (**#2**) | **#2** superseded as primary DB by **#18** (keep PR #17 only as optional local/offline helper) |
| **1 (Parallel)** | **#18** D1 Schema (`user_id`, `nishkarsh`, `dynamic_rows`, `embeddings`)<br>**#3** Privacy-safe structured logging | **#20** Cloudflare Worker scaffold (`cf`) + Google OAuth Login (`Calendar` + `Drive`)<br>**#9** BYOK Gemini key + thin multimodal client | Independent — start immediately |
| **2 (Parallel)** | **#19** Full 11-Video Curated Jivan Vidya KB + Embeddings<br>**#4** `memory` tool (core, `dynamic_rows`, `nishkarsh`, Proof Gate, undo) | **#23** Push-to-Talk Gemini Live (`1.25×` Gujarati) + `429` fallback + PWA<br>**#10** Gemini Live voice loop + tool orchestration (mocked LLM tests) | **#10** & **#23** ship together; can mock **#18**/**#19** |
| **3 (Parallel)** | **#6** `run_math` (totals, rolling baselines, anomaly math)<br>**#5** + **#22** Hybrid `smart_search` & `search_evidence` (Cosine + FTS5) + Workers Cron (**#7** `manage_alert`) | **#12** `ask_ui_input` inline pop-in cards<br>**#13** `manage_settings` (tone, pause mode, `last_thread`, export/wipe)<br>**#14** 1-screen PWA UI + collapsible Activity Trace (clickable Shivir links + Undo) | **#5**/**#7** fold into **#22** Cron & hybrid search |
| **4 (Parallel)** | Harden anomaly checks & thin-data abstention tests | **#11** + **#21** `ingest_file` (PDF/DOCX/Excel/TXT/Photos, compressed → user's Google Drive `drive.file`) + `manage_calendar` (Google Calendar CRUD) | **#11** folds into **#21**; needs **#20** OAuth |
| **5 (Together)** | **#15** End-to-end integration, safety tests & real mobile/laptop dogfooding | **#15** End-to-end integration, safety tests & real mobile/laptop dogfooding | Final v1 ship gate |
| **Deferred** | **#8** Science `evidence_kb.json` | — | Post-MVP (replaced in v1 by **#19** Jivan Vidya KB) |
