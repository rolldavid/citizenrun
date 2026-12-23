import argparse
import math
import re
import sys
import warnings
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any, NoReturn

import lightgbm as lgb
import numpy

from citizenrun_ml.constants import LGB_COMMON, LGB_ROUNDS, MIN_ROWS, SEED
from citizenrun_ml.export import load_manifest, read_ndjson_gz
from citizenrun_ml.jsonio import write_json
from citizenrun_ml.log import emit, silence_lightgbm
from citizenrun_ml.metrics import build_metrics, utc_now_text
from citizenrun_ml.parity import parity_rows, write_parity
from citizenrun_ml.slim import to_gbdt_v1
from citizenrun_ml.specs import feed_spec, load_specs
from citizenrun_ml.split import split_by_key

VOTES_MODELS: dict[str, float | None] = {  # ML-train-votes: the model name and its quantile alpha
    "votes_share": None,
    "votes_share_q10": 0.1,
    "votes_share_q90": 0.9,
}
CATEGORICAL: tuple[str, ...] = ("office_type", "state", "turnout_class")
LINE_KEY: dict[str, str] = {"office_type": "office_type_id", "state": "state", "turnout_class": "turnout_class"}

VOTES_FILE = "votes.ndjson.gz"
_VERSION = re.compile(r"^[0-9]{8}-[0-9a-f]{7}$")  # L-gbdt-format
_GIT_SHA = re.compile(r"^[0-9a-f]{40}$")


def votes_base(line: dict[str, Any]) -> float | None:
    """The estimate base of a line (L-votes-to-win rule 5, ML-train-votes): the electorate when it is above 0,
    else the adult population of a public office on exact geometry when it is above 0, else None (not used)."""
    electorate = line.get("electorate")
    if electorate is not None and electorate > 0:
        return float(electorate)
    population_18 = line.get("population_18")
    if (
        line.get("electorate_kind") == "public"
        and line.get("geometry_quality") == "exact"
        and population_18 is not None
        and population_18 > 0
    ):
        return float(population_18)
    return None


def _date_value(group: list[dict[str, Any]]) -> float:
    """contested_last of the results on one date: the certified ones when any is; 1.0 when every kept contested
    is true, 0.0 when every one is false, else NaN (ML-train-votes)."""
    certified = [line for line in group if line.get("certified") is True]
    kept = certified if certified else group
    values = [line.get("contested") for line in kept]
    if all(value is True for value in values):
        return 1.0
    if all(value is False for value in values):
        return 0.0
    return math.nan


def contested_last_values(lines: list[dict[str, Any]]) -> list[float]:
    """contested_last of each line, in input order, from the office's lines on the latest earlier date; every line
    counts, used or not (ML-train-votes)."""
    by_office: dict[Any, list[int]] = defaultdict(list)
    for i, line in enumerate(lines):
        by_office[line.get("office_id")].append(i)
    values = [math.nan] * len(lines)
    for indices in by_office.values():
        indices.sort(key=lambda i: str(lines[i]["election_date"]))
        previous = math.nan
        start = 0
        while start < len(indices):
            day = str(lines[indices[start]]["election_date"])
            end = start
            while end < len(indices) and str(lines[indices[end]]["election_date"]) == day:
                end += 1
            for i in indices[start:end]:
                values[i] = previous
            previous = _date_value([lines[i] for i in indices[start:end]])
            start = end
    return values


@dataclass(frozen=True)
class VotesRows:
    x: numpy.ndarray  # float64, shape (n, 5), features in spec order, nan for missing
    y: numpy.ndarray  # float64 shares
    office_ids: list[str]
    turnout_classes: list[str]
    data_rows: list[dict[str, Any]]  # one feature dict per row, for parity_rows (ML-parity)


