"""Test-first suite for Issue #18: Cloudflare D1 schema, user_id isolation, export & wipe.

Covers unit, integration, negative/security, and fault-injection layers
using in-memory SQLite + FTS5 (zero live D1 or LLM quota burned).
"""

from __future__ import annotations

import base64
import json
from pathlib import Path
import sqlite3
from unittest.mock import MagicMock

import pytest

SCHEMA_PATH = Path(__file__).resolve().parent.parent / "src" / "db" / "schema.sql"

EXPECTED_TABLES = (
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

EXPECTED_INDEXES = (
    "idx_one_active_mission_per_pillar",
    "idx_goals_user_pillar_status",
    "idx_tasks_user_status_due",
    "idx_tasks_user_goal_status",
    "idx_life_logs_user_logged_at",
    "idx_life_logs_user_pillar_logged_at",
    "idx_dynamic_rows_user_table_created",
    "idx_nishkarsh_user_pillar_created",
    "idx_proofs_user_task_id",
    "idx_alerts_user_status",
    "idx_change_log_user_created_at",
)


def _new_db() -> sqlite3.Connection:
    conn = sqlite3.connect(":memory:")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def _seed_user(conn: sqlite3.Connection, uid: str, tag: str) -> None:
    """Insert one row for `uid` into every one of the 12 tables."""
    ts = "2027-01-02T06:00:00Z"
    conn.execute(
        """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
           VALUES (?, ?, 'career', 'mission', ?, 'active', ?, ?)""",
        (f"goal-{tag}", uid, f"Goal {tag}", ts, ts),
    )
    conn.execute(
        """INSERT INTO tasks (id, user_id, goal_id, title, raw_input, status, profile_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'open', '{}', ?, ?)""",
        (f"task-{tag}", uid, f"goal-{tag}", f"Task {tag}", f"Do {tag}", ts, ts),
    )
    conn.execute(
        """INSERT INTO life_logs (id, user_id, pillar, logged_at, raw_text, source, mood, energy, sleep_hours, created_at)
           VALUES (?, ?, 'health', ?, ?, 'voice', 4, 4, 7.5, ?)""",
        (f"log-{tag}", uid, ts, f"Log note {tag} — શાંતિ", ts),
    )
    conn.execute(
        """INSERT INTO proofs (id, user_id, task_id, proof_type, content, created_at)
           VALUES (?, ?, ?, 'text', ?, ?)""",
        (f"proof-{tag}", uid, f"task-{tag}", f"Proof {tag}", ts),
    )
    conn.execute(
        """INSERT INTO dynamic_tables (id, user_id, pillar, name, schema_json, created_at, updated_at)
           VALUES (?, ?, 'health', 'food_log', '[]', ?, ?)""",
        (f"dt-{tag}", uid, ts, ts),
    )
    conn.execute(
        """INSERT INTO dynamic_rows (id, user_id, table_id, row_json, trust_tag, created_at, updated_at)
           VALUES (?, ?, ?, '{"item":"khichdi"}', 'your_data', ?, ?)""",
        (f"dr-{tag}", uid, f"dt-{tag}", ts, ts),
    )
    conn.execute(
        """INSERT INTO alerts (id, user_id, kind, label, schedule_or_rule_json, created_at, updated_at)
           VALUES (?, ?, 'time', ?, '{}', ?, ?)""",
        (f"alert-{tag}", uid, f"Alert {tag}", ts, ts),
    )
    conn.execute(
        """INSERT INTO settings (user_id, key, value_json, updated_at)
           VALUES (?, 'day_mode', ?, ?)""",
        (uid, json.dumps(tag), ts),
    )
    conn.execute(
        """INSERT INTO change_log (id, user_id, tool_name, action, target_table, target_id, created_at)
           VALUES (?, ?, 'memory', 'create', 'life_logs', ?, ?)""",
        (f"chg-{tag}", uid, f"log-{tag}", ts),
    )
    conn.execute(
        """INSERT INTO search_index (user_id, source_table, source_id, pillar, logged_at, title, content, tags)
           VALUES (?, 'life_logs', ?, 'health', ?, ?, 'sharedsecretkeyword', 'test')""",
        (uid, f"log-{tag}", ts, f"Title {tag}"),
    )
    conn.execute(
        """INSERT INTO embeddings (user_id, source_table, source_id, model_name, vector_blob, updated_at)
           VALUES (?, 'life_logs', 'same-id', 'embed-v1', ?, ?)""",
        (uid, f"vec-{tag}".encode("utf-8"), ts),
    )
    conn.execute(
        """INSERT INTO nishkarsh (id, user_id, pillar, person, insight, source_log_id, shivir_url, created_at)
           VALUES (?, ?, 'communication', ?, ?, ?, 'https://youtu.be/abc?t=120', ?)""",
        (f"nk-{tag}", uid, f"Person {tag}", f"Insight {tag}", f"log-{tag}", ts),
    )
    conn.commit()


# --- Schema & user_id Isolation Tests ---


def test_schema_tables_columns_indexes_and_idempotent() -> None:
    conn = _new_db()
    try:
        # Running schema twice must be safe (idempotent).
        conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))

        names = {
            r[0]
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type IN ('table', 'view')"
            ).fetchall()
        }
        assert set(EXPECTED_TABLES).issubset(names)

        for table in EXPECTED_TABLES:
            cols = {r[1] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
            assert "user_id" in cols, f"Missing user_id column on {table}"

        indexes = {
            r[0]
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'index'"
            ).fetchall()
        }
        assert set(EXPECTED_INDEXES).issubset(indexes)
    finally:
        conn.close()


