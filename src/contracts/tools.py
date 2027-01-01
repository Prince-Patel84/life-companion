"""Pydantic v2 contracts for all 9 tools in the Life Companion AI toolbelt.

Shared between Track A (@Vishwa7399) and Track B (@Prince-Patel84).
Change only via shared-contract PR reviewed by both tracks.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

# Internal provenance metadata only (for DB, logs, and collapsible Activity Trace).
# NEVER render these tags or bullet lists inside the AI's natural spoken/chat reply.
TrustTag = Literal["your_data", "jivan_vidya", "test_guess"]
ProofType = Literal["text", "link", "image", "voice"]
ToolName = Literal[
    "memory",
    "smart_search",
    "run_math",
    "manage_alert",
    "manage_settings",
    "search_evidence",
    "ingest_file",
    "ask_ui_input",
    "manage_calendar",
]


# 1. memory (Track A)
class MemoryRequest(BaseModel):
    action: Literal["create", "read", "update", "delete", "undo", "list_dormant"]
    target_table: str = Field(
        ...,
        description="Core table ('goals', 'tasks', 'life_logs', 'proofs') or 'dynamic_tables'.",
    )
    record_id: str | None = None
    data: dict[str, Any] = Field(default_factory=dict)
    trust_tag: TrustTag = "your_data"
    change_id: str | None = Field(
        default=None, description="Specific change_log ID when action='undo'."
    )


class MemoryResponse(BaseModel):
    ok: bool
    target_table: str
    record_id: str | None = None
    record: dict[str, Any] | None = None
    records: list[dict[str, Any]] | None = None
    change_id: str | None = None
    trust_tag: TrustTag = "your_data"
    summary: str
    error: str | None = None


# 2. smart_search (Track A)
class SmartSearchRequest(BaseModel):
    query: str
    table: str | None = None
    pillar: str | None = None
    date_from: str | None = None
    date_to: str | None = None
    limit: int = Field(default=10, ge=1, le=50)


class SearchHit(BaseModel):
    source_table: str
    source_id: str
    pillar: str | None = None
    logged_at: str | None = None
    title: str
    snippet: str
    score: float = 0.0


class SmartSearchResponse(BaseModel):
    ok: bool
    query: str
    hits: list[SearchHit] = Field(default_factory=list)
    total: int = 0
    error: str | None = None


# 3. run_math (Track A)
class RunMathRequest(BaseModel):
    operation: Literal[
        "sum",
        "avg",
        "count",
        "min",
        "max",
        "baseline_7d",
        "baseline_30d",
        "check_anomalies",
    ]
    source_table: str = Field(
        ..., description="Table name, e.g. 'life_logs', 'tasks', or a dynamic_table name."
    )
    field: str | None = None
    date_from: str | None = None
    date_to: str | None = None
    filters: dict[str, Any] = Field(default_factory=dict)


class RunMathResponse(BaseModel):
    ok: bool
    operation: str
    value: float | int | dict[str, Any] | list[dict[str, Any]] | None = None
    sample_count: int = 0
    abstained: bool = False
    reason: str | None = None
    trust_tag: TrustTag = "your_data"
    error: str | None = None


# 4. manage_alert (Track A)
class ManageAlertRequest(BaseModel):
    action: Literal["create", "list", "snooze", "pause", "cancel"]
    alert_id: str | None = None
    kind: Literal["time", "condition"] | None = None
    label: str | None = None
    schedule_or_rule: dict[str, Any] = Field(default_factory=dict)
    snooze_hours: int = Field(default=24, ge=1, le=168)


class ManageAlertResponse(BaseModel):
    ok: bool
    alert_id: str | None = None
    alerts: list[dict[str, Any]] = Field(default_factory=list)
    summary: str
    error: str | None = None


# 5. manage_settings (Track B)
class ManageSettingsRequest(BaseModel):
    action: Literal["get", "set", "list", "trigger_backup", "trigger_export", "clear_logs"]
    key: str | None = None
    value: Any = None


class ManageSettingsResponse(BaseModel):
    ok: bool
    key: str | None = None
    value: Any = None
    settings: dict[str, Any] = Field(default_factory=dict)
    summary: str
    error: str | None = None


# 6. search_evidence (Track A) — Jivan Vidya curated Shivir KB (science research KB deferred post-MVP)
class EvidenceCard(BaseModel):
    id: str
    pillar_topic: str
    video_label: str = Field(..., description="e.g. 'D3'")
    timestamp: str = Field(..., description="Start-end range, e.g. '01:04:45–01:06:10'")
    source_url: str = Field(..., description="Direct YouTube URL with ?t= timestamp")
    teaching: str = Field(
        ..., description="Cleaned, complete topic-boundary explanation in natural Gujarati."
    )
    reflection_question: str = Field(
        ..., description="Gentle question inviting self-verification (svayam mein janch)."
    )
    keywords: list[str] = Field(
        default_factory=list, description="Gujarati + English/Gujlish search terms."
    )
    when_to_use: str = ""
    when_not_to_use: str = ""


class SearchEvidenceRequest(BaseModel):
    query: str
    pillar_topic: str | None = None
    limit: int = Field(default=3, ge=1, le=10)


class SearchEvidenceResponse(BaseModel):
    ok: bool
    cards: list[EvidenceCard] = Field(default_factory=list)
    abstained: bool = False
    reason: str | None = None
    trust_tag: TrustTag = "jivan_vidya"


# 7. ingest_file (Track B)
class IngestFileRequest(BaseModel):
    file_path: str
    mime_type: str | None = None
    intent_hint: str | None = None
    target_table: str | None = None


class IngestFileResponse(BaseModel):
    ok: bool
    file_kind: Literal["pdf", "docx", "spreadsheet", "text", "image", "unknown"] = "unknown"
    summary: str
    extracted_rows_count: int = 0
    stored_table: str | None = None
    indexed_id: str | None = None
    trust_tag: TrustTag = "your_data"
    error: str | None = None


# 8. ask_ui_input (Track B)
class AskUiInputRequest(BaseModel):
    request_id: str
    input_type: Literal["text", "email", "url", "number", "choice", "file", "secret"]
    prompt: str
    placeholder: str | None = None
    choices: list[str] = Field(default_factory=list)
    is_secret: bool = False
    allow_skip: bool = True


class AskUiInputResponse(BaseModel):
    request_id: str
    submitted: bool
    skipped: bool = False
    # Secret values route straight to encrypted secret storage (e.g. Workers Secrets / encrypted per-user store) and MUST remain None here.
    value: str | float | int | None = None
    stored_in_keyring: bool = False
    file_path: str | None = None


# 9. manage_calendar (Track B — Google Calendar CRUD via calendar.events scope)
class ManageCalendarRequest(BaseModel):
    action: Literal["list", "create", "update", "delete"]
    calendar_id: str = "primary"
    event_id: str | None = None
    title: str | None = None
    description: str | None = None
    start_iso: str | None = None
    end_iso: str | None = None
    time_min: str | None = None
    time_max: str | None = None
    max_results: int = Field(default=20, ge=1, le=100)


class ManageCalendarResponse(BaseModel):
    ok: bool
    event_id: str | None = None
    event: dict[str, Any] | None = None
    events: list[dict[str, Any]] = Field(default_factory=list)
    summary: str
    error: str | None = None
