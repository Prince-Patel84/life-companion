# 01 — MVP Database Schema & Task Behavior Profiles

> **Status:** Drafted (Sections 1–6 drafted)

## Sections to Draft & Review
1. [x] **SQLCipher Encryption & Local Key Storage**
2. [x] **Core Tables (`goals`, `tasks`, `life_logs`, `proofs`)**
3. [x] **Task Behavior Profile JSON & Auto-Tagging Rules**
4. [x] **Reality Calibration Rules** (how actual time, skips, and mood overwrite AI guesses)
5. [x] **Backup, Export & Wipe Protocol**
6. [x] **AI-Managed Dynamic Tables** (safe mini-spreadsheets for new situations)

---

## 1. SQLCipher Encryption & Local Key Storage

- **Single Local File:** One SQLCipher-encrypted database file (`life.db`) stored in the OS user app-data directory (e.g., `%APPDATA%/<app-name>/` on Windows, `~/Library/Application Support/<app-name>/` on macOS, `~/.local/share/<app-name>/` on Linux) — **never** inside the git repo or default cloud-synced folders.
- **Cipher Standard:** Use **SQLCipher v4 defaults** (AES-256-CBC, HMAC-SHA512 per-page auth, PBKDF2-HMAC-SHA512 with 256,000 iterations, 4096-byte pages). No custom cryptography.
- **Key Storage (Zero-Friction Launch):**
  - On first run, generate a cryptographically random 256-bit (32-byte) raw key.
  - Store it in the **OS native keyring** (Windows Credential Manager, macOS Keychain, or Linux Secret Service) so the app opens seamlessly without nagging for a password every session.
  - If no OS keyring is available, fall back to a user-entered passphrase in memory (never saved in plain text or `.env` files).
- **Fail-Closed & Privacy Guards:**
  - Enable `PRAGMA foreign_keys = ON;` and `PRAGMA journal_mode = WAL;` on every connection (WAL stays encrypted under the same key).
  - If the key is missing or fails to decrypt `life.db`, **fail closed** with a clear error — never silently create an unencrypted SQLite file.
  - Never print, log, or include the key, passphrase, or decrypted DB contents in error reports or telemetry.

---

## 2. Core Tables (`goals`, `tasks`, `life_logs`, `proofs`)

All IDs are UUIDv4 `TEXT` primary keys; all timestamps are ISO-8601 UTC strings (`TEXT`).

