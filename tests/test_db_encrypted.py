"""Unit tests for Issue #2: SQLCipher DB, OS keyring, backups, export, and 2-step wipe."""

from __future__ import annotations

import csv
from datetime import date, timedelta
import json
from pathlib import Path
import sqlite3

import pytest
from sqlcipher3 import dbapi2 as sqlcipher

from src.db import (
    EXPORT_WARNING,
    MissingKeyError,
    WrongKeyError,
    create_daily_backup,
    export_plain_text_json,
    export_table_csv,
    generate_db_key_hex,
    get_connection_pragmas,
    get_or_create_db_key,
    open_encrypted_db,
    wipe_local_data,
)


def _insert_goal(
    conn: sqlcipher.Connection,
    goal_id: str,
    pillar: str,
    kind: str,
    title: str,
    status: str = "active",
) -> None:
    conn.execute(
        """INSERT INTO goals (id, pillar, kind, title, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, '2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z')""",
        (goal_id, pillar, kind, title, status),
    )
    conn.commit()


def test_open_encrypted_db_pragmas_and_migrations(tmp_path: Path) -> None:
    db_path = tmp_path / "life.db"
    key = generate_db_key_hex()

    conn = open_encrypted_db(db_path=db_path, key_hex=key)
    try:
        pragmas = get_connection_pragmas(conn)
        assert pragmas["journal_mode"].lower() == "wal"
        assert pragmas["foreign_keys"] == 1
        assert pragmas["cipher_version"] is not None
        assert pragmas["cipher_page_size"] == 4096
        assert pragmas["kdf_iter"] == 256000

        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type IN ('table', 'view')"
        ).fetchall()
        names = {row[0] for row in rows}
        expected = {
            "goals",
            "tasks",
            "life_logs",
            "proofs",
            "dynamic_tables",
            "alerts",
            "settings",
            "change_log",
            "search_index",
        }
        assert expected.issubset(names)
    finally:
        conn.close()


def test_db_cannot_be_read_without_key_or_with_wrong_key(tmp_path: Path) -> None:
    db_path = tmp_path / "life.db"
    good_key = generate_db_key_hex()
    wrong_key = generate_db_key_hex()

    conn = open_encrypted_db(db_path=db_path, key_hex=good_key)
    _insert_goal(conn, "g1", "career", "mission", "Get Cyber Internship")
    conn.close()

    # Plain sqlite3 must NOT be able to read encrypted file.
    plain_conn = sqlite3.connect(str(db_path))
    try:
        with pytest.raises(sqlite3.DatabaseError):
            plain_conn.execute("SELECT * FROM goals").fetchall()
    finally:
        plain_conn.close()

    # Wrong SQLCipher key must fail closed with WrongKeyError.
    with pytest.raises(WrongKeyError):
        open_encrypted_db(db_path=db_path, key_hex=wrong_key)

    # Empty key must fail closed with MissingKeyError.
    with pytest.raises(MissingKeyError):
        open_encrypted_db(db_path=db_path, key_hex="")


