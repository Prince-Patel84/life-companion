"""Test-first suite for Issue #3: Privacy-safe rotating JSONL logging system.

Covers unit, integration, negative/security, fault-injection, and edge cases
using pytest tmp_path and mocked I/O errors (zero live API quota burned).
"""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

import pytest


# --- Privacy Scrubber Tests ---


def test_scrub_sensitive_keys_case_insensitive_and_nested() -> None:
    from src.logging.scrubber import REDACTED, scrub_value

    payload = {
        "tool_name": "memory",
        "duration_ms": 42,
        "API_KEY": "AIzaSySecretKey1234567890",
        "nested": {
            "db_key": "a" * 64,
            "refresh_token": "tok-123",
            "transcript": "I slept at 3am and feel sad",
            "raw_text": "private diary entry",
            "raw_input": "user voice text",
            "file_content": "confidential PDF text",
            "rows": [{"item": "khichdi"}],
            "items": [{"password": "pw", "safe": "ok"}],
            "pair": ("keep", {"authorization": "Bearer xyz987"}),
        },
    }
    original_api_key = payload["API_KEY"]

    cleaned = scrub_value(payload)

    # Caller's dict must not be mutated.
    assert payload["API_KEY"] == original_api_key
    # Safe operational metadata kept.
    assert cleaned["tool_name"] == "memory"
    assert cleaned["duration_ms"] == 42
    assert cleaned["nested"]["items"][0]["safe"] == "ok"
    assert cleaned["nested"]["pair"][0] == "keep"
    # Every sensitive field redacted.
    assert cleaned["API_KEY"] == REDACTED
    assert cleaned["nested"]["db_key"] == REDACTED
    assert cleaned["nested"]["refresh_token"] == REDACTED
    assert cleaned["nested"]["transcript"] == REDACTED
    assert cleaned["nested"]["raw_text"] == REDACTED
    assert cleaned["nested"]["raw_input"] == REDACTED
    assert cleaned["nested"]["file_content"] == REDACTED
    assert cleaned["nested"]["rows"] == REDACTED
    assert cleaned["nested"]["items"][0]["password"] == REDACTED
    assert cleaned["nested"]["pair"][1]["authorization"] == REDACTED


@pytest.mark.parametrize(
    "secret_text",
    [
        "Key failed: AIzaSyD1234567890abcdefghijklmnop",
        "OpenAI style sk-proj1234567890abcdefghij",
        "GitHub token gho_abcdefghijklmnopqrstuvwxyz123456",
        "Classic token ghp_abcdefghijklmnopqrstuvwxyz123456",
        "Header Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def",
        "Raw JWT eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature123",
        "OAuth failed for user.test+1@example.com",
        "Raw DB key " + ("0f" * 32),
    ],
)
def test_scrub_inline_secret_patterns_in_strings(secret_text: str) -> None:
    from src.logging.scrubber import REDACTED, scrub_value

    result = scrub_value(secret_text)
    assert isinstance(result, str)
    assert REDACTED in result
    assert "AIzaSyD" not in result
    assert "sk-proj" not in result
    assert "gho_abc" not in result
    assert "ghp_abc" not in result
    assert "eyJhbGci" not in result
    assert "user.test+1@example.com" not in result
    assert ("0f" * 32) not in result


def test_scrub_compound_sensitive_keys_and_disk_isolation(tmp_path: Path) -> None:
    from src.logging.logger import PrivacySafeLogger

    log_file = tmp_path / "app.jsonl"
    logger = PrivacySafeLogger(log_path=log_file)
    try:
        logger.log_event(
            "oauth.callback",
            status="error",
            error_type="AuthError",
            error_message="Failed for alice@example.com with eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxfQ.sig123",
            extra={
                "google_api_key": "secret-1",
                "x-api-key": "secret-2",
                "session_token": "secret-3",
                "user_email": "bob@example.com",
                "tokens_in": 15,
            },
        )
    finally:
        logger.close()

    raw = log_file.read_text(encoding="utf-8")
    for leaked in (
        "alice@example.com",
        "bob@example.com",
        "eyJhbGciOiJIUzI1NiJ9",
        "secret-1",
        "secret-2",
        "secret-3",
    ):
        assert leaked not in raw
    entry = json.loads(raw.strip())
    assert entry["extra"]["tokens_in"] == 15
    assert entry["extra"]["google_api_key"] == "[REDACTED]"
    assert entry["extra"]["x-api-key"] == "[REDACTED]"
    assert entry["extra"]["session_token"] == "[REDACTED]"
    assert entry["extra"]["user_email"] == "[REDACTED]"


