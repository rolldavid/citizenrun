import json
import math
from pathlib import Path
from typing import Any

import numpy
from conftest import TrainedFeed

from citizenrun_ml.constants import SEED
from citizenrun_ml.parity import parity_rows, write_parity


def first_thresholds(booster: Any, n_features: int) -> dict[int, float]:
    """The first numerical threshold of each feature in a recursive pre-order walk of the dump."""
    found: dict[int, float] = {}

    def visit(node: dict[str, Any]) -> None:
        if "split_feature" not in node:
            return
        if node["decision_type"] == "<=" and node["split_feature"] not in found:
            found[node["split_feature"]] = float(node["threshold"])
        visit(node["left_child"])
        visit(node["right_child"])

    for tree in booster.dump_model()["tree_info"]:
        visit(tree["tree_structure"])
    return {i: found.get(i, 0.5) for i in range(n_features)}


def edge_list(names: list[str], categories: dict[str, list[str]]) -> list[tuple[str, str]]:
    edges = [(f, e) for f in names if f in categories for e in ("missing", "negative", "unseen", "fractional")]
    return edges + [(f, e) for f in names if f not in categories for e in ("missing", "zero", "threshold")]


def test_parity_file(feed_booster: TrainedFeed) -> None:
    booster, spec, data = feed_booster.booster, feed_booster.spec, feed_booster.rows
    names: list[str] = spec["feature_names"]
    categories: dict[str, list[str]] = spec["categories"]
    rows = parity_rows(booster, spec, data)
    assert len(rows) == 200

    idx = numpy.random.default_rng(SEED).choice(len(data), size=200, replace=False)
    for k in range(140):
        assert rows[k]["features"] == data[int(idx[k])]

    edges = edge_list(names, categories)
    thresholds = first_thresholds(booster, len(names))
    seen: set[str] = set()
    for k in range(140, 200):
        source = data[int(idx[k])]
        features = rows[k]["features"]
        feature, edge = edges[(k - 140) % len(edges)]
        others = {f: v for f, v in features.items() if f != feature}
        assert others == {f: v for f, v in source.items() if f != feature}
        if edge == "missing":
            assert feature not in features
            if feature in source:
                seen.add("missing a feature its source had")
        elif edge == "zero":
            assert features[feature] == 0.0
            seen.add("zero")
        elif edge == "threshold":
            assert features[feature] == thresholds[names.index(feature)]
            seen.add("threshold")
        elif edge == "negative":
            assert features[feature] == -1.0
            if feature == "card_type":
                seen.add("negative card_type")
        elif edge == "unseen":
            assert features[feature] == float(len(categories[feature]))
            if feature == "card_type":
                assert features[feature] == 14.0
                seen.add("unseen card_type")
        elif edge == "fractional":
            expected = source[feature] + 0.5 if feature in source else 0.5
            assert features[feature] == expected
            if feature == "card_type":
                seen.add("fractional card_type")
    assert seen == {
        "missing a feature its source had",
        "zero",
        "threshold",
        "negative card_type",
        "unseen card_type",
        "fractional card_type",
    }

    for row in rows:
        assert list(row) == ["features", "raw", "prediction"]
        assert list(row["features"]) == [n for n in names if n in row["features"]]
        x = numpy.array([[float(row["features"].get(n, numpy.nan)) for n in names]], dtype=numpy.float64)
        assert type(row["raw"]) is float and type(row["prediction"]) is float
        assert row["raw"] == float(booster.predict(x, raw_score=True)[0])
        assert row["prediction"] == float(booster.predict(x)[0])


def test_parity_is_deterministic(feed_booster: TrainedFeed) -> None:
    first = parity_rows(feed_booster.booster, feed_booster.spec, feed_booster.rows)
    second = parity_rows(feed_booster.booster, feed_booster.spec, feed_booster.rows)
    assert first == second


def test_fewer_than_200_rows_samples_with_replacement(feed_booster: TrainedFeed) -> None:
    rows = parity_rows(feed_booster.booster, feed_booster.spec, feed_booster.rows[:40])
    assert len(rows) == 200
    sources = {json.dumps(r, sort_keys=True) for r in feed_booster.rows[:40]}
    assert all(json.dumps(r["features"], sort_keys=True) in sources for r in rows[:140])


def test_a_linear_model_scores_with_its_own_formula() -> None:
    model = {
        "format": "linear-v1",
        "name": "fixture_lin",
        "version": "20270117-0123456",
        "link": "logit",
        "intercept": -1.0,
        "features": [
            {"name": "a", "coef": 2.0, "mean": 0.25, "scale": 0.5, "sign": 0},
            {"name": "b", "coef": -1.0, "mean": 3.0, "scale": 2.0, "sign": 0},
        ],
        "metrics": {},
    }
    data = [{"a": 0.1 * i, "b": float(i)} for i in range(10)]
    rows = parity_rows(model, {"feature_names": ["a", "b"], "categories": {}}, data)
    assert len(rows) == 200
    thresholds = [r["features"].get("a") for r in rows[140:] if r["features"].get("a") == 0.25]
    assert thresholds
    for row in rows:
        f = row["features"]
        z = -1.0
        if "a" in f:
            z += 2.0 * (f["a"] - 0.25) / 0.5
        if "b" in f:
            z += -1.0 * (f["b"] - 3.0) / 2.0
        assert row["raw"] == z
        assert row["prediction"] == 1.0 / (1.0 + math.exp(-z))


def test_write_parity(tmp_path: Path) -> None:
    path = tmp_path / "out" / "parity.json"
    write_parity(path, "feed_engage", "20270117-0123456", [{"features": {"term_r": 0.5}, "raw": 0.1, "prediction": 0.5}])
    assert path.read_bytes() == (
        b'{"format":"parity-v1","model":{"name":"feed_engage","version":"20270117-0123456"},'
        b'"rows":[{"features":{"term_r":0.5},"raw":0.1,"prediction":0.5}]}\n'
    )