def usable_rows(lines: list[dict[str, Any]], spec: dict[str, Any]) -> VotesRows:
    """The training rows: lines with votes above 0 and a base, whose share is at most 1 (ML-train-votes)."""
    names: list[str] = spec["feature_names"]
    codes = {f: {value: i for i, value in enumerate(spec["categories"][f])} for f in CATEGORICAL}
    contested = contested_last_values(lines)
    vectors: list[list[float]] = []
    shares: list[float] = []
    office_ids: list[str] = []
    turnout_classes: list[str] = []
    data_rows: list[dict[str, Any]] = []
    for i, line in enumerate(lines):
        base = votes_base(line)
        total = line.get("total_votes")
        if base is None or total is None or total <= 0:
            continue
        share = float(total) / base
        if share > 1:
            continue
        features: dict[str, float] = {}
        written: dict[str, Any] = {}
        for f in CATEGORICAL:
            value = line.get(LINE_KEY[f])
            code = codes[f].get(value) if isinstance(value, str) else None
            features[f] = math.nan if code is None else float(code)
            if code is not None:
                written[f] = value
        features["log10_electorate"] = float(math.log10(base))
        written["log10_electorate"] = features["log10_electorate"]
        features["contested_last"] = float(contested[i])
        if not math.isnan(contested[i]):
            written["contested_last"] = float(contested[i])
        vectors.append([features[name] for name in names])
        data_rows.append({name: written[name] for name in names if name in written})
        shares.append(share)
        office_ids.append(str(line["office_id"]))
        turnout_classes.append(str(line["turnout_class"]))
    return VotesRows(
        x=numpy.array(vectors, dtype=numpy.float64).reshape(len(vectors), len(names)),
        y=numpy.array(shares, dtype=numpy.float64),
        office_ids=office_ids,
        turnout_classes=turnout_classes,
        data_rows=data_rows,
    )


def valid_mask(office_ids: list[str]) -> numpy.ndarray:
    """True for the rows of the held-out offices (ML-train-params "Splits"); all false without a split."""
    keys = split_by_key(office_ids, numpy.random.default_rng(SEED))
    return numpy.array([office in keys for office in office_ids], dtype=bool)


def evaluate(
    model: str,
    y: numpy.ndarray,
    pred: numpy.ndarray,
    turnout_classes: list[str],
    turnout_share_pct: dict[str, int],
) -> tuple[dict[str, Any], dict[str, Any]]:
    """`eval` and `gate` of one votes model over the validation rows; every value None without them
    (ML-train-votes)."""
    alpha = VOTES_MODELS[model]
    empty = len(y) == 0
    if alpha is None:
        if empty:
            return {"model_mae": None, "table_mae": None}, {"beats_table": None}
        table = numpy.array([turnout_share_pct[tc] / 100 for tc in turnout_classes], dtype=numpy.float64)
        model_mae = float(numpy.mean(numpy.abs(y - pred)))
        table_mae = float(numpy.mean(numpy.abs(y - table)))
        return {"model_mae": model_mae, "table_mae": table_mae}, {"beats_table": bool(model_mae < table_mae)}
    if empty:
        return {"pinball": None, "coverage": None}, {}
    diff = y - pred
    pinball = float(numpy.mean(numpy.maximum(alpha * diff, (alpha - 1) * diff)))
    coverage = float(numpy.mean(y <= pred))
    return {"pinball": pinball, "coverage": coverage}, {}


class _ArgumentError(Exception):
    pass


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        raise _ArgumentError()


