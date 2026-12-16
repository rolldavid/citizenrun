import argparse
import math
import re
import sys
import warnings
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any, NoReturn

import lightgbm as lgb
import numpy
from sklearn.metrics import log_loss, roc_auc_score

from citizenrun_ml.constants import FEED_MODELS, LGB_COMMON, LGB_ROUNDS, MIN_ROWS, SEED
from citizenrun_ml.export import load_manifest, read_ndjson_gz
from citizenrun_ml.jsonio import write_json
from citizenrun_ml.log import emit, silence_lightgbm
from citizenrun_ml.metrics import build_metrics, utc_now_text
from citizenrun_ml.parity import parity_rows, write_parity
from citizenrun_ml.slim import to_gbdt_v1
from citizenrun_ml.specs import feed_spec
from citizenrun_ml.split import split_by_key

FEED_FILE = "feed.ndjson.gz"
_VERSION = re.compile(r"^[0-9]{8}-[0-9a-f]{7}$")  # L-gbdt-format
_GIT_SHA = re.compile(r"^[0-9a-f]{40}$")
# The data part of the feed ranker's gate (ML-train-feed).
GATE_IMPRESSIONS = 200_000
GATE_WEEKLY_USERS = 1_000
WEEK_DAYS_BEFORE = 6  # the week is the export's UTC day and the six before it


class _ArgumentError(Exception):
    pass


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        raise _ArgumentError()


