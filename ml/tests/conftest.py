"""Shared fixtures: a synthetic training export drawn from one seeded generator, and a bucket stub.

No fixture touches a bucket or the network. Every value here is synthetic.
"""

import gzip
import hashlib
import io
import json
import warnings
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy
import pytest
from botocore.exceptions import ClientError

from citizenrun_ml import bucket
from citizenrun_ml.constants import LGB_COMMON, SEED
from citizenrun_ml.log import silence_lightgbm
from citizenrun_ml.specs import feed_spec

silence_lightgbm()

FIXTURE_LINES = 600
FIXTURE_GROUPS = 60
FIXTURE_EXPORT_ID = "fixture-export"
FIXTURE_CREATED_AT = "2027-01-17T10:30:00.000Z"
FIXTURE_DAY = date(2027, 1, 17)
FIXTURE_COMMIT = "0123456789abcdef0123456789abcdef01234567"

# Ranker inputs drawn as 0 or 1, and those drawn as an integer in 0..49; every other non-categorical input is a
# float in [0, 1).
FLAG_FEATURES = frozenset({"issue_starred", "is_video", "author_followed", "user_has_districts"})
COUNT_FEATURES = frozenset(
    {
        "ranked_likes",
        "ranked_comments",
        "ranked_reposts",
        "media_count",
        "user_issue_count",
        "user_starred_count",
        "days_to_deadline",
        "age_hours",
        "days_since_change",
    }
)


@dataclass(frozen=True)
class FeedExport:
    dir: Path
    lines: list[dict[str, Any]]
    manifest: dict[str, Any]


def feed_lines(n: int = FIXTURE_LINES) -> list[dict[str, Any]]:
    """The first n lines of the fixture export, in the shape of the export's feed lines."""
    spec = feed_spec("feed_engage")
    names: list[str] = spec["feature_names"]
    categories: dict[str, list[str]] = spec["categories"]
    rng = numpy.random.default_rng(SEED)
    groups = [rng.bytes(8).hex() for _ in range(FIXTURE_GROUPS)]
    lines: list[dict[str, Any]] = []
    for _ in range(max(n, 0)):
        group = groups[int(rng.integers(0, FIXTURE_GROUPS))]
        day = (FIXTURE_DAY - timedelta(days=1 + int(rng.integers(0, 14)))).isoformat()
        snapshot = rng.bytes(8).hex()
        session = rng.bytes(8).hex()
        code = int(rng.integers(0, 14))
        explore = bool(rng.random() < 0.1)
        position = int(rng.integers(0, 100))
        features: dict[str, Any] = {}
        for name in names:
            if not rng.random() < 0.9:
                continue
            if name == "card_type":
                features[name] = code
            elif name in categories:
                features[name] = int(rng.integers(0, len(categories[name])))
            elif name in FLAG_FEATURES:
                features[name] = int(rng.integers(0, 2))
            elif name in COUNT_FEATURES:
                features[name] = int(rng.integers(0, 50))
            else:
                features[name] = float(rng.random())
        engage = int(rng.random() < 0.3)
        deep = int(rng.random() < 0.1)
        hide = int(rng.random() < 0.05)
        dwell_ms = int(rng.integers(0, 60000))
        lines.append(
            {
                "group": group,
                "snapshot": snapshot,
                "session": session,
                "day": day,
                "card_type": categories["card_type"][code],
                "arm": "rules",
                "model_version": None,
                "explore": explore,
                "position": position,
                "features": features,
                "engage": engage,
                "deep": deep,
                "hide": hide,
                "dwell_ms": dwell_ms,
            }
        )
    return lines


