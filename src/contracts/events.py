"""Local API and WebSocket event shapes, including collapsible Activity Trace receipts."""

from __future__ import annotations

from typing import Annotated, Literal, Union

from pydantic import BaseModel, Field

from .tools import AskUiInputRequest, ToolName, TrustTag


class ApiError(BaseModel):
    code: str
    message: str
    recoverable: bool = True


class ToolActivityItem(BaseModel):
    """Single compact row inside the collapsible Antigravity-style activity trace."""

    id: str
    tool_name: ToolName
    verb: str = Field(
        ..., description="Short label: Logged, Imported, Added, Math, Alert set, Searched, Asked UI."
    )
    target: str = Field(..., description="Table or resource name, e.g. 'food_log', 'life_logs'.")
    summary: str
    delta: str | None = Field(default=None, description="Optional compact badge, e.g. '+550 kcal'.")
    trust_tag: TrustTag = "your_data"
    source_url: str | None = Field(
        default=None, description="Optional clickable receipt URL (e.g. YouTube Shivir timestamp link)."
    )
    timestamp: str | None = Field(
        default=None, description="Optional source timestamp range, e.g. 'D3 · 01:04:45–01:06:10'."
    )
    duration_ms: int = 0
    status: Literal["ok", "error", "abstained"] = "ok"
    undo_id: str | None = Field(default=None, description="change_log ID for 1-tap Undo.")


class ToolActivityGroup(BaseModel):
    """Collapsed header + expanded items for one user turn."""

    turn_id: str
    summary_label: str = Field(..., description="e.g. 'Updated 3 things · 2s'")
    total_duration_ms: int = 0
    items: list[ToolActivityItem] = Field(default_factory=list)


class VoiceStateEvent(BaseModel):
    type: Literal["voice_state"] = "voice_state"
    state: Literal["idle", "listening", "thinking", "speaking", "paused"]


class AssistantReplyEvent(BaseModel):
    type: Literal["assistant_reply"] = "assistant_reply"
    turn_id: str
    text: str
    spoken: bool = True


class ToolActivityEvent(BaseModel):
    type: Literal["tool_activity"] = "tool_activity"
    group: ToolActivityGroup


class AskUiInputEvent(BaseModel):
    type: Literal["ask_ui_input"] = "ask_ui_input"
    request: AskUiInputRequest


class AlertFiredEvent(BaseModel):
    type: Literal["alert_fired"] = "alert_fired"
    alert_id: str
    label: str
    severity: Literal["urgent", "warning", "gentle_nudge"] = "gentle_nudge"
    receipt_summary: str


class ErrorEvent(BaseModel):
    type: Literal["error"] = "error"
    error: ApiError


WsEvent = Annotated[
    Union[
        VoiceStateEvent,
        AssistantReplyEvent,
        ToolActivityEvent,
        AskUiInputEvent,
        AlertFiredEvent,
        ErrorEvent,
    ],
    Field(discriminator="type"),
]