def test_goals_null_user_id_and_unique_mission_per_user() -> None:
    conn = _new_db()
    try:
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
                   VALUES ('g-null', NULL, 'career', 'mission', 'Bad', 'active', '2027-01-01', '2027-01-01')"""
            )
        conn.execute(
            """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
               VALUES ('g1', 'google:u1', 'career', 'mission', 'M1', 'active', '2027-01-01', '2027-01-01')"""
        )
        # Same user, same pillar, second active mission -> rejected.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
                   VALUES ('g2', 'google:u1', 'career', 'mission', 'M2', 'active', '2027-01-01', '2027-01-01')"""
            )
        # Same user, same pillar, habit -> allowed.
        conn.execute(
            """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
               VALUES ('g3', 'google:u1', 'career', 'habit', 'H1', 'active', '2027-01-01', '2027-01-01')"""
        )
        # Different user, same pillar, active mission -> allowed.
        conn.execute(
            """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
               VALUES ('g4', 'google:u2', 'career', 'mission', 'M1', 'active', '2027-01-01', '2027-01-01')"""
        )
    finally:
        conn.close()


def test_dynamic_tables_rows_cascade_and_trust_tag_checks() -> None:
    conn = _new_db()
    try:
        _seed_user(conn, "google:u1", "a")
        # Another user CAN have the same dynamic_table name 'food_log'.
        _seed_user(conn, "google:u2", "b")

        # Same user CANNOT create duplicate 'food_log'.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO dynamic_tables (id, user_id, name, schema_json, created_at, updated_at)
                   VALUES ('dt-dup', 'google:u1', 'food_log', '[]', '2027-01-01', '2027-01-01')"""
            )

        # Invalid trust_tag (including old 'research') must be rejected.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO dynamic_rows (id, user_id, table_id, row_json, trust_tag, created_at, updated_at)
                   VALUES ('dr-bad', 'google:u1', 'dt-a', '{}', 'research', '2027-01-01', '2027-01-01')"""
            )

        # Valid tags ('jivan_vidya', 'test_guess') allowed.
        for idx, tag in enumerate(("jivan_vidya", "test_guess")):
            conn.execute(
                """INSERT INTO dynamic_rows (id, user_id, table_id, row_json, trust_tag, created_at, updated_at)
                   VALUES (?, 'google:u1', 'dt-a', '{}', ?, '2027-01-01', '2027-01-01')""",
                (f"dr-ok-{idx}", tag),
            )

        # Deleting parent dynamic_table cascades child rows for u1 without affecting u2.
        conn.execute("DELETE FROM dynamic_tables WHERE id = 'dt-a'")
        assert (
            conn.execute("SELECT COUNT(*) FROM dynamic_rows WHERE user_id = 'google:u1'").fetchone()[0]
            == 0
        )
        assert (
            conn.execute("SELECT COUNT(*) FROM dynamic_rows WHERE user_id = 'google:u2'").fetchone()[0]
            == 1
        )
    finally:
        conn.close()


