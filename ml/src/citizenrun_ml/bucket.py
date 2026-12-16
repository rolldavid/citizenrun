import os
from typing import Any

import boto3
import botocore.config
from botocore.exceptions import ClientError

_CLIENT_VARS = ("DATA_ENDPOINT", "DATA_REGION", "DATA_ACCESS_KEY_ID", "DATA_SECRET_ACCESS_KEY")
_NOT_FOUND = ("404", "NoSuchKey", "NotFound")


class MissingEnv(Exception):
    """A DATA_* variable is unset or empty; the message holds the variable names only."""


def _require(names: tuple[str, ...]) -> dict[str, str]:
    values = {name: os.environ.get(name, "") for name in names}
    missing = [name for name, value in values.items() if value == ""]
    if missing:
        raise MissingEnv(" ".join(missing))
    return values


def client() -> Any:
    """The S3 client of the data bucket (ML-fetch step 1); path-style only when S3_FORCE_PATH_STYLE is `true`."""
    env = _require(_CLIENT_VARS)
    kwargs: dict[str, Any] = {
        "endpoint_url": env["DATA_ENDPOINT"],
        "region_name": env["DATA_REGION"],
        "aws_access_key_id": env["DATA_ACCESS_KEY_ID"],
        "aws_secret_access_key": env["DATA_SECRET_ACCESS_KEY"],
    }
    if os.environ.get("S3_FORCE_PATH_STYLE") == "true":
        kwargs["config"] = botocore.config.Config(s3={"addressing_style": "path"})
    return boto3.client("s3", **kwargs)


def bucket_name() -> str:
    """DATA_BUCKET."""
    return _require(("DATA_BUCKET",))["DATA_BUCKET"]


def _not_found(error: ClientError) -> bool:
    return str(error.response.get("Error", {}).get("Code", "")) in _NOT_FOUND


def get_bytes(c: Any, bucket: str, key: str) -> bytes | None:
    """The object's bytes, or None when the key does not exist."""
    try:
        response = c.get_object(Bucket=bucket, Key=key)
    except ClientError as error:
        if _not_found(error):
            return None
        raise
    return response["Body"].read()


def exists(c: Any, bucket: str, key: str) -> bool:
    """True when head_object finds the key; False on 404; any other error raises."""
    try:
        c.head_object(Bucket=bucket, Key=key)
    except ClientError as error:
        if _not_found(error):
            return False
        raise
    return True


def put_json(c: Any, bucket: str, key: str, body: bytes) -> None:
    """Puts a JSON object."""
    c.put_object(Bucket=bucket, Key=key, Body=body, ContentType="application/json")
