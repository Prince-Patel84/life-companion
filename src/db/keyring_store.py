"""OS app-data directory resolution and OS keyring key storage for life.db.

Security invariants:
- Generates a cryptographically random 256-bit (32-byte) raw key on first run.
- Stores the key strictly in the OS native keyring (never .env, repo, or plain text).
- Never prints, logs, or includes the raw key in error messages.
- Fails closed when an existing encrypted DB is opened without a key.
"""

from __future__ import annotations

import os
from pathlib import Path
import secrets
import sys

import keyring
from keyring.errors import KeyringError, PasswordDeleteError

APP_NAME = "life-companion"
KEYRING_SERVICE = "life-companion"
KEYRING_ACCOUNT = "life-db-master-key"
KEY_HEX_LENGTH = 64  # 32 bytes = 256 bits

RECOVERY_KEY_PROMPT = (
    "Before relying on an off-device backup folder (like Google Drive or USB), "
    "save your Recovery Key / Passphrase in a password manager or on paper. "
    "Without it, encrypted backups cannot be restored on a new device."
)


class DatabaseError(RuntimeError):
    """Base error for encrypted database operations."""


class MissingKeyError(DatabaseError):
    """Raised when the encryption key is missing or unavailable (fail closed)."""


class WrongKeyError(DatabaseError):
    """Raised when the provided key cannot decrypt life.db (fail closed)."""


def get_app_data_dir(app_name: str = APP_NAME) -> Path:
    """Return the OS-appropriate local user app-data directory (never inside the repo)."""
    if sys.platform == "win32":
        base = os.environ.get("APPDATA")
        root = Path(base) if base else Path.home() / "AppData" / "Roaming"
    elif sys.platform == "darwin":
        root = Path.home() / "Library" / "Application Support"
    else:
        xdg = os.environ.get("XDG_DATA_HOME")
        root = Path(xdg) if xdg else Path.home() / ".local" / "share"
    return root / app_name


def validate_key_hex(key_hex: str) -> str:
    """Validate that key_hex is strictly a 256-bit (64-char) hexadecimal string."""
    if not isinstance(key_hex, str) or len(key_hex) != KEY_HEX_LENGTH:
        raise MissingKeyError("Invalid DB encryption key format (expected 64 hex chars).")
    try:
        bytes.fromhex(key_hex)
    except ValueError as exc:
        raise MissingKeyError("Invalid DB encryption key format (non-hex characters).") from exc
    return key_hex.lower()


def generate_db_key_hex() -> str:
    """Generate a cryptographically random 256-bit key as a 64-char hex string."""
    return secrets.token_hex(32)


def get_db_key(
    service: str = KEYRING_SERVICE,
    account: str = KEYRING_ACCOUNT,
) -> str | None:
    """Read the DB key from the OS keyring, returning None if absent."""
    try:
        raw = keyring.get_password(service, account)
    except KeyringError as exc:
        raise MissingKeyError(
            "OS keyring is unavailable. Refusing to open life.db unencrypted."
        ) from exc
    if raw is None:
        return None
    return validate_key_hex(raw)


def store_db_key(
    key_hex: str,
    service: str = KEYRING_SERVICE,
    account: str = KEYRING_ACCOUNT,
) -> None:
    """Persist a validated 256-bit DB key in the OS native keyring."""
    validated = validate_key_hex(key_hex)
    try:
        keyring.set_password(service, account, validated)
    except KeyringError as exc:
        raise MissingKeyError(
            "Could not store DB key in OS keyring. Refusing to save key in plain text."
        ) from exc


def get_or_create_db_key(
    db_path: Path,
    service: str = KEYRING_SERVICE,
    account: str = KEYRING_ACCOUNT,
) -> str:
    """Return the stored DB key, or create one strictly for a brand-new DB.

    Fail closed: if db_path already exists and the keyring has no key,
    raises MissingKeyError instead of overwriting or creating an unencrypted file.
    """
    existing = get_db_key(service=service, account=account)
    if existing is not None:
        return existing
    if db_path.exists():
        raise MissingKeyError(
            f"Encryption key missing from OS keyring for existing database '{db_path.name}'. "
            "Refusing to open or recreate unencrypted."
        )
    new_key = generate_db_key_hex()
    store_db_key(new_key, service=service, account=account)
    return new_key


def delete_db_key(
    service: str = KEYRING_SERVICE,
    account: str = KEYRING_ACCOUNT,
) -> bool:
    """Delete the DB key from the OS keyring. Returns True if removed."""
    try:
        keyring.delete_password(service, account)
        return True
    except PasswordDeleteError:
        return False
    except KeyringError as exc:
        raise DatabaseError("Failed to remove DB key from OS keyring.") from exc