def test_keyring_fail_closed_for_existing_db(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store: dict[tuple[str, str], str] = {}

    def fake_get(service: str, account: str) -> str | None:
        return store.get((service, account))

    def fake_set(service: str, account: str, password: str) -> None:
        store[(service, account)] = password

    monkeypatch.setattr("src.db.keyring_store.keyring.get_password", fake_get)
    monkeypatch.setattr("src.db.keyring_store.keyring.set_password", fake_set)

    db_path = tmp_path / "life.db"
    # First run generates and stores key.
    conn = open_encrypted_db(db_path=db_path)
    conn.close()
    assert len(store) == 1

    # Simulate missing keyring entry for an existing encrypted DB.
    store.clear()
    with pytest.raises(MissingKeyError):
        get_or_create_db_key(db_path)


def test_one_active_mission_per_pillar_on_encrypted_db(tmp_path: Path) -> None:
    db_path = tmp_path / "life.db"
    key = generate_db_key_hex()

    conn = open_encrypted_db(db_path=db_path, key_hex=key)
    try:
        _insert_goal(conn, "g1", "career", "mission", "Get Cyber Internship")
        with pytest.raises(sqlcipher.IntegrityError):
            _insert_goal(conn, "g2", "career", "mission", "Learn Rust")
        # Habit in same pillar is allowed.
        _insert_goal(conn, "g3", "career", "habit", "Daily CTF lab")
    finally:
        conn.close()


def test_daily_encrypted_backup_retention_and_mirror(tmp_path: Path) -> None:
    db_path = tmp_path / "life.db"
    backup_dir = tmp_path / "backups"
    mirror_dir = tmp_path / "gdrive_mirror"
    key = generate_db_key_hex()

    conn = open_encrypted_db(db_path=db_path, key_hex=key)
    try:
        _insert_goal(conn, "g1", "health", "habit", "Walk 20 min")
        start = date(2027, 1, 1)
        last_result = None
        for offset in range(9):
            last_result = create_daily_backup(
                conn,
                key,
                backup_dir=backup_dir,
                mirror_dir=mirror_dir if offset == 8 else None,
                today=start + timedelta(days=offset),
                retention=7,
            )

        assert last_result is not None
        kept = sorted(p.name for p in backup_dir.glob("life-*.db"))
        assert len(kept) == 7
        assert kept[0] == "life-2027-01-03.db"
        assert kept[-1] == "life-2027-01-09.db"

        # Mirrored copy triggers Recovery Key prompt and stays encrypted.
        assert last_result.mirrored_path is not None
        assert last_result.mirrored_path.exists()
        assert last_result.recovery_key_prompt_required is True
        assert last_result.recovery_key_message is not None

        plain = sqlite3.connect(str(last_result.mirrored_path))
        try:
            with pytest.raises(sqlite3.DatabaseError):
                plain.execute("SELECT * FROM goals").fetchall()
        finally:
            plain.close()

        # Backup can be decrypted with the right key and contains the data.
        restored = open_encrypted_db(
            db_path=last_result.backup_path,
            key_hex=key,
            auto_migrate=False,
        )
        try:
            titles = [r[0] for r in restored.execute("SELECT title FROM goals").fetchall()]
            assert titles == ["Walk 20 min"]
        finally:
            restored.close()
    finally:
        conn.close()


def test_plain_text_json_and_csv_export(tmp_path: Path) -> None:
    db_path = tmp_path / "life.db"
    key = generate_db_key_hex()

    conn = open_encrypted_db(db_path=db_path, key_hex=key)
    try:
        _insert_goal(conn, "g1", "communication", "habit", "Speak 2 min English")

        json_res = export_plain_text_json(conn, export_dir=tmp_path / "exports")
        assert json_res.warning == EXPORT_WARNING
        assert json_res.row_counts["goals"] == 1
        data = json.loads(json_res.output_path.read_text(encoding="utf-8"))
        assert data["_warning"] == EXPORT_WARNING
        assert data["tables"]["goals"][0]["title"] == "Speak 2 min English"

        csv_path = tmp_path / "exports" / "goals.csv"
        csv_res = export_table_csv(conn, "goals", csv_path)
        assert csv_res.row_counts["goals"] == 1
        with csv_path.open("r", encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))
        assert len(rows) == 1
        assert rows[0]["title"] == "Speak 2 min English"

        with pytest.raises(ValueError):
            export_table_csv(conn, "nonexistent_table", tmp_path / "bad.csv")
    finally:
        conn.close()


def test_two_step_full_local_wipe(tmp_path: Path) -> None:
    db_path = tmp_path / "life.db"
    backup_dir = tmp_path / "backups"
    mirror_dir = tmp_path / "gdrive_mirror"
    key = generate_db_key_hex()

    conn = open_encrypted_db(db_path=db_path, key_hex=key)
    _insert_goal(conn, "g1", "career", "mission", "Ship MVP")
    create_daily_backup(conn, key, backup_dir=backup_dir, mirror_dir=mirror_dir)

    # Must reject missing step 1 or step 2.
    with pytest.raises(ValueError):
        wipe_local_data(db_path=db_path, backup_dir=backup_dir, confirm_step1=True)
    with pytest.raises(ValueError):
        wipe_local_data(db_path=db_path, backup_dir=backup_dir, confirm_step2=True)

    deleted_called = {"ok": False}

    def fake_delete_key() -> bool:
        deleted_called["ok"] = True
        return True

    res = wipe_local_data(
        db_path=db_path,
        backup_dir=backup_dir,
        conn=conn,
        confirm_step1=True,
        confirm_step2=True,
        delete_key_fn=fake_delete_key,
        mirror_dir=mirror_dir,
    )

    assert deleted_called["ok"] is True
    assert res.key_deleted is True
    assert not db_path.exists()
    assert not Path(f"{db_path}-wal").exists()
    assert not Path(f"{db_path}-shm").exists()
    assert list(backup_dir.iterdir()) == []
    # External mirror folder is NOT silently deleted, only reminded.
    assert any(mirror_dir.iterdir())
    assert res.mirror_reminder is not None
