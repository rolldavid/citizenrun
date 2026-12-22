"""The filing matcher trainer. Every export here is synthetic."""

import json
import math
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy
import pytest
from sklearn.linear_model import LogisticRegression

from citizenrun_ml import train_matcher
from citizenrun_ml.constants import SEED
from citizenrun_ml.linear import linear_raw
from citizenrun_ml.split import split_rows

VERSION = "20270117-abcdef0"
GIT_SHA = "0123456789abcdef0123456789abcdef01234567"
NAMES = ["name_sim", "same_office", "same_place", "alias_hit", "party_match"]
METRICS_KEYS = [
    "format",
    "name",
    "version",
    "git_sha",
    "lightgbm_version",
    "sklearn_version",
    "scipy_version",
    "numpy_version",
    "python_version",
    "export",
    "trained_at",
    "seed",
    "params",
    "rows",
    "eval",
    "gate",
]
MODEL_KEYS = ["format", "name", "version", "link", "intercept", "features", "metrics"]
NO_EVAL = {"valid_logloss": None, "valid_auc": None}

Line = dict[str, Any]
MakeLine = Callable[..., Line]
MakeLines = Callable[..., list[Line]]
MakeExport = Callable[..., Path]


def _usable(matcher_line: MakeLine, n: int) -> list[Line]:
    """n decided lines with distinct name similarities, a cycling party match and alternating labels."""
    return [
        matcher_line(
            name_sim=round(0.3 + 0.7 * i / n, 4),
            same_office=i % 3 != 0,
            party_match=(True, False, None)[i % 3],
            resolution="matched" if i % 2 == 0 else "created",
        )
        for i in range(n)
    ]


def _argv(export_dir: Path, out: Path, version: str = VERSION, git_sha: str = GIT_SHA) -> list[str]:
    return ["--export", str(export_dir), "--out", str(out), "--version", version, "--git-sha", git_sha]


def _main(export_dir: Path, out: Path) -> int:
    return train_matcher.main(_argv(export_dir, out))


def _folder(out: Path) -> Path:
    return out / "filing_matcher" / VERSION


def _read(out: Path, name: str) -> dict[str, Any]:
    return json.loads((_folder(out) / name).read_text(encoding="utf-8"))


def _files(out: Path) -> list[str]:
    return sorted(p.name for p in _folder(out).iterdir())


def _feature(model: dict[str, Any], name: str) -> dict[str, Any]:
    return next(f for f in model["features"] if f["name"] == name)


def _decided(lines: list[Line]) -> int:
    return sum(line["resolution"] in ("matched", "created") for line in lines)


def test_matcher(
    matcher_line: MakeLine, synthetic_matcher_lines: MakeLines, matcher_export_factory: MakeExport, tmp_path: Path
) -> None:
    lines = synthetic_matcher_lines(300)
    assert {line["resolution"] for line in lines} == {"matched", "created", "rejected"}
    first, second = tmp_path / "one", tmp_path / "two"
    assert _main(matcher_export_factory(lines), first) == 0
    assert _files(first) == ["metrics.json", "model.json", "parity.json"]
    assert _read(first, "metrics.json")["gate"]["decisions"] == _decided(lines)

    rejected = [
        matcher_line(name_sim=1.0, same_office=True, alias_hit=True, resolution="rejected") for _ in range(60)
    ] + [matcher_line(features_null=True, resolution="rejected") for _ in range(20)]
    assert _main(matcher_export_factory(lines + rejected), second) == 0
    for name in ("model.json", "parity.json"):
        assert (_folder(first) / name).read_bytes() == (_folder(second) / name).read_bytes()
    assert _read(second, "metrics.json")["gate"]["decisions"] == _decided(lines)


def test_rejected_lines_are_never_rows(matcher_line: MakeLine) -> None:
    lines = [matcher_line(resolution=r) for r in ("matched", "rejected", "created", "rejected")]
    rows = train_matcher.usable_rows(lines, NAMES)
    assert rows.x.shape == (2, 5)
    assert rows.x.dtype == numpy.float64
    assert rows.y.dtype == numpy.int64
    assert rows.y.tolist() == [1, 0]


