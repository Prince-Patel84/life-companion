"""Hard privacy scrubber for structured JSONL logs.

Redacts sensitive key names (case-insensitive, recursive) and inline secret
patterns (API keys, bearer tokens, GitHub tokens, 64-hex DB keys) BEFORE any
log entry touches disk.
"""

from __future__ import annotations

import re
from typing import Any

REDACTED = "[REDACTED]"

SENSITIVE_KEYS: frozenset[str] = frozenset(
    {
        "api_key",
        "apikey",
        "token",
        "access_token",
        "refresh_token",
        "id_token",
        "db_key",
        "key_hex",
        "secret",
        "password",
        "passphrase",
        "authorization",
        "cookie",
        "transcript",
        "raw_text",
        "raw_input",
        "file_content",
        "content",
        "rows",
        "row_json",
        "prompt",
        "voice",
        "audio",
        "email",
    }
)

_SENSITIVE_KEY_TOKENS: frozenset[str] = frozenset(
    {
        "token",
        "secret",
        "password",
        "passphrase",
        "authorization",
        "cookie",
        "transcript",
        "email",
        "apikey",
    }
)

_SENSITIVE_KEY_SUBSTRINGS: tuple[str, ...] = (
    "api_key",
    "api-key",
    "db_key",
    "key_hex",
    "raw_text",
    "raw_input",
    "file_content",
    "row_json",
)

_SECRET_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"AIza[0-9A-Za-z\-_]{10,}"),
    re.compile(r"sk-[0-9A-Za-z\-_]{10,}"),
    re.compile(r"gh[opsu]_[0-9A-Za-z]{10,}"),
    re.compile(r"Bearer\s+[0-9A-Za-z\-_\.=]+", re.IGNORECASE),
    re.compile(r"\beyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\b"),
    re.compile(r"\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b"),
    re.compile(r"\b[0-9a-fA-F]{64}\b"),
)


def _is_sensitive_key(key_str: str) -> bool:
    lowered = key_str.lower()
    if lowered in SENSITIVE_KEYS:
        return True
    if any(sub in lowered for sub in _SENSITIVE_KEY_SUBSTRINGS):
        return True
    parts = re.split(r"[_\-\s]+", lowered)
    return any(part in _SENSITIVE_KEY_TOKENS for part in parts)


def _scrub_string(text: str) -> str:
    cleaned = text
    for pattern in _SECRET_PATTERNS:
        cleaned = pattern.sub(REDACTED, cleaned)
    return cleaned


def scrub_value(value: Any) -> Any:
    """Recursively scrub secrets and personal content without mutating input."""
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, str):
        return _scrub_string(value)
    if isinstance(value, dict):
        result: dict[str, Any] = {}
        for k, v in value.items():
            key_str = str(k)
            if _is_sensitive_key(key_str):
                result[key_str] = REDACTED
            else:
                result[key_str] = scrub_value(v)
        return result
    if isinstance(value, tuple):
        return tuple(scrub_value(item) for item in value)
    if isinstance(value, list):
        return [scrub_value(item) for item in value]
    return _scrub_string(str(value))
