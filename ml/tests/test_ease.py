"""The Ease calibration trainer. Every export here is synthetic, drawn from a seeded generator."""

import gzip
import hashlib
import json
import math
import re
from pathlib import Path
from typing import Any

import numpy

from citizenrun_ml import linear, train_ease
from citizenrun_ml.constants import SEED
from citizenrun_ml.specs import feed_spec, load_ease_weights

VERSION = "20281212-abcdef0"
GIT_SHA = "0123456789abcdef0123456789abcdef01234567"
NAMES = list(train_ease.LAUNCH_SIGNS)
# The stored rows of an office's Ease inputs, in EaseInputKey order (L-ease-inputs).
INPUT_KEYS = (
    "votes_to_win",
    "uncontested",
    "open_seat",
    "margin_pct",
    "incumbent_cash",
    "cash_advantage",
    "ballot_cost",
    "deadline_pressure",
    "lean",
    "turnout",
)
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
# "-0.0" as a whole number, not the start of a longer one such as -0.05.
NEGATIVE_ZERO = re.compile(r"-0\.0(?![0-9e])")


def _rows(inputs: dict[str, float | int | None]) -> list[dict[str, Any]]:
    return [
        {
            "key": key,
            "value": inputs.get(key),
            "known": inputs.get(key) is not None,
            "source_url": None,
            "checked_at": None,
            "contribution": 0.0,
        }
        for key in INPUT_KEYS
    ]


def _line(k: int, inputs: dict[str, float | int | None], newcomer_won: bool | None) -> dict[str, Any]:
    """A line of ease.ndjson.gz with the export's keys in order (J-ml.export)."""
    return {
        "office_id": f"00000000-0000-7000-8000-{k:012d}",
        "election_id": f"00000000-0000-7000-9000-{k:012d}",
        "taken_on": "2028-08-29",
        "ease": 50,
        "ease_inputs": _rows(inputs),
        "votes_to_win": inputs.get("votes_to_win"),
        "newcomer_won": newcomer_won,
    }


