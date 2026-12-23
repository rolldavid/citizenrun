from pathlib import Path

REPO = Path(__file__).resolve().parents[3]  # the folder that holds ml/ (ML-layout)

SEED = 20261115  # the seed of the TEST-gbdt-parity fixture, used for training too
LGB_COMMON = {  # D-290: deterministic, a fixed seed, 4 threads, row-wise (ML-train-params)
    "learning_rate": 0.05,
    "num_leaves": 31,  # at most 30 deep, inside the caps of L-model-validate and J-models.poll
    "max_depth": -1,
    "min_data_in_leaf": 20,
    "lambda_l2": 1.0,
    "feature_fraction": 1.0,
    "bagging_fraction": 1.0,
    "bagging_freq": 0,
    "max_bin": 255,
    "linear_tree": False,  # D-289: linear trees are refused
    "deterministic": True,
    "seed": SEED,
    "num_threads": 4,
    "force_row_wise": True,
    "verbosity": -1,
}
LGB_ROUNDS = 300  # passed as num_boost_round, never inside params; no early stopping
VALID_SHARE = 0.2
MIN_ROWS = {"feed": 50, "votes": 50, "ease": 20, "matcher": 20, "search": 50}
MIN_KEYS_FOR_SPLIT = 5  # distinct groups (feed), offices (votes) or queries (search)
MIN_ROWS_FOR_SPLIT = 50  # rows (matcher)

FEED_LABELS = ("engage", "deep", "hide")
# FEED_RANKER_MODELS of L-feed-arm, each with the label it trains on (ML-train-feed)
FEED_MODELS = {"feed_engage": "engage", "feed_deep": "deep", "feed_hide": "hide"}
