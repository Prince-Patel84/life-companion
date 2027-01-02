"""Low-level, user_id-scoped SQLite/D1 repository helpers for the memory tool.

Enforces:
- Strict allowlist of writable tables (no raw SQL / DDL).
- Parameterized `user_id` scoping on every query.
- FTS5 `search_index` sync helpers kept inside the caller's transaction.
- `change_log` recording for 1-step undo & Activity Trace receipts.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import sqlite3
from typing import Any
import uuid

ALLOWED_MEMORY_TABLES: frozenset[str] = frozenset(
    {
        "goals",
        "tasks",
        "life_logs",
        "proofs",
        "dynamic_tables",
        "dynamic_rows",
        "nishkarsh",
    }
)

# Tables that soft-delete via status column instead of hard DELETE.
SOFT_DELETE_STATUS: dict[str, str] = {
    "goals": "paused",
    "tasks": "dropped",
}

TABLE_COLUMNS: dict[str, frozenset[str]] = {
    "goals": frozenset(
        {"id", "user_id", "pillar", "kind", "title", "description", "status", "target_date", "created_at", "updated_at"}
    ),
    "tasks": frozenset(
        {
            "id",
            "user_id",
            "goal_id",
            "title",
            "raw_input",
            "status",
            "is_brick",
            "due_at",
            "deadline_type",
            "profile_json",
            "calibrated_json",
            "user_override_json",
            "est_minutes",
            "actual_minutes",
            "skip_count",
            "last_skipped_at",
            "completed_at",
            "created_at",
            "updated_at",
        }
    ),
    "life_logs": frozenset(
        {"id", "user_id", "pillar", "logged_at", "raw_text", "source", "mood", "energy", "sleep_hours", "tags_json", "created_at"}
    ),
    "proofs": frozenset(
        {"id", "user_id", "task_id", "proof_type", "content", "note", "created_at"}
    ),
    "dynamic_tables": frozenset(
        {"id", "user_id", "pillar", "name", "schema_json", "created_at", "updated_at"}
    ),
    "dynamic_rows": frozenset(
        {"id", "user_id", "table_id", "row_json", "trust_tag", "created_at", "updated_at"}
    ),
    "nishkarsh": frozenset(
        {"id", "user_id", "pillar", "person", "insight", "context_note", "source_log_id", "shivir_url", "created_at"}
    ),
}

VALID_TRUST_TAGS: frozenset[str] = frozenset({"your_data", "jivan_vidya", "test_guess"})
DORMANT_DAYS = 14


def utc_now_iso(now: datetime | None = None) -> str:
    """Return an ISO-8601 UTC timestamp string."""
    dt = now if now is not None else datetime.now(timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


def new_id() -> str:
    """Return a UUIDv4 string primary key."""
    return str(uuid.uuid4())


def row_to_dict(cursor: sqlite3.Cursor, row: Any) -> dict[str, Any]:
    """Convert a fetched DB row tuple or Row into a plain dict."""
    cols = [col[0] for col in cursor.description]
    return dict(zip(cols, row))


def fetch_by_id(
    conn: sqlite3.Connection,
    table: str,
    user_id: str,
    record_id: str,
) -> dict[str, Any] | None:
    """Fetch a single row strictly scoped to `user_id`."""
    cur = conn.execute(
        f"SELECT * FROM {table} WHERE id = ? AND user_id = ?",  # noqa: S608 — allowlisted
        (record_id, user_id),
    )
    row = cur.fetchone()
    return row_to_dict(cur, row) if row is not None else None


def fetch_all_for_user(
    conn: sqlite3.Connection,
    table: str,
    user_id: str,
) -> list[dict[str, Any]]:
    """Fetch all rows in `table` strictly scoped to `user_id`."""
    cur = conn.execute(
        f"SELECT * FROM {table} WHERE user_id = ?",  # noqa: S608 — allowlisted
        (user_id,),
    )
    cols = [col[0] for col in cur.description]
    return [dict(zip(cols, row)) for row in cur.fetchall()]


def resolve_dynamic_table_id(
    conn: sqlite3.Connection,
    user_id: str,
    *,
    table_id: str | None = None,
    table_name: str | None = None,
) -> str:
    """Resolve and verify ownership of a user's `dynamic_tables` record."""
    if table_id:
        row = conn.execute(
            "SELECT id FROM dynamic_tables WHERE id = ? AND user_id = ?",
            (table_id, user_id),
        ).fetchone()
        if row is None:
            raise ValueError("dynamic_tables record not found for user.")
        return str(row[0])
    if table_name:
        row = conn.execute(
            "SELECT id FROM dynamic_tables WHERE name = ? AND user_id = ?",
            (table_name, user_id),
        ).fetchone()
        if row is None:
            raise ValueError(f"Dynamic table '{table_name}' not found for user.")
        return str(row[0])
    raise ValueError("dynamic_rows requires either 'table_id' or 'table_name'.")


def verify_owned_fk(
    conn: sqlite3.Connection,
    table: str,
    user_id: str,
    fk_id: str,
    label: str,
) -> None:
    """Ensure a referenced parent record belongs strictly to `user_id`."""
    row = conn.execute(
        f"SELECT 1 FROM {table} WHERE id = ? AND user_id = ?",  # noqa: S608 — allowlisted
        (fk_id, user_id),
    ).fetchone()
    if row is None:
        raise ValueError(f"Referenced {label} not found for user.")