def _export(folder: Path, lines: list[dict[str, Any]] | None) -> Path:
    """Writes ease.ndjson.gz and manifest.json; with lines None, a manifest that lists no file."""
    folder.mkdir(parents=True, exist_ok=True)
    files: list[dict[str, Any]] = []
    if lines is not None:
        path = folder / "ease.ndjson.gz"
        with path.open("wb") as f, gzip.GzipFile(filename="", mode="wb", fileobj=f, mtime=0) as gz:
            for line in lines:
                gz.write((json.dumps(line, separators=(",", ":")) + "\n").encode("utf-8"))
        body = path.read_bytes()
        files.append(
            {"name": path.name, "rows": len(lines), "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest()}
        )
    manifest = {
        "export_id": "ease-fixture",
        "created_at": "2028-12-11T10:30:00.000Z",
        "window_days": 180,
        "commit": "0" * 40,
        "prefix": "ml/exports/ease-fixture/",
        "files": files,
    }
    (folder / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")) + "\n", encoding="utf-8")
    return folder


def _clamp_lines() -> list[dict[str, Any]]:
    """2,000 decided elections whose true effects have the launch signs, except open_seat's, which is negative."""
    rng = numpy.random.default_rng(SEED)
    weights = load_ease_weights()
    lines: list[dict[str, Any]] = []
    for k in range(2000):
        inputs: dict[str, float | int | None] = {
            "votes_to_win": int(10 ** rng.uniform(2, 5)),
            "uncontested": (0.0, 0.5, 1.0)[int(rng.integers(0, 3))],
            "open_seat": float(rng.random() < 0.3),
            "margin_pct": round(float(rng.uniform(0, 60)), 1),
            "incumbent_cash": int(10 ** rng.uniform(3, 9)),
            "cash_advantage": int(rng.integers(0, 40_001)),
            "ballot_cost": round(float(rng.random()), 4),
            "deadline_pressure": (0.0, 0.5, 1.0)[int(rng.integers(0, 3))],
        }
        x = train_ease.feature_values(_rows(inputs), weights)
        z = 0.3 - 0.9 * x[0] + 1.0 * x[1] - 1.5 * x[2] + 0.8 * x[3] - 0.8 * x[4] - 0.6 * x[5] - 0.9 * x[6] - 0.8 * x[7]
        lines.append(_line(k, inputs, bool(rng.random() < 1 / (1 + math.exp(-z)))))
    return lines


def _main(export_dir: Path, out: Path) -> int:
    return train_ease.main(
        ["--export", str(export_dir), "--out", str(out), "--version", VERSION, "--git-sha", GIT_SHA]
    )


def _folder(out: Path) -> Path:
    return out / "ease_calibration" / VERSION


def _read(out: Path, name: str) -> dict[str, Any]:
    return json.loads((_folder(out) / name).read_text(encoding="utf-8"))


def _files(out: Path) -> list[str]:
    return sorted(p.name for p in _folder(out).iterdir())


def test_ease_clamps(tmp_path: Path) -> None:
    out = tmp_path / "out"
    assert _main(_export(tmp_path / "e", _clamp_lines()), out) == 0
    assert _files(out) == ["metrics.json", "model.json", "parity.json"]
    model = _read(out, "model.json")
    assert model["format"] == "linear-v1"
    assert model["name"] == "ease_calibration"
    assert model["link"] == "logit"
    assert [f["name"] for f in model["features"]] == NAMES
    for f in model["features"]:
        assert f["mean"] == 0.0
        assert f["scale"] == 1.0
        assert f["sign"] == train_ease.LAUNCH_SIGNS[f["name"]]
        if f["name"] == "open_seat":
            assert f["coef"] == 0.0
        else:
            assert f["coef"] != 0.0
            assert math.copysign(1, f["coef"]) == train_ease.LAUNCH_SIGNS[f["name"]]
    assert NEGATIVE_ZERO.search((_folder(out) / "model.json").read_text(encoding="utf-8")) is None
    metrics = _read(out, "metrics.json")
    assert metrics["gate"] == {"rows": 2000, "clamped": ["open_seat"]}
    assert metrics["eval"]["logloss"] < metrics["eval"]["launch_logloss"]


def test_features_from_the_stored_inputs() -> None:
    weights = load_ease_weights()
    full = {
        "votes_to_win": 10_000,
        "uncontested": 0.5,
        "open_seat": 1,
        "margin_pct": 15,
        "incumbent_cash": 999_900,
        "cash_advantage": 10_000,
        "ballot_cost": 0.25,
        "deadline_pressure": 0.5,
    }
    assert train_ease.feature_values(_rows(full), weights) == [1.0, 0.5, 1.0, 0.5, 0.6666666666666666, 0.5, 0.25, 0.5]
    capped = full | {
        "votes_to_win": 100,
        "margin_pct": 45,
        "incumbent_cash": 999_999_999_900,
        "cash_advantage": 30_000,
    }
    assert train_ease.feature_values(_rows(capped), weights) == [-1.0, 0.5, 1.0, 0.0, 1.0, 1.0, 0.25, 0.5]
    assert train_ease.feature_values(_rows(full | {"cash_advantage": 5_000}), weights)[5] == 0.25
    assert train_ease.feature_values(_rows(full | {"votes_to_win": 0}), weights)[0] == 0.0
    assert train_ease.feature_values(_rows(full | {"votes_to_win": -5}), weights)[0] == 0.0

    rows = _rows(full)
    rows[1] = rows[1] | {"known": False, "value": 3}
    assert train_ease.feature_values(rows, weights)[1] == 0.0
    rows = _rows(full)
    rows[3] = rows[3] | {"known": True, "value": None}
    assert train_ease.feature_values(rows, weights)[3] == 0.0
    rows = _rows(full)
    rows[2] = rows[2] | {"known": True, "value": True}
    assert train_ease.feature_values(rows, weights)[2] == 0.0
    rows = [r for r in _rows(full) if r["key"] != "ballot_cost"]
    assert train_ease.feature_values(rows, weights)[6] == 0.0
    assert train_ease.feature_values(None, weights) == [0.0] * 8
    with_lean = _rows(full | {"lean": 12.5})
    assert train_ease.feature_values(with_lean, weights) == train_ease.feature_values(_rows(full), weights)


def test_unknown_inputs_add_nothing(tmp_path: Path) -> None:
    lines = [_line(k, {}, k < 15) for k in range(20)]
    out = tmp_path / "out"
    assert _main(_export(tmp_path / "e", lines), out) == 0
    model = _read(out, "model.json")
    metrics = _read(out, "metrics.json")
    assert [f["coef"] for f in model["features"]] == [0.0] * 8
    assert metrics["gate"]["clamped"] == NAMES
    assert abs(model["intercept"] - math.log(3)) < 1e-6
    w0 = float(load_ease_weights()["intercept"])
    assert abs(metrics["eval"]["launch_logloss"] - (float(numpy.logaddexp(0.0, w0)) - 0.75 * w0)) < 1e-12
    assert abs(metrics["eval"]["logloss"] - 0.5623351446188083) < 1e-9


def test_one_label_skips(tmp_path: Path, capsys: Any) -> None:
    lines = [_line(k, {"votes_to_win": 500 + k}, True) for k in range(25)]
    out = tmp_path / "out"
    assert _main(_export(tmp_path / "e", lines), out) == 0
    assert capsys.readouterr().out == "ml.train.skip name=ease_calibration reason=one_class rows=25\n"
    assert not out.exists()


def test_too_few_rows(tmp_path: Path, capsys: Any) -> None:
    decided = [_line(k, {"votes_to_win": 500 + k, "open_seat": k % 3 == 0}, k % 2 == 0) for k in range(20)]
    undecided = [_line(100 + k, {"votes_to_win": 900}, None) for k in range(5)]
    out = tmp_path / "out"
    assert _main(_export(tmp_path / "few", decided[:19] + undecided), out) == 0
    assert capsys.readouterr().out == "ml.train.skip name=ease_calibration reason=too_few_rows rows=19\n"
    assert not out.exists()
    assert _main(_export(tmp_path / "enough", decided + undecided), out) == 0
    assert _files(out) == ["metrics.json", "model.json", "parity.json"]


def test_missing_file(tmp_path: Path, capsys: Any) -> None:
    out = tmp_path / "out"
    assert _main(_export(tmp_path / "e", None), out) == 0
    assert capsys.readouterr().out == "ml.train.skip name=ease_calibration reason=missing_file rows=0\n"
    assert not out.exists()


def test_bad_arguments_exit_2(tmp_path: Path, capsys: Any) -> None:
    export_dir = _export(tmp_path / "e", _clamp_lines()[:40])
    out = tmp_path / "out"
    base = ["--export", str(export_dir), "--out", str(out)]
    for argv in (
        base + ["--version", "2028-12-12", "--git-sha", GIT_SHA],
        base + ["--version", VERSION],
        base + ["--version", VERSION, "--git-sha", GIT_SHA, "--model", "ease_calibration"],
    ):
        assert train_ease.main(argv) == 2
        assert capsys.readouterr().out == "ml.train.error name=ease_calibration reason=bad_version\n"
    assert not out.exists()


def test_rows_without_an_outcome_are_not_used(tmp_path: Path, capsys: Any) -> None:
    lines = _clamp_lines()
    lines += [_line(5000 + k, {"votes_to_win": 1000 + k}, None) for k in range(300)]
    out = tmp_path / "out"
    assert _main(_export(tmp_path / "e", lines), out) == 0
    metrics = _read(out, "metrics.json")
    assert metrics["gate"]["rows"] == 2000
    assert metrics["rows"] == {"train": 2000, "valid": 0}
    assert capsys.readouterr().out == (
        f"ml.train.done name=ease_calibration version={VERSION} rows_train=2000 rows_valid=0 trees=null\n"
    )


def test_the_fit_uses_the_exact_gradient() -> None:
    rows = train_ease.usable_rows(_clamp_lines()[:50], NAMES, load_ease_weights())
    theta = numpy.array([0.3, -0.5, 0.2, 0.1, 0.4, -0.2, -0.15, -0.3, -0.1], dtype=numpy.float64)
    g = train_ease.ease_gradient(theta, rows.x, rows.y)
    h = 1e-6
    for k in range(len(theta)):
        e = numpy.zeros(len(theta))
        e[k] = h
        up = train_ease.ease_objective(theta + e, rows.x, rows.y)
        down = train_ease.ease_objective(theta - e, rows.x, rows.y)
        fd = (up - down) / (2 * h)
        assert abs(g[k] - fd) <= 1e-6 * max(abs(fd), 1e-12)
    assert abs(train_ease.ease_objective(numpy.zeros(len(theta)), rows.x, rows.y) - 50 * math.log(2)) < 1e-9


def test_bounds_follow_the_launch_signs() -> None:
    assert train_ease.bounds_for(feed_spec("ease_calibration")["feature_names"]) == [
        (None, None),
        (None, 0.0),
        (0.0, None),
        (0.0, None),
        (0.0, None),
        (None, 0.0),
        (None, 0.0),
        (None, 0.0),
        (None, 0.0),
    ]


def test_fixed_signs_agree_with_the_published_weights() -> None:
    weights = load_ease_weights()["weights"]
    assert list(train_ease.LAUNCH_SIGNS) == feed_spec("ease_calibration")["feature_names"] == list(weights)
    for name, weight in weights.items():
        if weight != 0:
            assert math.copysign(1, weight) == train_ease.LAUNCH_SIGNS[name]


def test_metrics_hold_the_fit(tmp_path: Path) -> None:
    export_dir = _export(tmp_path / "e", _clamp_lines())
    out = tmp_path / "out"
    assert _main(export_dir, out) == 0
    metrics = _read(out, "metrics.json")
    model = _read(out, "model.json")
    manifest = json.loads((export_dir / "manifest.json").read_text(encoding="utf-8"))
    assert list(metrics) == METRICS_KEYS
    assert metrics["params"] == {"method": "L-BFGS-B", "l2": 1.0, "maxiter": 1000, "ftol": 1e-12, "gtol": 1e-10}
    assert list(metrics["params"]) == ["method", "l2", "maxiter", "ftol", "gtol"]
    assert list(metrics["eval"]) == ["logloss", "launch_logloss"]
    assert list(metrics["gate"]) == ["rows", "clamped"]
    assert list(model) == MODEL_KEYS
    assert model["metrics"] == metrics["eval"]
    assert metrics["export"]["files"] == manifest["files"]
    assert metrics["lightgbm_version"] == "4.7.0"


def test_deterministic_training(tmp_path: Path) -> None:
    export_dir = _export(tmp_path / "e", _clamp_lines())
    first, second = tmp_path / "one", tmp_path / "two"
    assert _main(export_dir, first) == 0
    assert _main(export_dir, second) == 0
    for name in ("model.json", "parity.json"):
        assert (_folder(first) / name).read_bytes() == (_folder(second) / name).read_bytes()
    a, b = _read(first, "metrics.json"), _read(second, "metrics.json")
    a.pop("trained_at")
    b.pop("trained_at")
    assert a == b


def test_parity_rows_score_the_linear_model(tmp_path: Path) -> None:
    out = tmp_path / "out"
    assert _main(_export(tmp_path / "e", _clamp_lines()), out) == 0
    model = _read(out, "model.json")
    parity = _read(out, "parity.json")
    rows = parity["rows"]
    assert len(rows) == 200
    edges = [row["features"] for row in rows[140:]]
    assert any("margin" not in f for f in edges)
    assert any(f.get("margin") == 0.0 for f in edges)
    for row in rows:
        raw = linear.linear_raw(model, row["features"])
        assert row["raw"] == raw
        assert row["prediction"] == 1 / (1 + math.exp(-raw))


def test_trains_on_the_full_export(full_export: Any, tmp_path: Path) -> None:
    out = tmp_path / "out"
    assert _main(full_export.dir, out) == 0
    assert _files(out) == ["metrics.json", "model.json", "parity.json"]
    decided = [line for line in full_export.ease_lines if line["newcomer_won"] is not None]
    assert _read(out, "metrics.json")["gate"]["rows"] == len(decided)
