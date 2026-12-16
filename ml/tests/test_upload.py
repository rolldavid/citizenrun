from pathlib import Path
from typing import Any

import pytest
from conftest import StubS3

from citizenrun_ml import bucket
from citizenrun_ml.upload import main

FILES = ("model.json", "metrics.json", "parity.json")
DATA_VARS = ("DATA_BUCKET", "DATA_ENDPOINT", "DATA_REGION", "DATA_ACCESS_KEY_ID", "DATA_SECRET_ACCESS_KEY")


def make_version(models: Path, name: str, version: str, files: tuple[str, ...] = FILES) -> None:
    folder = models / name / version
    folder.mkdir(parents=True)
    for file in files:
        (folder / file).write_bytes(f'{{"file":"{file}","version":"{version}"}}\n'.encode("ascii"))


def put_keys(stub: StubS3) -> list[str]:
    return [key for call, _, key in stub.calls if call == "put_object"]


def test_upload_refuses_a_bad_log(
    stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capfd: Any
) -> None:
    created: list[bool] = []
    stub_client = bucket.client

    def client() -> Any:
        created.append(True)
        return stub_client()

    monkeypatch.setattr(bucket, "client", client)
    models = tmp_path / "models"
    make_version(models, "feed_engage", "20270117-0123456")
    log = tmp_path / "train.log"
    log.write_text("ml.fetch.done export_id=x files=1\na line naming the group column\n", encoding="utf-8")
    assert main(["--models", str(models), "--log", str(log)]) == 1
    assert capfd.readouterr() == ("ml.upload.refused reason=log_check\n", "")
    assert stub_bucket.calls == []
    assert created == []


def test_a_clean_log_uploads(stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, capfd: Any) -> None:
    models = tmp_path / "models"
    make_version(models, "feed_engage", "20270117-0123456")
    log = tmp_path / "train.log"
    log.write_text("ml.train.done name=feed_engage version=20270117-0123456 rows_train=1 rows_valid=0 trees=1\n")
    assert main(["--models", str(models), "--log", str(log)]) == 0
    assert capfd.readouterr() == ("ml.upload.done name=feed_engage version=20270117-0123456\n", "")


def test_never_overwrites(stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, capfd: Any) -> None:
    models = tmp_path / "models"
    make_version(models, "feed_engage", "20270117-0123456")
    make_version(models, "feed_engage", "20270118-0123456")
    stub_bucket.objects["models/feed_engage/20270117-0123456/model.json"] = b"registered"
    assert main(["--models", str(models)]) == 0
    assert capfd.readouterr() == (
        "ml.upload.exists name=feed_engage version=20270117-0123456\n"
        "ml.upload.done name=feed_engage version=20270118-0123456\n",
        "",
    )
    assert not any("20270117-0123456" in key for key in put_keys(stub_bucket))
    assert stub_bucket.objects["models/feed_engage/20270117-0123456/model.json"] == b"registered"


def test_uploads_three_files_in_order(
    stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capfd: Any
) -> None:
    content_types: list[str] = []
    put = stub_bucket.put_object

    def recording_put(Bucket: str, Key: str, Body: bytes, ContentType: str) -> dict[str, Any]:
        content_types.append(ContentType)
        return put(Bucket=Bucket, Key=Key, Body=Body, ContentType=ContentType)

    monkeypatch.setattr(stub_bucket, "put_object", recording_put)
    models = tmp_path / "models"
    make_version(models, "feed_deep", "20270117-0123456")
    assert main(["--models", str(models)]) == 0
    prefix = "models/feed_deep/20270117-0123456/"
    assert stub_bucket.calls == [
        ("head_object", "test-bucket", prefix + "model.json"),
        ("put_object", "test-bucket", prefix + "model.json"),
        ("put_object", "test-bucket", prefix + "metrics.json"),
        ("put_object", "test-bucket", prefix + "parity.json"),
    ]
    assert content_types == ["application/json"] * 3
    for file in FILES:
        assert stub_bucket.objects[prefix + file] == (models / "feed_deep" / "20270117-0123456" / file).read_bytes()
    assert capfd.readouterr() == ("ml.upload.done name=feed_deep version=20270117-0123456\n", "")


def test_versions_in_name_then_version_order(
    stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, capfd: Any
) -> None:
    models = tmp_path / "models"
    make_version(models, "feed_hide", "20270101-aaaaaaa")
    make_version(models, "feed_engage", "20270102-bbbbbbb")
    make_version(models, "feed_engage", "20270101-ccccccc")
    make_version(models, "feed_deep", "20270101-ddddddd", files=("model.json", "metrics.json"))
    assert main(["--models", str(models)]) == 0
    assert capfd.readouterr() == (
        "ml.upload.done name=feed_engage version=20270101-ccccccc\n"
        "ml.upload.done name=feed_engage version=20270102-bbbbbbb\n"
        "ml.upload.done name=feed_hide version=20270101-aaaaaaa\n",
        "",
    )
    assert not any("feed_deep" in key for _, _, key in stub_bucket.calls)


def test_a_failed_put_exits_1_and_keeps_earlier_versions(
    stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capfd: Any
) -> None:
    put = stub_bucket.put_object

    def failing_put(Bucket: str, Key: str, Body: bytes, ContentType: str) -> dict[str, Any]:
        if Key.startswith("models/feed_hide/"):
            raise OSError("connection reset by stub.invalid")
        return put(Bucket=Bucket, Key=Key, Body=Body, ContentType=ContentType)

    monkeypatch.setattr(stub_bucket, "put_object", failing_put)
    models = tmp_path / "models"
    make_version(models, "feed_engage", "20270117-0123456")
    make_version(models, "feed_hide", "20270117-0123456")
    assert main(["--models", str(models)]) == 1
    assert capfd.readouterr() == ("ml.upload.done name=feed_engage version=20270117-0123456\n", "")
    assert "models/feed_engage/20270117-0123456/parity.json" in stub_bucket.objects


def test_missing_variables_exit_2(
    stub_bucket: StubS3, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capfd: Any
) -> None:
    for name in DATA_VARS:
        monkeypatch.delenv(name, raising=False)
    models = tmp_path / "models"
    make_version(models, "feed_engage", "20270117-0123456")
    assert main(["--models", str(models)]) == 2
    assert capfd.readouterr() == ("", "")
    assert stub_bucket.calls == []


def test_an_empty_variable_exits_2(
    stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capfd: Any
) -> None:
    monkeypatch.setenv("DATA_BUCKET", "")
    assert main(["--models", str(tmp_path)]) == 2
    assert capfd.readouterr() == ("", "")
    assert stub_bucket.calls == []


@pytest.mark.parametrize("argv", [[], ["--models"], ["--models", "m", "--extra"], ["--help"], ["--model", "m"]])
def test_an_argument_error_exits_2_and_writes_nothing(
    argv: list[str], stub_bucket: StubS3, fake_data_env: None, capfd: Any
) -> None:
    assert main(argv) == 2
    assert capfd.readouterr() == ("", "")
    assert stub_bucket.calls == []