```sql
-- 1. Goals (Whole-Life Pillars: 1 active mission per pillar + ongoing habits + Idea Vault)
CREATE TABLE goals (
  id           TEXT PRIMARY KEY,
  pillar       TEXT NOT NULL,        -- e.g. 'career', 'health', 'communication' (open slug for any pillar)
  kind         TEXT NOT NULL DEFAULT 'mission'
               CHECK (kind IN ('mission', 'habit')),
  title        TEXT NOT NULL,
  description  TEXT,
  status       TEXT NOT NULL DEFAULT 'vault'
               CHECK (status IN ('active', 'vault', 'paused', 'done')),
  target_date  TEXT,                 -- optional ISO date (mainly for missions)
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

-- DB-level invariant: strictly 1 primary active mission PER life pillar
CREATE UNIQUE INDEX idx_one_active_mission_per_pillar
  ON goals(pillar) WHERE kind = 'mission' AND status = 'active';

-- 2. Tasks (10-min Bricks, sub-tasks, and vaulted task ideas)
CREATE TABLE tasks (
  id                 TEXT PRIMARY KEY,
  goal_id            TEXT REFERENCES goals(id) ON DELETE SET NULL,
  title              TEXT NOT NULL,
  raw_input          TEXT NOT NULL,  -- original voice/text utterance
  status             TEXT NOT NULL DEFAULT 'open'
                     CHECK (status IN ('open', 'in_progress', 'done', 'vault', 'dropped')),
  is_brick           INTEGER NOT NULL DEFAULT 1, -- 1 = 10-min Brick, 0 = larger task
  due_at             TEXT,           -- hard/flexible deadline timestamp
  deadline_type      TEXT CHECK (deadline_type IN ('hard', 'flexible', 'none')) DEFAULT 'none',
  profile_json       TEXT NOT NULL,  -- AI-inferred Task Behavior Profile (see Sec 3)
  calibrated_json    TEXT,           -- reality-overwritten fields (see Sec 4)
  user_override_json TEXT,           -- explicit 1-sentence user overrides
  est_minutes        INTEGER NOT NULL DEFAULT 10,
  actual_minutes     INTEGER,        -- filled on completion
  skip_count         INTEGER NOT NULL DEFAULT 0,
  last_skipped_at    TEXT,
  completed_at       TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

-- 3. Life Logs (zero-form daily voice/text entries + baselines)
CREATE TABLE life_logs (
  id           TEXT PRIMARY KEY,
  logged_at    TEXT NOT NULL,
  raw_text     TEXT NOT NULL,        -- transcript or typed note
  source       TEXT NOT NULL CHECK (source IN ('voice', 'text')),
  mood         INTEGER CHECK (mood BETWEEN 1 AND 5),     -- nullable if not mentioned
  energy       INTEGER CHECK (energy BETWEEN 1 AND 5),   -- nullable if not mentioned
  sleep_hours  REAL    CHECK (sleep_hours BETWEEN 0 AND 24),
  tags_json    TEXT NOT NULL DEFAULT '[]',               -- auto-extracted tags
  created_at   TEXT NOT NULL
);

-- 4. Proofs (Proof Gate + Shipped Wall; no hollow checkboxes)
CREATE TABLE proofs (
  id          TEXT PRIMARY KEY,
  task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  proof_type  TEXT NOT NULL CHECK (proof_type IN ('text', 'link', 'image', 'voice')),
  content     TEXT NOT NULL,         -- 1-line result, URL, or local file path
  note        TEXT,                  -- optional 1-line reflection
  created_at  TEXT NOT NULL
);
```

- **Key MVP Indexes:**
  - `idx_goals_pillar_status` on `goals(pillar, status)` (pillar dashboards & playbooks).
  - `idx_tasks_status_due` on `tasks(status, due_at)` (deadline collision checks).
  - `idx_tasks_goal_status` on `tasks(goal_id, status)` (brick queue per mission/habit).
  - `idx_life_logs_logged_at` on `life_logs(logged_at)` (7-day & 30-day rolling baselines).
  - `idx_proofs_task_id` on `proofs(task_id)` (Shipped Wall & Proof Gate enforcement).
- **Proof Gate App Rule:** A task **cannot** transition to `status = 'done'` unless at least one matching row exists in `proofs` (enforced inside a single DB transaction).

---

## 3. Task Behavior Profile JSON & Auto-Tagging Rules

Every task stores its AI-inferred profile in `tasks.profile_json` — **zero manual forms**.

```json
{
  "schema_version": 1,
  "pillar": "career",                  // e.g. 'career', 'health', 'communication', or null
  "goal_link": "goal-uuid-or-null",    // matched active mission/habit ID
  "route": "brick",                    // 'brick' (do soon) | 'vault' (save for later)
  "effort_type": "deep_work",          // 'deep_work' | 'creative' | 'physical' | 'admin' | 'social' | 'unknown'
  "cognitive_load": "high",            // 'low' | 'medium' | 'high' | 'unknown'
  "ambiguity": "medium",               // 'low' | 'medium' | 'high' (how vague the next step is)
  "friction_emotion": "stuck",         // short tag e.g. 'calm' | 'excited' | 'avoidant' | 'stuck' | 'tired' | null
  "proof_type": "text",                // 'text' | 'link' | 'image' | 'voice'
  "confidence": 0.82                   // 0.0–1.0 self-reported extraction confidence
}
```

