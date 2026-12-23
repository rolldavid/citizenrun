import argparse
import math
import re
import sys
import warnings
from dataclasses import dataclass
from pathlib import Path
from typing import NoReturn

import lightgbm as lgb
import numpy
from sklearn.metrics import log_loss, roc_auc_score

from citizenrun_ml.constants import LGB_COMMON, LGB_ROUNDS, MIN_ROWS, SEED
from citizenrun_ml.export import load_manifest, read_ndjson_gz
from citizenrun_ml.jsonio import write_json
from citizenrun_ml.log import emit, silence_lightgbm
from citizenrun_ml.metrics import build_metrics, utc_now_text
from citizenrun_ml.parity import parity_rows, write_parity
from citizenrun_ml.slim import to_gbdt_v1
from citizenrun_ml.specs import feed_spec
from citizenrun_ml.split import split_by_key

MODEL = "search_rerank"  # L-search-rerank
CATEGORICAL: tuple[str, ...] = ("office_level",)
# The features each entry of a line's results carries, and those the line itself carries (L-search-rerank).
ENTRY_FEATURES: tuple[str, ...] = ("rules_rank", "office_level", "power_match", "power_relevance", "log10_population")
LINE_FEATURES: tuple[str, ...] = ("best_power_score", "result_count", "question")
CLICKED_SEARCHES_NEEDED = 1000  # ML-train-search: data_gate

SEARCH_FILE = "search.ndjson.gz"
_VERSION = re.compile(r"^[0-9]{8}-[0-9a-f]{7}$")  # L-gbdt-format
_GIT_SHA = re.compile(r"^[0-9a-f]{40}$")


class _ArgumentError(Exception):
    pass


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        raise _ArgumentError()


def _parse_args(argv: list[str]) -> argparse.Namespace:
    parser = _Parser(prog="citizenrun_ml.train_search", add_help=False, allow_abbrev=False)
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


def used_lines(lines: list[dict]) -> list[dict]:
    """The lines, in file order, with exactly one clicked entry: the click is among the first offices the export
    carries features for (ML-train-search)."""
    used: list[dict] = []
    for line in lines:
        results = line.get("results")
        if isinstance(results, list) and sum(entry.get("clicked") == 1 for entry in results) == 1:
            used.append(line)
    return used


@dataclass(frozen=True)
class SearchRows:
    x: numpy.ndarray  # float64, shape (n, features), spec order, nan for an absent feature
    y: numpy.ndarray  # float64 labels, 1.0 for the clicked entry
    keys: list[str]  # the line's query, one per row
    line_index: list[int]  # the position of the row's line among the used lines
    rules_rank: list[int]  # the entry's rules_rank, one per row
    data_rows: list[dict]  # one feature dict per row, absent features left out


def search_rows(lines: list[dict], spec: dict) -> SearchRows:
    """One row per entry of each used line (ML-train-search). office_level is already its code (L-feature-codes)."""
    names: list[str] = spec["feature_names"]
    vectors: list[list[float]] = []
    labels: list[float] = []
    keys: list[str] = []
    line_index: list[int] = []
    rules_rank: list[int] = []
    data_rows: list[dict] = []
    for i, line in enumerate(used_lines(lines)):
        for entry in line["results"]:
            values = {name: entry.get(name) for name in ENTRY_FEATURES} | {
                name: line.get(name) for name in LINE_FEATURES
            }
            known = {name: float(values[name]) for name in names if values[name] is not None}
            vectors.append([known.get(name, math.nan) for name in names])
            labels.append(float(entry["clicked"]))
            keys.append(str(line["query"]))
            line_index.append(i)
            rules_rank.append(int(entry["rules_rank"]))
            data_rows.append(known)
    return SearchRows(
        x=numpy.array(vectors, dtype=numpy.float64).reshape(len(labels), len(names)),
        y=numpy.array(labels, dtype=numpy.float64),
        keys=keys,
        line_index=line_index,
        rules_rank=rules_rank,
        data_rows=data_rows,
    )


def valid_mask(keys: list[str]) -> numpy.ndarray:
    """True for the rows of the held-out queries, so no query is in both sets (ML-train-search)."""
    valid = split_by_key(keys, numpy.random.default_rng(SEED))
    return numpy.array([key in valid for key in keys], dtype=bool)


