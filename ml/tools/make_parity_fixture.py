"""Trains four small models on synthetic data and writes the tree-evaluator parity fixtures (ML-parity-fixture-tool).

    uv run --directory ml python -m tools.make_parity_fixture

Every value is drawn from one seeded generator; nothing comes from an export (D-290).
"""

import json
import sys
import warnings
from typing import Any

import lightgbm as lgb
import numpy
from sklearn.linear_model import LogisticRegression

from citizenrun_ml.constants import LGB_COMMON, REPO, SEED
from citizenrun_ml.jsonio import write_json
from citizenrun_ml.linear import to_linear_v1
from citizenrun_ml.log import emit, silence_lightgbm
from citizenrun_ml.parity import parity_rows, write_parity
from citizenrun_ml.slim import to_gbdt_v1

OUT = REPO / "packages/shared/src/gbdt/__fixtures__"
VERSION = "20261115-0000000"
N = 2000
ROUNDS = 50
FIXTURE_PARAMS = {**LGB_COMMON, "num_leaves": 15}
NAMES = ("fixture_binary", "fixture_regression", "fixture_quantile", "fixture_linear")
FILES = tuple(f"{name}.{kind}.json" for name in NAMES for kind in ("model", "parity"))

BINARY_FEATURES = ["x1", "x2", "x3", "x4", "x5", "x6", "cat"]
BINARY_CATEGORIES = {"cat": ["a", "b", "c", "d", "e"]}
TREE_FEATURES = ["x1", "x2", "x3", "x4"]
LINEAR_FEATURES = ["f1", "f2", "f3", "f4", "f5"]
LINEAR_MEANS = numpy.array([0.5, 0.3, 0.05, 10.0, -2.0])
LINEAR_SCALES = numpy.array([0.25, 0.45, 0.2, 3.0, 1.0])


def _foreign_files() -> list[str]:
    """The files of the eight names that this tool did not write: their version is not VERSION."""
    foreign: list[str] = []
    for file in FILES:
        path = OUT / file
        if not path.exists():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            version = data["model"]["version"] if file.endswith(".parity.json") else data["version"]
        except (ValueError, KeyError, TypeError):
            version = None
        if version != VERSION:
            foreign.append(file)
    return foreign


def _rows(x: numpy.ndarray, names: list[str], integer: frozenset[str] = frozenset()) -> list[dict[str, Any]]:
    """Each row as a feature dict, a NaN value absent."""
    rows: list[dict[str, Any]] = []
    for values in x:
        row: dict[str, Any] = {}
        for name, value in zip(names, values, strict=True):
            if numpy.isnan(value):
                continue
            row[name] = int(value) if name in integer else float(value)
        rows.append(row)
    return rows


def _booster(x: numpy.ndarray, y: numpy.ndarray, names: list[str], params: dict[str, Any], categorical: list[str]) -> Any:
    return lgb.train(
        params,
        lgb.Dataset(x, label=y, feature_name=names, categorical_feature=categorical, free_raw_data=False),
        num_boost_round=ROUNDS,
    )


def _tree_fixture(
    name: str,
    x: numpy.ndarray,
    y: numpy.ndarray,
    names: list[str],
    params: dict[str, Any],
    categories: dict[str, list[str]],
    quantile_alpha: float | None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    booster = _booster(x, y, names, params, list(categories))
    model = to_gbdt_v1(booster, name, VERSION, categories, quantile_alpha, expected_feature_names=names)
    spec = {"feature_names": names, "categories": categories}
    return model, parity_rows(booster, spec, _rows(x, names, frozenset(categories)))


def build() -> dict[str, tuple[dict[str, Any], list[dict[str, Any]]]]:
    """The four fixtures, drawn in table order from one generator."""
    rng = numpy.random.default_rng(SEED)
    out: dict[str, tuple[dict[str, Any], list[dict[str, Any]]]] = {}

    # fixture_binary
    x = rng.random((N, 6))
    x[rng.random(N) < 0.2, 0] = numpy.nan
    x[rng.random(N) < 0.2, 1] = numpy.nan
    cat = rng.integers(0, 4, N)
    y = (x[:, 2] + 0.5 * x[:, 3] + 0.3 * numpy.isin(cat, [1, 2]) + rng.normal(0, 0.3, N) > 0.9).astype(numpy.int64)
    xb = numpy.column_stack([x, cat.astype(numpy.float64)])
    out["fixture_binary"] = _tree_fixture(
        "fixture_binary", xb, y, BINARY_FEATURES, {**FIXTURE_PARAMS, "objective": "binary"}, BINARY_CATEGORIES, None
    )

    # fixture_regression
    x = numpy.round(rng.random((N, 4)), 2)
    y = 3 * x[:, 0] - 2 * x[:, 1] + x[:, 2] * x[:, 3] + rng.normal(0, 0.1, N)
    out["fixture_regression"] = _tree_fixture(
        "fixture_regression",
        x,
        y,
        TREE_FEATURES,
        {**FIXTURE_PARAMS, "objective": "regression", "zero_as_missing": True},
        {},
        None,
    )

    # fixture_quantile
    x = rng.random((N, 4))
    y = 3 * x[:, 0] - 2 * x[:, 1] + x[:, 2] * x[:, 3] + rng.normal(0, 0.3, N)
    out["fixture_quantile"] = _tree_fixture(
        "fixture_quantile", x, y, TREE_FEATURES, {**FIXTURE_PARAMS, "objective": "quantile", "alpha": 0.9}, {}, 0.9
    )

    # fixture_linear
    f = LINEAR_MEANS + LINEAR_SCALES * rng.standard_normal((N, 5))
    z = (f - LINEAR_MEANS) / LINEAR_SCALES
    logit = -1 + 4 * z[:, 0] + 1.5 * z[:, 1] - 2 * z[:, 2] + 0.5 * z[:, 3]
    y = (rng.random(N) < 1 / (1 + numpy.exp(-logit))).astype(numpy.int64)
    mean = f.mean(axis=0)
    scale = f.std(axis=0, ddof=0)
    fit = LogisticRegression(C=1.0, max_iter=1000, tol=1e-8).fit((f - mean) / scale, y)
    features = [
        {"name": n, "coef": float(fit.coef_[0][j]), "mean": float(mean[j]), "scale": float(scale[j]), "sign": 0}
        for j, n in enumerate(LINEAR_FEATURES)
    ]
    linear = to_linear_v1("fixture_linear", VERSION, float(fit.intercept_[0]), features, {})
    spec = {"feature_names": LINEAR_FEATURES, "categories": {}}
    out["fixture_linear"] = (linear, parity_rows(linear, spec, _rows(f, LINEAR_FEATURES)))
    return out


def main() -> int:
    """Writes the eight fixture files; exits 1 and writes nothing when a file of those names is not its own."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        silence_lightgbm()
        foreign = _foreign_files()
        if foreign:
            for file in foreign:
                emit("fixture.refused", file=file)
            return 1
        fixtures = build()
        for name, (model, rows) in fixtures.items():
            write_json(OUT / f"{name}.model.json", model)
            write_parity(OUT / f"{name}.parity.json", name, VERSION, rows)
        emit("fixture.done", files=len(FILES))
    return 0


if __name__ == "__main__":
    sys.exit(main())