def test_life_logs_nishkarsh_embeddings_settings_and_fts5_isolation() -> None:
    conn = _new_db()
    try:
        _seed_user(conn, "google:u1", "a")
        _seed_user(conn, "google:u2", "b")

        # Invalid mood/energy/sleep_hours/source rejected.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO life_logs (id, user_id, logged_at, raw_text, source, mood, created_at)
                   VALUES ('l-bad', 'google:u1', '2027-01-01', 'x', 'voice', 9, '2027-01-01')"""
            )

        # Deleting life_log sets nishkarsh.source_log_id to NULL (keeps insight!).
        conn.execute("DELETE FROM life_logs WHERE id = 'log-a'")
        row = conn.execute(
            "SELECT source_log_id, person, shivir_url FROM nishkarsh WHERE id = 'nk-a'"
        ).fetchone()
        assert row == (None, "Person a", "https://youtu.be/abc?t=120")

        # Embeddings share source_id='same-id' across users without collision.
        blobs = {
            r[0]: r[1]
            for r in conn.execute(
                "SELECT user_id, vector_blob FROM embeddings WHERE source_id = 'same-id'"
            ).fetchall()
        }
        assert blobs == {"google:u1": b"vec-a", "google:u2": b"vec-b"}

        # Settings composite PK isolates same key across users.
        vals = {
            r[0]: r[1]
            for r in conn.execute("SELECT user_id, value_json FROM settings WHERE key = 'day_mode'").fetchall()
        }
        assert vals == {"google:u1": '"a"', "google:u2": '"b"'}

        # FTS5 keyword search scoped by user_id never leaks other user's row.
        hits = conn.execute(
            "SELECT source_id FROM search_index WHERE user_id = ? AND search_index MATCH ?",
            ("google:u1", "sharedsecretkeyword"),
        ).fetchall()
        assert hits == [("log-a",)]
    finally:
        conn.close()


# --- Per-User Validation, Export & Wipe Helpers Tests ---


@pytest.mark.parametrize("bad_id", [None, "", "   ", 123])
def test_validate_user_id_rejects_invalid(bad_id: object) -> None:
    from src.db.user_data import validate_user_id

    with pytest.raises(ValueError):
        validate_user_id(bad_id)  # type: ignore[arg-type]


def test_validate_user_id_trims_whitespace() -> None:
    from src.db.user_data import validate_user_id

    assert validate_user_id("  google:u1  ") == "google:u1"


def test_export_user_data_json_isolation_unicode_and_blobs(tmp_path: Path) -> None:
    from src.db.user_data import EXPORT_WARNING, export_user_data_json, write_user_export_file

    conn = _new_db()
    try:
        _seed_user(conn, "google:u1", "a")
        _seed_user(conn, "google:u2", "b")

        payload = export_user_data_json(conn, "  google:u1  ")
        assert payload["_warning"] == EXPORT_WARNING
        assert payload["user_id"] == "google:u1"
        assert "exported_at" in payload

        for table in EXPECTED_TABLES:
            assert payload["row_counts"][table] == 1
            assert len(payload["tables"][table]) == 1
            assert payload["tables"][table][0]["user_id"] == "google:u1"

        # Binary vector_blob must be base64-encoded safely.
        blob_field = payload["tables"]["embeddings"][0]["vector_blob"]
        assert blob_field["__type__"] == "base64"
        assert base64.b64decode(blob_field["data"]) == b"vec-a"

        # File write creates parent dir and preserves Gujarati Unicode.
        out = tmp_path / "nested" / "export-u1.json"
        written = write_user_export_file(conn, "google:u1", out)
        assert written == out
        raw_text = out.read_text(encoding="utf-8")
        assert "શાંતિ" in raw_text
        assert "Goal b" not in raw_text
        parsed = json.loads(raw_text)
        assert parsed["user_id"] == "google:u1"

        # Empty user returns all 0 counts and empty lists.
        empty_payload = export_user_data_json(conn, "google:empty")
        assert all(empty_payload["row_counts"][t] == 0 for t in EXPECTED_TABLES)
        assert all(empty_payload["tables"][t] == [] for t in EXPECTED_TABLES)

        # SQL injection-like user_id matches zero rows.
        inj_payload = export_user_data_json(conn, "' OR '1'='1")
        assert all(inj_payload["row_counts"][t] == 0 for t in EXPECTED_TABLES)
    finally:
        conn.close()


@pytest.mark.parametrize(
    "step1,step2",
    [(False, False), (True, False), (False, True)],
)
def test_wipe_user_data_requires_two_step_confirmation(step1: bool, step2: bool) -> None:
    from src.db.user_data import wipe_user_data

    conn = _new_db()
    try:
        _seed_user(conn, "google:u1", "a")
        with pytest.raises(ValueError):
            wipe_user_data(conn, "google:u1", confirm_step1=step1, confirm_step2=step2)
        # Nothing deleted on failed confirmation.
        assert conn.execute("SELECT COUNT(*) FROM goals WHERE user_id = 'google:u1'").fetchone()[0] == 1
    finally:
        conn.close()


def test_wipe_user_data_is_isolated_and_idempotent() -> None:
    from src.db.user_data import wipe_user_data

    conn = _new_db()
    try:
        _seed_user(conn, "google:u1", "a")
        _seed_user(conn, "google:u2", "b")

        deleted = wipe_user_data(conn, "google:u1", confirm_step1=True, confirm_step2=True)
        for table in EXPECTED_TABLES:
            assert deleted[table] == 1
            assert conn.execute(f"SELECT COUNT(*) FROM {table} WHERE user_id = 'google:u1'").fetchone()[0] == 0
            assert conn.execute(f"SELECT COUNT(*) FROM {table} WHERE user_id = 'google:u2'").fetchone()[0] == 1

        # Re-wiping u1 is idempotent (all zeros).
        deleted_again = wipe_user_data(conn, "google:u1", confirm_step1=True, confirm_step2=True)
        assert all(deleted_again[t] == 0 for t in EXPECTED_TABLES)
    finally:
        conn.close()


def test_wipe_user_data_rejects_invalid_user_id() -> None:
    from src.db.user_data import wipe_user_data

    conn = _new_db()
    try:
        with pytest.raises(ValueError):
            wipe_user_data(conn, "   ", confirm_step1=True, confirm_step2=True)
    finally:
        conn.close()


def test_wipe_user_data_rolls_back_on_db_error() -> None:
    from src.db.user_data import wipe_user_data

    mock_conn = MagicMock()
    # Fail on the 3rd DELETE call to simulate mid-wipe DB outage.
    mock_conn.execute.side_effect = [
        MagicMock(rowcount=1),
        MagicMock(rowcount=1),
        sqlite3.OperationalError("database is locked"),
    ]

    with pytest.raises(sqlite3.OperationalError):
        wipe_user_data(mock_conn, "google:u1", confirm_step1=True, confirm_step2=True)

    mock_conn.rollback.assert_called_once()
    mock_conn.commit.assert_not_called()


def test_remaining_schema_checks_and_fk_behaviors() -> None:
    conn = _new_db()
    try:
        _seed_user(conn, "google:u1", "a")
        ts = "2027-01-02T06:00:00Z"

        # goals: invalid kind/status rejected; 2nd non-active mission in same pillar allowed.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
                   VALUES ('g-bad-kind', 'google:u1', 'career', 'invalid', 'X', 'active', ?, ?)""",
                (ts, ts),
            )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
                   VALUES ('g-bad-status', 'google:u1', 'career', 'mission', 'X', 'invalid', ?, ?)""",
                (ts, ts),
            )
        for st in ("vault", "paused", "done"):
            conn.execute(
                """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
                   VALUES (?, 'google:u1', 'career', 'mission', 'Alt', ?, ?, ?)""",
                (f"g-alt-{st}", st, ts, ts),
            )

        # tasks: invalid status/deadline_type rejected.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO tasks (id, user_id, title, raw_input, status, profile_json, created_at, updated_at)
                   VALUES ('t-bad-status', 'google:u1', 'X', 'X', 'invalid', '{}', ?, ?)""",
                (ts, ts),
            )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO tasks (id, user_id, title, raw_input, deadline_type, profile_json, created_at, updated_at)
                   VALUES ('t-bad-dl', 'google:u1', 'X', 'X', 'invalid', '{}', ?, ?)""",
                (ts, ts),
            )

        # life_logs: invalid energy, sleep_hours (-1, 25), and source rejected.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO life_logs (id, user_id, logged_at, raw_text, source, energy, created_at)
                   VALUES ('l-bad-e', 'google:u1', ?, 'x', 'voice', 0, ?)""",
                (ts, ts),
            )
        for bad_sleep in (-1, 25):
            with pytest.raises(sqlite3.IntegrityError):
                conn.execute(
                    """INSERT INTO life_logs (id, user_id, logged_at, raw_text, source, sleep_hours, created_at)
                       VALUES ('l-bad-s', 'google:u1', ?, 'x', 'voice', ?, ?)""",
                    (ts, bad_sleep, ts),
                )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO life_logs (id, user_id, logged_at, raw_text, source, created_at)
                   VALUES ('l-bad-src', 'google:u1', ?, 'x', 'sms', ?)""",
                (ts, ts),
            )

        # proofs: invalid proof_type rejected.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO proofs (id, user_id, task_id, proof_type, content, created_at)
                   VALUES ('p-bad', 'google:u1', 'task-a', 'video', 'x', ?)""",
                (ts,),
            )

        # alerts: invalid kind and status rejected.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO alerts (id, user_id, kind, label, schedule_or_rule_json, created_at, updated_at)
                   VALUES ('a-bad-k', 'google:u1', 'invalid', 'x', '{}', ?, ?)""",
                (ts, ts),
            )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO alerts (id, user_id, kind, label, schedule_or_rule_json, status, created_at, updated_at)
                   VALUES ('a-bad-s', 'google:u1', 'time', 'x', '{}', 'invalid', ?, ?)""",
                (ts, ts),
            )

        # tasks.goal_id ON DELETE SET NULL keeps task when goal is deleted.
        conn.execute("DELETE FROM goals WHERE id = 'goal-a'")
        assert conn.execute("SELECT goal_id FROM tasks WHERE id = 'task-a'").fetchone() == (None,)

        # proofs.task_id ON DELETE CASCADE deletes proofs when task is deleted.
        conn.execute("DELETE FROM tasks WHERE id = 'task-a'")
        assert conn.execute("SELECT COUNT(*) FROM proofs WHERE id = 'proof-a'").fetchone()[0] == 0
    finally:
        conn.close()


