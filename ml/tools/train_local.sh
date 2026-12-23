#!/usr/bin/env bash
# The training steps of .github/workflows/ml-train.yml, run from ml/ on this machine (D-416).
set -euo pipefail
GITHUB_SHA="${GITHUB_SHA:-$(git rev-parse HEAD)}"
RUNNER_TEMP="${RUNNER_TEMP:-$(mktemp -d)}"
ML_VERSION="$(date -u +%Y%m%d)-${GITHUB_SHA::7}"
touch "$RUNNER_TEMP/train.log"
finish() {
  local code=$?
  if grep -qF 'group' "$RUNNER_TEMP/train.log"; then code=1; fi
  if [ "$code" -ne 0 ]; then code=1; fi
  echo "train.log: $RUNNER_TEMP/train.log version: $ML_VERSION"
  exit "$code"
}
trap finish EXIT
uv run --locked python -m citizenrun_ml.fetch --out out/export 2>&1 | tee -a "$RUNNER_TEMP/train.log"
uv run --locked python -m citizenrun_ml.train_feed --model feed_engage --export out/export --out out/models --version "$ML_VERSION" --git-sha "$GITHUB_SHA" 2>&1 | tee -a "$RUNNER_TEMP/train.log"
uv run --locked python -m citizenrun_ml.train_feed --model feed_deep --export out/export --out out/models --version "$ML_VERSION" --git-sha "$GITHUB_SHA" 2>&1 | tee -a "$RUNNER_TEMP/train.log"
uv run --locked python -m citizenrun_ml.train_feed --model feed_hide --export out/export --out out/models --version "$ML_VERSION" --git-sha "$GITHUB_SHA" 2>&1 | tee -a "$RUNNER_TEMP/train.log"
uv run --locked python -m citizenrun_ml.train_votes --model votes_share --export out/export --out out/models --version "$ML_VERSION" --git-sha "$GITHUB_SHA" 2>&1 | tee -a "$RUNNER_TEMP/train.log"
uv run --locked python -m citizenrun_ml.train_votes --model votes_share_q10 --export out/export --out out/models --version "$ML_VERSION" --git-sha "$GITHUB_SHA" 2>&1 | tee -a "$RUNNER_TEMP/train.log"
uv run --locked python -m citizenrun_ml.train_votes --model votes_share_q90 --export out/export --out out/models --version "$ML_VERSION" --git-sha "$GITHUB_SHA" 2>&1 | tee -a "$RUNNER_TEMP/train.log"
uv run --locked python -m citizenrun_ml.train_ease --export out/export --out out/models --version "$ML_VERSION" --git-sha "$GITHUB_SHA" 2>&1 | tee -a "$RUNNER_TEMP/train.log"
uv run --locked python -m citizenrun_ml.train_matcher --export out/export --out out/models --version "$ML_VERSION" --git-sha "$GITHUB_SHA" 2>&1 | tee -a "$RUNNER_TEMP/train.log"
uv run --locked python -m citizenrun_ml.train_search --export out/export --out out/models --version "$ML_VERSION" --git-sha "$GITHUB_SHA" 2>&1 | tee -a "$RUNNER_TEMP/train.log"
uv run --locked python -m citizenrun_ml.upload --models out/models --log "$RUNNER_TEMP/train.log" 2>&1 | tee -a "$RUNNER_TEMP/train.log"
