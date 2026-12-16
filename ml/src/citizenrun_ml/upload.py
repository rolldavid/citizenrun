import argparse
import sys
import warnings
from pathlib import Path
from typing import NoReturn

from citizenrun_ml import bucket
from citizenrun_ml.log import emit

# The files of one model version, in the order they are put (ML-upload).
MODEL_FILES = ("model.json", "metrics.json", "parity.json")
# The name of the export's hashed user column: a log that holds it is printing rows (D-290).
LOG_CHECK_TEXT = b"group"


class _ArgumentError(Exception):
    pass


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        raise _ArgumentError()


def _parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = _Parser(prog="citizenrun_ml.upload", add_help=False, allow_abbrev=False)
    parser.add_argument("--models", required=True)
    parser.add_argument("--log")
    args = parser.parse_args(argv)
    if args.models == "" or args.log == "":
        raise _ArgumentError()
    return args


def _versions(models: Path) -> list[tuple[str, str, Path]]:
    """Every `<name>/<version>/` folder holding the three files, in name then version order."""
    found: list[tuple[str, str, Path]] = []
    for name_dir in sorted((p for p in models.iterdir() if p.is_dir()), key=lambda p: p.name):
        for version_dir in sorted((p for p in name_dir.iterdir() if p.is_dir()), key=lambda p: p.name):
            if all((version_dir / f).is_file() for f in MODEL_FILES):
                found.append((name_dir.name, version_dir.name, version_dir))
    return found


def _run(argv: list[str] | None) -> int:
    try:
        args = _parse_args(argv)
    except _ArgumentError:
        return 2
    if args.log is not None and LOG_CHECK_TEXT in Path(args.log).read_bytes():
        emit("upload.refused", reason="log_check")
        return 1
    try:
        c = bucket.client()
        name = bucket.bucket_name()
    except bucket.MissingEnv:
        return 2

    for model, version, folder in _versions(Path(args.models)):
        prefix = f"models/{model}/{version}/"
        if bucket.exists(c, name, prefix + "model.json"):
            emit("upload.exists", name=model, version=version)
            continue
        for file in MODEL_FILES:
            bucket.put_json(c, name, prefix + file, (folder / file).read_bytes())
        emit("upload.done", name=model, version=version)
    return 0


def main(argv: list[str] | None = None) -> int:
    """Sends finished models to models/<name>/<version>/ in the data bucket (ML-upload). 0 done, 1 failed, 2 bad
    arguments or missing variables."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        try:
            return _run(argv)
        except Exception:
            # A failed put or a missing folder; versions already uploaded stay. Only emit() writes output (ML-log).
            return 1


if __name__ == "__main__":
    sys.exit(main())