def test_export_user_data_propagates_db_error() -> None:
    from src.db.user_data import export_user_data_json

    mock_conn = MagicMock()
    mock_conn.execute.side_effect = sqlite3.OperationalError("D1 read failure")

    with pytest.raises(sqlite3.OperationalError, match="D1 read failure"):
        export_user_data_json(mock_conn, "google:u1")


@pytest.mark.parametrize(
    "step1,step2",
    [("yes", True), (True, "yes"), (1, 1), ("true", "true"), (None, True)],
)
def test_wipe_user_data_rejects_truthy_non_booleans(step1: object, step2: object) -> None:
    from src.db.user_data import wipe_user_data

    conn = _new_db()
    try:
        _seed_user(conn, "google:u1", "a")
        with pytest.raises(ValueError):
            wipe_user_data(conn, "google:u1", confirm_step1=step1, confirm_step2=step2)  # type: ignore[arg-type]
        assert conn.execute("SELECT COUNT(*) FROM goals WHERE user_id = 'google:u1'").fetchone()[0] == 1
    finally:
        conn.close()


def test_wipe_user_data_real_sqlite_rollback_keeps_all_tables_intact() -> None:
    from src.db.user_data import wipe_user_data

    class FailingConn:
        def __init__(self, inner: sqlite3.Connection) -> None:
            self._inner = inner
            self._delete_calls = 0

        def execute(self, sql: str, params: tuple = ()) -> sqlite3.Cursor:
            if sql.lstrip().upper().startswith("DELETE"):
                self._delete_calls += 1
                if self._delete_calls == 3:
                    raise sqlite3.OperationalError("simulated mid-wipe failure")
            return self._inner.execute(sql, params)

        def commit(self) -> None:
            self._inner.commit()

        def rollback(self) -> None:
            self._inner.rollback()

    raw_conn = _new_db()
    try:
        _seed_user(raw_conn, "google:u1", "a")
        _seed_user(raw_conn, "google:u2", "b")

        wrapped = FailingConn(raw_conn)
        with pytest.raises(sqlite3.OperationalError, match="simulated mid-wipe failure"):
            wipe_user_data(wrapped, "google:u1", confirm_step1=True, confirm_step2=True)

        # ALL 12 tables for BOTH users must remain 100% intact after rollback.
        for table in EXPECTED_TABLES:
            assert raw_conn.execute(f"SELECT COUNT(*) FROM {table} WHERE user_id = 'google:u1'").fetchone()[0] == 1
            assert raw_conn.execute(f"SELECT COUNT(*) FROM {table} WHERE user_id = 'google:u2'").fetchone()[0] == 1
    finally:
        raw_conn.close()


