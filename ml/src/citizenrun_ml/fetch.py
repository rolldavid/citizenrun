import argparse
import hashlib
import json
import re
import sys
import warnings
from datetime import datetime
from pathlib import Path
from typing import Any, NoReturn

from citizenrun_ml import bucket
from citizenrun_ml.log import emit

LATEST_KEY = "ml/latest.json"
WINDOW_DAYS = 180  # J-ml.export
# A file name can never leave the output folder (ML-fetch).
_FILE_NAME = re.compile(r"^[a-z]+\.ndjson\.gz$")
_SHA256 = re.compile(r"^[0-9a-f]{64}$")


class _ArgumentError(Exception):
    pass


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        raise _ArgumentError()


def _parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = _Parser(prog="citizenrun_ml.fetch", add_help=False, allow_abbrev=False)
    parser.add_argument("--out", required=True)
    args = parser.parse_args(argv)
    if args.out == "":
        raise _ArgumentError()
    return args


def _is_count(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def _is_time(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    text = value[:-1] + "+00:00" if value.endswith("Z") else value
    try:
        datetime.fromisoformat(text)
    except ValueError:
        return False
    return True


def _valid_file(entry: Any) -> bool:
    return (
        isinstance(entry, dict)
        and isinstance(entry.get("name"), str)
        and _FILE_NAME.match(entry["name"]) is not None
        and _is_count(entry.get("rows"))
        and _is_count(entry.get("bytes"))
        and isinstance(entry.get("sha256"), str)
        and _SHA256.match(entry["sha256"]) is not None
    )


def _valid_manifest(manifest: Any) -> bool:
    if not isinstance(manifest, dict):
        return False
    window = manifest.get("window_days")
    files = manifest.get("files")
    return (
        isinstance(manifest.get("export_id"), str)
        and _is_time(manifest.get("created_at"))
        and isinstance(window, int)
        and not isinstance(window, bool)
        and window == WINDOW_DAYS
        and "commit" in manifest
        and (manifest["commit"] is None or isinstance(manifest["commit"], str))
        and isinstance(manifest.get("prefix"), str)
        and isinstance(files, list)
        and all(_valid_file(f) for f in files)
    )


def _run(argv: list[str] | None) -> int:
    try:
        args = _parse_args(argv)
    except _ArgumentError:
        return 2
    try:
        c = bucket.client()
        name = bucket.bucket_name()
    except bucket.MissingEnv:
        emit("fetch.error", reason="missing_env", name=None)
        return 2

    latest = bucket.get_bytes(c, name, LATEST_KEY)
    if latest is None:
        emit("fetch.error", reason="no_manifest", name=None)
        return 1
    try:
        manifest = json.loads(latest)
    except ValueError:
        manifest = None
    if not _valid_manifest(manifest):
        emit("fetch.error", reason="bad_manifest", name=None)
        return 1

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    prefix = manifest["prefix"].rstrip("/")
    for entry in manifest["files"]:
        body = bucket.get_bytes(c, name, prefix + "/" + entry["name"])
        if (
            body is None
            or len(body) != entry["bytes"]
            or hashlib.sha256(body).hexdigest() != entry["sha256"]
        ):
            emit("fetch.error", reason="checksum", name=entry["name"])
            return 1
        (out / entry["name"]).write_bytes(body)

    (out / "manifest.json").write_bytes(latest)
    emit("fetch.done", export_id=manifest["export_id"], files=len(manifest["files"]))
    return 0


def main(argv: list[str] | None = None) -> int:
    """Copies the newest training export to a local folder (ML-fetch). 0 done, 1 failed, 2 bad arguments or
    missing variables."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        try:
            return _run(argv)
        except Exception:
            # An exception's text can carry a value, and only emit() writes output (ML-log).
            return 1


if __name__ == "__main__":
    sys.exit(main())