def _parse_args(argv: list[str]) -> argparse.Namespace:
    parser = _Parser(prog="citizenrun_ml.train_votes", add_help=False, allow_abbrev=False)
    parser.add_argument("--model", required=True)
    parser.add_argument("--export", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--git-sha", required=True)
    args = parser.parse_args(argv)
    if (
        args.model not in VOTES_MODELS
        or args.export == ""
        or args.out == ""
        or _VERSION.match(args.version) is None
        or _GIT_SHA.match(args.git_sha) is None
    ):
        raise _ArgumentError()
    return args


def _named_model(argv: list[str]) -> str | None:
    """The --model value when it names a votes model, for the error line of an argument error; else None."""
    for i, arg in enumerate(argv):
        if arg == "--model" and i + 1 < len(argv):
            value = argv[i + 1]
        elif arg.startswith("--model="):
            value = arg[len("--model=") :]
        else:
            continue
        return value if value in VOTES_MODELS else None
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


def _train(model: str, export_dir: Path, out_dir: Path, version: str, git_sha: str, trained_at: str) -> None:
    spec = feed_spec(model)
    names: list[str] = spec["feature_names"]
    turnout_share_pct: dict[str, int] = load_specs()["turnout_share_pct"]
    manifest = load_manifest(export_dir)
    if not any(isinstance(f, dict) and f.get("name") == VOTES_FILE for f in manifest["files"]):
        raise _Skip("missing_file", 0)

    lines = list(read_ndjson_gz(export_dir / VOTES_FILE))
    rows = usable_rows(lines, spec)
    n = len(rows.y)
    if n < MIN_ROWS["votes"]:
        raise _Skip("too_few_rows", n)

    mask = valid_mask(rows.office_ids)
    x_train, y_train = rows.x[~mask], rows.y[~mask]
    x_valid, y_valid = rows.x[mask], rows.y[mask]
    tc_valid = [tc for tc, v in zip(rows.turnout_classes, mask, strict=True) if v]

    alpha = VOTES_MODELS[model]
    if alpha is None:
        params: dict[str, Any] = {**LGB_COMMON, "objective": "regression"}
    else:
        params = {**LGB_COMMON, "objective": "quantile", "alpha": alpha}
    try:
        booster = lgb.train(
            params,
            lgb.Dataset(
                x_train,
                label=y_train,
                feature_name=names,
                categorical_feature=list(CATEGORICAL),
                free_raw_data=False,
            ),
            num_boost_round=LGB_ROUNDS,
        )
    except Exception as error:
        raise _Failure("fit_failed") from error

    try:
        # LightGBM's objective string does not carry the quantile level, so it is passed here (ML-slim-export).
        model_file = to_gbdt_v1(booster, model, version, spec["categories"], alpha, expected_feature_names=names)
    except ValueError as error:
        raise _Failure("export_rejected") from error

    pred = booster.predict(x_valid) if len(y_valid) > 0 else numpy.zeros(0)
    evaluation, gate = evaluate(model, y_valid, pred, tc_valid, turnout_share_pct)
    rows_train = int((~mask).sum())
    rows_valid = int(mask.sum())
    metrics = build_metrics(
        name=model,
        version=version,
        git_sha=git_sha,
        manifest=manifest,
        trained_at=trained_at,
        params={**params, "num_boost_round": LGB_ROUNDS},  # ML-metrics: LGB_COMMON, objective, alpha, rounds
        rows_train=rows_train,
        rows_valid=rows_valid,
        evaluation=evaluation,
        gate=gate,
    )
    parity = parity_rows(booster, spec, rows.data_rows)

    folder = out_dir / model / version
    write_json(folder / "model.json", model_file)
    write_json(folder / "metrics.json", metrics)
    write_parity(folder / "parity.json", model, version, parity)
    emit(
        "train.done",
        name=model,
        version=version,
        rows_train=rows_train,
        rows_valid=rows_valid,
        trees=booster.num_trees(),
    )


def _run(argv: list[str]) -> int:
    trained_at = utc_now_text()
    try:
        args = _parse_args(argv)
    except _ArgumentError:
        # An unknown model name is never echoed (ML-log).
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
        # The exception's text can quote a row value, so only the reason is written (D-290, ML-log).
        emit("train.error", name=model, reason="fit_failed")
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    """Trains one of the three votes-to-win models (ML-train-votes, D-289). 0 done or skipped, 1 failed, 2 bad
    arguments."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        silence_lightgbm()
        return _run(list(sys.argv[1:] if argv is None else argv))


if __name__ == "__main__":
    sys.exit(main())