def test_write_user_export_file_propagates_oserror_no_partial_file(tmp_path: Path) -> None:
    from src.db.user_data import write_user_export_file

    conn = _new_db()
    try:
        _seed_user(conn, "google:u1", "a")
        dest = tmp_path / "export-fail.json"
        with pytest.MonkeyPatch.context() as mp:
            def fail_write_text(self: Path, *args: object, **kwargs: object) -> int:
                raise OSError("disk full")

            mp.setattr(Path, "write_text", fail_write_text)
            with pytest.raises(OSError, match="disk full"):
                write_user_export_file(conn, "google:u1", dest)

        assert not dest.exists()
    finally:
        conn.close()


def test_wipe_user_data_handles_none_rowcount() -> None:
    from src.db.user_data import wipe_user_data

    mock_conn = MagicMock()
    mock_conn.execute.return_value = MagicMock(rowcount=None)

    deleted = wipe_user_data(mock_conn, "google:u1", confirm_step1=True, confirm_step2=True)
    assert all(deleted[t] == 0 for t in EXPECTED_TABLES)
    mock_conn.commit.assert_called_once()


def test_serialize_cell_blob_edge_cases() -> None:
    from src.db.user_data import _serialize_cell

    assert _serialize_cell(None) is None
    assert _serialize_cell(b"") == {"__type__": "base64", "data": ""}
    assert _serialize_cell(bytearray(b"abc")) == {
        "__type__": "base64",
        "data": base64.b64encode(b"abc").decode("ascii"),
    }
    assert _serialize_cell(memoryview(b"xyz")) == {
        "__type__": "base64",
        "data": base64.b64encode(b"xyz").decode("ascii"),
    }