def write_export(dir: Path, lines: list[dict[str, Any]]) -> dict[str, Any]:
    """Writes feed.ndjson.gz and manifest.json into dir and returns the manifest."""
    dir.mkdir(parents=True, exist_ok=True)
    text = "".join(json.dumps(line, separators=(",", ":")) + "\n" for line in lines)
    body = gzip.compress(text.encode("utf-8"), mtime=0)
    (dir / "feed.ndjson.gz").write_bytes(body)
    manifest = {
        "export_id": FIXTURE_EXPORT_ID,
        "created_at": FIXTURE_CREATED_AT,
        "window_days": 180,
        "commit": FIXTURE_COMMIT,
        "files": [
            {
                "name": "feed.ndjson.gz",
                "rows": len(lines),
                "bytes": len(body),
                "sha256": hashlib.sha256(body).hexdigest(),
            }
        ],
        "prefix": f"ml/exports/{FIXTURE_EXPORT_ID}/",
    }
    (dir / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")) + "\n", encoding="utf-8")
    return manifest


@pytest.fixture
def feed_export(tmp_path: Path) -> FeedExport:
    lines = feed_lines(FIXTURE_LINES)
    dir = tmp_path / "export"
    manifest = write_export(dir, lines)
    return FeedExport(dir=dir, lines=lines, manifest=manifest)


@pytest.fixture
def small_feed_export(tmp_path_factory: pytest.TempPathFactory) -> Callable[[int, dict[str, int] | None], Path]:
    def make(n: int, labels: dict[str, int] | None = None) -> Path:
        lines = feed_lines(n)
        if labels is not None:
            lines = [line | labels for line in lines]
        dir = tmp_path_factory.mktemp("small-export")
        write_export(dir, lines)
        return dir

    return make


def feed_matrix(lines: list[dict[str, Any]], feature_names: list[str]) -> numpy.ndarray:
    """The float64 matrix of the lines' features in feature_names order, NaN where absent."""
    return numpy.array(
        [[float(line["features"].get(name, numpy.nan)) for name in feature_names] for line in lines],
        dtype=numpy.float64,
    )


@dataclass(frozen=True)
class TrainedFeed:
    booster: lgb.Booster
    spec: dict[str, Any]
    rows: list[dict[str, Any]]


@pytest.fixture
def feed_booster(feed_export: FeedExport) -> TrainedFeed:
    """A 20-round binary booster on the fixture's engage label."""
    spec = feed_spec("feed_engage")
    names = spec["feature_names"]
    x = feed_matrix(feed_export.lines, names)
    y = numpy.array([line["engage"] for line in feed_export.lines], dtype=numpy.float64)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        train_set = lgb.Dataset(
            x,
            label=y,
            feature_name=names,
            categorical_feature=[n for n in names if n in spec["categories"]],
            free_raw_data=False,
        )
        booster = lgb.train(LGB_COMMON | {"objective": "binary"}, train_set, num_boost_round=20)
    rows = [dict(line["features"]) for line in feed_export.lines]
    return TrainedFeed(booster=booster, spec=spec, rows=rows)


class StubS3:
    """An in-memory stand-in for the S3 client: serves objects from a dict and records every call."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.calls: list[tuple[str, str, str]] = []

    def get_object(self, Bucket: str, Key: str) -> dict[str, Any]:
        self.calls.append(("get_object", Bucket, Key))
        if Key not in self.objects:
            raise ClientError({"Error": {"Code": "NoSuchKey", "Message": "missing"}}, "GetObject")
        return {"Body": io.BytesIO(self.objects[Key])}

    def head_object(self, Bucket: str, Key: str) -> dict[str, Any]:
        self.calls.append(("head_object", Bucket, Key))
        if Key not in self.objects:
            raise ClientError({"Error": {"Code": "404", "Message": "Not Found"}}, "HeadObject")
        return {"ContentLength": len(self.objects[Key])}

    def put_object(self, Bucket: str, Key: str, Body: bytes, ContentType: str) -> dict[str, Any]:
        self.calls.append(("put_object", Bucket, Key))
        self.objects[Key] = bytes(Body)
        return {}


@pytest.fixture
def stub_bucket(monkeypatch: pytest.MonkeyPatch) -> StubS3:
    """Replaces bucket.client and bucket.bucket_name: the DATA_* variables are still required, and the client is
    the in-memory stub."""
    stub = StubS3()
    require = bucket._require

    def client() -> StubS3:
        require(bucket._CLIENT_VARS)
        return stub

    def bucket_name() -> str:
        return require(("DATA_BUCKET",))["DATA_BUCKET"]

    monkeypatch.setattr(bucket, "client", client)
    monkeypatch.setattr(bucket, "bucket_name", bucket_name)
    return stub


@pytest.fixture
def fake_data_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Visibly fake DATA_* values; no test reaches a store."""
    monkeypatch.setenv("DATA_BUCKET", "test-bucket")
    monkeypatch.setenv("DATA_ENDPOINT", "http://stub.invalid")
    monkeypatch.setenv("DATA_REGION", "test-region")
    monkeypatch.setenv("DATA_ACCESS_KEY_ID", "test-access-key")
    monkeypatch.setenv("DATA_SECRET_ACCESS_KEY", "test-secret-key")
