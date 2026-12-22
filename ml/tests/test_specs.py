import gzip
import hashlib
import json
from pathlib import Path

import pytest
from conftest import (
    EASE_INPUT_KEYS,
    EASE_LINE_KEYS,
    FULL_EXPORT_FILES,
    MATCHER_FEATURE_KEYS,
    MATCHER_LINE_KEYS,
    VOTES_LINE_KEYS,
    FeedExport,
    FullExport,
    build_full_export,
)

from citizenrun_ml.specs import feed_spec, load_ease_weights, load_specs

RANKER_INPUTS = [
    "term_r",
    "term_i",
    "term_o",
    "term_u",
    "term_f",
    "term_e",
    "base_score",
    "affinity_issue",
    "affinity_office_type",
    "affinity_card_type",
    "card_type",
    "office_level",
    "item_issue",
    "issue_starred",
    "opportunity",
    "impact",
    "ease",
    "days_to_deadline",
    "age_hours",
    "days_since_change",
    "ranked_likes",
    "ranked_comments",
    "ranked_reposts",
    "media_count",
    "is_video",
    "author_followed",
    "user_issue_count",
    "user_starred_count",
    "user_has_districts",
    "platform",
]


def test_specs_load() -> None:
    specs = load_specs()
    assert specs["format"] == "model-specs-v1"
    for name in ("feed_engage", "feed_deep", "feed_hide"):
        model = specs["models"][name]
        assert model["feature_names"] == RANKER_INPUTS
        assert all(key in model["feature_names"] for key in model["categories"])
        categories = model["categories"]
        assert len(categories["card_type"]) == 14
        assert len(categories["office_level"]) == 5
        assert len(categories["item_issue"]) == 19
        assert len(categories["platform"]) == 3
        assert feed_spec(name) == {"feature_names": RANKER_INPUTS, "categories": categories}


def test_an_unknown_model_name_raises() -> None:
    with pytest.raises(KeyError):
        feed_spec("votes_point")


def test_ease_weights_load() -> None:
    assert isinstance(load_ease_weights(), dict)


MODEL_NAMES = [
    "feed_engage",
    "feed_deep",
    "feed_hide",
    "votes_share",
    "votes_share_q10",
    "votes_share_q90",
    "ease_calibration",
    "filing_matcher",
]
VOTES_FEATURES = ["office_type", "state", "turnout_class", "log10_electorate", "contested_last"]
MATCHER_FEATURES = ["name_sim", "same_office", "same_place", "alias_hit", "party_match"]


def _read_lines(path: Path) -> list[dict]:
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return [json.loads(text) for text in f]


def test_specs_list_every_model() -> None:
    assert list(load_specs()["models"]) == MODEL_NAMES


def test_votes_specs() -> None:
    specs = load_specs()
    for name in ("votes_share", "votes_share_q10", "votes_share_q90"):
        model = specs["models"][name]
        assert model["feature_names"] == VOTES_FEATURES
        categories = model["categories"]
        assert list(categories) == ["office_type", "state", "turnout_class"]
        assert [len(categories[key]) for key in categories] == [48, 56, 9]
        for key in ("office_type", "state"):
            assert categories[key] == sorted(categories[key])
            assert len(set(categories[key])) == len(categories[key])
        assert categories["turnout_class"] == list(specs["turnout_share_pct"])


def test_ease_and_matcher_specs() -> None:
    models = load_specs()["models"]
    assert models["ease_calibration"]["feature_names"] == list(load_ease_weights()["weights"])
    assert models["ease_calibration"]["categories"] == {}
    assert models["filing_matcher"]["feature_names"] == MATCHER_FEATURES
    assert models["filing_matcher"]["categories"] == {}


def test_every_category_key_is_a_feature() -> None:
    for name, model in load_specs()["models"].items():
        assert all(key in model["feature_names"] for key in model["categories"]), name


def test_the_full_export_holds_four_files(full_export: FullExport) -> None:
    files = full_export.manifest["files"]
    assert [entry["name"] for entry in files] == list(FULL_EXPORT_FILES)
    assert [entry["rows"] for entry in files] == [600, 200, 200, 200]
    written = json.loads((full_export.dir / "manifest.json").read_text(encoding="utf-8"))
    assert written == full_export.manifest
    for entry in files:
        body = (full_export.dir / entry["name"]).read_bytes()
        assert entry["bytes"] == len(body)
        assert entry["sha256"] == hashlib.sha256(body).hexdigest()
        assert len(_read_lines(full_export.dir / entry["name"])) == entry["rows"]

    votes = _read_lines(full_export.dir / "votes.ndjson.gz")
    ease = _read_lines(full_export.dir / "ease.ndjson.gz")
    matcher = _read_lines(full_export.dir / "matcher.ndjson.gz")
    assert votes == full_export.votes_lines
    assert ease == full_export.ease_lines
    assert matcher == full_export.matcher_lines
    assert tuple(votes[0]) == VOTES_LINE_KEYS
    assert tuple(ease[0]) == EASE_LINE_KEYS
    assert tuple(matcher[0]) == MATCHER_LINE_KEYS

    for line in ease:
        assert tuple(row["key"] for row in line["ease_inputs"]) == EASE_INPUT_KEYS
        assert all(row["known"] == (row["value"] is not None) for row in line["ease_inputs"])
    for line in matcher:
        assert tuple(line["features"]) == MATCHER_FEATURE_KEYS
    assert {line["resolution"] for line in matcher} == {"matched", "created", "rejected"}
    newcomer = [line["newcomer_won"] for line in ease]
    assert any(value is None for value in newcomer)
    assert any(value is True for value in newcomer)
    assert any(value is False for value in newcomer)

    cats = load_specs()["models"]["votes_share"]["categories"]
    for line in votes:
        base = line["electorate"] if line["electorate"] is not None else line["population_18"]
        assert 1 <= line["total_votes"] <= base
        assert line["office_type_id"] in cats["office_type"]
        assert line["state"] in cats["state"]
        assert line["turnout_class"] in cats["turnout_class"]


def test_the_full_export_is_the_same_every_time(tmp_path_factory: pytest.TempPathFactory) -> None:
    first = build_full_export(tmp_path_factory.mktemp("first"))
    second = build_full_export(tmp_path_factory.mktemp("second"))
    for name in (*FULL_EXPORT_FILES, "manifest.json"):
        assert (first.dir / name).read_bytes() == (second.dir / name).read_bytes(), name


def test_the_feed_lines_did_not_change(feed_export: FeedExport, full_export: FullExport) -> None:
    assert _read_lines(full_export.dir / "feed.ndjson.gz") == _read_lines(feed_export.dir / "feed.ndjson.gz")
    assert full_export.feed_lines == feed_export.lines
