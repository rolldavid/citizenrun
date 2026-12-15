import math
import warnings

import numpy
import pytest
from sklearn.linear_model import LogisticRegression

from citizenrun_ml.constants import SEED
from citizenrun_ml.linear import linear_predict, linear_raw, to_linear_v1

VERSION = "20270117-0123456"
FEATURES = [
    {"name": "name_sim", "coef": 4.0, "mean": 0.5, "scale": 0.25, "sign": 1},
    {"name": "same_office", "coef": 1.5, "mean": 0.3, "scale": 0.45, "sign": 1},
    {"name": "suffix_conflict", "coef": -2.0, "mean": 0.05, "scale": 0.2, "sign": -1},
]


def test_exports_the_slim_format() -> None:
    model = to_linear_v1("fixture_lin", VERSION, -1, FEATURES, {"valid_auc": 0.5})
    assert list(model) == ["format", "name", "version", "link", "intercept", "features", "metrics"]
    assert model["format"] == "linear-v1"
    assert model["link"] == "logit"
    assert type(model["intercept"]) is float and model["intercept"] == -1.0
    assert model["metrics"] == {"valid_auc": 0.5}
    assert [f["name"] for f in model["features"]] == ["name_sim", "same_office", "suffix_conflict"]
    for f in model["features"]:
        assert list(f) == ["name", "coef", "mean", "scale", "sign"]
        assert type(f["sign"]) is int
        assert all(type(f[k]) is float for k in ("coef", "mean", "scale"))
    with pytest.raises(ValueError):
        to_linear_v1("fixture_lin", VERSION, 0.0, [FEATURES[0] | {"scale": 0}], {})
    with pytest.raises(ValueError):
        to_linear_v1("fixture_lin", VERSION, 0.0, [FEATURES[0] | {"scale": -1.0}], {})
    with pytest.raises(ValueError):
        to_linear_v1("fixture_lin", VERSION, 0.0, [FEATURES[0] | {"sign": 2}], {})


def test_linear_raw_matches_scikit_learn() -> None:
    rng = numpy.random.default_rng(SEED)
    means = numpy.array([0.5, 0.3, 0.05, 10.0])
    scales = numpy.array([0.25, 0.45, 0.2, 3.0])
    x = means + scales * rng.standard_normal((300, 4))
    sample_mean = x.mean(axis=0)
    sample_scale = x.std(axis=0, ddof=0)
    z = (x - sample_mean) / sample_scale
    p = 1.0 / (1.0 + numpy.exp(-(-0.5 + 2.0 * z[:, 0] - 1.0 * z[:, 1] + 0.5 * z[:, 2])))
    y = (rng.random(300) < p).astype(int)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        fit = LogisticRegression(C=1.0, max_iter=1000, tol=1e-8).fit(z, y)
    names = ["f1", "f2", "f3", "f4"]
    model = to_linear_v1(
        "fixture_lin",
        VERSION,
        float(fit.intercept_[0]),
        [
            {"name": n, "coef": float(fit.coef_[0][j]), "mean": float(sample_mean[j]), "scale": float(sample_scale[j]), "sign": 0}
            for j, n in enumerate(names)
        ],
        {},
    )
    expected = fit.decision_function(z[:50])
    for i in range(50):
        row = {n: float(x[i, j]) for j, n in enumerate(names)}
        assert abs(linear_raw(model, row) - float(expected[i])) <= 1e-12
        assert linear_predict(model, row) == 1.0 / (1.0 + math.exp(-linear_raw(model, row)))


def test_a_missing_value_adds_nothing() -> None:
    model = to_linear_v1("fixture_lin", VERSION, -1.0, FEATURES, {})
    full = {"name_sim": 0.92, "same_office": 0.3, "suffix_conflict": 1.0}
    without = {"name_sim": 0.92, "suffix_conflict": 1.0}
    assert linear_raw(model, without) == linear_raw(model, full)
    assert linear_raw(model, without | {"same_office": None}) == linear_raw(model, full)
    assert linear_raw(model, without | {"same_office": float("nan")}) == linear_raw(model, full)


def test_the_hand_built_values() -> None:
    model = to_linear_v1("fixture_lin", VERSION, -1.0, FEATURES, {})
    assert abs(linear_raw(model, {"name_sim": 0.92, "same_office": 1, "suffix_conflict": 0}) - 8.553333333333335) <= 1e-12
    assert abs(linear_raw(model, {"name_sim": 0.45, "same_office": None, "suffix_conflict": 1}) - -11.299999999999997) <= 1e-12
