import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from conftest import FeedExport

from citizenrun_ml.train_feed import main

VERSION = "20270117-0123456"
GIT_SHA = "0123456789abcdef0123456789abcdef01234567"


def args(export_dir: Path, out: Path, model: str = "feed_engage", version: str = VERSION, sha: str = GIT_SHA) -> list[str]:
    return ["--model", model, "--export", str(export_dir), "--out", str(out), "--version", version, "--git-sha", sha]


def written(out: Path) -> list[Path]:
    return sorted(out.rglob("*")) if out.exists() else []


def test_too_few_rows(small_feed_export: Callable[..., Path], tmp_path: Path, capfd: Any) -> None:
    out = tmp_path / "out"
    assert main(args(small_feed_export(10), out)) == 0
    assert capfd.readouterr() == ("ml.train.skip name=feed_engage reason=too_few_rows rows=10\n", "")
    assert written(out) == []


def test_one_class(small_feed_export: Callable[..., Path], tmp_path: Path, capfd: Any) -> None:
    out = tmp_path / "out"
    assert main(args(small_feed_export(60, {"hide": 0}), out, "feed_hide")) == 0
    assert capfd.readouterr() == ("ml.train.skip name=feed_hide reason=one_class rows=60\n", "")
    assert written(out) == []


def test_missing_file(feed_export: FeedExport, tmp_path: Path, capfd: Any) -> None:
    manifest = feed_export.manifest | {"files": []}
    (feed_export.dir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    out = tmp_path / "out"
    assert main(args(feed_export.dir, out)) == 0
    assert capfd.readouterr() == ("ml.train.skip name=feed_engage reason=missing_file rows=0\n", "")
    assert written(out) == []


def test_a_bad_version_exits_2(feed_export: FeedExport, tmp_path: Path, capfd: Any) -> None:
    out = tmp_path / "out"
    assert main(args(feed_export.dir, out, version="2027-01-01")) == 2
    assert capfd.readouterr() == ("ml.train.error name=feed_engage reason=bad_version\n", "")
    assert written(out) == []


def test_a_bad_sha_exits_2(feed_export: FeedExport, tmp_path: Path, capfd: Any) -> None:
    out = tmp_path / "out"
    assert main(args(feed_export.dir, out, sha="0123456")) == 2
    assert capfd.readouterr() == ("ml.train.error name=feed_engage reason=bad_version\n", "")
    assert main(args(feed_export.dir, out, sha=GIT_SHA.upper())) == 2
    assert capfd.readouterr() == ("ml.train.error name=feed_engage reason=bad_version\n", "")
    assert written(out) == []


@pytest.mark.parametrize(
    "argv",
    [
        [],
        ["--model", "feed_other", "--export", "e", "--out", "o", "--version", VERSION, "--git-sha", GIT_SHA],
        ["--export", "e", "--out", "o", "--version", VERSION, "--git-sha", GIT_SHA],
        ["--model"],
        ["--help"],
    ],
)
def test_an_argument_error_names_no_model(argv: list[str], capfd: Any) -> None:
    assert main(argv) == 2
    assert capfd.readouterr() == ("ml.train.error name=null reason=bad_version\n", "")


def test_an_unknown_argument_exits_2(feed_export: FeedExport, tmp_path: Path, capfd: Any) -> None:
    assert main([*args(feed_export.dir, tmp_path / "out"), "--extra"]) == 2
    assert capfd.readouterr() == ("ml.train.error name=feed_engage reason=bad_version\n", "")
