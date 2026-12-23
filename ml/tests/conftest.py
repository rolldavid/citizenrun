"""Shared fixtures: a synthetic training export drawn from one seeded generator, and a bucket stub.

No fixture touches a bucket or the network. Every value here is synthetic.
"""

import gzip
import hashlib
import io
import json
import uuid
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
from citizenrun_ml.specs import feed_spec, load_specs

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


# The line shapes of the export's civic files, keys in the order the export writes them (J-ml.export).
VOTES_LINE_KEYS = (
    "office_id",
    "office_type_id",
    "state",
    "election_date",
    "kind",
    "turnout_class",
    "electorate_kind",
    "total_votes",
    "winner_votes",
    "margin_votes",
    "contested",
    "certified",
    "seats",
    "seats_up_next",
    "electorate",
    "population",
    "population_18",
    "geometry_quality",
)
EASE_LINE_KEYS = ("office_id", "election_id", "taken_on", "ease", "ease_inputs", "votes_to_win", "newcomer_won")
# The stored rows of an office's Ease inputs, in EaseInputKey order (L-ease-inputs).
EASE_INPUT_KEYS = (
    "votes_to_win",
    "uncontested",
    "open_seat",
    "margin_pct",
    "incumbent_cash",
    "cash_advantage",
    "ballot_cost",
    "deadline_pressure",
    "lean",
    "turnout",
)
MATCHER_LINE_KEYS = ("features", "resolution")
MATCHER_FEATURE_KEYS = (
    "name_sim",
    "same_office",
    "same_place",
    "alias_hit",
    "party_match",
    "last_sim",
    "first_sim",
    "nickname_hit",
    "suffix_conflict",
)
FIXTURE_ELECTIONS = (
    ("2018-11-06", "midterm_general"),
    ("2020-11-03", "presidential_general"),
    ("2022-11-08", "midterm_general"),
    ("2024-11-05", "presidential_general"),
)
SEARCH_LINE_KEYS = (
    "query",
    "power_scores",
    "result_office_ids",
    "clicked_office_id",
    "day",
    "best_power_score",
    "result_count",
    "question",
    "results",
)
SEARCH_ENTRY_KEYS = (
    "rules_rank",
    "office_level",
    "power_match",
    "power_relevance",
    "log10_population",
    "clicked",
)
FULL_EXPORT_FILES = (
    "feed.ndjson.gz",
    "votes.ndjson.gz",
    "ease.ndjson.gz",
    "matcher.ndjson.gz",
    "search.ndjson.gz",
)


def _uuid(rng: numpy.random.Generator) -> str:
    return str(uuid.UUID(bytes=rng.bytes(16)))


def make_votes_lines(
    n_offices: int = 50, elections_per_office: int = 4, rng: numpy.random.Generator | None = None
) -> list[dict[str, Any]]:
    """Synthetic votes.ndjson.gz lines: one office after another, each with its elections in date order."""
    if rng is None:
        rng = numpy.random.default_rng(SEED)
    specs = load_specs()
    cats: dict[str, list[str]] = specs["models"]["votes_share"]["categories"]
    share_pct: dict[str, float] = specs["turnout_share_pct"]
    lines: list[dict[str, Any]] = []
    for _ in range(n_offices):
        office_id = _uuid(rng)
        office_type_id = cats["office_type"][int(rng.integers(0, len(cats["office_type"])))]
        state = cats["state"][int(rng.integers(0, len(cats["state"])))]
        members = bool(rng.random() < 0.1)
        electorate_kind = "members" if members else "public"
        electorate = int(rng.integers(500, 20001)) if members else None
        population = int(rng.integers(1000, 200001))
        population_18 = int(population * 0.75)
        geometry_quality = "exact" if rng.random() < 0.8 else "county_approx"
        for election_date, cls in FIXTURE_ELECTIONS[:elections_per_office]:
            base = electorate if electorate is not None else population_18
            share = float(min(max(rng.normal(share_pct[cls] / 100, 0.05), 0.02), 0.95))
            total_votes = max(1, int(base * share))
            winner_votes = int(total_votes * float(rng.uniform(0.5, 0.8)))
            margin_votes = max(0, 2 * winner_votes - total_votes)
            contested = bool(rng.random() < 0.8)
            values = {
                "office_id": office_id,
                "office_type_id": office_type_id,
                "state": state,
                "election_date": election_date,
                "kind": "general",
                "turnout_class": cls,
                "electorate_kind": electorate_kind,
                "total_votes": total_votes,
                "winner_votes": winner_votes,
                "margin_votes": margin_votes,
                "contested": contested,
                "certified": True,
                "seats": 1,
                "seats_up_next": 1,
                "electorate": electorate,
                "population": population,
                "population_18": population_18,
                "geometry_quality": geometry_quality,
            }
            lines.append({key: values[key] for key in VOTES_LINE_KEYS})
    return lines


