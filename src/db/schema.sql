-- Life Companion — Shared v1 Schema (Cloudflare D1 / SQLite + FTS5)
-- Locked via Issue #1 & Option A v1 Pivot (PR #24; docs/01_MVP_DATABASE_AND_PROFILES.md)
-- Single shared D1 DB with strict per-user `user_id` row isolation (issued by Google OAuth).
-- All IDs are UUIDv4 TEXT primary keys; timestamps are ISO-8601 UTC TEXT.

PRAGMA foreign_keys = ON;

-- 1. Goals (Whole-Life Pillars: 1 active mission per pillar per user + ongoing habits + Idea Vault)
CREATE TABLE IF NOT EXISTS goals (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,        -- verified OAuth user ID (e.g. 'google:<sub>')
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

-- DB-level invariant: strictly 1 primary active mission PER life pillar PER user
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_mission_per_pillar
  ON goals(user_id, pillar) WHERE kind = 'mission' AND status = 'active';

-- 2. Tasks (10-min Bricks, sub-tasks, life_ops errands, and vaulted ideas)
CREATE TABLE IF NOT EXISTS tasks (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL,
  goal_id            TEXT REFERENCES goals(id) ON DELETE SET NULL,
  title              TEXT NOT NULL,
  raw_input          TEXT NOT NULL,  -- original voice/text utterance
  status             TEXT NOT NULL DEFAULT 'open'
                     CHECK (status IN ('open', 'in_progress', 'done', 'vault', 'dropped')),
  is_brick           INTEGER NOT NULL DEFAULT 1, -- 1 = 10-min Brick, 0 = larger task
  due_at             TEXT,           -- hard/flexible deadline timestamp
  deadline_type      TEXT CHECK (deadline_type IN ('hard', 'flexible', 'none')) DEFAULT 'none',
  profile_json       TEXT NOT NULL,  -- AI-inferred Task Behavior Profile
  calibrated_json    TEXT,           -- reality-overwritten fields
  user_override_json TEXT,           -- explicit user overrides
  est_minutes        INTEGER NOT NULL DEFAULT 10,
  actual_minutes     INTEGER,        -- filled on completion
  skip_count         INTEGER NOT NULL DEFAULT 0,
  last_skipped_at    TEXT,
  completed_at       TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

-- 3. Life Logs (zero-form daily voice/text entries + baselines)
CREATE TABLE IF NOT EXISTS life_logs (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  pillar       TEXT,                 -- optional link to a life pillar (e.g. 'career', 'health', 'communication')
  logged_at    TEXT NOT NULL,
  raw_text     TEXT NOT NULL,        -- transcript or typed note
  source       TEXT NOT NULL CHECK (source IN ('voice', 'text', 'file', 'photo')),
  mood         INTEGER CHECK (mood BETWEEN 1 AND 5),
  energy       INTEGER CHECK (energy BETWEEN 1 AND 5),
  sleep_hours  REAL    CHECK (sleep_hours BETWEEN 0 AND 24),
  tags_json    TEXT NOT NULL DEFAULT '[]',
  created_at   TEXT NOT NULL
);

-- 4. Proofs (Proof Gate + Shipped Wall; no hollow checkboxes)
CREATE TABLE IF NOT EXISTS proofs (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  proof_type  TEXT NOT NULL CHECK (proof_type IN ('text', 'link', 'image', 'voice')),
  content     TEXT NOT NULL,         -- 1-line result, URL, or Google Drive file ID/URL
  note        TEXT,                  -- optional 1-line reflection
  created_at  TEXT NOT NULL
);

-- 5. Dynamic Tables (AI-managed mini-spreadsheets, private per user)
CREATE TABLE IF NOT EXISTS dynamic_tables (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  pillar      TEXT,                  -- optional link to a life pillar / domain
  name        TEXT NOT NULL,         -- e.g. 'food_log', 'expenses', 'job_apps'
  schema_json TEXT NOT NULL,         -- column definitions & types as JSON
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE (user_id, name)
);

-- 5b. Dynamic Rows (normalized per-row storage for fast inserts, searches & clean undo)
CREATE TABLE IF NOT EXISTS dynamic_rows (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  table_id    TEXT NOT NULL REFERENCES dynamic_tables(id) ON DELETE CASCADE,
  row_json    TEXT NOT NULL,
  trust_tag   TEXT NOT NULL DEFAULT 'your_data'
              CHECK (trust_tag IN ('your_data', 'jivan_vidya', 'test_guess')),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- 6. Alerts (time-based and deterministic condition-based reminders)
CREATE TABLE IF NOT EXISTS alerts (
  id                     TEXT PRIMARY KEY,
  user_id                TEXT NOT NULL,
  kind                   TEXT NOT NULL CHECK (kind IN ('time', 'condition')),
  label                  TEXT NOT NULL,
  schedule_or_rule_json  TEXT NOT NULL, -- cron/iso time OR run_math threshold rule
  status                 TEXT NOT NULL DEFAULT 'active'
                         CHECK (status IN ('active', 'snoozed', 'paused', 'cancelled')),
  snoozed_until          TEXT,
  last_fired_at          TEXT,
  created_at             TEXT NOT NULL,
  updated_at             TEXT NOT NULL
);

-- 7. Settings (voice-controlled preferences: day_mode, pause_mode, quiet_hours, etc.)
CREATE TABLE IF NOT EXISTS settings (
  user_id     TEXT NOT NULL,
  key         TEXT NOT NULL,
  value_json  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- 8. Change Log (soft-delete, undo history, and activity trace receipts)
CREATE TABLE IF NOT EXISTS change_log (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  tool_name     TEXT NOT NULL,
  action        TEXT NOT NULL,       -- 'create' | 'update' | 'delete' | 'undo'
  target_table  TEXT NOT NULL,
  target_id     TEXT NOT NULL,
  before_json   TEXT,
  after_json    TEXT,
  undone        INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);

-- 9. Search Index (SQLite FTS5 virtual table for instant per-user smart_search)
CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
  user_id UNINDEXED,
  source_table UNINDEXED,
  source_id UNINDEXED,
  pillar UNINDEXED,
  logged_at UNINDEXED,
  title,
  content,
  tags
);

-- 10. Embeddings (per-user vectors for hybrid cosine + FTS5 search; zero vector DB)
CREATE TABLE IF NOT EXISTS embeddings (
  user_id      TEXT NOT NULL,
  source_table TEXT NOT NULL,        -- e.g. 'life_logs', 'tasks', 'goals', 'dynamic_rows', 'nishkarsh', 'jivan_vidya_kb'
  source_id    TEXT NOT NULL,
  model_name   TEXT NOT NULL,
  vector_blob  BLOB NOT NULL,        -- float32 array bytes
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (user_id, source_table, source_id)
);

-- 11. Nishkarsh (user's own lived realizations & gentle relationship context)
CREATE TABLE IF NOT EXISTS nishkarsh (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  pillar        TEXT,                -- optional link to a life pillar
  person        TEXT,                -- optional person context (e.g. 'Papa', 'Vishwa') — zero creepy profiling
  insight       TEXT NOT NULL,       -- the user's own breakthrough/realization in natural words
  context_note  TEXT,                -- what helped or happened around it
  source_log_id TEXT REFERENCES life_logs(id) ON DELETE SET NULL,
  shivir_url    TEXT,                -- optional clickable Jivan Vidya timestamp link
  created_at    TEXT NOT NULL
);

-- Key MVP Indexes (all scoped by user_id for fast, isolated per-user queries)
CREATE INDEX IF NOT EXISTS idx_goals_user_pillar_status ON goals(user_id, pillar, status);
CREATE INDEX IF NOT EXISTS idx_tasks_user_status_due ON tasks(user_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_user_goal_status ON tasks(user_id, goal_id, status);
CREATE INDEX IF NOT EXISTS idx_life_logs_user_logged_at ON life_logs(user_id, logged_at);
CREATE INDEX IF NOT EXISTS idx_life_logs_user_pillar_logged_at ON life_logs(user_id, pillar, logged_at);
CREATE INDEX IF NOT EXISTS idx_dynamic_rows_user_table_created ON dynamic_rows(user_id, table_id, created_at);
CREATE INDEX IF NOT EXISTS idx_nishkarsh_user_pillar_created ON nishkarsh(user_id, pillar, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_proofs_user_task_id ON proofs(user_id, task_id);
CREATE INDEX IF NOT EXISTS idx_alerts_user_status ON alerts(user_id, status);
CREATE INDEX IF NOT EXISTS idx_change_log_user_created_at ON change_log(user_id, created_at DESC);
