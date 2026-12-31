"""Zero-dependency Manifold v2 Compute Plugin SDK (JSON-RPC 2.0 over stdio).

Wrap any Python / NumPy / SciPy / CadQuery / FEA function in ~10 lines:

    from manifold_plugin import block, axis_series, svg_artifact

    @block(
        id="thermal.radiator",
        name="Stefan-Boltzmann Radiator",
        version="0.1.0",
        inputs=[("Q_reject", "W"), ("T_rad", "K"), ("emissivity", "1")],
        outputs=[("A_rad", "m^2"), ("q_flux", "W/m^2")],
    )
    def solve(inputs, corner):
        return {
            "A_rad": (12.5, "m^2"),
            "q_flux": (1200.0, "W/m^2"),
        }

Plugins may return:
  - Scalar outputs as `(value, unit)` tuples or `scalar(value, unit)` dicts.
  - `AxisSeries` outputs via `axis_series(...)` or dicts containing `axis` and `values`.
  - Visual artifacts (`image/svg+xml` or `image/png`) via top-level `"artifacts": [...]`
    (using `svg_artifact(...)` / `png_artifact(...)`) and `"warnings": [...]`.
  - Alternatively, a structured dict `{"outputs": {...}, "artifacts": [...], "warnings": [...]}`.
"""

import base64
import json
import sys
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

_CELSIUS_UNITS = ("°C", "degC")
_FAHRENHEIT_UNITS = ("°F", "degF")
_ABS_TEMP_UNITS = ("°C", "degC", "°F", "degF")


def scalar(value: float, unit: str = "1", absolute: Optional[bool] = None) -> Dict[str, Any]:
    """Construct a wire-format Manifold `Value::Scalar`."""
    is_abs = (unit in _ABS_TEMP_UNITS) if absolute is None else bool(absolute)
    return {
        "kind": "scalar",
        "value": float(value),
        "unit": str(unit),
        "absolute": is_abs,
    }


def axis_series(
    axis: str,
    x_values: Sequence[float],
    values: Sequence[float],
    unit: str = "1",
    x_unit: Optional[str] = None,
    label: Optional[str] = None,
) -> Dict[str, Any]:
    """Construct a wire-format Manifold `Value::AxisSeries`."""
    xs = [float(x) for x in x_values]
    ys = [float(y) for y in values]
    if len(xs) != len(ys):
        raise ValueError(f"AxisSeries '{axis}' length mismatch: len(x_values)={len(xs)} != len(values)={len(ys)}")
    out: Dict[str, Any] = {
        "kind": "axisSeries",
        "axis": str(axis),
        "xValues": xs,
        "values": ys,
        "unit": str(unit),
    }
    if x_unit is not None:
        out["xUnit"] = str(x_unit)
    if label is not None:
        out["label"] = str(label)
    return out


def svg_artifact(name: str, svg_text: str) -> Dict[str, Any]:
    """Encode an inline SVG string as a Manifold `PluginArtifact` (`image/svg+xml`)."""
    encoded = base64.b64encode(svg_text.encode("utf-8")).decode("ascii")
    return {
        "name": str(name),
        "mime": "image/svg+xml",
        "dataBase64": encoded,
    }


def png_artifact(name: str, png_bytes: bytes) -> Dict[str, Any]:
    """Encode raw PNG bytes as a Manifold `PluginArtifact` (`image/png`)."""
    encoded = base64.b64encode(png_bytes).decode("ascii")
    return {
        "name": str(name),
        "mime": "image/png",
        "dataBase64": encoded,
    }


def _normalize_output_value(val: Any) -> Any:
    if isinstance(val, tuple) and len(val) == 2:
        num, unit = val
        return scalar(float(num), str(unit))
    if isinstance(val, dict):
        kind = val.get("kind")
        if kind == "scalar":
            return scalar(float(val["value"]), str(val.get("unit", "1")), val.get("absolute"))
        if kind == "axisSeries" or ("axis" in val and "values" in val):
            ys = [float(y) for y in val["values"]]
            raw_xs = val.get("xValues", val.get("x_values"))
            xs = [float(x) for x in raw_xs] if raw_xs is not None else [float(i) for i in range(len(ys))]
            return axis_series(
                axis=str(val["axis"]),
                x_values=xs,
                values=ys,
                unit=str(val.get("unit", "1")),
                x_unit=val.get("xUnit", val.get("x_unit")),
                label=val.get("label"),
            )
    return val


