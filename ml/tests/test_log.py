import pytest

from citizenrun_ml.log import emit


def test_one_line_per_event(capfd: pytest.CaptureFixture[str]) -> None:
    emit("train.done", name="feed_engage", version="20270101-abcdef0", rows_train=480, rows_valid=120, trees=None)
    out, err = capfd.readouterr()
    assert out == "ml.train.done name=feed_engage version=20270101-abcdef0 rows_train=480 rows_valid=120 trees=null\n"
    assert err == ""


def test_booleans_and_floats(capfd: pytest.CaptureFixture[str]) -> None:
    emit("train.done", gate=True, other=False, share=0.1, count=3)
    out, _ = capfd.readouterr()
    assert out == "ml.train.done gate=true other=false share=0.1 count=3\n"


@pytest.mark.parametrize("value", ["two words", "a=b", "line\nbreak", "my_group_id", "group"])
def test_refuses_unsafe_strings(value: str, capfd: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(ValueError):
        emit("train.skip", name=value)
    assert capfd.readouterr().out == ""


def test_refuses_a_prefixed_event(capfd: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(ValueError):
        emit("ml.train.done", name="feed_engage")
    assert capfd.readouterr().out == ""
