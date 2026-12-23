# ml

The model training package. It turns the worker's weekly training export into the `model.json`,
`metrics.json` and `parity.json` files that the worker registers. It is used for training only: no
service imports it, it holds no database URL, and it reads and writes only the `data` bucket.

## Entry points

Run from this folder, with `uv` and the locked environment:

    uv sync --locked
    uv run --locked python -m citizenrun_ml.fetch --out out/export
    uv run --locked python -m citizenrun_ml.train_feed --model feed_engage --export out/export \
        --out out/models --version <YYYYMMDD-sha7> --git-sha <sha>
    uv run --locked python -m citizenrun_ml.train_votes --model <votes_share | votes_share_q10 | votes_share_q90>
    uv run --locked python -m citizenrun_ml.train_ease --export out/export --out out/models --version <YYYYMMDD-sha7> --git-sha <sha>
    uv run --locked python -m citizenrun_ml.train_matcher --export out/export --out out/models --version <YYYYMMDD-sha7> --git-sha <sha>
    uv run --locked python -m citizenrun_ml.train_search --export out/export --out out/models --version <YYYYMMDD-sha7> --git-sha <sha>
    uv run --locked python -m citizenrun_ml.upload --models out/models --log <train log>
    uv run --locked python -m tools.make_parity_fixture
    bash tools/train_local.sh

Each entry point exits 0 when done or skipped, 1 on a failure and 2 on bad arguments or missing
`DATA_*` variables.

## Tests

    uv run --directory ml pytest

No test touches a bucket or the network.

## Settings

Copy `.env.example` to `.env` for a local run (`uv run --locked --env-file .env ...`). `.env` is never
committed, and `.env.example` holds only the local object store's public settings.

## Output

Nothing here prints a row, a feature value or a group id. The only output is one `ml.<event>` line per
event, written by `log.emit`; the training log is checked for the export's hashed user column name before
any file leaves the machine.