def test_booleans_are_one_and_zero() -> None:
    assert train_matcher.feature_value(True) == 1.0
    assert train_matcher.feature_value(False) == 0.0
    assert train_matcher.feature_value(1) == 1.0
    assert train_matcher.feature_value(0.25) == 0.25
    for value in (None, "0.5", float("nan"), float("inf"), [1]):
        assert train_matcher.feature_value(value) is None


def test_nulls_take_the_training_mean(
    matcher_line: MakeLine, matcher_export_factory: MakeExport, tmp_path: Path
) -> None:
    party = [True] * 18 + [False] * 12 + [None] * 10
    lines = [
        matcher_line(
            name_sim=round(0.3 + 0.7 * i / 40, 4),
            same_office=i % 3 != 0,
            alias_hit=None,
            party_match=party[i],
            resolution="matched" if i % 2 == 0 else "created",
        )
        for i in range(40)
    ]
    out = tmp_path / "out"
    assert _main(matcher_export_factory(lines), out) == 0
    model = _read(out, "model.json")
    assert abs(_feature(model, "party_match")["mean"] - 0.6) <= 1e-12
    assert _feature(model, "alias_hit")["mean"] == 0.0
    assert _feature(model, "alias_hit")["scale"] == 1.0

    null_sims = {line["features"]["name_sim"] for line in lines if line["features"]["party_match"] is None}
    assert len(null_sims) == 10
    drawn = [row["features"] for row in _read(out, "parity.json")["rows"][:140]]
    for features in drawn:
        assert ("party_match" not in features) == (features["name_sim"] in null_sims)
        assert "alias_hit" not in features
    assert any("party_match" not in features for features in drawn)


def test_a_null_features_object_counts(
    matcher_line: MakeLine, matcher_export_factory: MakeExport, tmp_path: Path
) -> None:
    lines = _usable(matcher_line, 25) + [matcher_line(features_null=True, resolution="created") for _ in range(5)]
    out = tmp_path / "out"
    assert _main(matcher_export_factory(lines), out) == 0
    assert _read(out, "metrics.json")["gate"]["decisions"] == 30
    rows = train_matcher.usable_rows(lines, NAMES)
    assert numpy.isnan(rows.x[25:]).all()


def test_standardisation_uses_the_population_deviation(
    matcher_line: MakeLine, matcher_export_factory: MakeExport, tmp_path: Path
) -> None:
    lines = _usable(matcher_line, 40)
    out = tmp_path / "out"
    assert _main(matcher_export_factory(lines), out) == 0
    model = _read(out, "model.json")
    for name in NAMES:
        values = [line["features"][name] for line in lines]
        known = [float(v) for v in values if v is not None]
        column = numpy.array([sum(known) / len(known) if v is None else float(v) for v in values])
        deviation = float(numpy.std(column, ddof=0))
        feature = _feature(model, name)
        assert abs(feature["mean"] - float(numpy.mean(column))) <= 1e-12
        assert abs(feature["scale"] - (deviation if deviation > 0 else 1.0)) <= 1e-12
    assert _feature(model, "same_place")["mean"] == 1.0
    assert _feature(model, "same_place")["scale"] == 1.0


def test_the_fit_takes_c_max_iter_and_tol_only(
    synthetic_matcher_lines: MakeLines,
    matcher_export_factory: MakeExport,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict[str, Any]] = []

    class Recording(LogisticRegression):
        def __init__(self, **kwargs: Any) -> None:
            calls.append(kwargs)
            super().__init__(**kwargs)

    monkeypatch.setattr(train_matcher, "LogisticRegression", Recording)
    out = tmp_path / "out"
    assert _main(matcher_export_factory(synthetic_matcher_lines(300)), out) == 0
    expected = {"C": 1.0, "max_iter": 1000, "tol": 1e-8}
    assert calls == [expected]
    params = _read(out, "metrics.json")["params"]
    assert params == expected
    assert list(params) == ["C", "max_iter", "tol"]


