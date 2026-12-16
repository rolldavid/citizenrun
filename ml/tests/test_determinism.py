import json
from pathlib import Path
from typing import Any

from conftest import FeedExport

from citizenrun_ml.constants import LGB_COMMON, LGB_ROUNDS, SEED
from citizenrun_ml.specs import feed_spec
from citizenrun_ml.train_feed import main

VERSION = "20270117-0123456"
GIT_SHA = "0123456789abcdef0123456789abcdef01234567"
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


def train(export: FeedExport, out: Path, model: str = "feed_engage") -> int:
    return main(
        ["--model", model, "--export", str(export.dir), "--out", str(out), "--version", VERSION, "--git-sha", GIT_SHA]
    )


def read(out: Path, model: str, file: str) -> Any:
    return json.loads((out / model / VERSION / file).read_bytes())


def test_deterministic_training(feed_export: FeedExport, tmp_path: Path) -> None:
    first, second = tmp_path / "first", tmp_path / "second"
    assert train(feed_export, first) == 0
    assert train(feed_export, second) == 0
    for file in ("model.json", "parity.json"):
        assert (first / "feed_engage" / VERSION / file).read_bytes() == (second / "feed_engage" / VERSION / file).read_bytes()
    a, b = read(first, "feed_engage", "metrics.json"), read(second, "feed_engage", "metrics.json")
    assert {k: v for k, v in a.items() if k != "trained_at"} == {k: v for k, v in b.items() if k != "trained_at"}


def test_train_feed_writes_the_three_files(feed_export: FeedExport, tmp_path: Path, capfd: Any) -> None:
    out = tmp_path / "out"
    assert train(feed_export, out) == 0
    assert sorted(p.name for p in (out / "feed_engage" / VERSION).iterdir()) == ["metrics.json", "model.json", "parity.json"]

    metrics = read(out, "feed_engage", "metrics.json")
    assert list(metrics) == METRICS_KEYS
    assert metrics["format"] == "metrics-v1"
    assert metrics["name"] == "feed_engage"
    assert metrics["version"] == VERSION
    assert metrics["git_sha"] == GIT_SHA
    assert metrics["lightgbm_version"] == "4.7.0"
    assert metrics["seed"] == SEED
    assert metrics["export"]["files"] == feed_export.manifest["files"]
    assert list(metrics["params"]) == [*LGB_COMMON, "objective", "num_boost_round"]
    assert metrics["params"] == {**LGB_COMMON, "objective": "binary", "num_boost_round": LGB_ROUNDS}
    assert metrics["params"]["num_boost_round"] == 300
    assert metrics["rows"]["train"] + metrics["rows"]["valid"] == 600
    assert metrics["rows"]["valid"] > 0

    assert list(metrics["eval"]) == ["valid_logloss", "valid_auc", "train_positive_rate"]
    assert all(isinstance(metrics["eval"][k], float) for k in metrics["eval"])
    assert 0 < metrics["eval"]["train_positive_rate"] < 1

    week = {line["group"] for line in feed_export.lines if line["day"] >= "2027-01-11"}
    assert 0 < len(week) <= 60
    assert metrics["gate"] == {"impressions": 600, "weekly_users": len(week), "data_gate": False}

    model = read(out, "feed_engage", "model.json")
    assert model["feature_names"] == feed_spec("feed_engage")["feature_names"]
    assert len(model["feature_names"]) == 30
    assert model["objective"] == "binary sigmoid:1"
    assert len(model["trees"]) == 300

    parity = read(out, "feed_engage", "parity.json")
    assert parity["model"] == {"name": "feed_engage", "version": VERSION}
    assert len(parity["rows"]) == 200

    out_text, err_text = capfd.readouterr()
    assert out_text.startswith("ml.train.done name=feed_engage version=20270117-0123456 rows_train=")
    assert out_text.endswith(" trees=300\n")
    assert err_text == ""


def test_each_model_trains_on_its_label(feed_export: FeedExport, tmp_path: Path) -> None:
    out = tmp_path / "out"
    rates = {}
    for model in ("feed_engage", "feed_deep", "feed_hide"):
        assert train(feed_export, out, model) == 0
        assert sorted(p.name for p in (out / model / VERSION).iterdir()) == ["metrics.json", "model.json", "parity.json"]
        metrics = read(out, model, "metrics.json")
        assert metrics["name"] == model
        assert read(out, model, "model.json")["name"] == model
        rates[model] = metrics["eval"]["train_positive_rate"]
    # The fixture draws engage, deep and hide as 1 with probability 0.3, 0.1 and 0.05.
    assert rates["feed_engage"] > rates["feed_deep"] > rates["feed_hide"] > 0
