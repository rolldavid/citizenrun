import hashlib
import json
from pathlib import Path
from typing import Any

import pytest
from conftest import FeedExport, StubS3

from citizenrun_ml.fetch import main

LATEST = "ml/latest.json"


def serve(stub: StubS3, export: FeedExport, manifest: dict[str, Any] | None = None) -> bytes:
    """Puts the fixture's feed file and a latest.json into the stub; returns latest.json's bytes."""
    manifest = export.manifest if manifest is None else manifest
    stub.objects[export.manifest["prefix"] + "feed.ndjson.gz"] = (export.dir / "feed.ndjson.gz").read_bytes()
    latest = json.dumps(manifest, indent=1).encode("utf-8")
    stub.objects[LATEST] = latest
    return latest


def test_missing_variables_exit_2(
    stub_bucket: StubS3, fake_data_env: None, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capfd: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("DATA_BUCKET")
    assert main(["--out", str(tmp_path / "out")]) == 2
    out, err = capfd.readouterr()
    assert out == "ml.fetch.error reason=missing_env name=null\n"
    assert err == ""
    assert stub_bucket.calls == []


def test_an_empty_variable_exits_2(
    stub_bucket: StubS3, fake_data_env: None, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capfd: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("DATA_SECRET_ACCESS_KEY", "")
    assert main(["--out", str(tmp_path / "out")]) == 2
    assert capfd.readouterr().out == "ml.fetch.error reason=missing_env name=null\n"


@pytest.mark.parametrize("argv", [[], ["--out"], ["--out", "x", "--extra"], ["--help"], ["--ou", "x"]])
def test_an_argument_error_exits_2_and_writes_nothing(
    argv: list[str], stub_bucket: StubS3, fake_data_env: None, capfd: pytest.CaptureFixture[str]
) -> None:
    assert main(argv) == 2
    assert capfd.readouterr() == ("", "")
    assert stub_bucket.calls == []


def test_no_manifest_exits_1(
    stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, capfd: pytest.CaptureFixture[str]
) -> None:
    assert main(["--out", str(tmp_path / "out")]) == 1
    assert capfd.readouterr().out == "ml.fetch.error reason=no_manifest name=null\n"


def bad_manifests(manifest: dict[str, Any]) -> list[Any]:
    file = manifest["files"][0]
    return [
        manifest | {"window_days": 90},
        manifest | {"files": [file | {"name": "../x.ndjson.gz"}]},
        manifest | {"files": [file | {"sha256": file["sha256"][:63]}]},
        manifest | {"created_at": "last week"},
        manifest | {"files": [file | {"rows": -1}]},
        {k: v for k, v in manifest.items() if k != "commit"},
        manifest | {"commit": 7},
        manifest | {"window_days": True},
        [manifest],
    ]


@pytest.mark.parametrize("case", range(9))
def test_a_bad_manifest_exits_1(
    case: int, feed_export: FeedExport, stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, capfd: pytest.CaptureFixture[str]
) -> None:
    serve(stub_bucket, feed_export, bad_manifests(feed_export.manifest)[case])
    out_dir = tmp_path / "out"
    assert main(["--out", str(out_dir)]) == 1
    assert capfd.readouterr().out == "ml.fetch.error reason=bad_manifest name=null\n"
    assert not out_dir.exists() or list(out_dir.iterdir()) == []


def test_a_manifest_that_is_not_json_exits_1(
    stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, capfd: pytest.CaptureFixture[str]
) -> None:
    stub_bucket.objects[LATEST] = b"not json"
    assert main(["--out", str(tmp_path / "out")]) == 1
    assert capfd.readouterr().out == "ml.fetch.error reason=bad_manifest name=null\n"


def test_a_checksum_mismatch_exits_1(
    feed_export: FeedExport, stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, capfd: pytest.CaptureFixture[str]
) -> None:
    votes = b"synthetic votes bytes"
    votes_entry = {"name": "votes.ndjson.gz", "rows": 1, "bytes": len(votes), "sha256": hashlib.sha256(votes).hexdigest()}
    feed_entry = feed_export.manifest["files"][0] | {"sha256": "0" * 64}
    manifest = feed_export.manifest | {"files": [votes_entry, feed_entry]}
    serve(stub_bucket, feed_export, manifest)
    stub_bucket.objects[manifest["prefix"] + "votes.ndjson.gz"] = votes
    out_dir = tmp_path / "out"
    assert main(["--out", str(out_dir)]) == 1
    assert capfd.readouterr().out == "ml.fetch.error reason=checksum name=feed.ndjson.gz\n"
    assert sorted(p.name for p in out_dir.iterdir()) == ["votes.ndjson.gz"]
    assert (out_dir / "votes.ndjson.gz").read_bytes() == votes


def test_a_missing_file_or_a_wrong_length_exits_1(
    feed_export: FeedExport, stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, capfd: pytest.CaptureFixture[str]
) -> None:
    serve(stub_bucket, feed_export)
    del stub_bucket.objects[feed_export.manifest["prefix"] + "feed.ndjson.gz"]
    assert main(["--out", str(tmp_path / "a")]) == 1
    assert capfd.readouterr().out == "ml.fetch.error reason=checksum name=feed.ndjson.gz\n"
    serve(stub_bucket, feed_export, feed_export.manifest | {"files": [feed_export.manifest["files"][0] | {"bytes": 1}]})
    assert main(["--out", str(tmp_path / "b")]) == 1
    assert capfd.readouterr().out == "ml.fetch.error reason=checksum name=feed.ndjson.gz\n"


def test_fetches_every_file(
    feed_export: FeedExport, stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, capfd: pytest.CaptureFixture[str]
) -> None:
    latest = serve(stub_bucket, feed_export)
    out_dir = tmp_path / "out"
    assert main(["--out", str(out_dir)]) == 0
    out, err = capfd.readouterr()
    assert out == "ml.fetch.done export_id=fixture-export files=1\n"
    assert err == ""
    assert (out_dir / "feed.ndjson.gz").read_bytes() == (feed_export.dir / "feed.ndjson.gz").read_bytes()
    assert (out_dir / "manifest.json").read_bytes() == latest
    assert [c[0] for c in stub_bucket.calls] == ["get_object", "get_object"]
    assert all(c[1] == "test-bucket" for c in stub_bucket.calls)
    assert stub_bucket.calls[1][2] == "ml/exports/fixture-export/feed.ndjson.gz"


def test_a_prefix_without_a_trailing_slash(
    feed_export: FeedExport, stub_bucket: StubS3, fake_data_env: None, tmp_path: Path
) -> None:
    serve(stub_bucket, feed_export, feed_export.manifest | {"prefix": "ml/exports/fixture-export"})
    assert main(["--out", str(tmp_path / "out")]) == 0
    assert stub_bucket.calls[1][2] == "ml/exports/fixture-export/feed.ndjson.gz"


def test_a_null_commit_is_accepted(
    feed_export: FeedExport, stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, capfd: pytest.CaptureFixture[str]
) -> None:
    serve(stub_bucket, feed_export, feed_export.manifest | {"commit": None})
    assert main(["--out", str(tmp_path / "out")]) == 0
    assert capfd.readouterr().out == "ml.fetch.done export_id=fixture-export files=1\n"


def test_a_store_error_exits_1_without_output(
    stub_bucket: StubS3, fake_data_env: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capfd: pytest.CaptureFixture[str]
) -> None:
    def broken(Bucket: str, Key: str) -> Any:
        raise OSError("connection refused to stub.invalid")

    monkeypatch.setattr(stub_bucket, "get_object", broken)
    assert main(["--out", str(tmp_path / "out")]) == 1
    assert capfd.readouterr() == ("", "")
