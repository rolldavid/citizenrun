import argparse
import math
import re
import sys
import warnings
from dataclasses import dataclass
from pathlib import Path
from typing import NoReturn

import numpy
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import log_loss, roc_auc_score

from citizenrun_ml.constants import MIN_ROWS, SEED
from citizenrun_ml.export import load_manifest, read_ndjson_gz
from citizenrun_ml.jsonio import write_json
from citizenrun_ml.linear import linear_predict, to_linear_v1
from citizenrun_ml.log import emit, silence_lightgbm
from citizenrun_ml.metrics import build_metrics, utc_now_text
from citizenrun_ml.parity import parity_rows, write_parity
from citizenrun_ml.specs import load_specs
from citizenrun_ml.split import split_rows

MODEL = "filing_matcher"  # ML-train-matcher
LABELS: dict[str, int] = {"matched": 1, "created": 0}  # ML-train-matcher: rejected rows are not used
DECISIONS_GATE = 500  # ML-train-matcher
FIT_PARAMS: dict[str, float | int] = {"C": 1.0, "max_iter": 1000, "tol": 1e-8}  # ML-train-matcher, ML-metrics

MATCHER_FILE = "matcher.ndjson.gz"
_VERSION = re.compile(r"^[0-9]{8}-[0-9a-f]{7}$")  # L-gbdt-format
_GIT_SHA = re.compile(r"^[0-9a-f]{40}$")


class _ArgumentError(Exception):
    pass


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        raise _ArgumentError()


