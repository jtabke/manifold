"""Evaluate one Python model function for Manifold's model checks.

Usage: model_worker.py FILE FUNCTION

Reads one JSON request per line on stdin and writes one JSON response per line.
Numbers are in the declared units, and the function returns a dict of numbers. It
takes either named inputs, `evaluate(load=65, width=84)`, or one dict of inputs. It
may also take `track(name, value)`: that records an intermediate result and returns
the value to use from there on, so that Manifold can test what an error in that
result would do, and `progress(fraction)`, which reports how far a slow run is.

Results that are not single numbers are for people to look at: a list, a dict of
columns, two equal lists `(x, y)`, a 2-D array or a matplotlib figure. They are sent
only when a request asks to show them.

This runs the user's own code with the user's own permissions. It is not a sandbox.
"""

from __future__ import annotations

import base64
import importlib.util
import inspect
import io
import json
import math
import platform
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any


def _number(name: str, value: Any) -> float:
    if isinstance(value, bool):
        raise TypeError(f"{name} is a bool, not a number")
    try:
        return float(value)
    except (TypeError, ValueError) as exc:
        raise TypeError(f"{name} is {type(value).__name__}, not a number") from exc


MAX_SHOWN_VALUES = 100_000
MAX_LINE_POINTS = 1000
MAX_IMAGE_BYTES = 4_000_000
MAX_DATA_BYTES = 2_000_000


