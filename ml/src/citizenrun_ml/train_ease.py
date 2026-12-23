import argparse
import math
import re
import sys
import warnings
from dataclasses import dataclass
from pathlib import Path
from typing import Any, NoReturn

import numpy
import scipy.optimize
import scipy.special

from citizenrun_ml.constants import MIN_ROWS
from citizenrun_ml.export import load_manifest, read_ndjson_gz
from citizenrun_ml.jsonio import write_json
from citizenrun_ml.linear import to_linear_v1
from citizenrun_ml.log import emit, silence_lightgbm
from citizenrun_ml.metrics import build_metrics, utc_now_text
from citizenrun_ml.parity import parity_rows, write_parity
from citizenrun_ml.specs import feed_spec, load_ease_weights

EASE_MODEL = "ease_calibration"  # L-ease-calibration
LAUNCH_SIGNS: dict[str, int] = {  # L-ease-calibration, D-290: the launch weights' signs, in feature order
    "votes_to_win": -1,
    "uncontested": 1,
    "open_seat": 1,
    "margin": 1,
    "incumbent_cash": -1,
    "cash_advantage": -1,  # D-949
    "ballot_cost": -1,
    "deadline_pressure": -1,
}
ROW_KEY: dict[str, str] = {  # ML-train-ease: the ease_inputs row each feature reads
    "votes_to_win": "votes_to_win",
    "uncontested": "uncontested",
    "open_seat": "open_seat",
    "margin": "margin_pct",
    "incumbent_cash": "incumbent_cash",
    "cash_advantage": "cash_advantage",
    "ballot_cost": "ballot_cost",
    "deadline_pressure": "deadline_pressure",
}
L2 = 1.0  # ML-train-ease: 0.5 x sum of squared weights
FIT_OPTIONS = {"maxiter": 1000, "ftol": 1e-12, "gtol": 1e-10}  # ML-train-ease
FIT_PARAMS = {"method": "L-BFGS-B", "l2": L2, **FIT_OPTIONS}  # ML-metrics' params for ease_calibration, in this order

EASE_FILE = "ease.ndjson.gz"
CENTS_PER_DOLLAR = 100.0
BASIS_POINTS = 10_000.0  # L-ease cash_advantage
_VERSION = re.compile(r"^[0-9]{8}-[0-9a-f]{7}$")  # L-gbdt-format
_GIT_SHA = re.compile(r"^[0-9a-f]{40}$")


class _ArgumentError(Exception):
    pass


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        raise _ArgumentError()


def _parse_args(argv: list[str]) -> argparse.Namespace:
    parser = _Parser(prog="citizenrun_ml.train_ease", add_help=False, allow_abbrev=False)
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


def _known_value(row: Any) -> float | None:
    """The row's value when the input is known and a finite number (a boolean is not a number); else None."""
    if not isinstance(row, dict) or row.get("known") is not True:
        return None
    value = row.get("value")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    return number if math.isfinite(number) else None


def _feature(name: str, value: float, weights: dict[str, Any]) -> float:
    """L-ease's term of one known input divided by its weight."""
    if name == "votes_to_win":
        return math.log10(value) - float(weights["votes_neutral_log10"]) if value > 0 else 0.0
    if name == "margin":
        cap = float(weights["margin_cap_pct"])
        return 1.0 - min(value, cap) / cap
    if name == "incumbent_cash":  # the value is cents
        return min(math.log10(1.0 + value / CENTS_PER_DOLLAR) / float(weights["cash_log10_cap"]), 1.0)
    if name == "cash_advantage":  # the value is basis points (D-949)
        cap = float(weights["cash_advantage_cap"])
        return min(value / BASIS_POINTS, cap) / cap
    return value


def feature_values(ease_inputs: list[dict] | None, weights: dict) -> list[float]:
    """The calibration features of one line's stored Ease input rows, in LAUNCH_SIGNS order (ML-train-ease); an
    unknown input is 0.0, which adds nothing (L-ease). The lean row is never read."""
    rows: dict[Any, Any] = {}
    if isinstance(ease_inputs, list):
        rows = {r["key"]: r for r in ease_inputs if isinstance(r, dict) and "key" in r}
    out: list[float] = []
    for name in LAUNCH_SIGNS:
        value = _known_value(rows.get(ROW_KEY[name]))
        out.append(0.0 if value is None else float(_feature(name, value, weights)))
    return out


@dataclass(frozen=True)
class EaseRows:
    x: numpy.ndarray  # float64, shape (n, features), features in LAUNCH_SIGNS order, never nan
    y: numpy.ndarray  # float64 labels, 1.0 or 0.0
    data_rows: list[dict]  # one {feature: float} dict per row with every feature, for parity_rows


def usable_rows(lines: list[dict], feature_names: list[str], weights: dict) -> EaseRows:
    """The decided elections of the export: lines whose newcomer_won is true or false (ML-train-ease)."""
    vectors: list[list[float]] = []
    labels: list[float] = []
    data_rows: list[dict] = []
    for line in lines:
        won = line.get("newcomer_won")
        if not isinstance(won, bool):
            continue
        x = feature_values(line.get("ease_inputs"), weights)
        vectors.append(x)
        labels.append(1.0 if won else 0.0)
        data_rows.append({f: float(v) for f, v in zip(feature_names, x, strict=True)})
    n = len(labels)
    return EaseRows(
        x=numpy.array(vectors, dtype=numpy.float64).reshape(n, len(feature_names)),
        y=numpy.array(labels, dtype=numpy.float64),
        data_rows=data_rows,
    )


