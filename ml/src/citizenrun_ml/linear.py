import math
from collections.abc import Mapping, Sequence
from typing import Any


def to_linear_v1(
    name: str,
    version: str,
    intercept: float,
    features: Sequence[Mapping[str, Any]],
    metrics: Mapping[str, Any],
) -> dict[str, Any]:
    """The linear-v1 model file (ML-linear-export); ValueError for a scale not above 0 or a sign outside -1, 0, 1."""
    out_features = []
    for f in features:
        scale = float(f["scale"])
        if not scale > 0:
            raise ValueError("scale must be above 0")
        sign = f["sign"]
        if isinstance(sign, bool) or int(sign) != sign or int(sign) not in (-1, 0, 1):
            raise ValueError("sign must be -1, 0 or 1")
        out_features.append(
            {
                "name": str(f["name"]),
                "coef": float(f["coef"]),
                "mean": float(f["mean"]),
                "scale": scale,
                "sign": int(sign),
            }
        )
    return {
        "format": "linear-v1",
        "name": name,
        "version": version,
        "link": "logit",
        "intercept": float(intercept),
        "features": out_features,
        "metrics": dict(metrics),
    }


def linear_raw(model: Mapping[str, Any], row: Mapping[str, Any]) -> float:
    """intercept + sum of coef x (x - mean) / scale over the features in order, in float64; an absent value adds 0."""
    z = float(model["intercept"])
    for f in model["features"]:
        value = row.get(f["name"])
        if value is None:
            continue
        x = float(value)
        if math.isnan(x):
            continue
        z += float(f["coef"]) * (x - float(f["mean"])) / float(f["scale"])
    return z


def linear_predict(model: Mapping[str, Any], row: Mapping[str, Any]) -> float:
    """1 / (1 + exp(-linear_raw)) for the logit link."""
    return 1.0 / (1.0 + math.exp(-linear_raw(model, row)))