- **Auto-Tagging Pipeline (1 Fast Structured Call):**
  1. Input = `raw_input` (voice transcript or typed line) + the user's current active `goals` (`id`, `pillar`, `kind`, `title`).
  2. Output = strict JSON matching the schema above. **Validate before insert** — invalid JSON falls back to safe neutral defaults (`effort_type: "unknown"`, `cognitive_load: "unknown"`, `confidence: 0.0`).
  3. **Confidence / Abstention Gate:** If `confidence < 0.6` or no pillar clearly fits, **do not guess quietly** — store as `'vault'`/`'unknown'` and ask **one 1-line clarifying question** (*"Should this go under Career, or park it in your Idea Vault?"*).
  4. **Idea Vault Routing:** Phrases signaling future/distracting ideas (*"maybe later"*, *"cool idea"*, *"someday"*) set `route: "vault"` → `tasks.status = 'vault'`.
  5. **Read-Time Precedence (Keeps History Honest):**  
     When reading a task's effective profile, merge in this order:
     **`user_override_json` > `calibrated_json` > `profile_json`**  
     Never overwrite `profile_json` directly — preserving the AI's original guess lets us measure its accuracy honestly.

---

## 4. Reality Calibration Rules (Plain English)

When you add a task, the AI makes a **best guess** in `profile_json`. **Reality Calibration** simply updates that guess in `calibrated_json` based on what actually happens — while keeping the original guess untouched so we can measure whether the AI was right.

1. **You took longer than expected → Mark it harder next time**
   - *Example:* The AI guessed *"10 min, easy"* for a lab question. It actually took **25 minutes**. Next time it updates similar tasks to **harder / ~25 min**.
   - *(Rule: trigger when actual time is ≥ 1.5× estimate **and** at least 5 min over. Reverse only after ≥ 2 quick finishes at ≤ 0.5× estimate.)*

2. **You skipped it twice → Probably stuck or unclear, not "lazy"**
   - *Example:* You skip *"Practice English speaking"* two days in a row. It marks the task as **`avoidant` / `high ambiguity`** so the app offers a tiny 2-minute starter instead of shaming you.
   - *(Rule: trigger when `skip_count >= 2`.)*

3. **Learn your best time of day (only after 3+ tries)**
   - If you've only done a type of task once or twice, the app **stays honest and says it doesn't know yet** (`best_window: null`).
   - Once you have **3+ completions** for that effort type, it records which window (`morning`, `afternoon`, `evening`, `night`) has your highest completion rate (tie-break: highest median energy/mood from `life_logs` within ±2 hours).

4. **Always keep the receipt & let you override**
   - Every update appends a 1-line note (`why_calibrated`), e.g. `"Jan 3: actual 25m vs est 10m"`, so asking **`"Why?"`** shows your exact **`[Your Data]`** receipt.
   - Your word always beats the app's math — anything in `user_override_json` wins over both `calibrated_json` and `profile_json`.

---

## 5. Backup, Export & Wipe Protocol

Because your entire life stays on **your laptop** (no mandatory cloud), you get 3 simple controls — plus optional encrypted cloud backup:

1. **Daily Encrypted Backups (Local + Optional Cloud Folder):**
   - On app close, save a safe daily encrypted copy (`life-YYYY-MM-DD.db`, keeping the **last 7 days**) to `<app-data>/backups/` using SQLite's online backup API.
   - **Optional Backup Folder (Google Drive / USB — Zero OAuth Needed in Week 1):**
     - Users can pick *any* folder on their laptop (e.g., **Google Drive for Desktop**, OneDrive, or a USB drive) and the app mirrors the same **already-encrypted** `.db` file there daily. Google Drive only sees unreadable encrypted bytes.
     - *(Direct Google Drive API OAuth/upload is deferred to post-MVP to keep Week 1 simple.)*
   - **Recovery Key (Critical for Restoring on a New Laptop):**
     - Because the DB key lives in the OS keyring, losing the laptop would lock you out of your backup.
     - Before enabling an off-device backup folder, prompt the user once to save a **Recovery Key / Passphrase** (in a password manager or on paper) so backups can actually be restored on a new device.

