"""SQLCipher v4 encrypted connection manager and startup schema migrations."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from sqlcipher3 import dbapi2 as sqlcipher

from .keyring_store import (
    KEYRING_ACCOUNT,
    KEYRING_SERVICE,
    MissingKeyError,
    WrongKeyError,
    get_app_data_dir,
    get_or_create_db_key,
    validate_key_hex,
)

SCHEMA_PATH = Path(__file__).resolve().parent / "schema.sql"
DEFAULT_DB_FILENAME = "life.db"


def get_default_db_path() -> Path:
    """Return the default encrypted life.db path in the OS app-data folder."""
    return get_app_data_dir() / DEFAULT_DB_FILENAME


def apply_sqlcipher_key(conn: sqlcipher.Connection, key_hex: str) -> None:
    """Apply raw 256-bit SQLCipher v4 key and verify decryption immediately."""
    validated = validate_key_hex(key_hex)
    # SQLCipher accepts raw 256-bit keys via x'<64-hex>' syntax.
    conn.execute(f"PRAGMA key = \"x'{validated}'\";")
    conn.execute("PRAGMA cipher_compatibility = 4;")
    # Force page 1 read to fail closed immediately on wrong key or unencrypted file.
    try:
        conn.execute("SELECT count(*) FROM sqlite_master;").fetchone()
    except sqlcipher.DatabaseError as exc:
        conn.close()
        raise WrongKeyError(
            "Unable to decrypt life.db with the provided key (file is encrypted with a "
            "different key or is not a valid SQLCipher v4 database)."
        ) from exc


def run_migrations(
    conn: sqlcipher.Connection,
    schema_path: Path = SCHEMA_PATH,
) -> None:
    """Execute idempotent schema.sql migrations on startup."""
    sql = schema_path.read_text(encoding="utf-8")
    conn.executescript(sql)
    # Re-assert foreign keys after executescript.
    conn.execute("PRAGMA foreign_keys = ON;")


def open_encrypted_db(
    db_path: Path | str | None = None,
    key_hex: str | None = None,
    *,
    auto_migrate: bool = True,
    service: str = KEYRING_SERVICE,
    account: str = KEYRING_ACCOUNT,
) -> sqlcipher.Connection:
    """Open (or create) life.db with SQLCipher v4 (AES-256), WAL mode, and foreign keys ON.

    Fail closed behavior:
    - If db_path exists and keyring has no key (and key_hex is None) -> MissingKeyError.
    - If key_hex is wrong or file is unencrypted -> WrongKeyError.
    - Never creates an unencrypted SQLite file.
    """
    resolved_path = Path(db_path) if db_path is not None else get_default_db_path()

    if key_hex is None:
        resolved_key = get_or_create_db_key(
            resolved_path,
            service=service,
            account=account,
        )
    else:
        if not key_hex:
            raise MissingKeyError("Encryption key is empty. Refusing to open life.db.")
        resolved_key = validate_key_hex(key_hex)

    resolved_path.parent.mkdir(parents=True, exist_ok=True)

    conn = sqlcipher.connect(str(resolved_path))
    conn.row_factory = sqlcipher.Row
    try:
        apply_sqlcipher_key(conn, resolved_key)
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        if auto_migrate:
            run_migrations(conn)
    except Exception:
        # Avoid leaking an open handle on any startup failure.
        try:
            conn.close()
        except Exception:
            pass
        raise
    return conn


def get_connection_pragmas(conn: sqlcipher.Connection) -> dict[str, Any]:
    """Return active security/durability pragmas for diagnostics and tests."""
    journal = conn.execute("PRAGMA journal_mode;").fetchone()
    fk = conn.execute("PRAGMA foreign_keys;").fetchone()
    version = conn.execute("PRAGMA cipher_version;").fetchone()
    page_size = conn.execute("PRAGMA cipher_page_size;").fetchone()
    kdf_iter = conn.execute("PRAGMA kdf_iter;").fetchone()
    return {
        "journal_mode": journal[0] if journal else None,
        "foreign_keys": fk[0] if fk else None,
        "cipher_version": version[0] if version else None,
        "cipher_page_size": int(page_size[0]) if page_size else None,
        "kdf_iter": int(kdf_iter[0]) if kdf_iter else None,
    }
