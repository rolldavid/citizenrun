import json
import math
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from citizenrun_ml.constants import LGB_COMMON
from citizenrun_ml.specs import feed_spec
from citizenrun_ml.train_votes import contested_last_values, main, usable_rows, valid_mask, votes_base

VERSION = "20270117-abcdef0"
GIT_SHA = "0123456789abcdef0123456789abcdef01234567"
NAMES = ("votes_share", "votes_share_q10", "votes_share_q90")
FILES = ("model.json", "metrics.json", "parity.json")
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

MakeExport = Callable[..., Path]
ELECTIONS = (
    ("2020-11-03", "presidential_general"),
    ("2022-11-08", "midterm_general"),
    ("2024-11-05", "presidential_general"),
)


def run(export_dir: Path, out: Path, model: str, version: str = VERSION) -> int:
    return main(
        ["--model", model, "--export", str(export_dir), "--out", str(out), "--version", version, "--git-sha", GIT_SHA]
    )


def read(out: Path, model: str, file: str) -> Any:
    return json.loads((out / model / VERSION / file).read_text(encoding="utf-8"))


def written(out: Path, model: str) -> list[str]:
    folder = out / model / VERSION
    return sorted(p.name for p in folder.iterdir()) if folder.exists() else []


def office(k: int) -> str:
    return f"00000000-0000-7000-8000-{k:012d}"


def spec() -> dict[str, Any]:
    return feed_spec("votes_share")


def test_votes(votes_export_factory: MakeExport, tmp_path: Path) -> None:
    export_dir = votes_export_factory()
    out = tmp_path / "out"
    for name in NAMES:
        assert run(export_dir, out, name) == 0
        assert written(out, name) == sorted(FILES)
    s = spec()
    expected = {
        "votes_share": ("regression", None),
        "votes_share_q10": ("quantile", 0.1),
        "votes_share_q90": ("quantile", 0.9),
    }
    for name, (objective, alpha) in expected.items():
        model = read(out, name, "model.json")
        assert model["objective"] == objective
        assert model["quantile_alpha"] == alpha
        assert model["feature_names"] == s["feature_names"]
        assert model["categories"] == {f: s["categories"][f] for f in ("office_type", "state", "turnout_class")}
    metrics = read(out, "votes_share", "metrics.json")
    assert metrics["gate"] == {"beats_table": True}
    assert metrics["eval"]["model_mae"] < metrics["eval"]["table_mae"]


def test_the_full_export_trains(full_export: Any, tmp_path: Path) -> None:
    out = tmp_path / "out"
    for name in NAMES:
        assert run(full_export.dir, out, name) == 0
        assert written(out, name) == sorted(FILES)
    gate = read(out, "votes_share", "metrics.json")["gate"]
    assert list(gate) == ["beats_table"]
    assert isinstance(gate["beats_table"], bool)
    assert read(out, "votes_share_q10", "model.json")["quantile_alpha"] == 0.1
    assert read(out, "votes_share_q90", "model.json")["quantile_alpha"] == 0.9


def test_rows_use_the_estimate_base(votes_line: Callable[..., dict[str, Any]]) -> None:
    cases: list[tuple[dict[str, Any], float | None]] = [
        ({"electorate": 0, "population_18": 9_000}, 9_000.0),
        ({"electorate": 24_000, "electorate_kind": "members", "population_18": None}, 24_000.0),
        ({"electorate": None, "electorate_kind": "members", "population_18": 30_000}, None),
        ({"geometry_quality": "county_approx", "population_18": 40_000}, None),
        ({"population_18": 0}, None),
    ]
    lines: list[dict[str, Any]] = []
    for k, (values, _) in enumerate(cases):
        for day, cls in ELECTIONS:
            lines.append(
                votes_line(office(k), day, cls, office_type_id="city-council", state="OH", total_votes=1_500, **values)
            )
    for k, (_, base) in enumerate(cases):
        for line in lines[3 * k : 3 * k + 3]:
            assert votes_base(line) == base
    rows = usable_rows(lines, spec())
    assert rows.office_ids == [office(0)] * 3 + [office(1)] * 3
    assert rows.y.tolist() == [1_500 / 9_000] * 3 + [1_500 / 24_000] * 3