2. **Plain-Text Export (Zero Lock-In):**
   - Export `goals`, `tasks`, `life_logs`, and `proofs` into one readable JSON file (`life-export-YYYY-MM-DD.json`) anytime.
   - Show a 1-line warning first: *"This file is **unencrypted** plain text — store it safely and delete it when done."*
   - Local proof attachments (images/voice clips) are referenced by path; optional zip bundling is post-MVP.

3. **Full Local Wipe ("Delete My Life Data"):**
   - Two-step explicit confirmation (never one accidental click).
   - Closes the DB connection and deletes `life.db`, `life.db-wal`, `life.db-shm`, all files in `<app-data>/backups/`, and the DB key from the OS keyring.
   - If the user enabled a mirrored folder (like Google Drive), clearly remind them to delete those mirrored files manually — the app will not silently access or modify external cloud folders.

---

## 6. AI-Managed Dynamic Tables (Safe "Mini-Spreadsheets")

Real life brings new situations (tracking job applications, workout splits, exam prep, budgets, or lab parts) that don't always fit cleanly into the 4 core tables.

- **One Safe Generic Table (Never Raw `CREATE TABLE`):**
  The AI **never** runs raw SQL `CREATE TABLE` / `ALTER TABLE` commands against `life.db` (to avoid broken schemas or data loss). Instead, it stores custom trackers inside one extra table:

```sql
-- 5. Dynamic Tables (AI-managed mini-spreadsheets, 100% local & encrypted)
CREATE TABLE dynamic_tables (
  id          TEXT PRIMARY KEY,
  pillar      TEXT,                 -- optional link to a life pillar
  name        TEXT NOT NULL,        -- e.g. 'Job Applications', 'Workout Split'
  schema_json TEXT NOT NULL,        -- column names & types as JSON
  rows_json   TEXT NOT NULL,        -- array of rows; each row tracks source tag
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
```

- **Guardrails:**
  - **100% Local & Exportable:** Included in encrypted daily backups, plain-text JSON export (plus optional CSV/Excel export), and Full Local Wipe.
  - **Zero Forms, Full Control:** The AI creates and updates rows from natural voice/text, but every dynamic table stays **visible, editable, and deletable** by the user.
  - **Trust Tag per Row:** Each row in `dynamic_rows` (normalized per-row storage linked to `dynamic_tables`) carries an internal `trust_tag` (`your_data` | `jivan_vidya` | `test_guess`) — never rendered as raw tags inside natural spoken/chat replies.
  - **Focus Limit Unchanged:** Dynamic tables are **zoom-out memory** — during daily execution, the companion still serves **1 ten-minute Brick** at a time.
  - **Auto-Dormancy:** Trackers untouched for 14+ days go quietly dormant (never nagged, never silently deleted).

### Tiny Supporting Tables for the 8-Tool AI Belt
To keep the system self-evolving **without** hardcoding life scenarios:
- **`alerts`:** `id`, `kind` (`time` | `condition`), `label`, `schedule_or_rule_json`, `status` (`active` | `snoozed` | `paused` | `cancelled`), `last_fired_at`, `created_at` — enforces a hard anti-spam / quiet-hours cap in code.
- **`settings`:** `key`, `value_json`, `updated_at` — stores voice-controlled preferences (tone, quiet hours, `pause_mode` / life-event window, backup folder, active focus).
- **`change_log` (Soft-Delete & Undo):** `id`, `tool_name`, `target_table`, `target_id`, `before_json`, `after_json`, `created_at` — powers 1-sentence voice `"undo that"` and the collapsible tool-activity trace.
- **`search_index` (SQLite FTS5):** Virtual full-text index mirroring `life_logs`, `tasks`, `proofs`, `goals`, and `dynamic_rows` for fast keyword search fallback.
- **`embeddings` (Encrypted Local Vectors):** `source_table`, `source_id`, `model_name`, `vector_blob`, `updated_at` — stores float32 vectors inside encrypted `life.db` for `< 5 ms` hybrid NumPy cosine similarity across Gujarati, Gujlish, and English queries (zero external vector DB).
- **Per-Pillar Logs:** `life_logs` includes a nullable `pillar` column so reflections and anomaly checks can filter cleanly by life pillar.
