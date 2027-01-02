"""Per-user JSON export and 2-step wipe helpers for Cloudflare D1 / SQLite schema.

All queries strictly scope by a validated, parameterized `user_id` so one user
can never read, export, or delete another user's rows.
"""

from __future__ import annotations

import base64
from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Any

EXPORT_WARNING = (
    "This file is unencrypted plain text — store it safely and delete it when done."
)

USER_SCOPED_TABLES: tuple[str, ...] = (
    "goals",
    "tasks",
    "life_logs",
    "proofs",
    "dynamic_tables",
    "dynamic_rows",
    "alerts",
    "settings",
    "change_log",
    "search_index",
    "embeddings",
    "nishkarsh",
)

# Child tables first so foreign-key constraints stay satisfied during wipe.
USER_WIPE_ORDER: tuple[str, ...] = (
    "proofs",
    "dynamic_rows",
    "nishkarsh",
    "embeddings",
    "search_index",
    "change_log",
    "alerts",
    "settings",
    "tasks",
    "life_logs",
    "dynamic_tables",
    "goals",
)


def validate_user_id(user_id: str) -> str:
    """Validate and normalize a non-empty OAuth user ID (fail closed)."""
    if not isinstance(user_id, str):
        raise ValueError("user_id must be a non-empty string.")
    cleaned = user_id.strip()
    if not cleaned:
        raise ValueError("user_id must not be empty or whitespace.")
    return cleaned


def _serialize_cell(value: Any) -> Any:
    """Convert binary BLOB cells (e.g. float32 embeddings) to base64 JSON wrappers."""
    if isinstance(value, (bytes, bytearray, memoryview)):
        encoded = base64.b64encode(bytes(value)).decode("ascii")
        return {"__type__": "base64", "data": encoded}
    return value


def export_user_data_json(conn: Any, user_id: str) -> dict[str, Any]:
    """Export all rows belonging strictly to `user_id` across all 12 tables."""
    uid = validate_user_id(user_id)
    tables: dict[str, list[dict[str, Any]]] = {}
    row_counts: dict[str, int] = {}

    for table in USER_SCOPED_TABLES:
        cursor = conn.execute(
            f"SELECT * FROM {table} WHERE user_id = ?",  # noqa: S608 — allowlisted constant
            (uid,),
        )
        cols = [col[0] for col in cursor.description]
        rows = [
            {col: _serialize_cell(val) for col, val in zip(cols, row)}
            for row in cursor.fetchall()
        ]
        tables[table] = rows
        row_counts[table] = len(rows)

    return {
        "_warning": EXPORT_WARNING,
        "user_id": uid,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "row_counts": row_counts,
        "tables": tables,
    }


def write_user_export_file(
    conn: Any,
    user_id: str,
    output_path: Path | str,
) -> Path:
    """Write a per-user plain-text JSON export (UTF-8, preserves Gujarati Unicode)."""
    payload = export_user_data_json(conn, user_id)
    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    return dest


def wipe_user_data(
    conn: Any,
    user_id: str,
    *,
    confirm_step1: bool = False,
    confirm_step2: bool = False,
) -> dict[str, int]:
    """Atomically delete all rows for `user_id` across all 12 tables (2-step confirmed)."""
    uid = validate_user_id(user_id)
    if confirm_step1 is not True or confirm_step2 is not True:
        raise ValueError(
            "Full user data wipe requires explicit 2-step confirmation "
            "(confirm_step1=True and confirm_step2=True)."
        )

    deleted_counts: dict[str, int] = {}
    try:
        for table in USER_WIPE_ORDER:
            cursor = conn.execute(
                f"DELETE FROM {table} WHERE user_id = ?",  # noqa: S608 — allowlisted constant
                (uid,),
            )
            deleted_counts[table] = int(cursor.rowcount) if cursor.rowcount is not None else 0
        conn.commit()
    except Exception:
        conn.rollback()
        raise

    return deleted_counts
