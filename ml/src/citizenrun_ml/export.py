import gzip
import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any


def load_manifest(dir: Path) -> dict[str, Any]:
    """The parsed `<dir>/manifest.json` of a fetched export."""
    with (dir / "manifest.json").open("r", encoding="utf-8") as f:
        manifest = json.load(f)
    if not isinstance(manifest, dict):
        raise ValueError("manifest is not an object")
    return manifest


def read_ndjson_gz(path: Path) -> Iterator[dict[str, Any]]:
    """One dict per non-empty line of a gzipped NDJSON file, in file order."""
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                yield json.loads(line)