def test_a_share_above_1_is_dropped(votes_line: Callable[..., dict[str, Any]]) -> None:
    lines = [
        votes_line(office(0), day, cls, office_type_id="city-council", state="OH", total_votes=n, population_18=1_000)
        for (day, cls), n in zip(ELECTIONS, (999, 1_000, 1_001), strict=True)
    ]
    rows = usable_rows(lines, spec())
    assert rows.y.tolist() == [0.999, 1.0]


def test_lines_without_votes_are_dropped(votes_line: Callable[..., dict[str, Any]]) -> None:
    common = {"office_type_id": "city-council", "state": "OH", "population_18": 5_000}
    lines = [
        votes_line(office(0), "2020-11-03", "presidential_general", total_votes=None, contested=True, **common),
        votes_line(office(0), "2022-11-08", "midterm_general", total_votes=0, contested=False, **common),
        votes_line(office(0), "2024-11-05", "presidential_general", total_votes=500, contested=True, **common),
    ]
    rows = usable_rows(lines, spec())
    assert len(rows.y) == 1
    assert rows.y.tolist() == [0.1]
    # The newest earlier line has no votes, but its contested still counts.
    assert rows.x[0, 4] == 0.0
    assert rows.data_rows[0]["contested_last"] == 0.0


def test_contested_last_comes_from_the_newest_earlier_line(votes_line: Callable[..., dict[str, Any]]) -> None:
    common = {"office_type_id": "city-council", "state": "OH", "population_18": 5_000}

    def line(
        k: int, day: str, contested: bool | None, total: int | None = 1_000, certified: bool = True
    ) -> dict[str, Any]:
        values = {"total_votes": total, "contested": contested, "certified": certified}
        return votes_line(office(k), day, "midterm_general", **values, **common)

    a = [
        line(0, "2020-11-03", False),
        line(0, "2022-11-08", True),
        line(0, "2024-11-05", None),
        line(0, "2026-11-03", True, total=None),
        line(0, "2028-11-07", True),
    ]
    b = [line(1, "2022-11-08", True), line(1, "2022-11-08", False, certified=False), line(1, "2024-11-05", True)]
    c = [line(2, "2022-11-08", True), line(2, "2022-11-08", False), line(2, "2024-11-05", True)]
    d = [line(3, "2024-11-05", True)]
    # Interleaved so the grouping by office does not rely on file order.
    lines = [b[2], *a, c[0], b[0], d[0], c[2], b[1], c[1]]
    values = contested_last_values(lines)
    by_line = {id(x): v for x, v in zip(lines, values, strict=True)}
    got_a = [by_line[id(x)] for x in a]
    assert math.isnan(got_a[0])
    assert got_a[1] == 0.0
    assert got_a[2] == 1.0
    assert math.isnan(got_a[3])
    assert got_a[4] == 1.0
    assert by_line[id(b[2])] == 1.0
    assert math.isnan(by_line[id(c[2])])
    assert math.isnan(by_line[id(d[0])])


def test_listed_categories_become_codes(votes_line: Callable[..., dict[str, Any]]) -> None:
    s = spec()
    first_type = s["categories"]["office_type"][0]
    third_state = s["categories"]["state"][2]
    day = "2023-11-07"
    counts = {"total_votes": 100, "population_18": 1_000}
    lines = [
        votes_line(office(0), day, "odd_year_general", office_type_id="not-an-office-type", state="ZZ", **counts),
        votes_line(office(1), day, "odd_year_general", office_type_id=first_type, state=third_state, **counts),
    ]
    rows = usable_rows(lines, s)
    assert math.isnan(rows.x[0, 0])
    assert math.isnan(rows.x[0, 1])
    assert "office_type" not in rows.data_rows[0]
    assert "state" not in rows.data_rows[0]
    assert rows.x[1, 0] == 0.0
    assert rows.x[1, 1] == 2.0
    assert rows.x[1, 2] == 2.0
    assert rows.data_rows[1]["office_type"] == first_type
    assert rows.data_rows[1]["state"] == third_state
    assert rows.data_rows[1]["turnout_class"] == "odd_year_general"


