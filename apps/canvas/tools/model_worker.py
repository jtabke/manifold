"""Evaluate one Python model function for Manifold's model checks.

Usage: model_worker.py FILE FUNCTION

Reads one JSON request per line on stdin and writes one JSON response per line.
Numbers are in the declared units, and the function returns a dict of numbers. It
takes either named inputs, `evaluate(load=65, width=84)`, or one dict of inputs. It
may also take `track(name, value)`: that records an intermediate result and returns
the value to use from there on, so that Manifold can test what an error in that
result would do.

This runs the user's own code with the user's own permissions. It is not a sandbox.
"""

from __future__ import annotations

import importlib.util
import inspect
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


def _evaluate(
    function: Callable[..., Any], style: str, takes_track: bool, call: dict[str, Any]
) -> dict[str, Any]:
    factors = call["factors"]
    tracked: dict[str, float] = {}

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
        if style == "named":
            returned = function(**inputs, **({"track": track} if takes_track else {}))
        else:
            returned = function(inputs, track) if takes_track else function(inputs)
        if not isinstance(returned, dict):
            raise TypeError(
                f"the function returned {type(returned).__name__}, not a dict"
            )
        outputs = {str(k): _number(str(k), v) for k, v in returned.items()}
    except Exception as exc:  # noqa: BLE001 - reported as an unresolved result
        return {"error": f"{type(exc).__name__}: {exc}"[:500]}
    # JSON has no NaN or infinity; a missing value reads as unresolved.
    return {
        "outputs": {k: v for k, v in outputs.items() if math.isfinite(v)},
        "tracked": {k: v for k, v in tracked.items() if math.isfinite(v)},
    }


def _call_style(name: str, function: Callable[..., Any]) -> tuple[str, bool]:
    parameters = inspect.signature(function).parameters
    inputs = [p for key, p in parameters.items() if key != "track"]
    if inputs and all(p.default is not p.empty for p in inputs):
        return "named", "track" in parameters
    positional = [
        p for p in parameters.values() if p.kind in (p.POSITIONAL_ONLY, p.POSITIONAL_OR_KEYWORD)
    ]
    if len(positional) not in (1, 2):
        raise TypeError(
            f"{name} needs a default for every input, or must take (inputs) or (inputs, track)"
        )
    return "dict", len(positional) == 2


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
        style, takes_track = _call_style(name, function)
    except Exception as exc:  # noqa: BLE001 - reported to the caller
        send({"error": f"{type(exc).__name__}: {exc}"[:1000]})
        return 1
    send({"ready": True, "python": platform.python_version(), "track": takes_track})
    for line in sys.stdin:
        request = json.loads(line)
        send(
            {
                "id": request["id"],
                "results": [
                    _evaluate(function, style, takes_track, call)
                    for call in request["calls"]
                ],
            }
        )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