def make_ease_lines(n: int = 200, rng: numpy.random.Generator | None = None) -> list[dict[str, Any]]:
    """Synthetic ease.ndjson.gz lines, each with its stored Ease input rows and newcomer_won."""
    if rng is None:
        rng = numpy.random.default_rng(SEED)
    lines: list[dict[str, Any]] = []
    for _ in range(n):
        office_id = _uuid(rng)
        election_id = _uuid(rng)
        taken_on = (date(2026, 10, 1) + timedelta(days=int(rng.integers(0, 365)))).isoformat()
        votes = None if rng.random() < 0.1 else int(rng.integers(100, 20001))
        uncontested = (0.0, 0.5, 1.0)[int(rng.integers(0, 3))]
        open_seat = float(rng.integers(0, 2))
        margin_pct = None if rng.random() < 0.2 else round(float(rng.uniform(0, 60)), 2)
        cash = None if rng.random() < 0.5 else int(rng.integers(0, 5_000_001))
        # Basis points of the holder's cash against the benchmark (L-ease-inputs).
        cash_advantage = None if rng.random() < 0.6 else int(rng.integers(0, 40_001))
        ballot_cost = round(float(rng.random()), 4)
        pressure = (0.0, 0.5, 1.0)[int(rng.integers(0, 3))]
        lean = None if rng.random() < 0.3 else round(float(rng.uniform(-30, 30)), 1)
        # Basis points of the turnout rate (L-ease-inputs).
        turnout = None if rng.random() < 0.2 else int(rng.integers(500, 8001))
        ease = int(rng.integers(0, 101))
        u = float(rng.random())
        newcomer_won = None if u < 0.1 else u < 0.5
        values: dict[str, float | int | None] = {
            "votes_to_win": votes,
            "uncontested": uncontested,
            "open_seat": open_seat,
            "margin_pct": margin_pct,
            "incumbent_cash": cash,
            "cash_advantage": cash_advantage,
            "ballot_cost": ballot_cost,
            "deadline_pressure": pressure,
            "lean": lean,
            "turnout": turnout,
        }
        ease_inputs = [
            {
                "key": key,
                "value": values[key],
                "known": values[key] is not None,
                "source_url": None,
                "checked_at": None,
                "contribution": 0.0,
            }
            for key in EASE_INPUT_KEYS
        ]
        line = {
            "office_id": office_id,
            "election_id": election_id,
            "taken_on": taken_on,
            "ease": ease,
            "ease_inputs": ease_inputs,
            "votes_to_win": votes,
            "newcomer_won": newcomer_won,
        }
        lines.append({key: line[key] for key in EASE_LINE_KEYS})
    return lines


