"""Daily encrypted backups (local 7-day retention + optional encrypted folder mirror)."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
import shutil

from sqlcipher3 import dbapi2 as sqlcipher

from .connection import apply_sqlcipher_key
from .keyring_store import RECOVERY_KEY_PROMPT, get_app_data_dir

DEFAULT_BACKUP_RETENTION = 7
BACKUP_PREFIX = "life-"
BACKUP_SUFFIX = ".db"


@dataclass(frozen=True)
class BackupResult:
    backup_path: Path
    pruned_paths: list[Path] = field(default_factory=list)
    mirrored_path: Path | None = None
    recovery_key_prompt_required: bool = False
    recovery_key_message: str | None = None


def get_default_backup_dir() -> Path:
    """Return <app-data>/backups/."""
    return get_app_data_dir() / "backups"


def _prune_old_backups(backup_dir: Path, retention: int) -> list[Path]:
    """Keep only the most recent `retention` daily backups named life-YYYY-MM-DD.db."""
    backups = sorted(backup_dir.glob(f"{BACKUP_PREFIX}????-??-??{BACKUP_SUFFIX}"))
    if retention <= 0 or len(backups) <= retention:
        return []
    to_remove = backups[: len(backups) - retention]
    removed: list[Path] = []
    for path in to_remove:
        try:
            path.unlink()
            removed.append(path)
        except OSError:
            pass
    return removed


def create_daily_backup(
    conn: sqlcipher.Connection,
    db_key_hex: str,
    backup_dir: Path | str | None = None,
    *,
    mirror_dir: Path | str | None = None,
    today: date | None = None,
    retention: int = DEFAULT_BACKUP_RETENTION,
) -> BackupResult:
    """Create a daily SQLCipher-encrypted backup using SQLite's online backup API.

    - Keeps the last `retention` (default 7) daily encrypted backups locally.
    - If `mirror_dir` is given (e.g. Google Drive for Desktop / OneDrive / USB),
      copies the *already-encrypted* .db file there and sets
      `recovery_key_prompt_required=True` with a prompt to save a Recovery Key.
    """
    target_dir = Path(backup_dir) if backup_dir is not None else get_default_backup_dir()
    target_dir.mkdir(parents=True, exist_ok=True)

    backup_date = (today or date.today()).isoformat()
    final_path = target_dir / f"{BACKUP_PREFIX}{backup_date}{BACKUP_SUFFIX}"
    tmp_path = target_dir / f".{BACKUP_PREFIX}{backup_date}{BACKUP_SUFFIX}.tmp"

    if tmp_path.exists():
        tmp_path.unlink()

    dst = sqlcipher.connect(str(tmp_path))
    try:
        apply_sqlcipher_key(dst, db_key_hex)
        conn.backup(dst)
    finally:
        dst.close()

    tmp_path.replace(final_path)
    pruned = _prune_old_backups(target_dir, retention)

    mirrored_path: Path | None = None
    prompt_required = False
    prompt_message: str | None = None

    if mirror_dir is not None:
        m_dir = Path(mirror_dir)
        m_dir.mkdir(parents=True, exist_ok=True)
        mirrored_path = m_dir / final_path.name
        shutil.copy2(final_path, mirrored_path)
        prompt_required = True
        prompt_message = RECOVERY_KEY_PROMPT

    return BackupResult(
        backup_path=final_path,
        pruned_paths=pruned,
        mirrored_path=mirrored_path,
        recovery_key_prompt_required=prompt_required,
        recovery_key_message=prompt_message,
    )
