"""Track A — `memory` tool (Issue #4).

Safe CRUD across core tables (`goals`, `tasks`, `life_logs`, `proofs`, `nishkarsh`),
`dynamic_tables`, and normalized `dynamic_rows` (never raw `CREATE TABLE`).
- Strict `user_id` isolation (always from trusted caller, never `request.data`).
- Optional Proofs (approved by @Prince-Patel84 on Issue #4): completing a task
  succeeds immediately without proof; inline `proof` dict saves atomically.
- Atomic FTS5 `search_index` sync inside the same transaction.
- `change_log` recording + 1-step `undo` (including inline proof rollback).
- 14-day auto-dormancy query (`list_dormant`).
"""

from __future__ import annotations

from datetime import datetime
import json
import sqlite3
from typing import Any

from src.contracts import MemoryRequest, MemoryResponse
from src.db.repository import (
    ALLOWED_MEMORY_TABLES,
    SOFT_DELETE_STATUS,
    TABLE_COLUMNS,
    VALID_TRUST_TAGS,
    delete_row,
    fetch_all_for_user,
    fetch_by_id,
    insert_row,
    list_dormant_tables,
    new_id,
    record_change,
    remove_search_index,
    resolve_dynamic_table_id,
    row_to_dict,
    sync_search_index,
    update_row,
    utc_now_iso,
    verify_owned_fk,
)
from src.db.user_data import validate_user_id


def _err(target_table: str, message: str, trust_tag: str = "your_data") -> MemoryResponse:
    return MemoryResponse(
        ok=False,
        target_table=target_table,
        trust_tag=trust_tag,  # type: ignore[arg-type]
        summary=message,
        error=message,
    )


def _json_str(value: Any, default: str = "[]") -> str:
    if value is None:
        return default
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False)


def _prepare_create_record(
    conn: sqlite3.Connection,
    user_id: str,
    table: str,
    raw_data: dict[str, Any],
    trust_tag: str,
    now_iso: str,
) -> dict[str, Any]:
    # Never trust a user_id from AI payload.
    data = {k: v for k, v in raw_data.items() if k != "user_id"}
    record_id = str(data.get("id") or new_id())

    if table == "goals":
        return {
            "id": record_id,
            "user_id": user_id,
            "pillar": data.get("pillar"),
            "kind": data.get("kind", "mission"),
            "title": data.get("title"),
            "description": data.get("description"),
            "status": data.get("status", "vault"),
            "target_date": data.get("target_date"),
            "created_at": data.get("created_at") or now_iso,
            "updated_at": now_iso,
        }

    if table == "tasks":
        goal_id = data.get("goal_id")
        if goal_id:
            verify_owned_fk(conn, "goals", user_id, str(goal_id), "goal")
        return {
            "id": record_id,
            "user_id": user_id,
            "goal_id": goal_id,
            "title": data.get("title"),
            "raw_input": data.get("raw_input") or data.get("title") or "",
            "status": data.get("status", "open"),
            "is_brick": int(data.get("is_brick", 1)),
            "due_at": data.get("due_at"),
            "deadline_type": data.get("deadline_type", "none"),
            "profile_json": _json_str(data.get("profile_json"), "{}"),
            "calibrated_json": _json_str(data["calibrated_json"], "{}")
            if data.get("calibrated_json") is not None
            else None,
            "user_override_json": _json_str(data["user_override_json"], "{}")
            if data.get("user_override_json") is not None
            else None,
            "est_minutes": int(data.get("est_minutes", 10)),
            "actual_minutes": data.get("actual_minutes"),
            "skip_count": int(data.get("skip_count", 0)),
            "last_skipped_at": data.get("last_skipped_at"),
            "completed_at": data.get("completed_at"),
            "created_at": data.get("created_at") or now_iso,
            "updated_at": now_iso,
        }

    if table == "life_logs":
        return {
            "id": record_id,
            "user_id": user_id,
            "pillar": data.get("pillar"),
            "logged_at": data.get("logged_at") or now_iso,
            "raw_text": data.get("raw_text"),
            "source": data.get("source", "text"),
            "mood": data.get("mood"),
            "energy": data.get("energy"),
            "sleep_hours": data.get("sleep_hours"),
            "tags_json": _json_str(data.get("tags_json"), "[]"),
            "created_at": data.get("created_at") or now_iso,
        }

    if table == "proofs":
        task_id = data.get("task_id")
        if not task_id:
            raise ValueError("proofs requires 'task_id'.")
        verify_owned_fk(conn, "tasks", user_id, str(task_id), "task")
        return {
            "id": record_id,
            "user_id": user_id,
            "task_id": str(task_id),
            "proof_type": data.get("proof_type"),
            "content": data.get("content"),
            "note": data.get("note"),
            "created_at": data.get("created_at") or now_iso,
        }

    if table == "dynamic_tables":
        return {
            "id": record_id,
            "user_id": user_id,
            "pillar": data.get("pillar"),
            "name": data.get("name"),
            "schema_json": _json_str(data.get("schema_json"), "[]"),
            "created_at": data.get("created_at") or now_iso,
            "updated_at": now_iso,
        }

    if table == "dynamic_rows":
        table_id = resolve_dynamic_table_id(
            conn,
            user_id,
            table_id=data.get("table_id"),
            table_name=data.get("table_name"),
        )
        row_payload = data.get("row_json") if "row_json" in data else data.get("row", {})
        return {
            "id": record_id,
            "user_id": user_id,
            "table_id": table_id,
            "row_json": _json_str(row_payload, "{}"),
            "trust_tag": trust_tag,
            "created_at": data.get("created_at") or now_iso,
            "updated_at": now_iso,
        }

    # nishkarsh
    source_log_id = data.get("source_log_id")
    if source_log_id:
        verify_owned_fk(conn, "life_logs", user_id, str(source_log_id), "life_log")
    return {
        "id": record_id,
        "user_id": user_id,
        "pillar": data.get("pillar"),
        "person": data.get("person"),
        "insight": data.get("insight"),
        "context_note": data.get("context_note"),
        "source_log_id": source_log_id,
        "shivir_url": data.get("shivir_url"),
        "created_at": data.get("created_at") or now_iso,
    }