def _extract_fts_fields(table: str, record: dict[str, Any]) -> tuple[str, str, str, str, str] | None:
    """Return (pillar, logged_at, title, content, tags) for searchable tables."""
    if table == "goals":
        return (
            str(record.get("pillar") or ""),
            str(record.get("updated_at") or record.get("created_at") or ""),
            str(record.get("title") or ""),
            str(record.get("description") or ""),
            str(record.get("kind") or ""),
        )
    if table == "tasks":
        if record.get("status") == "dropped":
            return None
        return (
            "",
            str(record.get("updated_at") or record.get("created_at") or ""),
            str(record.get("title") or ""),
            str(record.get("raw_input") or ""),
            str(record.get("status") or ""),
        )
    if table == "life_logs":
        return (
            str(record.get("pillar") or ""),
            str(record.get("logged_at") or record.get("created_at") or ""),
            "",
            str(record.get("raw_text") or ""),
            str(record.get("tags_json") or ""),
        )
    if table == "dynamic_rows":
        return (
            "",
            str(record.get("updated_at") or record.get("created_at") or ""),
            "",
            str(record.get("row_json") or ""),
            str(record.get("trust_tag") or ""),
        )
    if table == "nishkarsh":
        return (
            str(record.get("pillar") or ""),
            str(record.get("created_at") or ""),
            str(record.get("person") or ""),
            f"{record.get('insight') or ''} {record.get('context_note') or ''}".strip(),
            "nishkarsh",
        )
    return None


def remove_search_index(
    conn: sqlite3.Connection,
    user_id: str,
    table: str,
    record_id: str,
) -> None:
    """Delete any existing FTS5 entry for `(user_id, table, record_id)`."""
    conn.execute(
        "DELETE FROM search_index WHERE user_id = ? AND source_table = ? AND source_id = ?",
        (user_id, table, record_id),
    )


def sync_search_index(
    conn: sqlite3.Connection,
    user_id: str,
    table: str,
    record: dict[str, Any],
) -> None:
    """Upsert (or remove if soft-deleted) the FTS5 entry for `record`."""
    record_id = str(record["id"])
    remove_search_index(conn, user_id, table, record_id)
    fields = _extract_fts_fields(table, record)
    if fields is None:
        return
    pillar, logged_at, title, content, tags = fields
    conn.execute(
        """INSERT INTO search_index (user_id, source_table, source_id, pillar, logged_at, title, content, tags)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (user_id, table, record_id, pillar, logged_at, title, content, tags),
    )


def insert_row(conn: sqlite3.Connection, table: str, record: dict[str, Any]) -> None:
    """Insert a dict strictly using allowlisted column names for `table`."""
    allowed = TABLE_COLUMNS[table]
    cols = [k for k in record.keys() if k in allowed]
    placeholders = ", ".join("?" for _ in cols)
    col_sql = ", ".join(cols)
    values = [record[k] for k in cols]
    conn.execute(
        f"INSERT INTO {table} ({col_sql}) VALUES ({placeholders})",  # noqa: S608 — allowlisted
        values,
    )


def update_row(
    conn: sqlite3.Connection,
    table: str,
    user_id: str,
    record_id: str,
    updates: dict[str, Any],
) -> None:
    """Update a row strictly scoped to `user_id` using allowlisted columns."""
    allowed = TABLE_COLUMNS[table] - {"id", "user_id"}
    cols = [k for k in updates.keys() if k in allowed]
    if not cols:
        return
    set_sql = ", ".join(f"{k} = ?" for k in cols)
    values = [updates[k] for k in cols] + [record_id, user_id]
    conn.execute(
        f"UPDATE {table} SET {set_sql} WHERE id = ? AND user_id = ?",  # noqa: S608 — allowlisted
        values,
    )


def delete_row(
    conn: sqlite3.Connection,
    table: str,
    user_id: str,
    record_id: str,
) -> None:
    """Hard-delete a row strictly scoped to `user_id`."""
    conn.execute(
        f"DELETE FROM {table} WHERE id = ? AND user_id = ?",  # noqa: S608 — allowlisted
        (record_id, user_id),
    )


def record_change(
    conn: sqlite3.Connection,
    *,
    user_id: str,
    action: str,
    target_table: str,
    target_id: str,
    before: dict[str, Any] | None,
    after: dict[str, Any] | None,
    now_iso: str,
) -> str:
    """Record a mutation in `change_log` for 1-step undo and Activity Trace receipts."""
    change_id = new_id()
    conn.execute(
        """INSERT INTO change_log
           (id, user_id, tool_name, action, target_table, target_id, before_json, after_json, undone, created_at)
           VALUES (?, ?, 'memory', ?, ?, ?, ?, ?, 0, ?)""",
        (
            change_id,
            user_id,
            action,
            target_table,
            target_id,
            json.dumps(before, ensure_ascii=False) if before is not None else None,
            json.dumps(after, ensure_ascii=False) if after is not None else None,
            now_iso,
        ),
    )
    return change_id


def list_dormant_tables(
    conn: sqlite3.Connection,
    user_id: str,
    *,
    now: datetime | None = None,
    days: int = DORMANT_DAYS,
) -> list[dict[str, Any]]:
    """Return user's `dynamic_tables` untouched for `days`+ (never deletes or nags)."""
    ref = now if now is not None else datetime.now(timezone.utc)
    if ref.tzinfo is None:
        ref = ref.replace(tzinfo=timezone.utc)
    cutoff = (ref.astimezone(timezone.utc) - timedelta(days=days)).isoformat()
    cur = conn.execute(
        "SELECT * FROM dynamic_tables WHERE user_id = ? AND updated_at <= ? ORDER BY updated_at ASC",
        (user_id, cutoff),
    )
    cols = [col[0] for col in cur.description]
    return [dict(zip(cols, row)) for row in cur.fetchall()]
