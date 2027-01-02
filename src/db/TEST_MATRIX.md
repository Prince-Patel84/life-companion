# `src/db/` Test Matrix (Issue #18 — Cloudflare D1 Schema & Per-User Isolation)

> Living test matrix per `AGENTS.md` §4. Updated in the same PR whenever schema, helpers, or edge cases change.

## Coverage Status
- **Latest measured (line / branch):** **100% line coverage** (`54/54` stmts), **100% branch coverage** (`12/12` branches) via `pytest --cov=src/db --cov-branch --cov-report=term-missing` (**22 passed in 0.65s**).
- **Verification scope:** **Mocked / Automated Verified** (in-memory SQLite + FTS5 + mocked DB error; zero live Cloudflare D1 or LLM quota burned).
- **Live Cloudflare D1:** `[ ]` Not yet verified against real Cloudflare D1 (handled with `@Prince-Patel84` in Issue #20 / #15).

## Scenarios

### Schema & `user_id` Isolation (`src/db/schema.sql`)
- [x] All 12 required tables exist (`goals`, `tasks`, `life_logs`, `proofs`, `dynamic_tables`, `dynamic_rows`, `alerts`, `settings`, `change_log`, `search_index`, `embeddings`, `nishkarsh`).
- [x] Every table has a `user_id` column.
- [x] All `user_id`-scoped indexes exist (`idx_goals_user_pillar_status`, `idx_tasks_user_status_due`, etc.).
- [x] `NOT NULL` constraint rejects inserting missing/`NULL` `user_id`.
- [x] `goals`: 1 active mission per pillar **per user** (same user blocked, different user allowed, habit in same pillar allowed, 2nd non-active `'vault'`/`'paused'`/`'done'` mission allowed, invalid `kind`/`status` rejected).
- [x] `tasks`: invalid `status`/`deadline_type` CHECKs rejected; `goal_id ON DELETE SET NULL` keeps task when parent goal is deleted.
- [x] `proofs`: invalid `proof_type` CHECK rejected; `task_id ON DELETE CASCADE` removes proofs when parent task is deleted.
- [x] `alerts`: invalid `kind`/`status` CHECKs rejected.
- [x] `dynamic_tables`: `UNIQUE (user_id, name)` allows two users to both have `food_log`, blocks duplicates for the same user.
- [x] `dynamic_rows`: FK `ON DELETE CASCADE` removes child rows when parent `dynamic_tables` row is deleted; `trust_tag` CHECK rejects invalid tags (`'research'`, etc.) and accepts `'your_data'`, `'jivan_vidya'`, `'test_guess'`.
- [x] `life_logs`: optional `pillar` column works; invalid `mood`/`energy`/`sleep_hours` (`-1`, `25`)/`source` rejected by CHECK constraints.
- [x] `nishkarsh`: stores optional `person` and `shivir_url`; `source_log_id` becomes `NULL` (`ON DELETE SET NULL`) when referenced `life_logs` row is deleted.
- [x] `embeddings`: composite PK `(user_id, source_table, source_id)` isolates identical IDs across users and stores binary `BLOB` vectors.
- [x] `settings`: composite PK `(user_id, key)` allows two users to have different values for the same key.
- [x] `search_index` (FTS5): keyword query scoped by `user_id` never leaks another user's matching documents.
- [x] `schema.sql` migration is idempotent (can execute twice without error).

### Validation & Negative / Security (`src/db/user_data.py`)
- [x] `validate_user_id` accepts valid OAuth IDs (e.g. `'google:u1'`) and trims surrounding whitespace.
- [x] `validate_user_id` rejects `None`, non-strings, empty string `""`, and whitespace-only `"   "`.
- [x] SQL injection-like `user_id` (e.g. `"' OR '1'='1"`) is treated purely as a bound parameter and matches zero other users' rows.
- [x] `export_user_data_json` rejects invalid `user_id` (never falls back to returning all rows).
- [x] `wipe_user_data` rejects invalid `user_id`.

### Per-User JSON Export (`export_user_data_json` / `write_user_export_file`)
- [x] Exports all 12 tables with `_warning`, `user_id`, `exported_at`, `row_counts`, and `tables`.
- [x] Strictly isolates data: User A's export contains **zero** rows belonging to User B.
- [x] Handles empty user (new account with 0 rows) cleanly with zero counts and empty arrays.
- [x] Encodes binary `embeddings.vector_blob` as valid base64 JSON wrapper (no `TypeError` on `json.dumps`).
- [x] Preserves Unicode / Gujarati text faithfully (`ensure_ascii=False`).
- [x] `write_user_export_file` creates missing parent directories and writes readable UTF-8 JSON.
- [x] **Fault injection:** DB failure mid-export propagates cleanly (no partial/corrupt payload returned).

### 2-Step Per-User Wipe (`wipe_user_data`)
- [x] Fails closed unless **both** `confirm_step1=True` AND `confirm_step2=True` (rejects `(False, False)`, `(True, False)`, `(False, True)` and leaves all rows intact).
- [x] Deletes **only** the target user's rows across all 12 tables (including FTS5 `search_index`, `embeddings`, `dynamic_rows`, `nishkarsh`).
- [x] User B's rows across all 12 tables remain 100% untouched after User A is wiped.
- [x] Wiping an empty / non-existent user succeeds cleanly with all `0` counts.
- [x] **Fault injection:** DB failure mid-wipe rolls back the entire transaction so no partial wipe occurs.
- [x] Re-wiping the same user is idempotent (all `0` deleted on second run).