def _handle_undo(
    conn: sqlite3.Connection,
    user_id: str,
    target_table: str,
    change_id: str | None,
) -> MemoryResponse:
    if change_id:
        cur = conn.execute(
            "SELECT * FROM change_log WHERE id = ? AND user_id = ?",
            (change_id, user_id),
        )
    else:
        cur = conn.execute(
            "SELECT * FROM change_log WHERE user_id = ? AND undone = 0 ORDER BY rowid DESC LIMIT 1",
            (user_id,),
        )
    row = cur.fetchone()
    if row is None:
        return _err(target_table, "No matching change found to undo.")
    chg = row_to_dict(cur, row)
    if chg["undone"]:
        return _err(chg["target_table"], "Change has already been undone.")

    tbl = chg["target_table"]
    target_id = chg["target_id"]
    before = json.loads(chg["before_json"]) if chg["before_json"] else None
    after = json.loads(chg["after_json"]) if chg["after_json"] else None

    try:
        # Remove any inline proof created atomically with a task completion.
        if isinstance(after, dict) and after.get("_linked_proof_id"):
            delete_row(conn, "proofs", user_id, str(after["_linked_proof_id"]))

        if chg["action"] == "create":
            delete_row(conn, tbl, user_id, target_id)
            remove_search_index(conn, user_id, tbl, target_id)
        elif chg["action"] == "update" and before is not None:
            update_row(conn, tbl, user_id, target_id, before)
            restored = fetch_by_id(conn, tbl, user_id, target_id)
            if restored is not None:
                sync_search_index(conn, user_id, tbl, restored)
        elif chg["action"] == "delete" and before is not None:
            if tbl in SOFT_DELETE_STATUS:
                update_row(conn, tbl, user_id, target_id, before)
            else:
                insert_row(conn, tbl, before)
            restored = fetch_by_id(conn, tbl, user_id, target_id)
            if restored is not None:
                sync_search_index(conn, user_id, tbl, restored)

        conn.execute(
            "UPDATE change_log SET undone = 1 WHERE id = ? AND user_id = ?",
            (chg["id"], user_id),
        )
        conn.commit()
    except (sqlite3.Error, ValueError) as exc:
        conn.rollback()
        return _err(tbl, f"Undo failed: {exc}")

    return MemoryResponse(
        ok=True,
        target_table=tbl,
        record_id=target_id,
        change_id=chg["id"],
        summary=f"Undid {chg['action']} on {tbl}",
    )


