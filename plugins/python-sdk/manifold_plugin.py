"""Zero-dependency Manifold v2 Compute Plugin SDK (JSON-RPC 2.0 over stdio).

Wrap any Python / NumPy / SciPy / CadQuery / FEA function in ~10 lines:

    from manifold_plugin import block

    @block(
        id="thermal.radiator",
        name="Stefan-Boltzmann Radiator",
        version="0.1.0",
        inputs=[("Q_reject", "W"), ("T_rad", "K"), ("emissivity", "1")],
        outputs=[("A_rad", "m^2"), ("q_flux", "W/m^2")],
    )
    def solve(inputs, corner):
        ...
"""

import json
import sys
from typing import Any, Callable, Dict, List, Tuple


def block(
    *,
    id: str,
    name: str,
    version: str = "0.1.0",
    inputs: List[Tuple[str, str]],
    outputs: List[Tuple[str, str]],
) -> Callable[[Callable[[Dict[str, float], str], Dict[str, Tuple[float, str]]]], Callable]:
    manifest = {
        "id": id,
        "name": name,
        "version": version,
        "inputs": [{"name": n, "unit": u} for n, u in inputs],
        "outputs": [{"name": n, "unit": u} for n, u in outputs],
    }

    def decorator(fn: Callable[[Dict[str, float], str], Dict[str, Any]]):
        def serve_stdio() -> None:
            for raw_line in sys.stdin:
                line = raw_line.strip()
                if not line:
                    continue
                req = None
                try:
                    req = json.loads(line)
                    req_id = req.get("id")
                    method = req.get("method")
                    params = req.get("params") or {}
                    if method == "describe":
                        result = manifest
                    elif method == "evaluate":
                        raw_in = params.get("inputs") or {}
                        scalar_in: Dict[str, float] = {}
                        for k, v in raw_in.items():
                            if isinstance(v, dict) and "value" in v:
                                scalar_in[k] = float(v["value"])
                            else:
                                scalar_in[k] = float(v)
                        corner = str(params.get("corner") or "nominal")
                        computed = fn(scalar_in, corner)
                        wire_out = {}
                        for out_name, out_val in computed.items():
                            if isinstance(out_val, tuple):
                                val, unit = out_val
                                wire_out[out_name] = {
                                    "kind": "scalar",
                                    "value": float(val),
                                    "unit": str(unit),
                                    "absolute": unit in ("°C", "degC", "°F", "degF"),
                                }
                            else:
                                wire_out[out_name] = out_val
                        result = {"outputs": wire_out, "artifacts": [], "warnings": []}
                    else:
                        raise ValueError(f"Unsupported plugin method: {method}")
                    resp = {"jsonrpc": "2.0", "id": req_id, "result": result}
                except Exception as exc:
                    resp = {
                        "jsonrpc": "2.0",
                        "id": req.get("id") if isinstance(locals().get("req"), dict) else None,
                        "error": {"code": -32000, "message": str(exc)},
                    }
                sys.stdout.write(json.dumps(resp) + "\n")
                sys.stdout.flush()

        fn.serve_stdio = serve_stdio  # type: ignore[attr-defined]
        return fn

    return decorator
