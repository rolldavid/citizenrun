import platform
from datetime import UTC, datetime
from typing import Any

import lightgbm
import numpy
import scipy
import sklearn

from citizenrun_ml.constants import SEED


def utc_now_text() -> str:
    """The current UTC time as YYYY-MM-DDTHH:MM:SSZ."""
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_metrics(
    *,
    name: str,
    version: str,
    git_sha: str,
    manifest: dict[str, Any],
    trained_at: str,
    params: dict[str, Any],
    rows_train: int,
    rows_valid: int,
    evaluation: dict[str, Any],
    gate: dict[str, Any],
) -> dict[str, Any]:
    """The metrics-v1 file of one model, recording its origin (ML-metrics, D-290)."""
    return {
        "format": "metrics-v1",
        "name": name,
        "version": version,
        "git_sha": git_sha,
        "lightgbm_version": lightgbm.__version__,
        "sklearn_version": sklearn.__version__,
        "scipy_version": scipy.__version__,
        "numpy_version": numpy.__version__,
        "python_version": platform.python_version(),
        "export": {
            "export_id": manifest["export_id"],
            "created_at": manifest["created_at"],
            "commit": manifest["commit"],
            "files": [dict(f) for f in manifest["files"]],
        },
        "trained_at": trained_at,
        "seed": SEED,
        "params": dict(params),
        "rows": {"train": int(rows_train), "valid": int(rows_valid)},
        "eval": dict(evaluation),
        "gate": dict(gate),
    }