def execute_memory(
    conn: sqlite3.Connection,
    user_id: str,
    request: MemoryRequest,
    *,
    now: datetime | None = None,
) -> MemoryResponse:
    """Execute a validated `MemoryRequest` strictly scoped to trusted `user_id`."""
    try:
        uid = validate_user_id(user_id)
    except ValueError as exc:
        return _err(request.target_table, str(exc))

    table = request.target_table
    action = request.action
    trust_tag = request.trust_tag

    if trust_tag not in VALID_TRUST_TAGS:
        return _err(table, f"Invalid trust_tag '{trust_tag}'.")

    if action == "undo":
        return _handle_undo(conn, uid, table, request.change_id)

    if action == "list_dormant":
        dormant = list_dormant_tables(conn, uid, now=now)
        return MemoryResponse(
            ok=True,
            target_table="dynamic_tables",
            records=dormant,
            summary=f"Found {len(dormant)} dormant tracker(s)",
        )

    if table not in ALLOWED_MEMORY_TABLES:
        return _err(table, f"Table '{table}' is not allowed in memory tool.")

    now_iso = utc_now_iso(now)

    if action == "read":
        if request.record_id:
            record = fetch_by_id(conn, table, uid, request.record_id)
            if record is None:
                return _err(table, f"Record not found in {table}.")
            return MemoryResponse(
                ok=True,
                target_table=table,
                record_id=request.record_id,
                record=record,
                summary=f"Read 1 record from {table}",
            )
        records = fetch_all_for_user(conn, table, uid)
        return MemoryResponse(
            ok=True,
            target_table=table,
            records=records,
            summary=f"Read {len(records)} record(s) from {table}",
        )

    if action == "create":
        try:
            record = _prepare_create_record(conn, uid, table, request.data, trust_tag, now_iso)
            insert_row(conn, table, record)
            if table == "dynamic_rows":
                update_row(conn, "dynamic_tables", uid, str(record["table_id"]), {"updated_at": now_iso})
            sync_search_index(conn, uid, table, record)
            change_id = record_change(
                conn,
                user_id=uid,
                action="create",
                target_table=table,
                target_id=str(record["id"]),
                before=None,
                after=record,
                now_iso=now_iso,
            )
            conn.commit()
        except (sqlite3.Error, ValueError) as exc:
            conn.rollback()
            return _err(table, f"Create failed on {table}: {exc}", trust_tag=trust_tag)

        return MemoryResponse(
            ok=True,
            target_table=table,
            record_id=str(record["id"]),
            record=record,
            change_id=change_id,
            trust_tag=trust_tag,
            summary=f"Added to {table}",
        )

    if not request.record_id:
        return _err(table, f"record_id is required for action '{action}'.")

    before = fetch_by_id(conn, table, uid, request.record_id)
    if before is None:
        return _err(table, f"Record not found in {table}.")

    if action == "update":
        try:
            raw_updates = {k: v for k, v in request.data.items() if k not in {"id", "user_id"}}
            inline_proof = raw_updates.pop("proof", None)

            if table == "dynamic_rows":
                if "row" in raw_updates and "row_json" not in raw_updates:
                    raw_updates["row_json"] = _json_str(raw_updates.pop("row"), "{}")
                elif "row_json" in raw_updates:
                    raw_updates["row_json"] = _json_str(raw_updates["row_json"], "{}")
                raw_updates["trust_tag"] = trust_tag

            if table == "tasks" and raw_updates.get("status") == "done" and "completed_at" not in raw_updates:
                raw_updates["completed_at"] = now_iso

            if "updated_at" in TABLE_COLUMNS[table]:
                raw_updates["updated_at"] = now_iso

            update_row(conn, table, uid, request.record_id, raw_updates)

            if table == "dynamic_rows":
                update_row(conn, "dynamic_tables", uid, str(before["table_id"]), {"updated_at": now_iso})

            linked_proof_id: str | None = None
            if table == "tasks" and inline_proof is not None:
                if not isinstance(inline_proof, dict):
                    raise ValueError("Inline proof must be a dict.")
                proof_rec = _prepare_create_record(
                    conn,
                    uid,
                    "proofs",
                    {**inline_proof, "task_id": request.record_id},
                    trust_tag,
                    now_iso,
                )
                insert_row(conn, "proofs", proof_rec)
                linked_proof_id = str(proof_rec["id"])

            after = fetch_by_id(conn, table, uid, request.record_id)
            assert after is not None
            sync_search_index(conn, uid, table, after)

            after_for_log = dict(after)
            if linked_proof_id is not None:
                after_for_log["_linked_proof_id"] = linked_proof_id

            change_id = record_change(
                conn,
                user_id=uid,
                action="update",
                target_table=table,
                target_id=request.record_id,
                before=before,
                after=after_for_log,
                now_iso=now_iso,
            )
            conn.commit()
        except (sqlite3.Error, ValueError) as exc:
            conn.rollback()
            return _err(table, f"Update failed on {table}: {exc}", trust_tag=trust_tag)

        return MemoryResponse(
            ok=True,
            target_table=table,
            record_id=request.record_id,
            record=after,
            change_id=change_id,
            trust_tag=trust_tag,
            summary=f"Updated {table}",
        )

    # action == "delete"
    try:
        if table in SOFT_DELETE_STATUS:
            soft_status = SOFT_DELETE_STATUS[table]
            updates = {"status": soft_status, "updated_at": now_iso}
            update_row(conn, table, uid, request.record_id, updates)
            after = fetch_by_id(conn, table, uid, request.record_id)
            if table == "tasks":
                remove_search_index(conn, uid, table, request.record_id)
        else:
            delete_row(conn, table, uid, request.record_id)
            remove_search_index(conn, uid, table, request.record_id)
            after = None

        change_id = record_change(
            conn,
            user_id=uid,
            action="delete",
            target_table=table,
            target_id=request.record_id,
            before=before,
            after=after,
            now_iso=now_iso,
        )
        conn.commit()
    except (sqlite3.Error, ValueError) as exc:
        conn.rollback()
        return _err(table, f"Delete failed on {table}: {exc}", trust_tag=trust_tag)

    return MemoryResponse(
        ok=True,
        target_table=table,
        record_id=request.record_id,
        record=after,
        change_id=change_id,
        summary=f"Removed from {table}",
    )
