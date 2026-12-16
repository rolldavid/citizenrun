import re
from typing import Any

import lightgbm

# The objectives the TypeScript evaluator scores (D-289, L-gbdt-format).
_OBJECTIVE = re.compile(r"^(binary sigmoid:[0-9]+(\.[0-9]+)?|regression|quantile)$")
_MISSING_TYPES = ("None", "Zero", "NaN")


def _node(n: dict[str, Any]) -> dict[str, Any]:
    # A linear tree's leaves carry these keys; the slim format refuses them instead of dropping them (D-289).
    if "leaf_const" in n or "leaf_coeff" in n:
        raise ValueError("linear trees are not supported")
    if "split_feature" not in n:
        return {"leaf_value": float(n["leaf_value"])}
    decision_type = n["decision_type"]
    if decision_type == "<=":
        threshold: float | list[int] = float(n["threshold"])
    elif decision_type == "==":
        threshold = [int(c) for c in str(n["threshold"]).split("||")]
    else:
        raise ValueError("unsupported decision type")
    missing_type = n["missing_type"]
    if missing_type not in _MISSING_TYPES:
        raise ValueError("unsupported missing type")
    return {
        "split_feature": int(n["split_feature"]),
        "decision_type": decision_type,
        "threshold": threshold,
        "default_left": bool(n["default_left"]),
        "missing_type": missing_type,
        "left_child": _node(n["left_child"]),
        "right_child": _node(n["right_child"]),
    }


def to_gbdt_v1(
    booster: Any,
    name: str,
    version: str,
    categories: dict[str, list[str]],
    quantile_alpha: float | None,
    *,
    expected_feature_names: list[str],
) -> dict[str, Any]:
    """The gbdt-v1 model file of a trained booster (ML-slim-export); ValueError for a model the format refuses."""
    d = booster.dump_model()
    if d["num_tree_per_iteration"] != 1:
        raise ValueError("more than one tree per iteration")
    if d["average_output"]:
        raise ValueError("averaged output")
    objective = d["objective"]
    if not isinstance(objective, str) or _OBJECTIVE.match(objective) is None:
        raise ValueError("unsupported objective")
    feature_names = list(d["feature_names"])
    if feature_names != list(expected_feature_names):
        raise ValueError("feature names differ from the spec")
    unknown = [f for f in categories if f not in feature_names]
    if unknown:
        raise ValueError("a categorical feature is not a model feature")
    sigmoid = float(objective.split("sigmoid:", 1)[1]) if objective.startswith("binary") else None
    return {
        "format": "gbdt-v1",
        "name": name,
        "version": version,
        "lightgbm_version": lightgbm.__version__,
        "objective": objective,
        "sigmoid": sigmoid,
        "quantile_alpha": float(quantile_alpha) if objective == "quantile" and quantile_alpha is not None else None,
        "num_tree_per_iteration": 1,
        "average_output": False,
        "feature_names": feature_names,
        "categories": {f: list(categories[f]) for f in feature_names if f in categories},
        "trees": [_node(t["tree_structure"]) for t in d["tree_info"]],
    }