def test_the_export_is_linear_v1(
    synthetic_matcher_lines: MakeLines, matcher_export_factory: MakeExport, tmp_path: Path
) -> None:
    out = tmp_path / "out"
    assert _main(matcher_export_factory(synthetic_matcher_lines(300)), out) == 0
    model = _read(out, "model.json")
    assert list(model) == MODEL_KEYS
    assert model["format"] == "linear-v1"
    assert model["name"] == "filing_matcher"
    assert model["version"] == VERSION
    assert model["link"] == "logit"
    assert [f["name"] for f in model["features"]] == NAMES
    for feature in model["features"]:
        assert feature["sign"] == 0
        assert feature["scale"] > 0
    assert model["metrics"] == _read(out, "metrics.json")["eval"]


def test_parity_rows_are_the_models_own(
    synthetic_matcher_lines: MakeLines, matcher_export_factory: MakeExport, tmp_path: Path
) -> None:
    out = tmp_path / "out"
    assert _main(matcher_export_factory(synthetic_matcher_lines(300)), out) == 0
    model = _read(out, "model.json")
    rows = _read(out, "parity.json")["rows"]
    assert len(rows) == 200
    for row in rows:
        raw = linear_raw(model, row["features"])
        assert row["raw"] == raw
        assert row["prediction"] == 1 / (1 + math.exp(-raw))
    edges = [row["features"] for row in rows[140:]]
    mean = _feature(model, "name_sim")["mean"]
    assert any("name_sim" not in features for features in edges)
    assert any(features.get("name_sim") == 0.0 for features in edges)
    assert any(features.get("name_sim") == mean for features in edges)


def test_the_gate_at_499_and_500_decisions(
    matcher_line: MakeLine, matcher_export_factory: MakeExport, tmp_path: Path
) -> None:
    below, at = tmp_path / "below", tmp_path / "at"
    rejected = [matcher_line(resolution="rejected") for _ in range(10)]
    assert _main(matcher_export_factory(_usable(matcher_line, 499) + rejected), below) == 0
    assert _read(below, "metrics.json")["gate"] == {"decisions": 499, "decisions_gate": False}
    assert _main(matcher_export_factory(_usable(matcher_line, 500)), at) == 0
    assert _read(at, "metrics.json")["gate"] == {"decisions": 500, "decisions_gate": True}


def test_too_few_rows(
    matcher_line: MakeLine, matcher_export_factory: MakeExport, tmp_path: Path, capfd: Any
) -> None:
    out = tmp_path / "out"
    rejected = [matcher_line(resolution="rejected") for _ in range(5)]
    assert _main(matcher_export_factory(_usable(matcher_line, 19) + rejected), out) == 0
    assert capfd.readouterr() == ("ml.train.skip name=filing_matcher reason=too_few_rows rows=19\n", "")
    assert not out.exists()
    assert _main(matcher_export_factory(_usable(matcher_line, 20)), out) == 0
    assert _files(out) == ["metrics.json", "model.json", "parity.json"]


def test_one_label_only(
    matcher_line: MakeLine, matcher_export_factory: MakeExport, tmp_path: Path, capfd: Any
) -> None:
    out = tmp_path / "out"
    lines = [line | {"resolution": "matched"} for line in _usable(matcher_line, 30)]
    assert _main(matcher_export_factory(lines), out) == 0
    assert capfd.readouterr() == ("ml.train.skip name=filing_matcher reason=one_class rows=30\n", "")
    assert not out.exists()


def test_missing_file(matcher_export_factory: MakeExport, tmp_path: Path, capfd: Any) -> None:
    out = tmp_path / "out"
    assert _main(matcher_export_factory(include_file=False), out) == 0
    assert capfd.readouterr() == ("ml.train.skip name=filing_matcher reason=missing_file rows=0\n", "")
    assert not out.exists()


def test_bad_arguments_exit_2(matcher_export_factory: MakeExport, tmp_path: Path, capfd: Any) -> None:
    export_dir = matcher_export_factory()
    out = tmp_path / "out"
    for argv in (
        _argv(export_dir, out, version="2027-01-17"),
        _argv(export_dir, out, git_sha="abc"),
        _argv(export_dir, out) + ["--model", "filing_matcher"],
    ):
        assert train_matcher.main(argv) == 2
        assert capfd.readouterr() == ("ml.train.error name=filing_matcher reason=bad_version\n", "")
    assert not out.exists()


