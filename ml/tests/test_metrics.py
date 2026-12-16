import platform
import re

from conftest import FeedExport

from citizenrun_ml.constants import LGB_COMMON, LGB_ROUNDS
from citizenrun_ml.metrics import build_metrics, utc_now_text

KEYS = [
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
GIT_SHA = "fedcba9876543210fedcba9876543210fedcba98"


def metrics_for(manifest: dict) -> dict:
    return build_metrics(
        name="feed_engage",
        version="20270117-fedcba9",
        git_sha=GIT_SHA,
        manifest=manifest,
        trained_at="2027-01-17T11:00:00Z",
        params=LGB_COMMON | {"objective": "binary", "num_boost_round": LGB_ROUNDS},
        rows_train=480,
        rows_valid=120,
        evaluation={"valid_logloss": 0.6, "valid_auc": None, "train_positive_rate": 0.3},
        gate={"impressions": 600, "weekly_users": 60, "data_gate": False},
    )


def test_metrics_record_their_origin(feed_export: FeedExport) -> None:
    metrics = metrics_for(feed_export.manifest)
    assert list(metrics) == KEYS
    assert metrics["format"] == "metrics-v1"
    assert metrics["name"] == "feed_engage"
    assert metrics["version"] == "20270117-fedcba9"
    assert metrics["git_sha"] == GIT_SHA
    assert metrics["lightgbm_version"] == "4.7.0"
    assert metrics["python_version"] == platform.python_version()
    assert list(metrics["export"]) == ["export_id", "created_at", "commit", "files"]
    assert metrics["export"]["export_id"] == "fixture-export"
    assert metrics["export"]["created_at"] == feed_export.manifest["created_at"]
    assert metrics["export"]["commit"] == feed_export.manifest["commit"]
    assert metrics["export"]["files"] == feed_export.manifest["files"]
    assert metrics["trained_at"] == "2027-01-17T11:00:00Z"
    assert metrics["seed"] == 20261115
    assert list(metrics["params"])[-2:] == ["objective", "num_boost_round"]
    assert metrics["params"]["num_boost_round"] == 300
    assert metrics["rows"] == {"train": 480, "valid": 120}
    assert metrics["eval"]["valid_auc"] is None
    assert metrics["gate"]["data_gate"] is False


def test_a_null_commit_is_copied(feed_export: FeedExport) -> None:
    metrics = metrics_for(feed_export.manifest | {"commit": None})
    assert metrics["export"]["commit"] is None


def test_utc_now_text() -> None:
    assert re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", utc_now_text())