def make_matcher_lines(n: int = 200, rng: numpy.random.Generator | None = None) -> list[dict[str, Any]]:
    """Synthetic matcher.ndjson.gz lines: a decided filing's features and its resolution."""
    if rng is None:
        rng = numpy.random.default_rng(SEED)
    lines: list[dict[str, Any]] = []
    for _ in range(n):
        name_sim = round(float(rng.random()), 4)
        same_office = bool(rng.random() < 0.5)
        same_place = bool(rng.random() < 0.7)
        alias_hit = bool(rng.random() < 0.1)
        party_match = None if rng.random() < 0.2 else bool(rng.random() < 0.6)
        last_sim = round(float(rng.random()), 4)
        first_sim = round(float(rng.random()), 4)
        nickname_hit = bool(rng.random() < 0.05)
        suffix_conflict = bool(rng.random() < 0.03)
        u = float(rng.random())
        if u < 0.15:
            resolution = "rejected"
        elif name_sim + (0.2 if same_office else 0.0) > 0.75:
            resolution = "matched"
        else:
            resolution = "created"
        features = {
            "name_sim": name_sim,
            "same_office": same_office,
            "same_place": same_place,
            "alias_hit": alias_hit,
            "party_match": party_match,
            "last_sim": last_sim,
            "first_sim": first_sim,
            "nickname_hit": nickname_hit,
            "suffix_conflict": suffix_conflict,
        }
        lines.append({"features": {key: features[key] for key in MATCHER_FEATURE_KEYS}, "resolution": resolution})
    return lines


def make_matcher_line(
    *,
    name_sim: float | None = 0.9,
    same_office: bool | None = True,
    same_place: bool | None = True,
    alias_hit: bool | None = False,
    party_match: bool | None = None,
    resolution: str = "matched",
    features_null: bool = False,
) -> dict[str, Any]:
    """One matcher.ndjson.gz line with the values given; features_null gives a decision that stored no features."""
    values = {
        "name_sim": name_sim,
        "same_office": same_office,
        "same_place": same_place,
        "alias_hit": alias_hit,
        "party_match": party_match,
        "last_sim": name_sim,
        "first_sim": name_sim,
        "nickname_hit": False,
        "suffix_conflict": False,
    }
    features = None if features_null else {key: values[key] for key in MATCHER_FEATURE_KEYS}
    line = {"features": features, "resolution": resolution}
    return {key: line[key] for key in MATCHER_LINE_KEYS}


def make_search_lines(
    n_queries: int = 40, lines_per_query: int = 5, rng: numpy.random.Generator | None = None
) -> list[dict[str, Any]]:
    """Synthetic search.ndjson.gz lines: each query's searches together, the clicks following power_relevance.

    The default generator is this builder's own, so no other builder's draws depend on it.
    """
    if rng is None:
        rng = numpy.random.default_rng(SEED + 6)
    lines: list[dict[str, Any]] = []
    for q in range(n_queries):
        query = ("who " if q % 2 == 0 else "") + f"synthetic search {q:03d}"
        n_powers = 1 + int(rng.integers(0, 3))
        scores = sorted([round(float(rng.uniform(0.30, 0.90)), 4) for _ in range(n_powers)], reverse=True)
        power_scores = [{"power_id": f"power-{int(rng.integers(0, 41)):02d}", "score": score} for score in scores]
        for _ in range(lines_per_query):
            count = 2 + int(rng.integers(0, 19))
            result_office_ids = [_uuid(rng) for _ in range(count)]
            results: list[dict[str, Any]] = []
            weights: list[float] = []
            for k in range(count):
                level = int(rng.integers(0, 5))
                relevance = int(rng.choice([0, 1, 2, 3], p=[0.55, 0.15, 0.15, 0.15]))
                population = None if rng.random() < 0.1 else round(float(rng.uniform(2.5, 7.0)), 6)
                entry = {
                    "rules_rank": k,
                    "office_level": level,
                    "power_match": 1 if relevance else 0,
                    "power_relevance": relevance,
                    "log10_population": population,
                    "clicked": 0,
                }
                results.append({key: entry[key] for key in SEARCH_ENTRY_KEYS if entry[key] is not None})
                weights.append(float(numpy.exp(1.6 * relevance + 0.4 * (level in (0, 1)) - 0.08 * k)))
            clicked_office_id = None
            if float(rng.random()) >= 0.1:
                w = numpy.array(weights)
                clicked = int(rng.choice(count, p=w / w.sum()))
                results[clicked]["clicked"] = 1
                clicked_office_id = result_office_ids[clicked]
            line = {
                "query": query,
                "power_scores": [dict(power) for power in power_scores],
                "result_office_ids": result_office_ids,
                "clicked_office_id": clicked_office_id,
                "day": (date(2026, 10, 1) + timedelta(days=int(rng.integers(0, 60)))).isoformat(),
                "best_power_score": scores[0],
                "result_count": count,
                "question": 1 if query.startswith("who ") else 0,
                "results": results,
            }
            lines.append({key: line[key] for key in SEARCH_LINE_KEYS})
    return lines


