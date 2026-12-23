import re
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "tools/train_local.sh"
WORKFLOW = Path(__file__).resolve().parents[2] / ".github/workflows/ml-train.yml"
STEP = "python -m citizenrun_ml."
# A line that sets a bucket variable: the script reads them from its environment only (D-416).
ASSIGNS_BUCKET_VARIABLE = re.compile(r"^\s*(export\s+)?(DATA_[A-Z_]+|S3_FORCE_PATH_STYLE)=")


def cut(line: str) -> str:
    """The text of a step line from `citizenrun_ml.` up to ` 2>&1`."""
    start = line.index("citizenrun_ml.")
    return line[start : line.index(" 2>&1", start)]


def steps(path: Path) -> list[str]:
    return [cut(line) for line in path.read_text(encoding="utf-8").splitlines() if STEP in line]


def test_the_local_script_runs_the_workflows_steps() -> None:
    script = steps(SCRIPT)
    workflow: list[str] = []
    for step in steps(WORKFLOW):
        if step not in workflow:  # the two jobs share the steps
            workflow.append(step)
    assert script == workflow
    assert script[0].startswith("citizenrun_ml.fetch ")
    assert script[-1].startswith("citizenrun_ml.upload ")
    assert [s.split()[0] for s in script] == [
        "citizenrun_ml.fetch",
        "citizenrun_ml.train_feed",
        "citizenrun_ml.train_feed",
        "citizenrun_ml.train_feed",
        "citizenrun_ml.train_votes",
        "citizenrun_ml.train_votes",
        "citizenrun_ml.train_votes",
        "citizenrun_ml.train_ease",
        "citizenrun_ml.train_matcher",
        "citizenrun_ml.train_search",
        "citizenrun_ml.upload",
    ]


def test_the_local_script_sets_no_bucket_variable() -> None:
    lines = SCRIPT.read_text(encoding="utf-8").splitlines()
    assert [line for line in lines if ASSIGNS_BUCKET_VARIABLE.match(line)] == []