def test_multi_row_export_and_wipe_isolation() -> None:
    from src.db.user_data import export_user_data_json, wipe_user_data

    conn = _new_db()
    try:
        _seed_user(conn, "google:u1", "a1")
        _seed_user(conn, "google:u2", "b1")
        ts = "2027-01-02T07:00:00Z"
        # Add a second row for each user on key tables (with distinct names/keys/IDs).
        conn.execute(
            """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
               VALUES ('goal-a2', 'google:u1', 'health', 'habit', 'Walk a2', 'active', ?, ?)""",
            (ts, ts),
        )
        conn.execute(
            """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
               VALUES ('goal-b2', 'google:u2', 'health', 'habit', 'Walk b2', 'active', ?, ?)""",
            (ts, ts),
        )
        conn.execute(
            """INSERT INTO dynamic_rows (id, user_id, table_id, row_json, trust_tag, created_at, updated_at)
               VALUES ('dr-a2', 'google:u1', 'dt-a1', '{"item":"dal"}', 'test_guess', ?, ?)""",
            (ts, ts),
        )
        conn.execute(
            """INSERT INTO dynamic_rows (id, user_id, table_id, row_json, trust_tag, created_at, updated_at)
               VALUES ('dr-b2', 'google:u2', 'dt-b1', '{"item":"roti"}', 'test_guess', ?, ?)""",
            (ts, ts),
        )
        conn.commit()

        exp_u1 = export_user_data_json(conn, "google:u1")
        assert exp_u1["row_counts"]["goals"] == 2
        assert exp_u1["row_counts"]["dynamic_rows"] == 2
        assert all(r["user_id"] == "google:u1" for r in exp_u1["tables"]["goals"])
        assert all(r["user_id"] == "google:u1" for r in exp_u1["tables"]["dynamic_rows"])

        deleted = wipe_user_data(conn, "google:u1", confirm_step1=True, confirm_step2=True)
        assert deleted["goals"] == 2
        assert deleted["dynamic_rows"] == 2
        assert conn.execute("SELECT COUNT(*) FROM goals WHERE user_id = 'google:u1'").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM dynamic_rows WHERE user_id = 'google:u1'").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM goals WHERE user_id = 'google:u2'").fetchone()[0] == 2
        assert conn.execute("SELECT COUNT(*) FROM dynamic_rows WHERE user_id = 'google:u2'").fetchone()[0] == 2
    finally:
        conn.close()