def test_scrub_primitives_and_non_serializable_objects() -> None:
    from src.logging.scrubber import REDACTED, scrub_value

    assert scrub_value(None) is None
    assert scrub_value(True) is True
    assert scrub_value(123) == 123
    assert scrub_value(3.14) == 3.14

    class CustomObj:
        def __str__(self) -> str:
            return "oops AIzaSyHidden99999999999999999"

    cleaned = scrub_value(CustomObj())
    assert isinstance(cleaned, str)
    assert REDACTED in cleaned
    assert "AIzaSyHidden" not in cleaned


# --- Default Path & Logger Initialization Tests ---


def test_default_log_path_is_outside_repo() -> None:
    from src.logging.logger import get_default_log_path

    log_path = get_default_log_path()
    repo_root = Path(__file__).resolve().parent.parent
    assert log_path.name == "app.jsonl"
    assert log_path.parent.name == "logs"
    assert repo_root not in log_path.parents


def test_logger_writes_structured_jsonl_and_scrubs_before_disk(tmp_path: Path) -> None:
    from src.logging.logger import PrivacySafeLogger

    log_file = tmp_path / "logs" / "app.jsonl"
    logger = PrivacySafeLogger(log_path=log_file)
    try:
        ok = logger.log_event(
            "tool.memory",
            status="ok",
            duration_ms=55,
            model="gemini-live-1",
            tokens_in=120,
            tokens_out=40,
            latency_ms=310,
            extra={
                "note": "શાંતિ",
                "api_key": "AIzaSyShouldNeverTouchDisk123456",
                "transcript": "secret personal diary entry",
            },
        )
        assert ok is True
    finally:
        logger.close()

    raw = log_file.read_text(encoding="utf-8")
    assert "AIzaSyShouldNeverTouchDisk" not in raw
    assert "secret personal diary entry" not in raw
    assert "શાંતિ" in raw

    lines = [ln for ln in raw.splitlines() if ln.strip()]
    assert len(lines) == 1
    entry = json.loads(lines[0])
    assert entry["event"] == "tool.memory"
    assert entry["status"] == "ok"
    assert entry["duration_ms"] == 55
    assert entry["model"] == "gemini-live-1"
    assert entry["tokens_in"] == 120
    assert entry["tokens_out"] == 40
    assert entry["latency_ms"] == 310
    assert "timestamp" in entry
    assert entry["extra"]["api_key"] == "[REDACTED]"
    assert entry["extra"]["transcript"] == "[REDACTED]"


@pytest.mark.parametrize(
    "kwargs",
    [
        {"event": "", "status": "ok"},
        {"event": "   ", "status": "ok"},
        {"event": "tool.x", "status": "weird"},
        {"event": "tool.x", "duration_ms": -1},
        {"event": "tool.x", "latency_ms": -5},
        {"event": "tool.x", "tokens_in": -10},
        {"event": "tool.x", "tokens_out": -2},
        {"event": "tool.x", "duration_ms": True},
        {"event": "tool.x", "latency_ms": False},
        {"event": "tool.x", "tokens_in": True},
        {"event": "tool.x", "tokens_out": 1.5},
    ],
)
def test_logger_rejects_invalid_inputs(tmp_path: Path, kwargs: dict) -> None:
    from src.logging.logger import PrivacySafeLogger

    logger = PrivacySafeLogger(log_path=tmp_path / "app.jsonl")
    try:
        with pytest.raises(ValueError):
            logger.log_event(**kwargs)
    finally:
        logger.close()


def test_logger_rotates_and_respects_backup_count(tmp_path: Path) -> None:
    from src.logging.logger import PrivacySafeLogger

    log_file = tmp_path / "app.jsonl"
    logger = PrivacySafeLogger(log_path=log_file, max_bytes=250, backup_count=2)
    try:
        for i in range(15):
            logger.log_event(f"tool.step_{i}", status="ok", duration_ms=i)
    finally:
        logger.close()

    rotated = sorted(p.name for p in tmp_path.glob("app.jsonl*"))
    assert "app.jsonl" in rotated
    assert "app.jsonl.1" in rotated
    assert "app.jsonl.2" in rotated
    # Must NOT exceed backup_count (no app.jsonl.3).
    assert "app.jsonl.3" not in rotated


def test_logger_handles_write_oserror_gracefully(tmp_path: Path) -> None:
    from src.logging.logger import PrivacySafeLogger

    logger = PrivacySafeLogger(log_path=tmp_path / "app.jsonl")
    try:
        with patch.object(logger._logger, "info", side_effect=OSError("disk full")):
            ok = logger.log_event("tool.fail", status="error", error_type="OSError")
        assert ok is False
    finally:
        logger.close()


# --- UI Helper Tests: Recent Errors, Clear Logs & Debug Report ---