def write_ndjson_gz(path: Path, lines: list[dict[str, Any]]) -> dict[str, Any]:
    """Writes the lines as gzip-compressed NDJSON with no time in the header; returns the manifest entry."""
    with path.open("wb") as f, gzip.GzipFile(filename="", mode="wb", fileobj=f, mtime=0) as gz:
        for line in lines:
            gz.write((json.dumps(line, separators=(",", ":")) + "\n").encode("utf-8"))
    body = path.read_bytes()
    return {"name": path.name, "rows": len(lines), "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest()}


@dataclass
class FullExport:
    dir: Path
    feed_lines: list[dict[str, Any]]
    votes_lines: list[dict[str, Any]]
    ease_lines: list[dict[str, Any]]
    matcher_lines: list[dict[str, Any]]
    search_lines: list[dict[str, Any]]
    manifest: dict[str, Any]


def build_full_export(folder: Path) -> FullExport:
    """Writes the five fixture files and the manifest into folder, in the export's file order."""
    folder.mkdir(parents=True, exist_ok=True)
    feed = feed_lines(FIXTURE_LINES)
    votes = make_votes_lines()
    ease = make_ease_lines()
    matcher = make_matcher_lines()
    search = make_search_lines()
    files = [
        write_ndjson_gz(folder / name, lines)
        for name, lines in zip(FULL_EXPORT_FILES, (feed, votes, ease, matcher, search), strict=True)
    ]
    manifest = {
        "export_id": FIXTURE_EXPORT_ID,
        "created_at": FIXTURE_CREATED_AT,
        "window_days": 180,
        "commit": FIXTURE_COMMIT,
        "files": files,
        "prefix": f"ml/exports/{FIXTURE_EXPORT_ID}/",
    }
    (folder / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")) + "\n", encoding="utf-8")
    return FullExport(
        dir=folder,
        feed_lines=feed,
        votes_lines=votes,
        ease_lines=ease,
        matcher_lines=matcher,
        search_lines=search,
        manifest=manifest,
    )


@pytest.fixture
def full_export(tmp_path: Path) -> FullExport:
    return build_full_export(tmp_path / "full-export")


@pytest.fixture
def matcher_line() -> Callable[..., dict[str, Any]]:
    return make_matcher_line


@pytest.fixture
def synthetic_matcher_lines() -> Callable[..., list[dict[str, Any]]]:
    return make_matcher_lines


@pytest.fixture
def matcher_export_factory(tmp_path: Path) -> Callable[..., Path]:
    """Writes an export that holds only matcher.ndjson.gz, or no file at all, into a new folder per call."""

    def make(lines: list[dict[str, Any]] | None = None, *, n: int = 200, include_file: bool = True) -> Path:
        made = len(list(tmp_path.glob("matcher-export-*")))
        folder = tmp_path / f"matcher-export-{made}"
        folder.mkdir()
        files: list[dict[str, Any]] = []
        if include_file:
            files.append(
                write_ndjson_gz(folder / "matcher.ndjson.gz", make_matcher_lines(n) if lines is None else lines)
            )
        manifest = {
            "export_id": "matcher-fixture",
            "created_at": FIXTURE_CREATED_AT,
            "window_days": 180,
            "commit": "0" * 40,
            "prefix": "ml/exports/matcher-fixture/",
            "files": files,
        }
        (folder / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")) + "\n", encoding="utf-8")
        return folder

    return make


VOTES_FIXTURE_ELECTIONS = (
    ("2020-11-03", "presidential_general"),
    ("2022-11-08", "midterm_general"),
    ("2024-11-05", "presidential_general"),
)


def make_votes_line(
    office_id: str,
    election_date: str,
    turnout_class: str,
    *,
    office_type_id: str,
    state: str,
    total_votes: int | None,
    population_18: int | None,
    electorate: int | None = None,
    electorate_kind: str = "public",
    geometry_quality: str = "exact",
    contested: bool | None = True,
    certified: bool = True,
    kind: str = "general",
) -> dict[str, Any]:
    """One votes.ndjson.gz line from explicit values, keys in VOTES_LINE_KEYS order."""
    if contested is True and total_votes is not None:
        winner_votes: int | None = int(numpy.ceil(total_votes * 0.55))
    elif contested is False:
        winner_votes = total_votes
    else:
        winner_votes = None
    margin_votes = (
        2 * winner_votes - total_votes
        if contested is True and winner_votes is not None and total_votes is not None
        else None
    )
    values = {
        "office_id": office_id,
        "office_type_id": office_type_id,
        "state": state,
        "election_date": election_date,
        "kind": kind,
        "turnout_class": turnout_class,
        "electorate_kind": electorate_kind,
        "total_votes": total_votes,
        "winner_votes": winner_votes,
        "margin_votes": margin_votes,
        "contested": contested,
        "certified": certified,
        "seats": 1,
        "seats_up_next": 1,
        "electorate": electorate,
        "population": population_18 * 13 // 10 if population_18 is not None else None,
        "population_18": population_18,
        "geometry_quality": geometry_quality,
    }
    return {key: values[key] for key in VOTES_LINE_KEYS}


def generate_votes_lines(offices: int) -> list[dict[str, Any]]:
    """Synthetic votes lines whose share falls with the electorate, three generals per office; the first k offices
    are the same for any count."""
    cats = feed_spec("votes_share")["categories"]
    types: list[str] = cats["office_type"]
    states: list[str] = cats["state"]
    rng = numpy.random.default_rng(SEED)
    lines: list[dict[str, Any]] = []
    for k in range(offices):
        office_id = f"00000000-0000-7000-8000-{k:012d}"
        population_18 = int(round(10 ** rng.uniform(3.0, 6.0)))
        for election_date, turnout_class in VOTES_FIXTURE_ELECTIONS:
            share = min(0.9, max(0.02, 0.62 - 0.09 * float(numpy.log10(population_18)) + rng.normal(0, 0.02)))
            if election_date == "2022-11-08":
                share *= 0.8
            total_votes = max(1, round(population_18 * share))
            contested = bool(rng.random() < 0.8)
            lines.append(
                make_votes_line(
                    office_id,
                    election_date,
                    turnout_class,
                    office_type_id=types[k % len(types)],
                    state=states[k % len(states)],
                    total_votes=total_votes,
                    population_18=population_18,
                    contested=contested,
                    certified=True,
                )
            )
    return lines


@pytest.fixture
def votes_line() -> Callable[..., dict[str, Any]]:
    return make_votes_line


@pytest.fixture
def synthetic_votes_lines() -> Callable[[int], list[dict[str, Any]]]:
    return generate_votes_lines


@pytest.fixture
def votes_export_factory(tmp_path: Path) -> Callable[..., Path]:
    """make(lines=None, *, offices=40, include_file=True): a new export folder holding votes.ndjson.gz and its
    manifest; without the file, a manifest with no files."""
    made = [0]

    def make(
        lines: list[dict[str, Any]] | None = None, *, offices: int = 40, include_file: bool = True
    ) -> Path:
        made[0] += 1
        folder = tmp_path / f"votes-export-{made[0]}"
        folder.mkdir(parents=True)
        files: list[dict[str, Any]] = []
        if include_file:
            body = generate_votes_lines(offices) if lines is None else lines
            files.append(write_ndjson_gz(folder / "votes.ndjson.gz", body))
        manifest = {
            "export_id": "votes-fixture",
            "created_at": "2027-01-17T10:30:00.000Z",
            "window_days": 180,
            "commit": "0" * 40,
            "prefix": "ml/exports/votes-fixture/",
            "files": files,
        }
        (folder / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")) + "\n", encoding="utf-8")
        return folder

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
