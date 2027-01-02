# `src/logging/` Test Matrix (Issue #3 — Privacy-Safe Rotating JSONL Logger)

> Living test matrix per `AGENTS.md` §4. Updated in the same PR whenever logger behavior, scrubber rules, or edge cases change.

## Coverage & Evidence Status
- **Latest measured (combined line + branch):** **94%** (`162/170` stmts, `63/68` branches) via `pytest --cov=src/logging --cov-branch --cov-report=term-missing -v` (**36 passed in 0.76s** — `32` parametrized items from `tests/test_logging.py` + `4` from `tests/test_contracts.py`).
  - `src/logging/__init__.py`: **100%**
  - `src/logging/scrubber.py`: **100%** (`39/39` stmts, `20/20` branches)
  - `src/logging/logger.py`: **91%** (`120/128` stmts, `43/48` branches) — uncovered lines are non-Windows macOS/Linux path branches (`30-34`) on Windows runner plus minor defensive skips (`61-62`, `139`, `144->136`, `163`).
- **Evidence:** Full raw console output attached in the PR #27 reply comment.
- **Verification scope:** **Mocked / Automated Verified** (uses pytest `tmp_path` + mocked `OSError` / `PermissionError`; zero live API quota burned).
- **Live / Deferred:** See **Deferred / Not Yet Tested** section below.

## Scenarios

### Privacy Scrubber (`src/logging/scrubber.py`)
- [x] Redacts sensitive keys case-insensitively (`api_key`, `API_KEY`, `token`, `refresh_token`, `db_key`, `key_hex`, `secret`, `password`, `authorization`, `cookie`, `transcript`, `raw_text`, `raw_input`, `file_content`, `content`, `rows`, `row_json`, `prompt`, `voice`, `audio`, `email`).
- [x] Redacts compound sensitive keys (`google_api_key`, `x-api-key`, `session_token`, `user_email`) while preserving safe plural counters (`tokens_in`, `tokens_out`).
- [x] Recursively scrubs nested dicts, lists, and tuples.
- [x] Preserves safe operational fields (`tool_name`, `duration_ms`, `status`, `error_type`, `model`, `tokens_in`, `tokens_out`, `latency_ms`).
- [x] Redacts inline secret patterns inside string values: Gemini/Google keys (`AIza...`), `sk-...`, GitHub tokens (`gho_...`, `ghp_...`), `Bearer <token>`, raw JWTs (`eyJ...`), email addresses (`user@example.com`), and 64-char hex DB keys.
- [x] Handles `None`, booleans, ints, floats, and non-JSON-serializable custom objects safely (converts via `str()` and still scrubs secrets).
- [x] Never mutates the caller's original `extra` dictionary.

### Rotating JSONL Logger (`src/logging/logger.py`)
- [x] `get_default_log_path()` returns `<app-data>/logs/app.jsonl` (never inside the git repo).
- [x] Creates missing parent `logs/` directory automatically on initialization.
- [x] Writes valid single-line JSONL entries with `timestamp` (ISO-8601 UTC), `event`, `status`, `duration_ms`, plus optional `error_type`, `error_message`, `model`, `tokens_in`, `tokens_out`, `latency_ms`, and scrubbed `extra`.
- [x] Accepts `'abstained'` status and excludes it from `get_recent_errors`.
- [x] Rejects invalid `status` values (only `'ok'`, `'error'`, `'abstained'` allowed).
- [x] Rejects empty/whitespace `event` name.
- [x] Rejects negative numbers, booleans (`True`/`False`), and non-int floats for `duration_ms` / `latency_ms` / `tokens_in` / `tokens_out`.
- [x] Rotates log file when exceeding `max_bytes` and keeps at most `backup_count` rotated backups (`app.jsonl.1`, ...).
- [x] Scrubs secrets, emails, raw JWTs, compound keys, and transcripts in `error_message` and `extra` **before** writing to disk (verified by reading raw file bytes).
- [x] **Fault injection:** Write `OSError` / disk error does not crash the calling app (returns `False` cleanly).
- [x] Preserves Gujarati/Unicode event metadata cleanly (`ensure_ascii=False`).

### UI Helpers (`get_recent_errors`, `clear_logs`, `export_debug_report`)
- [x] `get_recent_errors(limit)` returns only `status == "error"` entries from active `app.jsonl`, newest first, honoring `limit` (returns `[]` when `limit <= 0`).
- [x] `get_recent_errors` skips corrupted/non-JSON lines safely without crashing.
- [x] `get_recent_errors` returns `[]` when log file does not exist yet.
- [x] `clear_logs()` removes **only** active `app.jsonl` and numeric rotated backups (`app.jsonl.<n>`) without leaving a stray empty file (`delay=True`), leaves unrelated sibling files (`app.jsonl_backup`, `app.jsonl.notes`) untouched, and is idempotent when already empty.
- [x] **Fault injection:** `clear_logs()` handles `PermissionError` / `OSError` gracefully on Windows without crashing.
- [x] `export_debug_report()` returns sanitized summary dict (`generated_at`, `total_events`, `error_count`, `recent_errors`) with zero leaked secrets.
- [x] `export_debug_report(output_path)` creates missing parent directories and writes UTF-8 JSON report.
- [x] **Fault injection:** `export_debug_report(output_path)` propagates `OSError` cleanly without leaving a partial file on disk.
- [x] `close()` cleanly releases file handles on Windows.

### Deferred / Not Yet Tested
- [ ] **Cross-platform path tests:** macOS / Linux `get_default_log_path()` branches (`30-34`).
- [ ] **Rotated-file error reading:** `get_recent_errors()` / `export_debug_report()` currently read only the active `app.jsonl` (not rotated `app.jsonl.1`..`N`).
- [ ] **Live UI wiring:** Not yet wired to Track B `src/ui/` Debug Report & Clear Logs button.
- [ ] **Cloudflare Workers TS observability:** Matching TypeScript-side structured logging/redaction for the v1 Workers runtime.
