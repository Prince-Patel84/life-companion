# `src/tools/memory.py` & `src/db/repository.py` Test Matrix (Issue #4)

> Living test matrix per `AGENTS.md` §4. Updated in the same PR whenever `memory` behavior, table support, or edge cases change.

## Coverage & Evidence Status
- **Latest measured (combined line + branch):** **91%** (`258/277` stmts, `102/118` branches) via `pytest tests/test_memory_tool.py --cov=src.db.repository --cov=src.tools.memory --cov-branch --cov-report=term-missing -v` (**23 passed in 1.47s**; full repo suite: **87 passed in 2.60s**).
  - `src/db/repository.py`: **91%** (`92/98` stmts, `24/30` branches) — uncovered lines are minor defensive fallbacks (`88`, `147`, `156`, `187`, `279`, `342`).
  - `src/tools/memory.py`: **91%** (`166/179` stmts, `78/88` branches) — uncovered lines are defensive guards (`58`, `91`, `136`, `233->244`, `235->244`, `241->244`, `249-251`, `280`, `366-367`, `373->376`, `384`, `454-456`).
- **Verification scope:** **Mocked / Automated Verified** (in-memory SQLite + FTS5 + simulated DB trigger fault; zero live Cloudflare D1 or LLM quota burned).
- **Live / Deferred:** See **Deferred / Not Yet Tested** section below.

## Agreed Design Decisions
- **Optional Proofs (approved by `@Prince-Patel84` on Issue #4):** Marking a task `done` succeeds immediately without requiring a proof; if an inline `proof` object is supplied, it is saved atomically to `proofs` in the same transaction.
- **PR #24 Schema Alignment:** Supports `goals`, `tasks`, `life_logs`, `proofs`, `dynamic_tables`, normalized `dynamic_rows`, and `nishkarsh` with `TrustTag` values `your_data | jivan_vidya | test_guess`.
- **Trusted `user_id` Isolation:** `execute_memory(conn, user_id, request)` validates `user_id` and always overrides/ignores any `user_id` inside `request.data`.
- **FTS5 Sync:** Mutations and `undo` keep `search_index` synchronized in the same transaction.

## Scenarios

### Input Validation & Security
- [x] Rejects invalid `user_id` (`None`, `""`, `"   "`) with `ok=False`.
- [x] Rejects disallowed / unknown `target_table` (blocks raw SQL / arbitrary table names like `sqlite_master` or `users; DROP TABLE goals`).
- [x] Always ignores/overwrites spoofed `user_id` passed inside `request.data`.
- [x] Rejects `update` / `delete` when `record_id` is missing.
- [x] Returns `ok=False` when reading/updating/deleting a non-existent record or a record belonging to **another user**.
- [x] Rejects invalid `CHECK` constraints (e.g. `mood=9`) cleanly with `ok=False` (rolls back, no partial `change_log` row).

### Core Tables CRUD (`goals`, `tasks`, `life_logs`, `proofs`, `nishkarsh`)
- [x] `goals`: create, read single, read list (scoped by `user_id`), update, soft-delete (`status='paused'`), enforces 1-active-mission-per-pillar-per-user cleanly (`ok=False`).
- [x] `tasks`: create (defaults `is_brick=1`, `est_minutes=10`, `profile_json='{}'`), read, update, soft-delete (`status='dropped'`).
- [x] `life_logs`: create (with optional `pillar`, `mood`, `energy`, `sleep_hours`, Gujarati Unicode), read, update, delete (with full `before_json` for undo).
- [x] `proofs`: create linked to user's task, read, delete.
- [x] `proofs`: blocks linking a proof to **another user's** task (cross-user FK guard).
- [x] `nishkarsh`: create (with optional `person`, `shivir_url`, `source_log_id`), read, update, delete; blocks cross-user `source_log_id`.

### Dynamic Tables & Normalized Dynamic Rows (No Raw `CREATE TABLE`)
- [x] Creates a `dynamic_tables` definition (e.g. `food_log`) with `schema_json` safely without raw DDL.
- [x] Blocks duplicate `dynamic_tables.name` for the same user while allowing another user to create the same table name.
- [x] `dynamic_rows`: creates rows with `table_id` OR `table_name` convenience lookup, preserving `trust_tag` (`your_data`, `jivan_vidya`, `test_guess`).
- [x] `dynamic_rows`: rejects unknown `table_name` cleanly (`ok=False`).
- [x] `dynamic_rows`: blocks inserting into **another user's** `dynamic_tables` ID.
- [x] `dynamic_rows`: read, update (including updating `trust_tag`), and delete scoped by `user_id`.
- [x] Updating/creating a row bumps parent `dynamic_tables.updated_at` so active trackers don't look dormant.

### Optional Proofs (Atomic Completion)
- [x] Marking a task `done` **without** a proof succeeds immediately (`status='done'`, `completed_at` set, `change_id` returned).
- [x] Marking a task `done` **with** an inline `proof` dict (`{proof_type, content, note}`) creates the `proofs` row AND completes the task in **one atomic transaction**.
- [x] Invalid inline `proof` (e.g. missing `content` or bad `proof_type`) rolls back the **entire** transaction so the task stays `open`.

### FTS5 `search_index` Synchronization
- [x] Creating a record in `goals`, `tasks`, `life_logs`, `dynamic_rows`, or `nishkarsh` indexes it in `search_index` scoped by `user_id`.
- [x] Updating a record updates its `search_index` entry (old keywords no longer match, new keywords match).
- [x] Deleting a record removes its `search_index` entry (soft-deleted `tasks` and deleted `life_logs`/`dynamic_rows`/`nishkarsh`).
- [x] FTS5 sync is strictly isolated by `user_id`.

### `change_log` & 1-Step `undo`
- [x] Every `create`, `update`, and `delete` writes a `change_log` row with `before_json`, `after_json`, `tool_name='memory'`, and `undone=0`.
- [x] `undo` with explicit `change_id` reverses `create` (deletes row + removes FTS5), `update` (restores `before_json` + updates FTS5), and `delete` (restores deleted row / previous `status` + re-indexes FTS5).
- [x] `undo` without `change_id` reverses the user's **most recent** un-undone change.
- [x] Double-undo of the same `change_id` is rejected (`ok=False`).
- [x] User B **cannot** undo User A's `change_id` (strict `user_id` isolation).
- [x] `undo` when the user has no un-undone changes returns `ok=False` cleanly.
- [x] Undoing a task completion that created an inline proof reverts the task status **and** removes the inline proof created by that turn.

### Auto-Dormancy (`list_dormant`)
- [x] Returns `dynamic_tables` untouched for **14+ days** (`updated_at <= now - 14 days`) scoped strictly by `user_id`.
- [x] Excludes tables updated within the last 13 days.
- [x] Never modifies or deletes dormant tables.

### Fault Injection & Compact Receipt
- [x] Simulated DB error mid-transaction rolls back cleanly (zero partial row or orphan `change_log` / FTS5 entry) and returns `MemoryResponse(ok=False, ...)`.
- [x] Every response returns a valid Pydantic `MemoryResponse` with compact human-readable `summary` suitable for the collapsible Activity Trace.

### Deferred / Not Yet Tested
- [ ] **Live Cloudflare D1 runtime:** TS Worker parity & live D1 execution (Issue #20 / #15).
- [ ] **Docs follow-up PR:** Relax `NON_NEGOTIABLES.md` #2, `docs/00_PDD_v1.md`, and `docs/02_EXECUTION_AND_ANOMALY_ENGINE.md` wording to match Optional Proofs.