def _plain_data(value: Any) -> Any:
    """Convert numpy/pandas/nested structures into bounded JSON-safe Python data."""
    if value is None or isinstance(value, (bool, str)):
        return value
    if isinstance(value, (int, float)):
        return value if math.isfinite(value) else None
    if hasattr(value, "to_dict") and hasattr(value, "columns"):
        return _plain_data(value.to_dict("list"))
    if hasattr(value, "tolist"):
        return _plain_data(value.tolist())
    if isinstance(value, dict):
        return {str(k): _plain_data(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain_data(v) for v in value]
    number = _number("a data value", value)
    return number if math.isfinite(number) else None


def _is_shown(value: Any) -> bool:
    if isinstance(value, (list, tuple, dict)) or hasattr(value, "savefig"):
        return True
    return getattr(value, "ndim", 0) > 0


def _cell(value: Any) -> Any:
    if isinstance(value, (bool, str)) or value is None:
        return str(value) if value is not None else None
    number = _number("a shown value", value)
    return number if math.isfinite(number) else None


def _column(values: Any) -> list[Any]:
    values = values.tolist() if hasattr(values, "tolist") else list(values)
    if len(values) > MAX_SHOWN_VALUES:
        raise ValueError(f"has more than {MAX_SHOWN_VALUES} values")
    # A screen cannot show more points than this.
    step = max(1, -(-len(values) // MAX_LINE_POINTS))
    return [_cell(v) for v in values[::step]]


def _columns(names: list[str], columns: list[Any]) -> dict[str, Any]:
    cells = [_column(c) for c in columns]
    if len({len(c) for c in cells}) != 1:
        raise ValueError("has columns of different lengths")
    return {
        "kind": "columns",
        "columns": [{"name": n, "values": c} for n, c in zip(names, cells, strict=True)],
    }


def _shown(name: str, value: Any) -> dict[str, Any]:
    try:
        if hasattr(value, "savefig"):
            data = io.BytesIO()
            value.savefig(data, format="png", dpi=110, bbox_inches="tight")
            if data.tell() > MAX_IMAGE_BYTES:
                raise ValueError("is too large to show")
            return {"kind": "image", "png": base64.b64encode(data.getvalue()).decode()}
        if hasattr(value, "to_dict") and hasattr(value, "columns"):
            value = value.to_dict("list")
        if hasattr(value, "tolist"):
            value = value.tolist()
        if isinstance(value, dict):
            return _columns([str(k) for k in value], list(value.values()))
        rows = list(value)
        nested = [isinstance(r, (list, tuple)) or getattr(r, "ndim", 0) > 0 for r in rows]
        if rows and all(nested):
            if isinstance(value, tuple) and len(rows) == 2:
                return _columns(["x", name], rows)
            grid = [r.tolist() if hasattr(r, "tolist") else list(r) for r in rows]
            if len({len(r) for r in grid}) != 1 or len(grid) * len(grid[0]) > MAX_SHOWN_VALUES:
                raise ValueError("is not a grid of a size that can be shown")
            down = max(1, -(-len(grid) // 200))
            across = max(1, -(-len(grid[0]) // 200))
            return {"kind": "grid", "rows": [[_cell(v) for v in r[::across]] for r in grid[::down]]}
        return _columns(["index", name], [range(len(rows)), rows])
    except Exception as exc:  # noqa: BLE001 - one picture must not lose the results
        return {"kind": "error", "message": f"{name} {exc}"[:300]}


def _evaluate(
    report: Callable[[float], None],
    function: Callable[..., Any],
    style: str,
    takes: list[str],
    call: dict[str, Any],
) -> dict[str, Any]:
    factors = call["factors"]
    tracked: dict[str, float] = {}
    regimes: list[dict[str, Any]] = []
    seen_regimes: set[str] = set()

    def record_regime(name: str, ok: Any, detail: Any = "") -> bool:
        if not isinstance(name, str) or not name.strip() or len(name) > 80:
            raise ValueError(f"valid needs a short regime name, got {name!r}")
        key = name.strip()
        if key in seen_regimes:
            return bool(ok)
        seen_regimes.add(key)
        passed = bool(ok)
        entry: dict[str, Any] = {"name": key, "ok": passed}
        if detail:
            entry["detail"] = str(detail).strip()[:200]
        regimes.append(entry)
        return passed

    helpers = {
        "track": lambda name, value: track(name, value),
        "progress": lambda fraction: report(min(1.0, max(0.0, _number("progress", fraction)))),
        "valid": record_regime,
    }

    def track(name: str, value: Any) -> Any:
        if not isinstance(name, str) or not name.isidentifier():
            raise ValueError(f"track needs a name such as 'p_loss', got {name!r}")
        if name in tracked:
            raise ValueError(f"track was called twice for {name!r}")
        result = value * factors[name] if name in factors else value
        tracked[name] = _number(name, result)
        return result

    try:
        inputs = dict(call["inputs"])
        data_inputs = call.get("dataInputs") or {}
        if data_inputs:
            inputs.update(data_inputs)
        if style == "named":
            returned = function(**inputs, **{h: helpers[h] for h in takes})
        else:
            returned = function(inputs, track) if takes else function(inputs)
        if not isinstance(returned, dict):
            raise TypeError(
                f"the function returned {type(returned).__name__}, not a dict"
            )
        raw_valid = returned.get("_valid")
        if isinstance(raw_valid, dict):
            for k, v in raw_valid.items():
                if isinstance(v, str):
                    record_regime(str(k), not v.strip(), v)
                else:
                    record_regime(str(k), bool(v))
        wanted_data = set(call.get("dataOutputs") or ())
        outputs = {
            str(k): _number(str(k), v)
            for k, v in returned.items()
            if str(k) != "_valid" and str(k) not in wanted_data and not _is_shown(v)
        }
        data_outputs: dict[str, Any] = {}
        for name in wanted_data:
            if name not in returned:
                raise KeyError(f"missing data output {name!r}")
            plain = _plain_data(returned[name])
            encoded = json.dumps(plain, allow_nan=False, separators=(",", ":"))
            if len(encoded.encode("utf-8")) > MAX_DATA_BYTES:
                raise ValueError(f"data output {name!r} exceeds {MAX_DATA_BYTES} bytes")
            data_outputs[name] = plain
    except Exception as exc:  # noqa: BLE001 - reported as an unresolved result
        return {"error": f"{type(exc).__name__}: {exc}"[:500]}
    # JSON has no NaN or infinity; a missing value reads as unresolved.
    return {
        "outputs": {k: v for k, v in outputs.items() if math.isfinite(v)},
        "tracked": {k: v for k, v in tracked.items() if math.isfinite(v)},
        **({"regimes": regimes} if regimes else {}),
        **({"dataOutputs": data_outputs} if data_outputs else {}),
        **(
            {
                "shown": {
                    str(k): _shown(str(k), v)
                    for k, v in returned.items()
                    if str(k) != "_valid" and _is_shown(v)
                }
            }
            if call.get("show")
            else {}
        ),
    }


def _call_style(name: str, function: Callable[..., Any]) -> tuple[str, list[str]]:
    parameters = inspect.signature(function).parameters
    helpers = [key for key in parameters if key in ("track", "progress", "valid")]
    inputs = [p for key, p in parameters.items() if key not in helpers]
    if inputs and all(p.default is not p.empty for p in inputs):
        return "named", helpers
    positional = [
        p for p in parameters.values() if p.kind in (p.POSITIONAL_ONLY, p.POSITIONAL_OR_KEYWORD)
    ]
    if len(positional) not in (1, 2):
        raise TypeError(
            f"{name} needs a default for every input, or must take (inputs) or (inputs, track)"
        )
    return "dict", ["track"] if len(positional) == 2 else []


def main(argv: list[str]) -> int:
    path, name = Path(argv[0]).resolve(), argv[1]
    # Keep the protocol stream clean if the model prints.
    protocol, sys.stdout = sys.stdout, sys.stderr

    def send(message: dict[str, Any]) -> None:
        protocol.write(json.dumps(message, allow_nan=False) + "\n")
        protocol.flush()

    try:
        sys.path.insert(0, str(path.parent))
        spec = importlib.util.spec_from_file_location(path.stem, path)
        if spec is None or spec.loader is None:
            raise ImportError(f"cannot load {path}")
        module = importlib.util.module_from_spec(spec)
        sys.modules[path.stem] = module
        spec.loader.exec_module(module)
        function = getattr(module, name, None)
        if not callable(function):
            raise AttributeError(f"{path.name} has no function {name!r}")
        style, takes = _call_style(name, function)
    except Exception as exc:  # noqa: BLE001 - reported to the caller
        send({"error": f"{type(exc).__name__}: {exc}"[:1000]})
        return 1
    send({"ready": True, "python": platform.python_version(), "track": "track" in takes})
    for line in sys.stdin:
        request = json.loads(line)
        send(
            {
                "id": request["id"],
                "results": [
                    _evaluate(lambda f: send({"progress": f}), function, style, takes, call)
                    for call in request["calls"]
                ],
            }
        )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