def test_get_recent_errors_newest_first_and_skips_corrupt_lines(tmp_path: Path) -> None:
    from src.logging.logger import PrivacySafeLogger

    log_file = tmp_path / "app.jsonl"
    logger = PrivacySafeLogger(log_path=log_file)
    try:
        logger.log_event("ev.ok", status="ok")
        logger.log_event(
            "ev.err1",
            status="error",
            error_type="TimeoutError",
            error_message="Failed with AIzaSyLeak111111111111111111",
        )
        # Inject a corrupted non-JSON line directly.
        with log_file.open("a", encoding="utf-8") as fh:
            fh.write("{not valid json\n")
        logger.log_event(
            "ev.err2",
            status="error",
            error_type="ValueError",
            error_message="Bad input",
        )

        errors = logger.get_recent_errors(limit=10)
        assert [e["event"] for e in errors] == ["ev.err2", "ev.err1"]
        assert "AIzaSyLeak" not in errors[1]["error_message"]

        limited = logger.get_recent_errors(limit=1)
        assert [e["event"] for e in limited] == ["ev.err2"]
        assert logger.get_recent_errors(limit=0) == []

        # 'abstained' status is accepted and excluded from get_recent_errors.
        assert logger.log_event("ev.abstain", status="abstained") is True
        assert [e["event"] for e in logger.get_recent_errors(limit=10)] == ["ev.err2", "ev.err1"]
    finally:
        logger.close()


def test_get_recent_errors_missing_file_returns_empty(tmp_path: Path) -> None:
    from src.logging.logger import PrivacySafeLogger

    log_file = tmp_path / "missing.jsonl"
    logger = PrivacySafeLogger(log_path=log_file)
    try:
        logger.close()
        log_file.unlink(missing_ok=True)
        assert logger.get_recent_errors() == []
    finally:
        logger.close()


def test_clear_logs_removes_current_and_rotated_files(tmp_path: Path) -> None:
    from src.logging.logger import PrivacySafeLogger

    log_file = tmp_path / "app.jsonl"
    sibling_backup = tmp_path / "app.jsonl_backup"
    sibling_notes = tmp_path / "app.jsonl.notes"
    sibling_backup.write_text("keep me", encoding="utf-8")
    sibling_notes.write_text("keep me too", encoding="utf-8")

    logger = PrivacySafeLogger(log_path=log_file, max_bytes=200, backup_count=2)
    for i in range(12):
        logger.log_event(f"ev.{i}", status="ok")

    removed = logger.clear_logs()
    assert removed >= 1
    assert not log_file.exists()
    assert list(tmp_path.glob("app.jsonl.[0-9]*")) == []
    # Unrelated sibling files MUST survive clear_logs().
    assert sibling_backup.exists()
    assert sibling_notes.exists()

    # Calling clear_logs again when empty is safe and idempotent.
    assert logger.clear_logs() == 0
    logger.close()


def test_clear_logs_handles_permission_error_gracefully(tmp_path: Path) -> None:
    from src.logging.logger import PrivacySafeLogger

    log_file = tmp_path / "app.jsonl"
    logger = PrivacySafeLogger(log_path=log_file)
    logger.log_event("ev.0", status="ok")

    with patch.object(Path, "unlink", side_effect=PermissionError("file in use")):
        removed = logger.clear_logs()
    assert removed == 0
    logger.close()


def test_export_debug_report_propagates_oserror(tmp_path: Path) -> None:
    from src.logging.logger import PrivacySafeLogger

    log_file = tmp_path / "app.jsonl"
    logger = PrivacySafeLogger(log_path=log_file)
    try:
        logger.log_event("ev.ok", status="ok")
        out = tmp_path / "reports" / "debug.json"
        with patch.object(Path, "write_text", side_effect=OSError("disk full")):
            with pytest.raises(OSError, match="disk full"):
                logger.export_debug_report(output_path=out)
        assert not out.exists()
    finally:
        logger.close()


def test_export_debug_report_dict_and_file(tmp_path: Path) -> None:
    from src.logging.logger import PrivacySafeLogger

    log_file = tmp_path / "app.jsonl"
    logger = PrivacySafeLogger(log_path=log_file)
    try:
        logger.log_event("ev.ok", status="ok", duration_ms=10)
        logger.log_event(
            "ev.err",
            status="error",
            error_type="RateLimitError",
            error_message="429 with Bearer supersecret123",
            extra={"raw_text": "never expose this"},
        )

        report = logger.export_debug_report()
        assert "generated_at" in report
        assert report["total_events"] == 2
        assert report["error_count"] == 1
        assert len(report["recent_errors"]) == 1
        serialized = json.dumps(report)
        assert "supersecret123" not in serialized
        assert "never expose this" not in serialized

        out = tmp_path / "reports" / "debug-report.json"
        written = logger.export_debug_report(output_path=out)
        assert written == out
        assert out.exists()
        disk_text = out.read_text(encoding="utf-8")
        assert "supersecret123" not in disk_text
        assert "RateLimitError" in disk_text
    finally:
        logger.close()
