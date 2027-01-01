"""Plain-text JSON/CSV export (with warning) and 2-step Full Local Wipe."""

from __future__ import annotations

import csv
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
import json
from pathlib import Path
from typing import Callable

from sqlcipher3 import dbapi2 as sqlcipher

from .backup import get_default_backup_dir
from .connection import get_default_db_path
from .keyring_store import delete_db_key, get_app_data_dir

EXPORT_WARNING = (
    "This file is unencrypted plain text — store it safely and delete it when done."
)

EXPORTABLE_TABLES: tuple[str, ...] = (
    "goals",
    "tasks",
    "life_logs",
    "proofs",
    "dynamic_tables",
    "alerts",
    "settings",
    "change_log",
)


@dataclass(frozen=True)
class ExportResult:
    output_path: Path
    warning: str
    row_counts: dict[str, int] = field(default_factory=dict)


@dataclass(frozen=True)
class WipeResult:
    wiped_files: list[Path] = field(default_factory=list)
    key_deleted: bool = False
    mirror_reminder: str | None = None


def export_plain_text_json(
    conn: sqlcipher.Connection,
    output_path: Path | str | None = None,
    *,
    export_dir: Path | str | None = None,
    today: date | None = None,
) -> ExportResult:
    """Export all core and supporting tables to one readable plain-text JSON file."""
    export_date = (today or date.today()).isoformat()
    if output_path is not None:
        dest = Path(output_path)
    else:
        base = Path(export_dir) if export_dir is not None else get_app_data_dir() / "exports"
        dest = base / f"life-export-{export_date}.json"

    dest.parent.mkdir(parents=True, exist_ok=True)

    tables_data: dict[str, list[dict]] = {}
    row_counts: dict[str, int] = {}

    for table in EXPORTABLE_TABLES:
        cursor = conn.execute(f"SELECT * FROM {table}")  # noqa: S608 — allowlisted constant
        cols = [col[0] for col in cursor.description]
        rows = [dict(zip(cols, row)) for row in cursor.fetchall()]
        tables_data[table] = rows
        row_counts[table] = len(rows)

    payload = {
        "_warning": EXPORT_WARNING,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "tables": tables_data,
    }
    dest.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")

    return ExportResult(output_path=dest, warning=EXPORT_WARNING, row_counts=row_counts)


def export_table_csv(
    conn: sqlcipher.Connection,
    table_name: str,
    output_path: Path | str,
) -> ExportResult:
    """Export a single allowlisted table to a plain-text UTF-8 CSV file."""
    if table_name not in EXPORTABLE_TABLES:
        raise ValueError(f"Table '{table_name}' is not in the export allowlist.")

    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)

    cursor = conn.execute(f"SELECT * FROM {table_name}")  # noqa: S608 — allowlisted constant
    cols = [col[0] for col in cursor.description]
    rows = cursor.fetchall()

    with dest.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(cols)
        for row in rows:
            writer.writerow(list(row))

    return ExportResult(
        output_path=dest,
        warning=EXPORT_WARNING,
        row_counts={table_name: len(rows)},
    )


def wipe_local_data(
    *,
    db_path: Path | str | None = None,
    backup_dir: Path | str | None = None,
    conn: sqlcipher.Connection | None = None,
    confirm_step1: bool = False,
    confirm_step2: bool = False,
    delete_key_fn: Callable[[], bool] | None = None,
    mirror_dir: Path | str | None = None,
) -> WipeResult:
    """Perform a 2-step confirmed Full Local Wipe ("Delete My Life Data").

    Closes `conn` if open, removes life.db, life.db-wal, life.db-shm, all local
    backups, and the DB encryption key from the OS keyring.
    Never silently touches external mirror folders (returns a reminder instead).
    """
    if not (confirm_step1 and confirm_step2):
        raise ValueError(
            "Full Local Wipe requires explicit 2-step confirmation "
            "(confirm_step1=True and confirm_step2=True)."
        )

    if conn is not None:
        conn.close()

    resolved_db = Path(db_path) if db_path is not None else get_default_db_path()
    resolved_backup = Path(backup_dir) if backup_dir is not None else get_default_backup_dir()

    wiped: list[Path] = []
    for candidate in (
        resolved_db,
        Path(f"{resolved_db}-wal"),
        Path(f"{resolved_db}-shm"),
    ):
        if candidate.exists():
            candidate.unlink()
            wiped.append(candidate)

    if resolved_backup.exists():
        for entry in list(resolved_backup.iterdir()):
            if entry.is_file():
                entry.unlink()
                wiped.append(entry)

    key_remover = delete_key_fn if delete_key_fn is not None else delete_db_key
    key_deleted = key_remover()

    mirror_reminder: str | None = None
    if mirror_dir is not None:
        mirror_reminder = (
            f"Remember to manually delete mirrored encrypted backup files in '{mirror_dir}'. "
            "The app does not modify external cloud or USB folders."
        )

    return WipeResult(
        wiped_files=wiped,
        key_deleted=key_deleted,
        mirror_reminder=mirror_reminder,
    )