def test_log10_of_the_base(synthetic_votes_lines: Callable[[int], list[dict[str, Any]]]) -> None:
    lines = synthetic_votes_lines(40)
    rows = usable_rows(lines, spec())
    assert len(rows.y) == len(lines) == 120
    for i, line in enumerate(lines):
        assert rows.x[i, 3] == math.log10(line["population_18"])
        assert rows.data_rows[i]["log10_electorate"] == math.log10(line["population_18"])


def test_no_office_in_both_sets(
    synthetic_votes_lines: Callable[[int], list[dict[str, Any]]], votes_export_factory: MakeExport, tmp_path: Path
) -> None:
    rows = usable_rows(synthetic_votes_lines(40), spec())
    mask = valid_mask(rows.office_ids)
    valid = {o for o, v in zip(rows.office_ids, mask, strict=True) if v}
    train = {o for o, v in zip(rows.office_ids, mask, strict=True) if not v}
    assert valid.isdisjoint(train)
    assert len(valid) == 8
    out = tmp_path / "out"
    assert run(votes_export_factory(), out, "votes_share") == 0
    assert read(out, "votes_share", "metrics.json")["rows"] == {"train": 96, "valid": 24}


def test_too_few_rows(
    synthetic_votes_lines: Callable[[int], list[dict[str, Any]]],
    votes_export_factory: MakeExport,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    out = tmp_path / "out"
    assert run(votes_export_factory(synthetic_votes_lines(17)[:49]), out, "votes_share") == 0
    assert capsys.readouterr().out == "ml.train.skip name=votes_share reason=too_few_rows rows=49\n"
    assert not out.exists()
    assert run(votes_export_factory(synthetic_votes_lines(17)[:50]), out, "votes_share") == 0
    assert written(out, "votes_share") == sorted(FILES)


def test_missing_file(votes_export_factory: MakeExport, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "out"
    assert run(votes_export_factory(include_file=False), out, "votes_share_q10") == 0
    assert capsys.readouterr().out == "ml.train.skip name=votes_share_q10 reason=missing_file rows=0\n"
    assert not out.exists()


def test_a_bad_model_name_exits_2(
    votes_export_factory: MakeExport, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    export_dir = votes_export_factory(include_file=False)
    out = tmp_path / "out"
    assert run(export_dir, out, "votes_point") == 2
    assert capsys.readouterr().out == "ml.train.error name=null reason=bad_version\n"
    assert run(export_dir, out, "votes_share", version="2027-01-17") == 2
    assert capsys.readouterr().out == "ml.train.error name=votes_share reason=bad_version\n"
    assert not out.exists()


def test_no_validation_set_gives_nulls(
    votes_line: Callable[..., dict[str, Any]], votes_export_factory: MakeExport, tmp_path: Path
) -> None:
    lines = [
        votes_line(
            office(k),
            f"{2000 + 2 * year}-11-0{3 + year % 5}",
            "midterm_general",
            office_type_id="city-council",
            state="OH",
            total_votes=1_000 + 37 * year + 113 * k,
            population_18=10_000 * (k + 1),
        )
        for k in range(4)
        for year in range(13)
    ]
    export_dir = votes_export_factory(lines)
    out = tmp_path / "out"
    assert run(export_dir, out, "votes_share") == 0
    assert run(export_dir, out, "votes_share_q90") == 0
    point = read(out, "votes_share", "metrics.json")
    assert point["rows"] == {"train": 52, "valid": 0}
    assert point["eval"] == {"model_mae": None, "table_mae": None}
    assert point["gate"] == {"beats_table": None}
    q90 = read(out, "votes_share_q90", "metrics.json")
    assert q90["rows"] == {"train": 52, "valid": 0}
    assert q90["eval"] == {"pinball": None, "coverage": None}
    assert q90["gate"] == {}


def test_metrics_hold_the_fit(
    votes_export_factory: MakeExport, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    export_dir = votes_export_factory()
    manifest = json.loads((export_dir / "manifest.json").read_text(encoding="utf-8"))
    out = tmp_path / "out"
    for name in NAMES:
        assert run(export_dir, out, name) == 0
    lines = capsys.readouterr().out.splitlines()
    assert len(lines) == 3
    for name, line in zip(NAMES, lines, strict=True):
        fields = dict(part.split("=", 1) for part in line.split()[1:])
        assert line.startswith("ml.train.done ")
        assert fields["name"] == name
        assert int(fields["trees"]) == len(read(out, name, "model.json")["trees"])

    q10 = read(out, "votes_share_q10", "metrics.json")
    assert list(q10) == METRICS_KEYS
    assert list(q10["params"]) == [*LGB_COMMON, "objective", "alpha", "num_boost_round"]
    assert {k: q10["params"][k] for k in LGB_COMMON} == LGB_COMMON
    assert q10["params"]["objective"] == "quantile"
    assert q10["params"]["alpha"] == 0.1
    assert q10["params"]["num_boost_round"] == 300
    assert q10["export"]["files"] == manifest["files"]
    assert q10["git_sha"] == GIT_SHA
    assert list(q10["eval"]) == ["pinball", "coverage"]
    assert list(read(out, "votes_share_q90", "metrics.json")["eval"]) == ["pinball", "coverage"]
    point = read(out, "votes_share", "metrics.json")
    assert list(point["params"]) == [*LGB_COMMON, "objective", "num_boost_round"]
    assert point["params"]["objective"] == "regression"
    assert list(point["eval"]) == ["model_mae", "table_mae"]


def test_quantile_metrics(votes_export_factory: MakeExport, tmp_path: Path) -> None:
    export_dir = votes_export_factory()
    out = tmp_path / "out"
    for name in ("votes_share_q10", "votes_share_q90"):
        assert run(export_dir, out, name) == 0
    q10 = read(out, "votes_share_q10", "metrics.json")["eval"]
    q90 = read(out, "votes_share_q90", "metrics.json")["eval"]
    assert 0 <= q10["coverage"] < q90["coverage"] <= 1
    assert q10["pinball"] >= 0
    assert q90["pinball"] >= 0


def test_deterministic_training(votes_export_factory: MakeExport, tmp_path: Path) -> None:
    export_dir = votes_export_factory()
    first, second = tmp_path / "first", tmp_path / "second"
    assert run(export_dir, first, "votes_share_q90") == 0
    assert run(export_dir, second, "votes_share_q90") == 0
    for file in ("model.json", "parity.json"):
        a = (first / "votes_share_q90" / VERSION / file).read_bytes()
        b = (second / "votes_share_q90" / VERSION / file).read_bytes()
        assert a == b
    m1 = read(first, "votes_share_q90", "metrics.json")
    m2 = read(second, "votes_share_q90", "metrics.json")
    m1.pop("trained_at")
    m2.pop("trained_at")
    assert m1 == m2


def test_parity_rows_carry_category_strings(votes_export_factory: MakeExport, tmp_path: Path) -> None:
    out = tmp_path / "out"
    assert run(votes_export_factory(), out, "votes_share") == 0
    rows = read(out, "votes_share", "parity.json")["rows"]
    assert len(rows) == 200
    types = spec()["categories"]["office_type"]
    data = [r["features"] for r in rows[:140]]
    assert any(isinstance(f.get("office_type"), str) and f["office_type"] in types for f in data)
    assert all(isinstance(f["turnout_class"], str) for f in data if "turnout_class" in f)
    edge = [r["features"].get("office_type") for r in rows[140:]]
    assert -1.0 in edge
    assert float(len(types)) in edge
    assert any(isinstance(v, float) and v % 1 == 0.5 for v in edge)
    for r in rows:
        assert r["raw"] == r["prediction"]
