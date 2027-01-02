"""Verification tests for Issue #1 shared DB schema and Pydantic contracts."""

from pathlib import Path
import sqlite3

import pytest
from pydantic import TypeAdapter

from src.contracts import (
    AskUiInputRequest,
    ManageCalendarRequest,
    MemoryRequest,
    RunMathRequest,
    ToolActivityEvent,
    ToolActivityGroup,
    ToolActivityItem,
    WsEvent,
)

SCHEMA_PATH = Path(__file__).resolve().parent.parent / "src" / "db" / "schema.sql"


def test_schema_executes_and_has_all_tables() -> None:
    sql = SCHEMA_PATH.read_text(encoding="utf-8")
    conn = sqlite3.connect(":memory:")
    try:
        conn.executescript(sql)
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
            "dynamic_rows",
            "alerts",
            "settings",
            "change_log",
            "search_index",
            "embeddings",
            "nishkarsh",
        }
        assert expected.issubset(names)
    finally:
        conn.close()


def test_one_active_mission_per_pillar_invariant() -> None:
    sql = SCHEMA_PATH.read_text(encoding="utf-8")
    conn = sqlite3.connect(":memory:")
    try:
        conn.executescript(sql)
        conn.execute(
            """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
               VALUES ('g1', 'google:u1', 'career', 'mission', 'Get Cyber Internship', 'active', '2027-01-01', '2027-01-01')"""
        )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
                   VALUES ('g2', 'google:u1', 'career', 'mission', 'Learn Rust', 'active', '2027-01-01', '2027-01-01')"""
            )
        # Active habit in the same pillar is allowed.
        conn.execute(
            """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
               VALUES ('g3', 'google:u1', 'career', 'habit', 'Daily CTF practice', 'active', '2027-01-01', '2027-01-01')"""
        )
        # Different user can have their own active mission in the same pillar.
        conn.execute(
            """INSERT INTO goals (id, user_id, pillar, kind, title, status, created_at, updated_at)
               VALUES ('g4', 'google:u2', 'career', 'mission', 'Ship v1', 'active', '2027-01-01', '2027-01-01')"""
        )
    finally:
        conn.close()


def test_fts5_search_index_round_trip() -> None:
    sql = SCHEMA_PATH.read_text(encoding="utf-8")
    conn = sqlite3.connect(":memory:")
    try:
        conn.executescript(sql)
        conn.execute(
            """INSERT INTO search_index (user_id, source_table, source_id, pillar, logged_at, title, content, tags)
               VALUES ('google:u1', 'dynamic_rows', 'r1', 'health', '2027-01-01', 'Breakfast', '2 parathas and chai', 'food')"""
        )
        hit = conn.execute(
            "SELECT source_id, title FROM search_index WHERE user_id = 'google:u1' AND search_index MATCH 'parathas'"
        ).fetchone()
        assert hit == ("r1", "Breakfast")
    finally:
        conn.close()


def test_contracts_round_trip() -> None:
    mem = MemoryRequest(
        action="create",
        target_table="food_log",
        data={"item": "2 parathas + chai", "est_kcal": 550},
        trust_tag="test_guess",
    )
    assert MemoryRequest.model_validate_json(mem.model_dump_json()) == mem

    math_req = RunMathRequest(operation="sum", source_table="food_log", field="est_kcal")
    assert math_req.operation == "sum"

    ask = AskUiInputRequest(
        request_id="req-1",
        input_type="secret",
        prompt="Paste your Gemini API key",
        is_secret=True,
    )
    assert ask.is_secret is True

    evt = ToolActivityEvent(
        group=ToolActivityGroup(
            turn_id="t1",
            summary_label="Updated 1 thing · 0.2s",
            total_duration_ms=200,
            items=[
                ToolActivityItem(
                    id="i1",
                    tool_name="memory",
                    verb="Added",
                    target="food_log",
                    summary="2 parathas + chai",
                    delta="+550 kcal",
                    trust_tag="test_guess",
                    duration_ms=200,
                    undo_id="c1",
                )
            ],
        )
    )
    adapter = TypeAdapter(WsEvent)
    parsed = adapter.validate_json(evt.model_dump_json())
    assert parsed.type == "tool_activity"
    assert parsed.group.items[0].undo_id == "c1"

    cal_req = ManageCalendarRequest(action="list", calendar_id="primary", max_results=10)
    assert ManageCalendarRequest.model_validate_json(cal_req.model_dump_json()) == cal_req
