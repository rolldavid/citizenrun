import sys


def _unsafe(text: str) -> bool:
    # A space, `=` or a line break would split the line; the export's hashed user column name is what the
    # training log check greps for, so no line may carry it (D-290, ML-log).
    return any(c in text for c in (" ", "=", "\n", "\r")) or "group" in text


def _text(value: int | float | bool | str | None) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if value is None:
        return "null"
    if isinstance(value, float):
        return repr(value)
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str):
        if _unsafe(value):
            raise ValueError("unsafe log value")
        return value
    raise ValueError("unsupported log value type")


class _SilentLogger:
    def info(self, msg: str) -> None:
        pass

    def warning(self, msg: str) -> None:
        pass


def silence_lightgbm() -> None:
    """Sends LightGBM's own log messages nowhere, so every output line is one of emit()'s."""
    import lightgbm

    lightgbm.register_logger(_SilentLogger())


def emit(event: str, **fields: int | float | bool | str | None) -> None:
    """Writes one line `ml.<event> key=value ...` to standard output: the only output of the package (ML-log)."""
    if event.startswith("ml.") or _unsafe(event):
        raise ValueError("unsafe log event")
    parts = ["ml." + event]
    for key, value in fields.items():
        parts.append(f"{key}={_text(value)}")
    sys.stdout.write(" ".join(parts) + "\n")
    sys.stdout.flush()
