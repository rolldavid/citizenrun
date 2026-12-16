import pytest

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
