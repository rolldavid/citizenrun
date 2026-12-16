import warnings
from typing import Any

import lightgbm as lgb
import numpy
import pytest
from conftest import TrainedFeed

from citizenrun_ml.constants import LGB_COMMON, SEED
from citizenrun_ml.slim import to_gbdt_v1

TOP_KEYS = [
    "format",
    "name",
    "version",
    "lightgbm_version",
    "objective",
    "sigmoid",
    "quantile_alpha",
    "num_tree_per_iteration",
    "average_output",
    "feature_names",
    "categories",
    "trees",
]
LEAF_KEYS = ["leaf_value"]
SPLIT_KEYS = ["split_feature", "decision_type", "threshold", "default_left", "missing_type", "left_child", "right_child"]
VERSION = "20270117-0123456"


def walk(node: dict[str, Any]) -> list[dict[str, Any]]:
    out = [node]
    if "left_child" in node:
        out += walk(node["left_child"]) + walk(node["right_child"])
    return out


def check_nodes(model: dict[str, Any]) -> tuple[int, int]:
    numerical = categorical = 0
    for tree in model["trees"]:
        for node in walk(tree):
            if "split_feature" not in node:
                assert list(node) == LEAF_KEYS
                assert type(node["leaf_value"]) is float
                continue
            assert list(node) == SPLIT_KEYS
            assert type(node["split_feature"]) is int
            assert type(node["default_left"]) is bool
            assert node["missing_type"] in ("None", "Zero", "NaN")
            if node["decision_type"] == "<=":
                numerical += 1
                assert type(node["threshold"]) is float
            else:
                categorical += 1
                assert node["decision_type"] == "=="
                assert isinstance(node["threshold"], list) and node["threshold"]
                assert all(type(c) is int for c in node["threshold"])
    return numerical, categorical


class StubBooster:
    def __init__(self, **overrides: Any) -> None:
        self.dump = {
            "num_tree_per_iteration": 1,
            "average_output": False,
            "objective": "binary sigmoid:1",
            "feature_names": ["a", "b"],
            "tree_info": [{"tree_structure": {"leaf_value": 0.25, "leaf_count": 10}}],
        } | overrides

    def dump_model(self) -> dict[str, Any]:
        return self.dump


def test_exports_the_slim_format(feed_booster: TrainedFeed) -> None:
    spec = feed_booster.spec
    model = to_gbdt_v1(
        feed_booster.booster,
        "feed_engage",
        VERSION,
        spec["categories"],
        None,
        expected_feature_names=spec["feature_names"],
    )
    assert list(model) == TOP_KEYS
    assert model["format"] == "gbdt-v1"
    assert model["name"] == "feed_engage"
    assert model["version"] == VERSION
    assert model["lightgbm_version"] == "4.7.0"
    assert model["objective"] == "binary sigmoid:1"
    assert model["sigmoid"] == 1.0
    assert model["quantile_alpha"] is None
    assert model["num_tree_per_iteration"] == 1
    assert model["average_output"] is False
    assert model["feature_names"] == spec["feature_names"]
    assert list(model["categories"]) == ["card_type", "office_level", "item_issue", "platform"]
    assert model["categories"] == spec["categories"]
    assert len(model["trees"]) == 20
    numerical, _ = check_nodes(model)
    assert numerical > 0


def test_writes_categorical_splits_as_lists_of_ints() -> None:
    rng = numpy.random.default_rng(SEED)
    n = 2000
    cat = rng.integers(0, 6, n).astype(numpy.float64)
    num = rng.random(n)
    y = ((numpy.isin(cat, [1, 3, 4]) & (rng.random(n) < 0.9)) | (num > 0.95)).astype(numpy.float64)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        data = lgb.Dataset(
            numpy.column_stack([num, cat]), label=y, feature_name=["num", "cat"], categorical_feature=["cat"]
        )
        booster = lgb.train(LGB_COMMON | {"objective": "binary"}, data, num_boost_round=5)
    categories = {"cat": ["a", "b", "c", "d", "e", "f"]}
    model = to_gbdt_v1(booster, "fixture_cat", VERSION, categories, None, expected_feature_names=["num", "cat"])
    _, categorical = check_nodes(model)
    assert categorical > 0
    assert model["categories"] == categories


def test_refuses_a_linear_tree() -> None:
    rng = numpy.random.default_rng(SEED)
    x = rng.random((300, 3))
    y = (x[:, 0] + rng.normal(0, 0.1, 300) > 0.5).astype(numpy.float64)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        data = lgb.Dataset(x, label=y, feature_name=["a", "b", "c"])
        booster = lgb.train(LGB_COMMON | {"objective": "binary", "linear_tree": True}, data, num_boost_round=5)
    with pytest.raises(ValueError):
        to_gbdt_v1(booster, "fixture_linear_tree", VERSION, {}, None, expected_feature_names=["a", "b", "c"])


def test_refuses_multiclass() -> None:
    with pytest.raises(ValueError):
        to_gbdt_v1(StubBooster(num_tree_per_iteration=2), "x_model", VERSION, {}, None, expected_feature_names=["a", "b"])


def test_refuses_averaged_output() -> None:
    with pytest.raises(ValueError):
        to_gbdt_v1(StubBooster(average_output=True), "x_model", VERSION, {}, None, expected_feature_names=["a", "b"])


def test_refuses_another_objective() -> None:
    with pytest.raises(ValueError):
        to_gbdt_v1(
            StubBooster(objective="multiclass num_class:3"), "x_model", VERSION, {}, None, expected_feature_names=["a", "b"]
        )


def test_refuses_a_feature_list_that_differs() -> None:
    with pytest.raises(ValueError):
        to_gbdt_v1(StubBooster(), "x_model", VERSION, {}, None, expected_feature_names=["b", "a"])


def test_a_one_leaf_tree_and_the_quantile_alpha() -> None:
    model = to_gbdt_v1(StubBooster(objective="quantile"), "x_model", VERSION, {}, 0.9, expected_feature_names=["a", "b"])
    assert model["trees"] == [{"leaf_value": 0.25}]
    assert model["sigmoid"] is None
    assert model["quantile_alpha"] == 0.9
    regression = to_gbdt_v1(StubBooster(objective="regression"), "x_model", VERSION, {}, 0.9, expected_feature_names=["a", "b"])
    assert regression["quantile_alpha"] is None
