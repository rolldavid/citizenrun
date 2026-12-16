import math
import warnings
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

import numpy

from citizenrun_ml.constants import SEED
from citizenrun_ml.jsonio import write_json
from citizenrun_ml.linear import linear_predict, linear_raw
from citizenrun_ml.log import silence_lightgbm

PARITY_ROWS = 200  # L-model-parity
DATA_ROWS = 140  # rows 0 to 139 come from the data unchanged; the rest are edge rows (ML-parity)

silence_lightgbm()


def _is_linear(model: Any) -> bool:
    return isinstance(model, Mapping) and model.get("format") == "linear-v1"


def _code(value: Any, listed: Sequence[str] | None) -> float:
    """The float a feature value scores as: a listed string is its code, an unlisted one NaN."""
    if value is None:
        return math.nan
    if isinstance(value, str):
        if listed is not None and value in listed:
            return float(listed.index(value))
        return math.nan
    return float(value)


def _thresholds(model: Any, feature_names: Sequence[str]) -> dict[str, float]:
    """The threshold edge value of each feature: for a tree model the first numerical split on it in a pre-order
    walk of the trees in tree order, else 0.5; for a linear model its mean."""
    if _is_linear(model):
        means = {f["name"]: float(f["mean"]) for f in model["features"]}
        return {name: means.get(name, 0.5) for name in feature_names}
    found: dict[int, float] = {}
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        dump = model.dump_model()
    for tree in dump["tree_info"]:
        stack = [tree["tree_structure"]]
        while stack:
            node = stack.pop()
            if "split_feature" not in node:
                continue
            index = int(node["split_feature"])
            if node["decision_type"] == "<=" and index not in found:
                found[index] = float(node["threshold"])
            stack.append(node["right_child"])
            stack.append(node["left_child"])
    return {name: found.get(i, 0.5) for i, name in enumerate(feature_names)}


def _edges(feature_names: Sequence[str], categories: Mapping[str, Sequence[str]]) -> list[tuple[str, str]]:
    edges: list[tuple[str, str]] = []
    for f in feature_names:
        if f in categories:
            edges.extend([(f, "missing"), (f, "negative"), (f, "unseen"), (f, "fractional")])
    for f in feature_names:
        if f not in categories:
            edges.extend([(f, "missing"), (f, "zero"), (f, "threshold")])
    return edges


def _apply(
    row: dict[str, Any],
    feature: str,
    edge: str,
    categories: Mapping[str, Sequence[str]],
    thresholds: Mapping[str, float],
) -> None:
    if edge == "missing":
        row.pop(feature, None)
    elif edge == "zero":
        row[feature] = 0.0
    elif edge == "threshold":
        row[feature] = thresholds[feature]
    elif edge == "negative":
        row[feature] = -1.0
    elif edge == "unseen":
        row[feature] = float(len(categories[feature]))
    elif edge == "fractional":
        code = _code(row.get(feature), categories.get(feature))
        row[feature] = 0.5 if math.isnan(code) else code + 0.5
    else:
        raise ValueError("unknown edge")


def _written(value: Any, listed: Sequence[str] | None) -> int | float | str | None:
    """A feature value as the parity file holds it: a listed category string stays a string, every other value
    a number; None when the value scores as missing and so is left out."""
    if value is None:
        return None
    if isinstance(value, str):
        return value if listed is not None and value in listed else None
    if isinstance(value, (bool, numpy.bool_)):
        return int(value)
    if isinstance(value, (int, numpy.integer)):
        return int(value)
    number = float(value)
    return None if math.isnan(number) else number


def parity_rows(model: Any, spec: Mapping[str, Any], data_rows: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """The 200 rows of a parity file, scored by the model itself in float64 (ML-parity)."""
    feature_names: list[str] = list(spec["feature_names"])
    categories: Mapping[str, Sequence[str]] = spec["categories"]
    if len(data_rows) == 0:
        raise ValueError("no rows to sample")
    rng = numpy.random.default_rng(SEED)
    idx = rng.choice(len(data_rows), size=PARITY_ROWS, replace=len(data_rows) < PARITY_ROWS)
    edges = _edges(feature_names, categories)
    thresholds = _thresholds(model, feature_names)

    rows: list[dict[str, Any]] = []
    for k in range(PARITY_ROWS):
        row = dict(data_rows[int(idx[k])])
        if k >= DATA_ROWS:
            feature, edge = edges[(k - DATA_ROWS) % len(edges)]
            _apply(row, feature, edge, categories, thresholds)
        features: dict[str, Any] = {}
        for f in feature_names:
            if f in row:
                value = _written(row[f], categories.get(f))
                if value is not None:
                    features[f] = value
        rows.append(features)

    if _is_linear(model):
        return [
            {"features": f, "raw": float(linear_raw(model, f)), "prediction": float(linear_predict(model, f))}
            for f in rows
        ]

    x = numpy.array(
        [[_code(f.get(name), categories.get(name)) for name in feature_names] for f in rows],
        dtype=numpy.float64,
    )
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        raw = model.predict(x, raw_score=True)
        prediction = model.predict(x)
    return [
        {"features": f, "raw": float(raw[i]), "prediction": float(prediction[i])} for i, f in enumerate(rows)
    ]


def write_parity(path: Path, name: str, version: str, rows: list[dict[str, Any]]) -> None:
    """Writes the parity-v1 file (L-model-parity)."""
    write_json(path, {"format": "parity-v1", "model": {"name": name, "version": version}, "rows": rows})
