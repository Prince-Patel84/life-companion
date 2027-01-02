# `src/logging/` Test Matrix (Issue #3 — Privacy-Safe Rotating JSONL Logger)

> Living test matrix per `AGENTS.md` §4. Updated in the same PR whenever logger behavior, scrubber rules, or edge cases change.

## Coverage Status
- **Latest measured (combined line + branch):** **93%** (`146/153` stmts, `57/62` branches) via `pytest --cov=src/logging --cov-branch --cov-report=term-missing` (**27 passed in 0.73s**).
  - `src/logging/__init__.py`: **100%**
  - `src/logging/scrubber.py`: **100%** (`29/29` stmts, `16/16` branches)
  - `src/logging/logger.py`: **92%** (`114/121` stmts, `41/46` branches) — uncovered lines are macOS/Linux path branches (`29-33`) on Windows runner plus minor defensive skips (`60-61`, `138`, `143->135`, `160->159`).
- **Verification scope:** **Mocked / Automated Verified** (uses pytest `tmp_path` + mocked `OSError`; zero live API quota burned).
- **Live UI Integration:** `[ ]` Not yet wired to Track B UI (`src/ui/` Debug Report & Clear Logs button).

## Scenarios

### Privacy Scrubber (`src/logging/scrubber.py`)
- [x] Redacts sensitive keys case-insensitively (`api_key`, `API_KEY`, `token`, `refresh_token`, `db_key`, `key_hex`, `secret`, `password`, `authorization`, `cookie`, `transcript`, `raw_text`, `raw_input`, `file_content`, `content`, `rows`, `row_json`, `prompt`, `voice`, `audio`, `email`).
- [x] Recursively scrubs nested dicts, lists, and tuples.
- [x] Preserves safe operational fields (`tool_name`, `duration_ms`, `status`, `error_type`, `model`, `tokens_in`, `tokens_out`, `latency_ms`).
- [x] Redacts inline secret patterns inside string values: Gemini/Google keys (`AIza...`), `sk-...`, GitHub tokens (`gho_...`, `ghp_...`), `Bearer <token>`, and 64-char hex DB keys.
- [x] Handles `None`, booleans, ints, floats, and non-JSON-serializable custom objects safely (converts via `str()` and still scrubs secrets).
- [x] Never mutates the caller's original `extra` dictionary.

### Rotating JSONL Logger (`src/logging/logger.py`)
- [x] `get_default_log_path()` returns `<app-data>/logs/app.jsonl` (never inside the git repo).
- [x] Creates missing parent `logs/` directory automatically on initialization.
- [x] Writes valid single-line JSONL entries with `timestamp` (ISO-8601 UTC), `event`, `status`, `duration_ms`, plus optional `error_type`, `error_message`, `model`, `tokens_in`, `tokens_out`, `latency_ms`, and scrubbed `extra`.
- [x] Accepts `'abstained'` status and excludes it from `get_recent_errors`.
- [x] Rejects invalid `status` values (only `'ok'`, `'error'`, `'abstained'` allowed).
- [x] Rejects empty/whitespace `event` name.
- [x] Rejects negative `duration_ms` / `latency_ms` / token counts.
- [x] Rotates log file when exceeding `max_bytes` and keeps at most `backup_count` rotated backups (`app.jsonl.1`, ...).
- [x] Scrubs secrets and transcripts in `error_message` and `extra` **before** writing to disk (verified by reading raw file bytes).
- [x] **Fault injection:** Write `OSError` / disk error does not crash the calling app (returns `False` cleanly).
- [x] Preserves Gujarati/Unicode event metadata cleanly (`ensure_ascii=False`).

### UI Helpers (`get_recent_errors`, `clear_logs`, `export_debug_report`)
- [x] `get_recent_errors(limit)` returns only `status == "error"` entries, newest first, honoring `limit` (returns `[]` when `limit <= 0`).
- [x] `get_recent_errors` skips corrupted/non-JSON lines safely without crashing.
- [x] `get_recent_errors` returns `[]` when log file does not exist yet.
- [x] `clear_logs()` removes `app.jsonl` and all rotated backups (`app.jsonl.*`) without leaving a stray empty file (`delay=True`), and is idempotent when already empty.
- [x] `export_debug_report()` returns sanitized summary dict (`generated_at`, `total_events`, `error_count`, `recent_errors`) with zero leaked secrets.
- [x] `export_debug_report(output_path)` creates missing parent directories and writes UTF-8 JSON report.
- [x] `close()` cleanly releases file handles on Windows.
