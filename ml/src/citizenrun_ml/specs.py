import json
from typing import Any

from citizenrun_ml.constants import REPO


def load_specs() -> dict[str, Any]:
    """The parsed model-specs.json: the feature names and category lists of every trained model (ML-specs)."""
    with (REPO / "packages/shared/src/model-specs.json").open("r", encoding="utf-8") as f:
        return json.load(f)


def load_ease_weights() -> dict[str, Any]:
    """The parsed ease-weights.json."""
    with (REPO / "packages/shared/src/scoring/ease-weights.json").open("r", encoding="utf-8") as f:
        return json.load(f)


def feed_spec(name: str) -> dict[str, Any]:
    """`{feature_names, categories}` of one model name; KeyError for a name the specs do not hold."""
    model = load_specs()["models"][name]
    return {"feature_names": list(model["feature_names"]), "categories": dict(model["categories"])}
