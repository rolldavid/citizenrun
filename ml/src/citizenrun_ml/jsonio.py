import json
from pathlib import Path
from typing import Any


def dumps(obj: Any) -> bytes:
    """Compact ASCII JSON with a trailing newline; NaN and infinity are refused (ML-json)."""
    return json.dumps(obj, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode("ascii") + b"\n"


def write_json(path: Path, obj: Any) -> None:
    """Writes dumps(obj) to path, creating its folder."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(dumps(obj))