def _parse_args(argv: list[str]) -> argparse.Namespace:
    parser = _Parser(prog="citizenrun_ml.train_matcher", add_help=False, allow_abbrev=False)
    parser.add_argument("--export", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--git-sha", required=True)
    args = parser.parse_args(argv)
    if (
        args.export == ""
        or args.out == ""
        or _VERSION.match(args.version) is None
        or _GIT_SHA.match(args.git_sha) is None
    ):
        raise _ArgumentError()
    return args


def feature_value(value: object) -> float | None:
    """A stored feature as a number: true and false are 1.0 and 0.0, a finite number is itself, anything else is
    null (ML-train-matcher)."""
    if isinstance(value, bool):  # before int: True is an int in Python
        return 1.0 if value else 0.0
    if isinstance(value, (int, float)) and math.isfinite(float(value)):
        return float(value)
    return None


@dataclass(frozen=True)
class MatcherRows:
    x: numpy.ndarray  # float64, shape (n, features), spec order, nan for a null
    y: numpy.ndarray  # int64 labels, 1 matched, 0 created


def usable_rows(lines: list[dict], feature_names: list[str]) -> MatcherRows:
    """The admin decisions of the export that matched or created a person. A line whose features is not an object
    has every feature null and is still a row (ML-train-matcher)."""
    vectors: list[list[float]] = []
    labels: list[int] = []
    for line in lines:
        label = LABELS.get(line.get("resolution"))
        if label is None:
            continue
        features = line.get("features")
        if not isinstance(features, dict):
            features = {}
        values = [feature_value(features.get(name)) for name in feature_names]
        vectors.append([numpy.nan if v is None else v for v in values])
        labels.append(label)
    return MatcherRows(
        x=numpy.array(vectors, dtype=numpy.float64).reshape(len(labels), len(feature_names)),
        y=numpy.array(labels, dtype=numpy.int64),
    )


def fill_values(x_train: numpy.ndarray) -> numpy.ndarray:
    """Per feature, the mean of the training rows' known values, or 0.0 when none is known (ML-train-matcher)."""
    out = numpy.zeros(x_train.shape[1], dtype=numpy.float64)
    for j in range(x_train.shape[1]):
        known = x_train[~numpy.isnan(x_train[:, j]), j]
        if len(known) > 0:
            out[j] = known.mean()
    return out


def standardisation(x_filled: numpy.ndarray) -> tuple[numpy.ndarray, numpy.ndarray]:
    """Per feature, the mean and the population standard deviation, 1.0 when that is 0 (ML-train-matcher)."""
    mean = x_filled.mean(axis=0)
    scale = x_filled.std(axis=0, ddof=0)
    return mean, numpy.where(scale == 0, 1.0, scale)


def data_rows(x: numpy.ndarray, feature_names: list[str]) -> list[dict]:
    """One {feature: float} dict per row; a null feature is absent, as the app's evaluator sees it (L-linear-eval)."""
    return [
        {name: float(v) for name, v in zip(feature_names, row, strict=True) if not math.isnan(v)} for row in x
    ]


def evaluate(model: dict, rows: list[dict], y: numpy.ndarray) -> dict:
    """The validation log loss and AUC, both null with no rows or with one label value among them."""
    if len(rows) == 0 or len(numpy.unique(y)) < 2:
        return {"valid_logloss": None, "valid_auc": None}
    p = [linear_predict(model, row) for row in rows]
    return {
        "valid_logloss": float(log_loss(y, p, labels=[0, 1])),
        "valid_auc": float(roc_auc_score(y, p)),
    }


class _Skip(Exception):
    def __init__(self, reason: str, rows: int) -> None:
        super().__init__(reason)
        self.reason = reason
        self.rows = rows


class _Failure(Exception):
    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def _train(export_dir: Path, out_dir: Path, version: str, git_sha: str, trained_at: str) -> None:
    spec = load_specs()["models"][MODEL]
    names: list[str] = spec["feature_names"]
    manifest = load_manifest(export_dir)
    if not any(isinstance(f, dict) and f.get("name") == MATCHER_FILE for f in manifest["files"]):
        raise _Skip("missing_file", 0)

    rows = usable_rows(list(read_ndjson_gz(export_dir / MATCHER_FILE)), names)
    n = len(rows.y)
    if n < MIN_ROWS["matcher"]:
        raise _Skip("too_few_rows", n)
    if len(numpy.unique(rows.y)) < 2:
        raise _Skip("one_class", n)

    valid = split_rows(n, numpy.random.default_rng(SEED))
    x_train = rows.x[~valid]
    x_filled = numpy.where(numpy.isnan(x_train), fill_values(x_train), x_train)
    mean, scale = standardisation(x_filled)
    clf = LogisticRegression(**FIT_PARAMS)  # the default is the L2 fit with C (D-290)
    clf.fit((x_filled - mean) / scale, rows.y[~valid])

    intercept = float(clf.intercept_[0])
    features = [
        {
            "name": name,
            "coef": float(clf.coef_[0][j]),
            "mean": float(mean[j]),
            "scale": float(scale[j]),
            "sign": 0,
        }
        for j, name in enumerate(names)
    ]
    try:
        provisional = to_linear_v1(MODEL, version, intercept, features, {})
        evaluation = evaluate(provisional, data_rows(rows.x[valid], names), rows.y[valid])
        model = to_linear_v1(MODEL, version, intercept, features, evaluation)
    except ValueError as error:
        raise _Failure("export_rejected") from error

    rows_train = int((~valid).sum())
    rows_valid = int(valid.sum())
    metrics = build_metrics(
        name=MODEL,
        version=version,
        git_sha=git_sha,
        manifest=manifest,
        trained_at=trained_at,
        params=dict(FIT_PARAMS),
        rows_train=rows_train,
        rows_valid=rows_valid,
        evaluation=evaluation,
        gate={"decisions": n, "decisions_gate": n >= DECISIONS_GATE},
    )
    parity = parity_rows(model, spec, data_rows(rows.x, names))

    folder = out_dir / MODEL / version
    write_json(folder / "model.json", model)
    write_json(folder / "metrics.json", metrics)
    write_parity(folder / "parity.json", MODEL, version, parity)
    emit("train.done", name=MODEL, version=version, rows_train=rows_train, rows_valid=rows_valid, trees=None)


def _run(argv: list[str]) -> int:
    trained_at = utc_now_text()
    try:
        args = _parse_args(argv)
    except _ArgumentError:
        emit("train.error", name=MODEL, reason="bad_version")
        return 2
    try:
        _train(Path(args.export), Path(args.out), args.version, args.git_sha, trained_at)
    except _Skip as skip:
        emit("train.skip", name=MODEL, reason=skip.reason, rows=skip.rows)
        return 0
    except _Failure as failure:
        emit("train.error", name=MODEL, reason=failure.reason)
        return 1
    except Exception:
        # A fit that refuses its rows, or a line that is not the export's shape; the exception's text can quote a
        # row value, so only the reason is written (D-290, ML-log).
        emit("train.error", name=MODEL, reason="fit_failed")
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    """Fits the filing matcher (ML-train-matcher). 0 done or skipped, 1 failed, 2 bad arguments."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        silence_lightgbm()
        return _run(list(sys.argv[1:] if argv is None else argv))


if __name__ == "__main__":
    sys.exit(main())
