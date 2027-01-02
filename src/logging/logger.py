"""Privacy-safe rotating structured JSONL logger and UI debug helpers."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import re
import sys
from typing import Any
import uuid

from .scrubber import scrub_value

APP_NAME = "life-companion"
DEFAULT_LOG_FILENAME = "app.jsonl"
DEFAULT_MAX_BYTES = 1_048_576  # 1 MB per rotated file
DEFAULT_BACKUP_COUNT = 5
VALID_STATUSES: frozenset[str] = frozenset({"ok", "error", "abstained"})


def get_default_log_path(app_name: str = APP_NAME) -> Path:
    """Return <app-data>/logs/app.jsonl (never inside the git repo)."""
    if sys.platform == "win32":
        base = os.environ.get("APPDATA")
        root = Path(base) if base else Path.home() / "AppData" / "Roaming"
    elif sys.platform == "darwin":
        root = Path.home() / "Library" / "Application Support"
    else:
        xdg = os.environ.get("XDG_DATA_HOME")
        root = Path(xdg) if xdg else Path.home() / ".local" / "share"
    return root / app_name / "logs" / DEFAULT_LOG_FILENAME


class PrivacySafeLogger:
    """Rotating JSONL logger that scrubs secrets/transcripts before writing to disk."""

    def __init__(
        self,
        log_path: Path | str | None = None,
        *,
        max_bytes: int = DEFAULT_MAX_BYTES,
        backup_count: int = DEFAULT_BACKUP_COUNT,
    ) -> None:
        self.log_path = Path(log_path) if log_path is not None else get_default_log_path()
        self.max_bytes = max_bytes
        self.backup_count = backup_count
        self.log_path.parent.mkdir(parents=True, exist_ok=True)

        self._logger = logging.getLogger(f"life_companion.jsonl.{uuid.uuid4().hex}")
        self._logger.setLevel(logging.INFO)
        self._logger.propagate = False
        self._handler: RotatingFileHandler | None = None
        self._attach_handler()

    def _attach_handler(self) -> None:
        if self._handler is not None:
            self._logger.removeHandler(self._handler)
            self._handler.close()
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        handler = RotatingFileHandler(
            str(self.log_path),
            maxBytes=self.max_bytes,
            backupCount=self.backup_count,
            encoding="utf-8",
            delay=True,
        )
        handler.setFormatter(logging.Formatter("%(message)s"))
        self._logger.addHandler(handler)
        self._handler = handler

    def log_event(
        self,
        event: str,
        *,
        status: str = "ok",
        duration_ms: int = 0,
        error_type: str | None = None,
        error_message: str | None = None,
        model: str | None = None,
        tokens_in: int | None = None,
        tokens_out: int | None = None,
        latency_ms: int | None = None,
        extra: dict[str, Any] | None = None,
    ) -> bool:
        """Write one scrubbed JSONL event. Returns False if disk write fails."""
        if not isinstance(event, str) or not event.strip():
            raise ValueError("event must be a non-empty string.")
        if status not in VALID_STATUSES:
            raise ValueError(f"Invalid status '{status}'. Expected one of {sorted(VALID_STATUSES)}.")
        for label, num in (
            ("duration_ms", duration_ms),
            ("latency_ms", latency_ms),
            ("tokens_in", tokens_in),
            ("tokens_out", tokens_out),
        ):
            if num is not None and (isinstance(num, bool) or not isinstance(num, int) or num < 0):
                raise ValueError(f"{label} must be a non-negative integer.")

        entry: dict[str, Any] = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "event": event.strip(),
            "status": status,
            "duration_ms": duration_ms,
        }
        if error_type is not None:
            entry["error_type"] = scrub_value(error_type)
        if error_message is not None:
            entry["error_message"] = scrub_value(error_message)
        if model is not None:
            entry["model"] = scrub_value(model)
        if tokens_in is not None:
            entry["tokens_in"] = tokens_in
        if tokens_out is not None:
            entry["tokens_out"] = tokens_out
        if latency_ms is not None:
            entry["latency_ms"] = latency_ms
        if extra is not None:
            entry["extra"] = scrub_value(extra)

        line = json.dumps(entry, ensure_ascii=False)
        try:
            self._logger.info(line)
            return True
        except OSError:
            return False

    def _read_all_entries(self) -> list[dict[str, Any]]:
        if not self.log_path.exists():
            return []
        entries: list[dict[str, Any]] = []
        raw_text = self.log_path.read_text(encoding="utf-8", errors="replace")
        for line in raw_text.splitlines():
            stripped = line.strip()
            if not stripped:
                continue
            try:
                parsed = json.loads(stripped)
            except json.JSONDecodeError:
                continue
            if isinstance(parsed, dict):
                entries.append(scrub_value(parsed))
        return entries

    def get_recent_errors(self, limit: int = 20) -> list[dict[str, Any]]:
        """Return newest-first sanitized error events (skips corrupt lines)."""
        if limit <= 0:
            return []
        errors = [e for e in self._read_all_entries() if e.get("status") == "error"]
        errors.reverse()
        return errors[:limit]

    def clear_logs(self) -> int:
        """Delete only the active log file and numeric rotated backups (app.jsonl.<n>)."""
        self.close()
        backup_re = re.compile(rf"^{re.escape(self.log_path.name)}\.\d+$")
        removed = 0
        for candidate in list(self.log_path.parent.iterdir()):
            if not candidate.is_file():
                continue
            if candidate.name == self.log_path.name or backup_re.match(candidate.name):
                try:
                    candidate.unlink()
                    removed += 1
                except OSError:
                    continue
        self._attach_handler()
        return removed

    def export_debug_report(
        self,
        output_path: Path | str | None = None,
        *,
        error_limit: int = 20,
    ) -> dict[str, Any] | Path:
        """Build a sanitized debug summary dict, or write it to UTF-8 JSON file."""
        entries = self._read_all_entries()
        errors = [e for e in entries if e.get("status") == "error"]
        errors.reverse()
        report: dict[str, Any] = {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "total_events": len(entries),
            "error_count": len(errors),
            "recent_errors": errors[:error_limit] if error_limit > 0 else [],
        }
        if output_path is None:
            return report
        dest = Path(output_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
        return dest

    def close(self) -> None:
        """Release the underlying rotating file handler cleanly."""
        if self._handler is not None:
            self._logger.removeHandler(self._handler)
            self._handler.close()
            self._handler = None