def mean_reciprocal_ranks(
    line_index: list[int], rules_rank: list[int], y: numpy.ndarray, pred: numpy.ndarray
) -> tuple[float | None, float | None]:
    """The mean reciprocal place of the clicked entry in the model's order, ties in rules order, and in the rules
    order; both None with no rows (ML-train-search)."""
    lines: dict[int, list[int]] = {}
    for row, line in enumerate(line_index):
        lines.setdefault(line, []).append(row)
    if not lines:
        return None, None
    model_terms: list[float] = []
    rules_terms: list[float] = []
    for rows in lines.values():
        order = sorted(rows, key=lambda row: (-float(pred[row]), rules_rank[row]))
        clicked = next(row for row in rows if y[row] == 1)
        model_terms.append(1 / (order.index(clicked) + 1))
        rules_terms.append(1 / (rules_rank[clicked] + 1))  # rules_rank is 0-based
    return sum(model_terms) / len(model_terms), sum(rules_terms) / len(rules_terms)


def search_gate(clicked_searches: int, model_mrr: float | None, rules_mrr: float | None) -> dict:
    """The stored gate values (ML-train-search, L-search-rerank)."""
    return {
        "clicked_searches": clicked_searches,
        "model_mrr": model_mrr,
        "rules_mrr": rules_mrr,
        "beats_rules": None if model_mrr is None or rules_mrr is None else model_mrr > rules_mrr,
        "data_gate": clicked_searches >= CLICKED_SEARCHES_NEEDED,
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


def _valid_scores(y: numpy.ndarray, p: numpy.ndarray) -> tuple[float | None, float | None]:
    """valid_logloss and valid_auc; both None without validation rows or with one label value among them."""
    if len(y) == 0 or len(numpy.unique(y)) < 2:
        return None, None
    return float(log_loss(y, p, labels=[0, 1])), float(roc_auc_score(y, p))


def _train(export_dir: Path, out_dir: Path, version: str, git_sha: str, trained_at: str) -> None:
    spec = feed_spec(MODEL)
    names: list[str] = spec["feature_names"]
    manifest = load_manifest(export_dir)
    if not any(isinstance(f, dict) and f.get("name") == SEARCH_FILE for f in manifest["files"]):
        raise _Skip("missing_file", 0)

    lines = used_lines(list(read_ndjson_gz(export_dir / SEARCH_FILE)))
    rows = search_rows(lines, spec)
    n = len(rows.y)  # the entries of the used lines (ML-train-params)
    if n < MIN_ROWS["search"]:
        raise _Skip("too_few_rows", n)
    if len(numpy.unique(rows.y)) < 2:
        raise _Skip("one_class", n)

    mask = valid_mask(rows.keys)
    x_train, y_train = rows.x[~mask], rows.y[~mask]
    x_valid, y_valid = rows.x[mask], rows.y[mask]

    params = {**LGB_COMMON, "objective": "binary"}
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
    try:
        model_file = to_gbdt_v1(booster, MODEL, version, spec["categories"], None, expected_feature_names=names)
    except ValueError as error:
        raise _Failure("export_rejected") from error

    p_valid = booster.predict(x_valid) if len(y_valid) > 0 else numpy.zeros(0)
    valid_logloss, valid_auc = _valid_scores(y_valid, p_valid)
    held_out = numpy.flatnonzero(mask).tolist()
    model_mrr, rules_mrr = mean_reciprocal_ranks(
        [rows.line_index[i] for i in held_out], [rows.rules_rank[i] for i in held_out], y_valid, p_valid
    )
    metrics = build_metrics(
        name=MODEL,
        version=version,
        git_sha=git_sha,
        manifest=manifest,
        trained_at=trained_at,
        params={**params, "num_boost_round": LGB_ROUNDS},
        rows_train=len(y_train),
        rows_valid=len(y_valid),
        evaluation={
            "valid_logloss": valid_logloss,
            "valid_auc": valid_auc,
            "train_positive_rate": float(y_train.mean()),
        },
        gate=search_gate(len(lines), model_mrr, rules_mrr),
    )
    parity = parity_rows(booster, spec, rows.data_rows)

    folder = out_dir / MODEL / version
    write_json(folder / "model.json", model_file)
    write_json(folder / "metrics.json", metrics)
    write_parity(folder / "parity.json", MODEL, version, parity)
    emit(
        "train.done",
        name=MODEL,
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
        # query or a row value, so only the reason is written (D-290, ML-log, CTL-33).
        emit("train.error", name=MODEL, reason="fit_failed")
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    """Trains the search re-rank model (ML-train-search). 0 done or skipped, 1 failed, 2 bad arguments."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        silence_lightgbm()
        return _run(list(sys.argv[1:] if argv is None else argv))


if __name__ == "__main__":
    sys.exit(main())