def test_no_validation_set_gives_nulls(
    matcher_line: MakeLine, matcher_export_factory: MakeExport, tmp_path: Path
) -> None:
    out = tmp_path / "out"
    assert _main(matcher_export_factory(_usable(matcher_line, 49)), out) == 0
    metrics = _read(out, "metrics.json")
    assert metrics["rows"] == {"train": 49, "valid": 0}
    assert metrics["eval"] == NO_EVAL


def test_a_one_label_validation_set_gives_nulls(
    matcher_line: MakeLine, matcher_export_factory: MakeExport, tmp_path: Path
) -> None:
    valid = split_rows(60, numpy.random.default_rng(SEED))
    lines = _usable(matcher_line, 60)
    training = 0
    for i, line in enumerate(lines):
        if valid[i]:
            line["resolution"] = "matched"
        else:
            line["resolution"] = "matched" if training % 2 == 0 else "created"
            training += 1
    out = tmp_path / "out"
    assert _main(matcher_export_factory(lines), out) == 0
    metrics = _read(out, "metrics.json")
    assert metrics["rows"] == {"train": 48, "valid": 12}
    assert metrics["eval"] == NO_EVAL


def test_a_one_label_training_set_fails_without_a_traceback(
    matcher_line: MakeLine, matcher_export_factory: MakeExport, tmp_path: Path, capfd: Any
) -> None:
    valid = split_rows(60, numpy.random.default_rng(SEED))
    lines = _usable(matcher_line, 60)
    for i, line in enumerate(lines):
        line["resolution"] = "created" if valid[i] else "matched"
    out = tmp_path / "out"
    assert _main(matcher_export_factory(lines), out) == 1
    assert capfd.readouterr() == ("ml.train.error name=filing_matcher reason=fit_failed\n", "")
    assert not out.exists()


def test_the_validation_metrics(
    synthetic_matcher_lines: MakeLines, matcher_export_factory: MakeExport, tmp_path: Path
) -> None:
    out = tmp_path / "out"
    assert _main(matcher_export_factory(synthetic_matcher_lines(300)), out) == 0
    metrics = _read(out, "metrics.json")
    decisions = metrics["gate"]["decisions"]
    assert metrics["rows"]["valid"] == math.floor(0.2 * decisions)
    assert metrics["rows"]["train"] + metrics["rows"]["valid"] == decisions
    assert list(metrics["eval"]) == ["valid_logloss", "valid_auc"]
    assert metrics["eval"]["valid_logloss"] > 0
    assert 0 <= metrics["eval"]["valid_auc"] <= 1


def test_metrics_record_their_origin(matcher_export_factory: MakeExport, tmp_path: Path) -> None:
    export_dir = matcher_export_factory()
    out = tmp_path / "out"
    assert _main(export_dir, out) == 0
    metrics = _read(out, "metrics.json")
    manifest = json.loads((export_dir / "manifest.json").read_text(encoding="utf-8"))
    assert list(metrics) == METRICS_KEYS
    assert metrics["name"] == "filing_matcher"
    assert metrics["lightgbm_version"] == "4.7.0"
    assert metrics["git_sha"] == GIT_SHA
    assert metrics["export"]["files"] == manifest["files"]
    assert list(metrics["gate"]) == ["decisions", "decisions_gate"]


def test_deterministic_training(matcher_export_factory: MakeExport, tmp_path: Path) -> None:
    export_dir = matcher_export_factory(n=300)
    first, second = tmp_path / "one", tmp_path / "two"
    assert _main(export_dir, first) == 0
    assert _main(export_dir, second) == 0
    for name in ("model.json", "parity.json"):
        assert (_folder(first) / name).read_bytes() == (_folder(second) / name).read_bytes()
    a, b = _read(first, "metrics.json"), _read(second, "metrics.json")
    a.pop("trained_at")
    b.pop("trained_at")
    assert a == b