def _normalize_artifact(art: Any) -> Dict[str, Any]:
    if not isinstance(art, dict):
        raise ValueError("Each plugin artifact must be a dict.")
    name = str(art.get("name") or "artifact")
    if "svg" in art and isinstance(art["svg"], str):
        return svg_artifact(name, art["svg"])
    if "dataBase64" in art:
        return {
            "name": name,
            "mime": str(art.get("mime") or "image/svg+xml"),
            "dataBase64": str(art["dataBase64"]),
        }
    if "data_base64" in art:
        return {
            "name": name,
            "mime": str(art.get("mime") or "image/svg+xml"),
            "dataBase64": str(art["data_base64"]),
        }
    if "data" in art:
        raw = art["data"]
        raw_bytes = raw.encode("utf-8") if isinstance(raw, str) else bytes(raw)
        return {
            "name": name,
            "mime": str(art.get("mime") or "image/png"),
            "dataBase64": base64.b64encode(raw_bytes).decode("ascii"),
        }
    raise ValueError(f"Artifact '{name}' must contain 'dataBase64', 'svg', or 'data'.")


def block(
    *,
    id: str,
    name: str,
    version: str = "0.1.0",
    inputs: List[Tuple[str, str]],
    outputs: List[Tuple[str, str]],
) -> Callable[[Callable[[Dict[str, float], str], Dict[str, Any]]], Callable]:
    manifest = {
        "id": id,
        "name": name,
        "version": version,
        "inputs": [{"name": n, "unit": u} for n, u in inputs],
        "outputs": [{"name": n, "unit": u} for n, u in outputs],
    }
    input_units = {n: u for n, u in inputs}
    output_units = {n: u for n, u in outputs}
    declared_output_names = {n for n, _ in outputs}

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
                                val = float(v["value"])
                                expected_u = input_units.get(k)
                                wire_u = str(v.get("unit") or "")
                                wire_abs = bool(v.get("absolute", False))
                                # Rust host pre-converts inputs to each port's declared unit via Quantity::to_unit.
                                # Harmonize °C/°F <-> K only when a caller sends a different temperature unit.
                                if expected_u and wire_u != expected_u:
                                    if wire_u in _CELSIUS_UNITS or (not wire_u and wire_abs):
                                        if expected_u == "K":
                                            val += 273.15
                                        elif expected_u in _FAHRENHEIT_UNITS:
                                            val = val * 9.0 / 5.0 + 32.0
                                    elif wire_u in _FAHRENHEIT_UNITS:
                                        if expected_u == "K":
                                            val = (val - 32.0) * 5.0 / 9.0 + 273.15
                                        elif expected_u in _CELSIUS_UNITS:
                                            val = (val - 32.0) * 5.0 / 9.0
                                    elif wire_u == "K" and not wire_abs:
                                        if expected_u in _CELSIUS_UNITS:
                                            val -= 273.15
                                        elif expected_u in _FAHRENHEIT_UNITS:
                                            val = (val - 273.15) * 9.0 / 5.0 + 32.0
                                scalar_in[k] = val
                            else:
                                scalar_in[k] = float(v)
                        corner = str(params.get("corner") or "nominal")
                        computed = fn(scalar_in, corner)
                        if not isinstance(computed, dict):
                            raise ValueError("Plugin function must return a dict.")

                        raw_artifacts: List[Any] = []
                        raw_warnings: List[Any] = []
                        if (
                            "outputs" in computed
                            and isinstance(computed["outputs"], dict)
                            and "outputs" not in declared_output_names
                            and set(computed.keys()).issubset({"outputs", "artifacts", "warnings"})
                        ):
                            raw_outputs = computed["outputs"]
                            raw_artifacts = list(computed.get("artifacts") or [])
                            raw_warnings = list(computed.get("warnings") or [])
                        else:
                            raw_outputs = {}
                            for k, v in computed.items():
                                if k == "artifacts" and "artifacts" not in declared_output_names:
                                    raw_artifacts = list(v or [])
                                elif k == "warnings" and "warnings" not in declared_output_names:
                                    raw_warnings = list(v or [])
                                else:
                                    raw_outputs[k] = v

                        wire_out = {}
                        for out_name, out_val in raw_outputs.items():
                            if isinstance(out_val, (int, float)) and not isinstance(out_val, bool):
                                wire_out[out_name] = scalar(float(out_val), output_units.get(out_name, "1"))
                            else:
                                wire_out[out_name] = _normalize_output_value(out_val)
                        wire_artifacts = [_normalize_artifact(a) for a in raw_artifacts]
                        wire_warnings = [str(w) for w in raw_warnings]
                        result = {
                            "outputs": wire_out,
                            "artifacts": wire_artifacts,
                            "warnings": wire_warnings,
                        }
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
