"""The search re-rank trainer. Every export here is synthetic."""

import json
import math
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy
import pytest
from conftest import FIXTURE_COMMIT, FIXTURE_CREATED_AT, FullExport, write_ndjson_gz

from citizenrun_ml import train_search
from citizenrun_ml.constants import LGB_COMMON, LGB_ROUNDS, MIN_ROWS
from citizenrun_ml.specs import feed_spec
from citizenrun_ml.train_search import mean_reciprocal_ranks, search_gate, search_rows, used_lines, valid_mask

VERSION = "20270306-abcdef0"
GIT_SHA = "0123456789abcdef0123456789abcdef01234567"
NAMES = [
    "rules_rank",
    "office_level",
    "power_match",
    "power_relevance",
    "log10_population",
    "best_power_score",
    "result_count",
    "question",
]
CATEGORIES = {"office_level": ["local", "county", "state", "federal", "special"]}
METRICS_KEYS = [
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
GATE_KEYS = ["clicked_searches", "model_mrr", "rules_mrr", "beats_rules", "data_gate"]

Line = dict[str, Any]


def write_search_export(folder: Path, lines: list[Line], *, include_file: bool = True) -> Path:
    """Writes an export that holds only search.ndjson.gz, or a manifest that lists no file."""
    folder.mkdir(parents=True)
    manifest = {
        "export_id": "search-fixture",
        "created_at": FIXTURE_CREATED_AT,
        "window_days": 180,
        "commit": FIXTURE_COMMIT,
        "files": [write_ndjson_gz(folder / "search.ndjson.gz", lines)] if include_file else [],
        "prefix": "ml/exports/search-fixture/",
    }
    (folder / "manifest.json").write_text(json.dumps(manifest) + "\n", encoding="utf-8")
    return folder


def entry(rank: int, clicked: int = 0, **values: Any) -> Line:
    return {
        "rules_rank": rank,
        "office_level": rank % 5,
        "power_match": 1,
        "power_relevance": 1 + rank % 3,
        "log10_population": 4.5,
        "clicked": clicked,
    } | values


def search_line(query: str, results: list[Line], **values: Any) -> Line:
    return {
        "query": query,
        "power_scores": [],
        "result_office_ids": [],
        "clicked_office_id": None,
        "day": "2026-10-01",
        "best_power_score": 0.5,
        "result_count": len(results),
        "question": 0,
        "results": results,
    } | values


def clicked_lines(n: int, n_queries: int, entries: int = 2) -> list[Line]:
    """n used lines cycling over n_queries queries, the clicked entry cycling over the line's entries."""
    return [
        search_line(f"fixture {i % n_queries:02d}", [entry(k, int(k == i % entries)) for k in range(entries)])
        for i in range(n)
    ]


def _main(export_dir: Path, out: Path, version: str = VERSION) -> int:
    return train_search.main(
        ["--export", str(export_dir), "--out", str(out), "--version", version, "--git-sha", GIT_SHA]
    )


def _folder(out: Path) -> Path:
    return out / "search_rerank" / VERSION


def _read(out: Path, name: str) -> dict[str, Any]:
    return json.loads((_folder(out) / name).read_text(encoding="utf-8"))


def test_trains_on_the_full_export(full_export: FullExport, tmp_path: Path, capfd: Any) -> None:
    out = tmp_path / "out"
    assert _main(full_export.dir, out) == 0
    assert sorted(p.name for p in _folder(out).iterdir()) == ["metrics.json", "model.json", "parity.json"]

    model = _read(out, "model.json")
    assert model["name"] == "search_rerank"
    assert model["version"] == VERSION
    assert model["objective"] == "binary sigmoid:1"
    assert model["sigmoid"] == 1.0
    assert model["quantile_alpha"] is None
    assert model["feature_names"] == NAMES
    assert model["categories"] == CATEGORIES
    assert len(model["trees"]) == LGB_ROUNDS

    # A second booster from the same rows scores every parity row the same.
    rows = search_rows(full_export.search_lines, feed_spec("search_rerank"))
    train = ~valid_mask(rows.keys)
    booster = lgb.train(
        {**LGB_COMMON, "objective": "binary"},
        lgb.Dataset(
            rows.x[train],
            label=rows.y[train],
            feature_name=NAMES,
            categorical_feature=["office_level"],
            free_raw_data=False,
        ),
        num_boost_round=LGB_ROUNDS,
    )
    parity = _read(out, "parity.json")
    assert parity["model"] == {"name": "search_rerank", "version": VERSION}
    assert len(parity["rows"]) == 200
    for row in parity["rows"]:
        assert all(isinstance(value, (int, float)) for value in row["features"].values())
        x = numpy.array([[row["features"].get(name, math.nan) for name in NAMES]], dtype=numpy.float64)
        assert row["raw"] == float(booster.predict(x, raw_score=True)[0])
        assert row["prediction"] == float(booster.predict(x)[0])

    metrics = _read(out, "metrics.json")
    assert list(metrics) == METRICS_KEYS
    assert list(metrics["params"]) == [*LGB_COMMON, "objective", "num_boost_round"]
    assert metrics["params"] == {**LGB_COMMON, "objective": "binary", "num_boost_round": 300}
    assert list(metrics["eval"]) == ["valid_logloss", "valid_auc", "train_positive_rate"]
    assert metrics["eval"]["train_positive_rate"] == float(rows.y[train].mean())
    assert 0.5 < metrics["eval"]["valid_auc"] <= 1.0
    done = f"rows_train={int(train.sum())} rows_valid={int((~train).sum())} trees=300"
    assert capfd.readouterr() == (f"ml.train.done name=search_rerank version={VERSION} {done}\n", "")


def test_rows_come_only_from_lines_whose_click_is_among_their_first_20_results() -> None:
    a = search_line("a", [entry(0), entry(1, 1), entry(2)])
    b = search_line("b", [entry(0), entry(1), entry(2)])
    c = search_line("c", [], clicked_office_id="00000000-0000-4000-8000-000000000001")
    d = search_line("d", [entry(0, 1), entry(1, 1)])
    no_results = {key: value for key, value in a.items() if key != "results"}
    lines = [b, a, c, d, no_results]
    assert used_lines(lines) == [a]
    rows = search_rows(lines, feed_spec("search_rerank"))
    assert rows.y.tolist() == [0.0, 1.0, 0.0]
    assert rows.keys == ["a", "a", "a"]
    assert rows.line_index == [0, 0, 0]
    assert rows.rules_rank == [0, 1, 2]


def test_features_in_spec_order_with_nan_for_absent() -> None:
    values = {"rules_rank": 3, "office_level": 1, "power_match": 1, "power_relevance": 2, "clicked": 1}
    line = search_line("q", [values], best_power_score=0.62, result_count=12, question=1)
    unknown = search_line("q", [entry(0, 1)], best_power_score=None)
    rows = search_rows([line, unknown], feed_spec("search_rerank"))
    assert rows.x.dtype == numpy.float64
    assert rows.x.shape == (2, 8)
    numpy.testing.assert_array_equal(rows.x[0], [3.0, 1.0, 1.0, 2.0, math.nan, 0.62, 12.0, 1.0])
    assert rows.data_rows[0] == {
        "rules_rank": 3.0,
        "office_level": 1.0,
        "power_match": 1.0,
        "power_relevance": 2.0,
        "best_power_score": 0.62,
        "result_count": 12.0,
        "question": 1.0,
    }
    assert list(rows.data_rows[0]) == [name for name in NAMES if name != "log10_population"]
    assert all(type(value) is float for value in rows.data_rows[0].values())
    assert math.isnan(rows.x[1, 5])
    assert "best_power_score" not in rows.data_rows[1]


def test_no_query_in_both_the_training_and_the_validation_set(full_export: FullExport, tmp_path: Path) -> None:
    used = used_lines(full_export.search_lines)
    rows = search_rows(full_export.search_lines, feed_spec("search_rerank"))
    mask = valid_mask(rows.keys)
    valid = {key for key, held_out in zip(rows.keys, mask, strict=True) if held_out}
    train = {key for key, held_out in zip(rows.keys, mask, strict=True) if not held_out}
    assert valid.isdisjoint(train)
    assert len(valid) == 8
    assert len(train) == 32
    assert _main(full_export.dir, tmp_path / "out") == 0
    held_out_rows = sum(len(line["results"]) for line in used if line["query"] in valid)
    split = _read(tmp_path / "out", "metrics.json")["rows"]
    assert split == {"train": len(rows.y) - held_out_rows, "valid": held_out_rows}


def test_mean_reciprocal_ranks() -> None:
    model_mrr, rules_mrr = mean_reciprocal_ranks(
        [0, 0, 0, 1, 1, 1, 2, 2],
        [0, 1, 2, 0, 1, 2, 0, 1],
        numpy.array([0, 1, 0, 0, 1, 0, 1, 0], dtype=numpy.float64),
        numpy.array([0.1, 0.9, 0.5, 0.3, 0.3, 0.2, 0.2, 0.8]),
    )
    assert model_mrr == (1 + 1 / 2 + 1 / 2) / 3 == 0.6666666666666666
    assert rules_mrr == (1 / 2 + 1 / 2 + 1) / 3 == 0.6666666666666666
    assert type(model_mrr) is float
    assert mean_reciprocal_ranks([], [], numpy.zeros(0), numpy.zeros(0)) == (None, None)


def test_a_tie_takes_the_rules_order_whatever_the_row_order() -> None:
    # The clicked entry is first in the arrays but second in the rules order, with an equal prediction.
    y = numpy.array([1.0, 0.0])
    assert mean_reciprocal_ranks([4, 4], [1, 0], y, numpy.array([0.3, 0.3])) == (0.5, 0.5)
    assert mean_reciprocal_ranks([4, 4], [1, 0], y, numpy.array([0.4, 0.3])) == (1.0, 0.5)


def test_gate_holds_its_five_values(full_export: FullExport, tmp_path: Path) -> None:
    assert _main(full_export.dir, tmp_path / "out") == 0
    gate = _read(tmp_path / "out", "metrics.json")["gate"]
    assert list(gate) == GATE_KEYS
    assert gate["clicked_searches"] == len(used_lines(full_export.search_lines)) < len(full_export.search_lines)
    assert gate["data_gate"] is False
    assert gate["beats_rules"] is True
    assert 0 < gate["rules_mrr"] < gate["model_mrr"] <= 1


def test_the_data_gate_at_1000_clicked_searches(tmp_path: Path) -> None:
    assert search_gate(999, 0.5, 0.4)["data_gate"] is False
    assert search_gate(1000, 0.5, 0.4)["data_gate"] is True
    assert search_gate(1000, 0.5, 0.4)["beats_rules"] is True
    assert search_gate(1000, 0.4, 0.4)["beats_rules"] is False
    assert search_gate(1000, None, 0.4)["beats_rules"] is None

    export_dir = write_search_export(tmp_path / "export", clicked_lines(1000, 20))
    assert _main(export_dir, tmp_path / "out") == 0
    gate = _read(tmp_path / "out", "metrics.json")["gate"]
    assert gate["clicked_searches"] == 1000
    assert gate["data_gate"] is True


def test_no_validation_set_gives_nulls(tmp_path: Path) -> None:
    export_dir = write_search_export(tmp_path / "export", clicked_lines(60, 4))
    assert _main(export_dir, tmp_path / "out") == 0
    metrics = _read(tmp_path / "out", "metrics.json")
    assert metrics["rows"] == {"train": 120, "valid": 0}
    assert metrics["eval"] == {"valid_logloss": None, "valid_auc": None, "train_positive_rate": 0.5}
    assert metrics["gate"] == {
        "clicked_searches": 60,
        "model_mrr": None,
        "rules_mrr": None,
        "beats_rules": None,
        "data_gate": False,
    }


def test_too_few_rows(tmp_path: Path, capfd: Any) -> None:
    out = tmp_path / "out"
    assert _main(write_search_export(tmp_path / "few", clicked_lines(24, 8)), out) == 0
    assert capfd.readouterr() == ("ml.train.skip name=search_rerank reason=too_few_rows rows=48\n", "")
    assert not out.exists()
    assert _main(write_search_export(tmp_path / "enough", clicked_lines(25, 8)), out) == 0
    assert (_folder(out) / "model.json").exists()


def test_one_class(tmp_path: Path, capfd: Any) -> None:
    out = tmp_path / "out"
    assert _main(write_search_export(tmp_path / "export", clicked_lines(60, 8, entries=1)), out) == 0
    assert capfd.readouterr() == ("ml.train.skip name=search_rerank reason=one_class rows=60\n", "")
    assert not out.exists()


def test_missing_file(tmp_path: Path, capfd: Any) -> None:
    out = tmp_path / "out"
    assert _main(write_search_export(tmp_path / "export", [], include_file=False), out) == 0
    assert capfd.readouterr() == ("ml.train.skip name=search_rerank reason=missing_file rows=0\n", "")
    assert not out.exists()


def test_bad_version_exits_2(full_export: FullExport, tmp_path: Path, capfd: Any) -> None:
    out = tmp_path / "out"
    assert _main(full_export.dir, out, version="2027-03-06") == 2
    assert capfd.readouterr() == ("ml.train.error name=search_rerank reason=bad_version\n", "")
    assert not out.exists()


def test_a_refused_export_or_a_bad_line_logs_only_its_reason(
    tmp_path: Path, capfd: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    out = tmp_path / "out"
    lines = clicked_lines(60, 8)
    lines[3] = lines[3] | {"best_power_score": "a-row-value-7f3a"}
    assert _main(write_search_export(tmp_path / "bad", lines), out) == 1
    assert capfd.readouterr() == ("ml.train.error name=search_rerank reason=fit_failed\n", "")

    def refuse(*args: Any, **kwargs: Any) -> None:
        raise ValueError("a-row-value-7f3a")

    monkeypatch.setattr(train_search, "to_gbdt_v1", refuse)
    assert _main(write_search_export(tmp_path / "good", clicked_lines(60, 8)), out) == 1
    assert capfd.readouterr() == ("ml.train.error name=search_rerank reason=export_rejected\n", "")
    assert not out.exists()


def test_deterministic_training(full_export: FullExport, tmp_path: Path) -> None:
    first, second = tmp_path / "one", tmp_path / "two"
    assert _main(full_export.dir, first) == 0
    assert _main(full_export.dir, second) == 0
    for name in ("model.json", "parity.json"):
        assert (_folder(first) / name).read_bytes() == (_folder(second) / name).read_bytes()
    a, b = _read(first, "metrics.json"), _read(second, "metrics.json")
    assert a | {"trained_at": None} == b | {"trained_at": None}


def test_min_rows_for_search() -> None:
    assert MIN_ROWS["search"] == 50
