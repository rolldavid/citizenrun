import gzip
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

from conftest import FeedExport, FullExport, write_export

from citizenrun_ml import train_ease, train_matcher
from citizenrun_ml.specs import load_ease_weights
from citizenrun_ml.train_feed import main

VERSION = "20270117-0123456"
GIT_SHA = "0123456789abcdef0123456789abcdef01234567"


def run(export_dir: Path, out: Path, model: str) -> int:
    return main(
        ["--model", model, "--export", str(export_dir), "--out", str(out), "--version", VERSION, "--git-sha", GIT_SHA]
    )


def fractional_values(lines: list[dict[str, Any]]) -> set[str]:
    """The repr of every feature value of the fixture that is a float with a fractional part."""
    found: set[str] = set()
    for line in lines:
        for value in line["features"].values():
            if isinstance(value, float) and not value.is_integer():
                found.add(repr(value))
    return found


def test_prints_no_rows(feed_export: FeedExport, tmp_path: Path, capfd: Any) -> None:
    for model in ("feed_engage", "feed_deep", "feed_hide"):
        assert run(feed_export.dir, tmp_path / "out", model) == 0
    out, err = capfd.readouterr()
    text = out + err
    assert "group" not in text
    groups = {line["group"] for line in feed_export.lines}
    assert len(groups) == 60
    for value in groups:
        assert value not in text
    for line in feed_export.lines:
        assert line["snapshot"] not in text
        assert line["session"] not in text
    values = fractional_values(feed_export.lines)
    assert values
    for value in values:
        assert value not in text
    lines = text.splitlines()
    assert len(lines) == 3
    assert all(line.startswith("ml.") for line in lines)


def test_a_bad_line_prints_no_value(feed_export: FeedExport, tmp_path: Path, capfd: Any) -> None:
    lines = [dict(line) for line in feed_export.lines]
    lines[7] = lines[7] | {"features": lines[7]["features"] | {"term_r": "a-row-value-7f3a"}}
    export_dir = tmp_path / "bad"
    write_export(export_dir, lines)
    assert run(export_dir, tmp_path / "out", "feed_engage") == 1
    assert capfd.readouterr() == ("ml.train.error name=feed_engage reason=fit_failed\n", "")
    assert not (tmp_path / "out").exists()


def test_a_line_that_does_not_parse_prints_no_value(feed_export: FeedExport, tmp_path: Path, capfd: Any) -> None:
    export_dir = tmp_path / "broken"
    write_export(export_dir, feed_export.lines)
    text = "".join(json.dumps(line) + "\n" for line in feed_export.lines) + '{"group": "a-row-value-7f3a",\n'
    (export_dir / "feed.ndjson.gz").write_bytes(gzip.compress(text.encode("utf-8"), mtime=0))
    assert run(export_dir, tmp_path / "out", "feed_engage") == 1
    assert capfd.readouterr() == ("ml.train.error name=feed_engage reason=fit_failed\n", "")


def test_train_ease_prints_no_rows(full_export: FullExport, tmp_path: Path, capfd: Any) -> None:
    argv = ["--export", str(full_export.dir), "--out", str(tmp_path / "out"), "--version", VERSION]
    assert train_ease.main(argv + ["--git-sha", GIT_SHA]) == 0
    out, err = capfd.readouterr()
    text = out + err
    assert "group" not in text
    weights = load_ease_weights()
    features: set[str] = set()
    for line in full_export.ease_lines:
        assert line["office_id"] not in text
        assert line["election_id"] not in text
        assert line["taken_on"] not in text
        votes = line["votes_to_win"]
        if votes is not None and len(str(votes)) >= 5:
            assert str(votes) not in text
        if line["newcomer_won"] is not None:
            features.update(repr(v) for v in train_ease.feature_values(line["ease_inputs"], weights))
    features = {value for value in features if len(value) >= 5}
    assert features
    for value in features:
        assert value not in text
    lines = [line for line in text.splitlines() if line]
    assert len(lines) == 1
    assert all(line.startswith("ml.") for line in lines)


def test_train_matcher_prints_no_rows(
    synthetic_matcher_lines: Callable[..., list[dict[str, Any]]],
    matcher_export_factory: Callable[..., Path],
    tmp_path: Path,
    capfd: Any,
) -> None:
    rows = synthetic_matcher_lines(300)
    argv = ["--export", str(matcher_export_factory(rows)), "--out", str(tmp_path / "out"), "--version", VERSION]
    assert train_matcher.main(argv + ["--git-sha", GIT_SHA]) == 0
    out, err = capfd.readouterr()
    text = out + err
    for word in ("group", "matched", "created"):
        assert word not in text
    values = {repr(line["features"]["name_sim"]) for line in rows}
    values = {value for value in values if len(value.partition(".")[2]) == 4}
    assert values
    for value in values:
        assert value not in text
    lines = [line for line in text.splitlines() if line]
    assert len(lines) == 1
    assert all(line.startswith("ml.") for line in lines)
