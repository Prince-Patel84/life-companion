"""Test-first suite for Issue #4: memory tool (core tables, dynamic_rows, nishkarsh,
Optional Proofs, FTS5 sync, change_log undo, and 14-day auto-dormancy).

Covers unit, integration, negative/security, and fault-injection layers using
in-memory SQLite + FTS5 (zero live Cloudflare D1 or LLM quota burned).
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3

import pytest

from src.contracts import MemoryRequest, MemoryResponse

SCHEMA_PATH = Path(__file__).resolve().parent.parent / "src" / "db" / "schema.sql"


def _new_db() -> sqlite3.Connection:
    conn = sqlite3.connect(":memory:")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def _fts_ids(conn: sqlite3.Connection, user_id: str, query: str) -> list[str]:
    rows = conn.execute(
        "SELECT source_id FROM search_index WHERE user_id = ? AND search_index MATCH ?",
        (user_id, query),
    ).fetchall()
    return [r[0] for r in rows]


def _run(conn: sqlite3.Connection, user_id: str, req: MemoryRequest, **kwargs: object) -> MemoryResponse:
    from src.tools.memory import execute_memory

    res = execute_memory(conn, user_id, req, **kwargs)
    assert isinstance(res, MemoryResponse)
    return res


# --- Validation & Security Tests ---


@pytest.mark.parametrize("bad_uid", [None, "", "   "])
def test_memory_rejects_invalid_user_id(bad_uid: object) -> None:
    conn = _new_db()
    try:
        res = _run(conn, bad_uid, MemoryRequest(action="read", target_table="goals"))  # type: ignore[arg-type]
        assert res.ok is False
        assert res.error is not None
    finally:
        conn.close()


@pytest.mark.parametrize(
    "bad_table",
    ["sqlite_master", "users; DROP TABLE goals", "unknown_table", "settings", "change_log"],
)
def test_memory_rejects_disallowed_target_table(bad_table: str) -> None:
    conn = _new_db()
    try:
        res = _run(
            conn,
            "google:u1",
            MemoryRequest(action="create", target_table=bad_table, data={"title": "x"}),
        )
        assert res.ok is False
        assert res.error is not None
    finally:
        conn.close()


def test_memory_ignores_spoofed_user_id_in_data() -> None:
    conn = _new_db()
    try:
        res = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="goals",
                data={
                    "user_id": "google:u2",
                    "pillar": "career",
                    "kind": "mission",
                    "title": "Real U1 Goal",
                    "status": "active",
                },
            ),
        )
        assert res.ok is True
        assert res.record is not None
        assert res.record["user_id"] == "google:u1"

        # u2 sees zero goals.
        u2_read = _run(conn, "google:u2", MemoryRequest(action="read", target_table="goals"))
        assert u2_read.ok is True
        assert u2_read.records == []
    finally:
        conn.close()


def test_memory_requires_record_id_for_update_and_delete() -> None:
    conn = _new_db()
    try:
        upd = _run(
            conn,
            "google:u1",
            MemoryRequest(action="update", target_table="goals", data={"title": "New"}),
        )
        assert upd.ok is False

        dlt = _run(conn, "google:u1", MemoryRequest(action="delete", target_table="goals"))
        assert dlt.ok is False
    finally:
        conn.close()


def test_memory_cross_user_read_update_delete_blocked() -> None:
    conn = _new_db()
    try:
        created = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="goals",
                data={"pillar": "health", "kind": "habit", "title": "Walk 20m", "status": "active"},
            ),
        )
        assert created.ok is True and created.record_id is not None
        gid = created.record_id

        assert _run(conn, "google:u2", MemoryRequest(action="read", target_table="goals", record_id=gid)).ok is False
        assert (
            _run(
                conn,
                "google:u2",
                MemoryRequest(action="update", target_table="goals", record_id=gid, data={"title": "Hacked"}),
            ).ok
            is False
        )
        assert _run(conn, "google:u2", MemoryRequest(action="delete", target_table="goals", record_id=gid)).ok is False
    finally:
        conn.close()


# --- Core Tables CRUD & Constraints ---


def test_goals_crud_soft_delete_and_unique_mission_constraint() -> None:
    conn = _new_db()
    try:
        g1 = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="goals",
                data={"pillar": "career", "kind": "mission", "title": "Cyber Internship", "status": "active"},
            ),
        )
        assert g1.ok is True and g1.change_id is not None

        # Second active mission in same pillar for same user -> fails cleanly.
        g2 = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="goals",
                data={"pillar": "career", "kind": "mission", "title": "Learn Rust", "status": "active"},
            ),
        )
        assert g2.ok is False

        # Read single + update.
        read = _run(conn, "google:u1", MemoryRequest(action="read", target_table="goals", record_id=g1.record_id))
        assert read.ok is True and read.record["title"] == "Cyber Internship"

        upd = _run(
            conn,
            "google:u1",
            MemoryRequest(action="update", target_table="goals", record_id=g1.record_id, data={"title": "Security Internship"}),
        )
        assert upd.ok is True and upd.record["title"] == "Security Internship"

        # Soft-delete sets status='paused'.
        dlt = _run(conn, "google:u1", MemoryRequest(action="delete", target_table="goals", record_id=g1.record_id))
        assert dlt.ok is True
        after = _run(conn, "google:u1", MemoryRequest(action="read", target_table="goals", record_id=g1.record_id))
        assert after.record["status"] == "paused"
    finally:
        conn.close()


def test_life_logs_unicode_proofs_cross_user_guard_and_nishkarsh() -> None:
    conn = _new_db()
    try:
        log = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="life_logs",
                data={
                    "pillar": "health",
                    "raw_text": "સવારે શાંતિથી ચાલવા ગયો",
                    "source": "voice",
                    "mood": 4,
                    "energy": 4,
                    "sleep_hours": 7.5,
                },
            ),
        )
        assert log.ok is True and log.record_id is not None

        # Create nishkarsh linked to life_log with person & shivir_url.
        nk = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="nishkarsh",
                data={
                    "pillar": "communication",
                    "person": "Papa",
                    "insight": "Listening calmly avoids escalation",
                    "source_log_id": log.record_id,
                    "shivir_url": "https://youtu.be/abc?t=120",
                },
            ),
        )
        assert nk.ok is True and nk.record["person"] == "Papa"

        # Task for u1; proof from u2 targeting u1's task MUST be rejected.
        task = _run(
            conn,
            "google:u1",
            MemoryRequest(action="create", target_table="tasks", data={"title": "Lab 4", "raw_input": "Do Lab 4"}),
        )
        assert task.ok is True and task.record_id is not None

        bad_proof = _run(
            conn,
            "google:u2",
            MemoryRequest(
                action="create",
                target_table="proofs",
                data={"task_id": task.record_id, "proof_type": "text", "content": "spoof"},
            ),
        )
        assert bad_proof.ok is False

        # Valid proof by u1 succeeds.
        good_proof = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="proofs",
                data={"task_id": task.record_id, "proof_type": "text", "content": "Solved part A"},
            ),
        )
        assert good_proof.ok is True
    finally:
        conn.close()


# --- Dynamic Tables & Normalized Dynamic Rows (No Raw CREATE TABLE) ---


def test_dynamic_tables_and_rows_with_trust_tags_and_user_isolation() -> None:
    conn = _new_db()
    try:
        dt1 = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="dynamic_tables",
                data={"name": "food_log", "pillar": "health", "schema_json": [{"name": "item", "type": "text"}]},
            ),
        )
        assert dt1.ok is True and dt1.record_id is not None

        # Duplicate name for same user rejected; same name for u2 allowed.
        dt1_dup = _run(
            conn,
            "google:u1",
            MemoryRequest(action="create", target_table="dynamic_tables", data={"name": "food_log"}),
        )
        assert dt1_dup.ok is False

        dt2 = _run(
            conn,
            "google:u2",
            MemoryRequest(action="create", target_table="dynamic_tables", data={"name": "food_log"}),
        )
        assert dt2.ok is True

        # Add row with test_guess trust tag via table_name lookup.
        r1 = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="dynamic_rows",
                trust_tag="test_guess",
                data={"table_name": "food_log", "row": {"item": "2 parathas + chai", "est_kcal": 550}},
            ),
        )
        assert r1.ok is True and r1.trust_tag == "test_guess"

        # u2 cannot insert a row into u1's dynamic_tables ID.
        cross = _run(
            conn,
            "google:u2",
            MemoryRequest(
                action="create",
                target_table="dynamic_rows",
                data={"table_id": dt1.record_id, "row": {"item": "hacked"}},
            ),
        )
        assert cross.ok is False

        # Update row & trust_tag.
        upd = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="update",
                target_table="dynamic_rows",
                record_id=r1.record_id,
                trust_tag="your_data",
                data={"row": {"item": "2 parathas", "est_kcal": 480}},
            ),
        )
        assert upd.ok is True and upd.trust_tag == "your_data"
        assert json.loads(upd.record["row_json"])["est_kcal"] == 480
    finally:
        conn.close()


# --- Optional Proofs (Approved by @Prince-Patel84 on Issue #4) ---


def test_task_done_optional_proof_and_atomic_inline_proof() -> None:
    conn = _new_db()
    try:
        t1 = _run(
            conn,
            "google:u1",
            MemoryRequest(action="create", target_table="tasks", data={"title": "Exercise", "raw_input": "10 min stretch"}),
        )
        # Completing WITHOUT proof succeeds immediately.
        done_no_proof = _run(
            conn,
            "google:u1",
            MemoryRequest(action="update", target_table="tasks", record_id=t1.record_id, data={"status": "done"}),
        )
        assert done_no_proof.ok is True
        assert done_no_proof.record["status"] == "done"
        assert done_no_proof.record["completed_at"] is not None

        # Completing WITH inline proof creates proof atomically in same turn.
        t2 = _run(
            conn,
            "google:u1",
            MemoryRequest(action="create", target_table="tasks", data={"title": "Lab 4", "raw_input": "Finish part A"}),
        )
        done_with_proof = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="update",
                target_table="tasks",
                record_id=t2.record_id,
                data={
                    "status": "done",
                    "actual_minutes": 12,
                    "proof": {"proof_type": "text", "content": "Output screenshot saved", "note": "Easier than expected"},
                },
            ),
        )
        assert done_with_proof.ok is True
        proofs = conn.execute(
            "SELECT content FROM proofs WHERE user_id = 'google:u1' AND task_id = ?",
            (t2.record_id,),
        ).fetchall()
        assert proofs == [("Output screenshot saved",)]

        # Invalid inline proof rolls back ENTIRE transaction (task remains open!).
        t3 = _run(
            conn,
            "google:u1",
            MemoryRequest(action="create", target_table="tasks", data={"title": "Lab 5", "raw_input": "Start Lab 5"}),
        )
        bad_done = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="update",
                target_table="tasks",
                record_id=t3.record_id,
                data={"status": "done", "proof": {"proof_type": "invalid_type", "content": "x"}},
            ),
        )
        assert bad_done.ok is False
        still_open = conn.execute("SELECT status FROM tasks WHERE id = ?", (t3.record_id,)).fetchone()[0]
        assert still_open == "open"
    finally:
        conn.close()


# --- FTS5 search_index Sync Tests ---


def test_fts5_sync_on_create_update_delete_and_undo() -> None:
    conn = _new_db()
    try:
        t = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="tasks",
                data={"title": "alphakeyword task", "raw_input": "first version"},
            ),
        )
        assert _fts_ids(conn, "google:u1", "alphakeyword") == [t.record_id]
        assert _fts_ids(conn, "google:u2", "alphakeyword") == []

        # Update replaces old keyword with new keyword.
        u = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="update",
                target_table="tasks",
                record_id=t.record_id,
                data={"title": "betakeyword task"},
            ),
        )
        assert _fts_ids(conn, "google:u1", "alphakeyword") == []
        assert _fts_ids(conn, "google:u1", "betakeyword") == [t.record_id]

        # Undo update restores old keyword.
        assert _run(conn, "google:u1", MemoryRequest(action="undo", target_table="tasks", change_id=u.change_id)).ok is True
        assert _fts_ids(conn, "google:u1", "alphakeyword") == [t.record_id]
        assert _fts_ids(conn, "google:u1", "betakeyword") == []

        # Soft-delete removes from search_index; undo delete restores it.
        d = _run(conn, "google:u1", MemoryRequest(action="delete", target_table="tasks", record_id=t.record_id))
        assert _fts_ids(conn, "google:u1", "alphakeyword") == []
        assert _run(conn, "google:u1", MemoryRequest(action="undo", target_table="tasks", change_id=d.change_id)).ok is True
        assert _fts_ids(conn, "google:u1", "alphakeyword") == [t.record_id]
    finally:
        conn.close()


# --- change_log & 1-Step Undo Tests ---


def test_undo_create_delete_latest_double_undo_and_cross_user_isolation() -> None:
    conn = _new_db()
    try:
        # No changes yet -> undo returns ok=False.
        assert _run(conn, "google:u1", MemoryRequest(action="undo", target_table="life_logs")).ok is False

        log = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="life_logs",
                data={"raw_text": "uniquediarynote", "source": "text", "mood": 3},
            ),
        )
        assert log.ok is True and log.change_id is not None

        # User B CANNOT undo User A's change_id.
        cross_undo = _run(
            conn,
            "google:u2",
            MemoryRequest(action="undo", target_table="life_logs", change_id=log.change_id),
        )
        assert cross_undo.ok is False

        # Hard-delete life_log, then undo WITHOUT change_id (reverses most recent change!).
        _run(conn, "google:u1", MemoryRequest(action="delete", target_table="life_logs", record_id=log.record_id))
        assert _run(conn, "google:u1", MemoryRequest(action="read", target_table="life_logs", record_id=log.record_id)).ok is False

        restored = _run(conn, "google:u1", MemoryRequest(action="undo", target_table="life_logs"))
        assert restored.ok is True
        assert _run(conn, "google:u1", MemoryRequest(action="read", target_table="life_logs", record_id=log.record_id)).ok is True
        assert _fts_ids(conn, "google:u1", "uniquediarynote") == [log.record_id]

        # Undo create removes the row and FTS5 entry.
        assert _run(conn, "google:u1", MemoryRequest(action="undo", target_table="life_logs", change_id=log.change_id)).ok is True
        assert _run(conn, "google:u1", MemoryRequest(action="read", target_table="life_logs", record_id=log.record_id)).ok is False
        assert _fts_ids(conn, "google:u1", "uniquediarynote") == []

        # Double-undo of same change_id rejected.
        assert _run(conn, "google:u1", MemoryRequest(action="undo", target_table="life_logs", change_id=log.change_id)).ok is False
    finally:
        conn.close()


# --- Auto-Dormancy (14+ Days) & Fault Injection ---


def test_list_dormant_returns_only_trackers_untouched_14_plus_days() -> None:
    conn = _new_db()
    try:
        old_ts = "2026-12-01T00:00:00+00:00"
        fresh_ts = "2026-12-25T00:00:00+00:00"
        now = datetime(2027, 1, 2, 12, 0, 0, tzinfo=timezone.utc)

        conn.execute(
            """INSERT INTO dynamic_tables (id, user_id, name, schema_json, created_at, updated_at)
               VALUES ('dt-old', 'google:u1', 'old_tracker', '[]', ?, ?)""",
            (old_ts, old_ts),
        )
        conn.execute(
            """INSERT INTO dynamic_tables (id, user_id, name, schema_json, created_at, updated_at)
               VALUES ('dt-fresh', 'google:u1', 'fresh_tracker', '[]', ?, ?)""",
            (fresh_ts, fresh_ts),
        )
        conn.execute(
            """INSERT INTO dynamic_tables (id, user_id, name, schema_json, created_at, updated_at)
               VALUES ('dt-u2-old', 'google:u2', 'u2_old', '[]', ?, ?)""",
            (old_ts, old_ts),
        )
        conn.commit()

        res = _run(
            conn,
            "google:u1",
            MemoryRequest(action="list_dormant", target_table="dynamic_tables"),
            now=now,
        )
        assert res.ok is True
        names = [r["name"] for r in res.records or []]
        assert names == ["old_tracker"]

        # Dormant tables are never deleted automatically.
        assert conn.execute("SELECT COUNT(*) FROM dynamic_tables WHERE user_id = 'google:u1'").fetchone()[0] == 2
    finally:
        conn.close()


def test_db_failure_rolls_back_without_orphan_change_log() -> None:
    conn = _new_db()
    try:
        # Install a trigger that forces change_log inserts to fail mid-transaction.
        conn.execute(
            """CREATE TRIGGER fail_change_log BEFORE INSERT ON change_log
               BEGIN SELECT RAISE(ABORT, 'simulated change_log failure'); END;"""
        )
        res = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="goals",
                data={"pillar": "career", "kind": "habit", "title": "Should Rollback", "status": "active"},
            ),
        )
        assert res.ok is False
        assert conn.execute("SELECT COUNT(*) FROM goals").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM change_log").fetchone()[0] == 0
        assert _fts_ids(conn, "google:u1", "Rollback") == []
    finally:
        conn.close()


# --- Extra Edge Cases ---


def test_invalid_check_constraints_and_missing_record_ids() -> None:
    conn = _new_db()
    try:
        # Invalid mood CHECK on life_logs -> ok=False, zero orphan change_log.
        bad_mood = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="life_logs",
                data={"raw_text": "bad mood", "source": "text", "mood": 9},
            ),
        )
        assert bad_mood.ok is False
        assert conn.execute("SELECT COUNT(*) FROM life_logs").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM change_log").fetchone()[0] == 0

        # Non-existent record_id on update / delete -> ok=False.
        assert (
            _run(
                conn,
                "google:u1",
                MemoryRequest(action="update", target_table="tasks", record_id="missing-id", data={"title": "x"}),
            ).ok
            is False
        )
        assert (
            _run(
                conn,
                "google:u1",
                MemoryRequest(action="delete", target_table="tasks", record_id="missing-id"),
            ).ok
            is False
        )

        # dynamic_rows with unknown table_name -> ok=False.
        bad_tbl = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="dynamic_rows",
                data={"table_name": "no_such_table", "row": {"a": 1}},
            ),
        )
        assert bad_tbl.ok is False
    finally:
        conn.close()


def test_cross_user_nishkarsh_source_log_blocked() -> None:
    conn = _new_db()
    try:
        log_u1 = _run(
            conn,
            "google:u1",
            MemoryRequest(action="create", target_table="life_logs", data={"raw_text": "u1 log", "source": "text"}),
        )
        spoof = _run(
            conn,
            "google:u2",
            MemoryRequest(
                action="create",
                target_table="nishkarsh",
                data={"insight": "steal link", "source_log_id": log_u1.record_id},
            ),
        )
        assert spoof.ok is False
    finally:
        conn.close()


def test_dynamic_row_activity_bumps_parent_updated_at_and_delete_syncs_fts() -> None:
    conn = _new_db()
    try:
        old_ts = "2026-12-01T00:00:00+00:00"
        now = datetime(2027, 1, 2, 12, 0, 0, tzinfo=timezone.utc)
        conn.execute(
            """INSERT INTO dynamic_tables (id, user_id, name, schema_json, created_at, updated_at)
               VALUES ('dt-active', 'google:u1', 'water_log', '[]', ?, ?)""",
            (old_ts, old_ts),
        )
        conn.commit()

        # Adding a row bumps parent updated_at so tracker is NO LONGER dormant.
        row = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="create",
                target_table="dynamic_rows",
                data={"table_name": "water_log", "row": {"note": "hydratingkeyword"}},
            ),
            now=now,
        )
        assert row.ok is True
        assert _fts_ids(conn, "google:u1", "hydratingkeyword") == [row.record_id]

        dormant = _run(
            conn,
            "google:u1",
            MemoryRequest(action="list_dormant", target_table="dynamic_tables"),
            now=now,
        )
        assert dormant.records == []

        # Deleting dynamic_rows removes its FTS5 entry.
        assert _run(conn, "google:u1", MemoryRequest(action="delete", target_table="dynamic_rows", record_id=row.record_id)).ok is True
        assert _fts_ids(conn, "google:u1", "hydratingkeyword") == []

        # Creating and deleting nishkarsh syncs FTS5 entry too.
        nk = _run(
            conn,
            "google:u1",
            MemoryRequest(action="create", target_table="nishkarsh", data={"insight": "wisdomkeyword realization"}),
        )
        assert _fts_ids(conn, "google:u1", "wisdomkeyword") == [nk.record_id]
        assert _run(conn, "google:u1", MemoryRequest(action="delete", target_table="nishkarsh", record_id=nk.record_id)).ok is True
        assert _fts_ids(conn, "google:u1", "wisdomkeyword") == []
    finally:
        conn.close()


def test_undo_task_done_with_inline_proof_reverts_both() -> None:
    conn = _new_db()
    try:
        t = _run(
            conn,
            "google:u1",
            MemoryRequest(action="create", target_table="tasks", data={"title": "Lab 6", "raw_input": "Finish Lab 6"}),
        )
        done = _run(
            conn,
            "google:u1",
            MemoryRequest(
                action="update",
                target_table="tasks",
                record_id=t.record_id,
                data={"status": "done", "proof": {"proof_type": "text", "content": "Screenshot attached"}},
            ),
        )
        assert done.ok is True and done.change_id is not None
        assert conn.execute("SELECT COUNT(*) FROM proofs WHERE task_id = ?", (t.record_id,)).fetchone()[0] == 1

        undone = _run(
            conn,
            "google:u1",
            MemoryRequest(action="undo", target_table="tasks", change_id=done.change_id),
        )
        assert undone.ok is True
        assert conn.execute("SELECT status FROM tasks WHERE id = ?", (t.record_id,)).fetchone()[0] == "open"
        assert conn.execute("SELECT COUNT(*) FROM proofs WHERE task_id = ?", (t.record_id,)).fetchone()[0] == 0
    finally:
        conn.close()