def ease_objective(theta: numpy.ndarray, x: numpy.ndarray, y: numpy.ndarray) -> float:
    """The summed log loss plus half the squared weights; the intercept is not penalised (ML-train-ease)."""
    w = theta[1:]
    z = theta[0] + x @ w
    return float(numpy.sum(numpy.logaddexp(0.0, z) - y * z) + 0.5 * L2 * numpy.dot(w, w))


def ease_gradient(theta: numpy.ndarray, x: numpy.ndarray, y: numpy.ndarray) -> numpy.ndarray:
    """The exact gradient of ease_objective."""
    w = theta[1:]
    r = scipy.special.expit(theta[0] + x @ w) - y
    g = numpy.empty(len(theta), dtype=numpy.float64)
    g[0] = numpy.sum(r)
    g[1:] = x.T @ r + L2 * w
    return g


def bounds_for(feature_names: list[str]) -> list[tuple[float | None, float | None]]:
    """The intercept is free; each weight keeps its launch sign or is 0 (D-290)."""
    bounds: list[tuple[float | None, float | None]] = [(None, None)]
    for f in feature_names:
        bounds.append((0.0, None) if LAUNCH_SIGNS[f] == 1 else (None, 0.0))
    return bounds


def mean_logloss(intercept: float, coefs: list[float], x: numpy.ndarray, y: numpy.ndarray) -> float:
    """The mean log loss of the weights on the rows, from logaddexp(0, z) - y z."""
    z = intercept + x @ numpy.array(coefs, dtype=numpy.float64)
    return float(numpy.mean(numpy.logaddexp(0.0, z) - y * z))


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
    spec = feed_spec(EASE_MODEL)
    names: list[str] = spec["feature_names"]
    if names != list(LAUNCH_SIGNS) or spec["categories"] != {}:
        raise _Failure("export_rejected")
    weights = load_ease_weights()
    manifest = load_manifest(export_dir)
    if not any(isinstance(f, dict) and f.get("name") == EASE_FILE for f in manifest["files"]):
        raise _Skip("missing_file", 0)

    rows = usable_rows(list(read_ndjson_gz(export_dir / EASE_FILE)), names, weights)
    n = len(rows.y)
    if n < MIN_ROWS["ease"]:
        raise _Skip("too_few_rows", n)
    if len(numpy.unique(rows.y)) < 2:
        raise _Skip("one_class", n)

    # No split: calibration uses every decided election (ML-train-ease).
    result = scipy.optimize.minimize(
        ease_objective,
        numpy.zeros(1 + len(names), dtype=numpy.float64),
        args=(rows.x, rows.y),
        method="L-BFGS-B",
        jac=ease_gradient,
        bounds=bounds_for(names),
        options=FIT_OPTIONS,
    )
    if not bool(result.success):
        raise _Failure("fit_failed")
    # Adding 0.0 turns a negative zero from an upper bound of 0 into 0.0.
    intercept = float(result.x[0]) + 0.0
    coefs = [float(v) + 0.0 for v in result.x[1:]]
    clamped = [f for f, c in zip(names, coefs, strict=True) if c == 0.0]

    evaluation = {
        "logloss": mean_logloss(intercept, coefs, rows.x, rows.y),
        "launch_logloss": mean_logloss(
            float(weights["intercept"]), [float(weights["weights"][f]) for f in names], rows.x, rows.y
        ),
    }
    gate = {"rows": n, "clamped": clamped}

    try:
        model = to_linear_v1(
            EASE_MODEL,
            version,
            intercept,
            [
                {"name": f, "coef": coefs[j], "mean": 0.0, "scale": 1.0, "sign": LAUNCH_SIGNS[f]}
                for j, f in enumerate(names)
            ],
            evaluation,
        )
    except ValueError as error:
        raise _Failure("export_rejected") from error

    metrics = build_metrics(
        name=EASE_MODEL,
        version=version,
        git_sha=git_sha,
        manifest=manifest,
        trained_at=trained_at,
        params=dict(FIT_PARAMS),
        rows_train=n,
        rows_valid=0,
        evaluation=evaluation,
        gate=gate,
    )
    parity = parity_rows(model, spec, rows.data_rows)

    folder = out_dir / EASE_MODEL / version
    write_json(folder / "model.json", model)
    write_json(folder / "metrics.json", metrics)
    write_parity(folder / "parity.json", EASE_MODEL, version, parity)
    emit("train.done", name=EASE_MODEL, version=version, rows_train=n, rows_valid=0, trees=None)


def _run(argv: list[str]) -> int:
    trained_at = utc_now_text()
    try:
        args = _parse_args(argv)
    except _ArgumentError:
        emit("train.error", name=EASE_MODEL, reason="bad_version")
        return 2
    try:
        _train(Path(args.export), Path(args.out), args.version, args.git_sha, trained_at)
    except _Skip as skip:
        emit("train.skip", name=EASE_MODEL, reason=skip.reason, rows=skip.rows)
        return 0
    except _Failure as failure:
        emit("train.error", name=EASE_MODEL, reason=failure.reason)
        return 1
    except Exception:
        # A line that does not parse or a row that is not the export's shape; the exception's text can quote a
        # row value, so only the reason is written (D-290, ML-log).
        emit("train.error", name=EASE_MODEL, reason="fit_failed")
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    """Fits the Ease calibration (ML-train-ease). 0 done or skipped, 1 failed, 2 bad arguments."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        silence_lightgbm()
        return _run(list(sys.argv[1:] if argv is None else argv))


if __name__ == "__main__":
    sys.exit(main())