def _parse_args(argv: list[str]) -> argparse.Namespace:
    parser = _Parser(prog="citizenrun_ml.train_feed", add_help=False, allow_abbrev=False)
    parser.add_argument("--model", required=True)
    parser.add_argument("--export", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--git-sha", required=True)
    args = parser.parse_args(argv)
    if (
        args.model not in FEED_MODELS
        or args.export == ""
        or args.out == ""
        or _VERSION.match(args.version) is None
        or _GIT_SHA.match(args.git_sha) is None
    ):
        raise _ArgumentError()
    return args


def _named_model(argv: list[str]) -> str | None:
    """The --model value when it names a feed model, for the error line of an argument error; else None."""
    for i, arg in enumerate(argv):
        if arg == "--model" and i + 1 < len(argv):
            value = argv[i + 1]
        elif arg.startswith("--model="):
            value = arg[len("--model=") :]
        else:
            continue
        return value if value in FEED_MODELS else None
    return None


class _Skip(Exception):
    def __init__(self, reason: str, rows: int) -> None:
        super().__init__(reason)
        self.reason = reason
        self.rows = rows


class _Failure(Exception):
    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def _created_day(manifest: dict[str, Any]) -> date:
    text = str(manifest["created_at"])
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    created = datetime.fromisoformat(text)
    if created.tzinfo is None:
        created = created.replace(tzinfo=UTC)
    return created.astimezone(UTC).date()


def _valid_scores(y: numpy.ndarray, p: numpy.ndarray) -> tuple[float | None, float | None]:
    """valid_logloss and valid_auc; both None without validation rows or with one label value among them."""
    if len(y) == 0 or len(numpy.unique(y)) < 2:
        return None, None
    return float(log_loss(y, p, labels=[0, 1])), float(roc_auc_score(y, p))


def _train(model: str, export_dir: Path, out_dir: Path, version: str, git_sha: str, trained_at: str) -> None:
    spec = feed_spec(model)
    names: list[str] = spec["feature_names"]
    manifest = load_manifest(export_dir)
    if not any(isinstance(f, dict) and f.get("name") == FEED_FILE for f in manifest["files"]):
        raise _Skip("missing_file", 0)

    label = FEED_MODELS[model]
    vectors: list[list[float]] = []
    labels: list[int] = []
    groups: list[str] = []
    days: list[date] = []
    data_rows: list[dict[str, Any]] = []
    for line in read_ndjson_gz(export_dir / FEED_FILE):
        features = line["features"]
        if not isinstance(features, dict):
            raise ValueError("features is not an object")
        vectors.append([float(features[name]) if name in features else math.nan for name in names])
        labels.append(int(line[label]))
        groups.append(str(line["group"]))
        days.append(date.fromisoformat(str(line["day"])))
        data_rows.append({name: features[name] for name in names if name in features})

    n = len(labels)
    if n < MIN_ROWS["feed"]:
        raise _Skip("too_few_rows", n)
    y = numpy.array(labels, dtype=numpy.int64)
    if len(numpy.unique(y)) < 2:
        raise _Skip("one_class", n)

    x = numpy.array(vectors, dtype=numpy.float64).reshape(n, len(names))
    valid_keys = split_by_key(groups, numpy.random.default_rng(SEED))
    valid = numpy.array([g in valid_keys for g in groups], dtype=bool)
    x_train, y_train = x[~valid], y[~valid]
    x_valid, y_valid = x[valid], y[valid]
    if len(numpy.unique(y_train)) < 2:
        raise _Skip("one_class", n)

    params = {**LGB_COMMON, "objective": "binary"}
    try:
        booster = lgb.train(
            params,
            lgb.Dataset(
                x_train,
                label=y_train,
                feature_name=names,
                categorical_feature=[name for name in names if name in spec["categories"]],
                free_raw_data=False,
            ),
            num_boost_round=LGB_ROUNDS,
        )
    except Exception as error:
        raise _Failure("fit_failed") from error

    try:
        model_file = to_gbdt_v1(booster, model, version, spec["categories"], None, expected_feature_names=names)
    except ValueError as error:
        raise _Failure("export_rejected") from error

    p_valid = booster.predict(x_valid) if len(y_valid) > 0 else numpy.zeros(0)
    valid_logloss, valid_auc = _valid_scores(y_valid, p_valid)
    evaluation = {
        "valid_logloss": valid_logloss,
        "valid_auc": valid_auc,
        "train_positive_rate": float(numpy.mean(y_train)),
    }
    week_start = _created_day(manifest) - timedelta(days=WEEK_DAYS_BEFORE)
    weekly_users = len({g for g, d in zip(groups, days, strict=True) if d >= week_start})
    gate = {
        "impressions": n,
        "weekly_users": weekly_users,
        "data_gate": n >= GATE_IMPRESSIONS and weekly_users >= GATE_WEEKLY_USERS,
    }
    metrics = build_metrics(
        name=model,
        version=version,
        git_sha=git_sha,
        manifest=manifest,
        trained_at=trained_at,
        params={**params, "num_boost_round": LGB_ROUNDS},
        rows_train=len(y_train),
        rows_valid=len(y_valid),
        evaluation=evaluation,
        gate=gate,
    )
    parity = parity_rows(booster, spec, data_rows)

    folder = out_dir / model / version
    write_json(folder / "model.json", model_file)
    write_json(folder / "metrics.json", metrics)
    write_parity(folder / "parity.json", model, version, parity)
    emit(
        "train.done",
        name=model,
        version=version,
        rows_train=len(y_train),
        rows_valid=len(y_valid),
        trees=booster.num_trees(),
    )


def _run(argv: list[str]) -> int:
    trained_at = utc_now_text()
    try:
        args = _parse_args(argv)
    except _ArgumentError:
        emit("train.error", name=_named_model(argv), reason="bad_version")
        return 2
    model: str = args.model
    try:
        _train(model, Path(args.export), Path(args.out), args.version, args.git_sha, trained_at)
    except _Skip as skip:
        emit("train.skip", name=model, reason=skip.reason, rows=skip.rows)
        return 0
    except _Failure as failure:
        emit("train.error", name=model, reason=failure.reason)
        return 1
    except Exception:
        # A line that does not parse or a feature that is not a number; the exception's text can quote a row
        # value, so only the reason is written (D-290, ML-log).
        emit("train.error", name=model, reason="fit_failed")
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    """Trains one of the feed ranker's three classifiers (ML-train-feed). 0 done or skipped, 1 failed, 2 bad
    arguments."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        silence_lightgbm()
        return _run(list(sys.argv[1:] if argv is None else argv))


if __name__ == "__main__":
    sys.exit(main())
