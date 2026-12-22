"""Sandboxed, explicit-registry local Python compute worker for Manifold.

Provides a typed, bounded, deterministic stdin-JSON -> stdout-JSON execution
bridge and `--capabilities` discovery CLI for sanctioned engineering adapters.

Security posture:
- Explicit adapter registry only: no `eval`, `exec`, `compile`, or request-driven
  imports/callables.
- Strict payload bounds (<= 1 MiB request/response, <= 4096 vector elements).
- Strict finite-number validation (rejects NaN, Inf, booleans).
- Single-threaded BLAS/OpenMP environment defaults for predictable local bounds.
- Clean local plugin hook (`register_adapter`) for trusted host extensions
  (e.g., CoolProp, Ngspice, CadQuery, CasADi) without editing core Manifold code.
"""

from __future__ import annotations

import csv
import hashlib
import inspect
import io
import json
import math
import os
from pathlib import Path
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from typing import Any, Callable

# Cap numerical library thread pools for deterministic, bounded local execution.
THREAD_ENV: dict[str, str] = {
    "OPENBLAS_NUM_THREADS": "1",
    "OMP_NUM_THREADS": "1",
    "MKL_NUM_THREADS": "1",
    "BLIS_NUM_THREADS": "1",
    "VECLIB_MAXIMUM_THREADS": "1",
    "NUMEXPR_NUM_THREADS": "1",
    "PYTHONHASHSEED": "0",
}
for _env_key, _env_val in THREAD_ENV.items():
    os.environ.setdefault(_env_key, _env_val)

PROTOCOL_VERSION = 1
WORKER_VERSION = "manifold-external-compute/1"
MAX_REQUEST_BYTES = 1_048_576  # 1 MiB
MAX_RESPONSE_BYTES = 1_048_576  # 1 MiB
MAX_VECTOR_LENGTH = 4096
MAX_SCALAR_MAGNITUDE = 1e100
_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")

_SOURCE_SHA256: str | None = None


class ExternalComputeError(ValueError):
    """Structured validation or execution rejection."""

    def __init__(self, message: str, *, status: str = "error") -> None:
        super().__init__(message)
        self.status = status


def _source_sha256() -> str:
    global _SOURCE_SHA256
    if _SOURCE_SHA256 is None:
        _SOURCE_SHA256 = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    return _SOURCE_SHA256


def _canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _reject_json_constant(token: str) -> None:
    raise ExternalComputeError(
        f"Non-finite JSON constant '{token}' is not allowed", status="rejected"
    )


def _parse_json_strict(raw: bytes | str) -> Any:
    if isinstance(raw, bytes):
        if len(raw) > MAX_REQUEST_BYTES:
            raise ExternalComputeError(
                f"Request exceeds maximum size of {MAX_REQUEST_BYTES} bytes",
                status="rejected",
            )
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise ExternalComputeError(
                "Request must be valid UTF-8", status="rejected"
            ) from exc
    else:
        if len(raw.encode("utf-8")) > MAX_REQUEST_BYTES:
            raise ExternalComputeError(
                f"Request exceeds maximum size of {MAX_REQUEST_BYTES} bytes",
                status="rejected",
            )
        text = raw
    try:
        return json.loads(text, parse_constant=_reject_json_constant)
    except ExternalComputeError:
        raise
    except (ValueError, RecursionError) as exc:
        raise ExternalComputeError(f"Malformed JSON payload: {exc}", status="rejected") from exc


def _finite_number(
    value: Any,
    name: str,
    *,
    min_val: float | None = None,
    max_val: float | None = None,
    status: str = "rejected",
) -> float:
    if type(value) not in (int, float):
        raise ExternalComputeError(
            f"Port '{name}' must be a finite numeric scalar (not boolean or string)",
            status=status,
        )
    try:
        num = float(value)
    except (OverflowError, ValueError) as exc:
        raise ExternalComputeError(
            f"Port '{name}' numeric value out of float64 range", status=status
        ) from exc
    if not math.isfinite(num) or abs(num) > MAX_SCALAR_MAGNITUDE:
        raise ExternalComputeError(
            f"Port '{name}' must be a finite real number", status=status
        )
    if min_val is not None and num < min_val:
        raise ExternalComputeError(
            f"Port '{name}' value {num} is below minimum {min_val}", status=status
        )
    if max_val is not None and num > max_val:
        raise ExternalComputeError(
            f"Port '{name}' value {num} exceeds maximum {max_val}", status=status
        )
    return 0.0 if num == 0.0 else num


def _finite_vector(
    value: Any,
    name: str,
    *,
    min_val: float | None = None,
    max_val: float | None = None,
    status: str = "rejected",
) -> list[float]:
    if not isinstance(value, (list, tuple)):
        raise ExternalComputeError(
            f"Vector port '{name}' must be an array of finite numbers", status=status
        )
    if len(value) > MAX_VECTOR_LENGTH:
        raise ExternalComputeError(
            f"Vector port '{name}' length {len(value)} exceeds limit {MAX_VECTOR_LENGTH}",
            status=status,
        )
    return [
        _finite_number(item, f"{name}[{i}]", min_val=min_val, max_val=max_val, status=status)
        for i, item in enumerate(value)
    ]


def _validate_port_spec(port: Any) -> dict[str, Any]:
    if not isinstance(port, dict):
        raise ValueError("Port spec must be a dict")
    name = port.get("name")
    unit = port.get("unit")
    if not isinstance(name, str) or not _ID_PATTERN.match(name):
        raise ValueError(f"Invalid port name: {name!r}")
    if not isinstance(unit, str) or not 1 <= len(unit) <= 80:
        raise ValueError(f"Invalid port unit for '{name}': {unit!r}")
    kind = port.get("kind", "scalar")
    if kind not in ("scalar", "vector"):
        raise ValueError(f"Invalid port kind for '{name}': {kind!r}")
    min_val = port.get("min")
    max_val = port.get("max")
    if min_val is not None:
        min_val = _finite_number(min_val, f"{name}.min")
    if max_val is not None:
        max_val = _finite_number(max_val, f"{name}.max")
    if min_val is not None and max_val is not None and min_val > max_val:
        raise ValueError(f"Port '{name}' min exceeds max")
    clean: dict[str, Any] = {"name": name, "unit": unit, "kind": kind}
    if "description" in port and isinstance(port["description"], str):
        clean["description"] = port["description"]
    if min_val is not None:
        clean["min"] = min_val
    if max_val is not None:
        clean["max"] = max_val
    if port.get("optional") is True:
        clean["optional"] = True
    if "default" in port:
        if kind == "vector":
            clean["default"] = _finite_vector(
                port["default"], f"{name}.default", min_val=min_val, max_val=max_val
            )
        else:
            clean["default"] = _finite_number(
                port["default"], f"{name}.default", min_val=min_val, max_val=max_val
            )
    return clean


def _validate_adapter_spec(spec: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(spec, dict):
        raise ValueError("Adapter spec must be a dict")
    adapter_id = spec.get("id")
    version = spec.get("version")
    label = spec.get("label")
    if not isinstance(adapter_id, str) or not _ID_PATTERN.match(adapter_id):
        raise ValueError(f"Invalid adapter id: {adapter_id!r}")
    if not isinstance(version, str) or not 1 <= len(version) <= 64:
        raise ValueError(f"Invalid adapter version: {version!r}")
    if not isinstance(label, str) or not 1 <= len(label) <= 128:
        raise ValueError(f"Invalid adapter label: {label!r}")
    raw_inputs = spec.get("inputs")
    raw_outputs = spec.get("outputs")
    if not isinstance(raw_inputs, list) or not isinstance(raw_outputs, list):
        raise ValueError("Adapter inputs and outputs must be lists")
    inputs = [_validate_port_spec(p) for p in raw_inputs]
    outputs = [_validate_port_spec(p) for p in raw_outputs]
    if len({p["name"] for p in inputs}) != len(inputs):
        raise ValueError(f"Duplicate input port names in adapter '{adapter_id}'")
    if len({p["name"] for p in outputs}) != len(outputs):
        raise ValueError(f"Duplicate output port names in adapter '{adapter_id}'")
    raw_timeout = spec.get("timeoutMs", 10_000)
    if type(raw_timeout) is not int or not 100 <= raw_timeout <= 60_000:
        raise ValueError("Adapter timeoutMs must be an integer within [100, 60000]")
    clean: dict[str, Any] = {
        "id": adapter_id,
        "version": version,
        "label": label,
        "inputs": inputs,
        "outputs": outputs,
        "deterministic": bool(spec.get("deterministic", True)),
        "timeoutMs": raw_timeout,
    }
    if "description" in spec and isinstance(spec["description"], str):
        clean["description"] = spec["description"]
    return clean


AdapterHandler = Callable[
    [dict[str, float | list[float]], dict[str, Any]],
    tuple[dict[str, float | list[float]], list[str]] | dict[str, float | list[float]],
]


class _RegisteredAdapter:
    __slots__ = ("digest", "handler", "spec")

    def __init__(
        self, spec: dict[str, Any], handler: AdapterHandler, digest: str
    ) -> None:
        self.spec = spec
        self.handler = handler
        self.digest = digest


_ADAPTER_REGISTRY: dict[tuple[str, str], _RegisteredAdapter] = {}


def _compute_adapter_digest(spec: dict[str, Any], handler: AdapterHandler) -> str:
    try:
        impl_bytes = inspect.getsource(handler).encode("utf-8")
        impl_hash = hashlib.sha256(impl_bytes).hexdigest()
    except (OSError, TypeError):
        impl_hash = _source_sha256()
    payload = {
        "protocolVersion": PROTOCOL_VERSION,
        "workerVersion": WORKER_VERSION,
        "spec": spec,
        "implementationSha256": impl_hash,
    }
    return hashlib.sha256(_canonical_json(payload).encode("utf-8")).hexdigest()


def register_adapter(
    spec: dict[str, Any],
    handler: AdapterHandler,
    *,
    overwrite: bool = False,
) -> str:
    """Register a trusted local Python compute adapter.

    Teams can call this from a trusted local host entrypoint to register custom
    adapters (e.g. CoolProp, Ngspice, CadQuery, CasADi) without editing core
    Manifold source files. Returns the deterministic adapter SHA-256 digest.
    """
    if not callable(handler):
        raise TypeError("Adapter handler must be callable")
    clean_spec = _validate_adapter_spec(spec)
    key = (clean_spec["id"], clean_spec["version"])
    if key in _ADAPTER_REGISTRY and not overwrite:
        raise ValueError(
            f"Adapter '{clean_spec['id']}@{clean_spec['version']}' is already registered"
        )
    digest = _compute_adapter_digest(clean_spec, handler)
    _ADAPTER_REGISTRY[key] = _RegisteredAdapter(clean_spec, handler, digest)
    return digest


def unregister_adapter(adapter_id: str, version: str | None = None) -> bool:
    """Remove a previously registered adapter (useful for host lifecycle / tests)."""
    removed = False
    for key in list(_ADAPTER_REGISTRY.keys()):
        if key[0] == adapter_id and (version is None or key[1] == version):
            del _ADAPTER_REGISTRY[key]
            removed = True
    return removed


def _optional_runtime_versions() -> dict[str, str | None]:
    versions: dict[str, str | None] = {
        "python": sys.version.split()[0],
        "numpy": None,
        "scipy": None,
        "coolprop": None,
        "cadquery": None,
        "ngspice": None,
    }
    for key, mod_name in (
        ("numpy", "numpy"),
        ("scipy", "scipy"),
        ("coolprop", "CoolProp"),
        ("cadquery", "cadquery"),
    ):
        try:
            mod = __import__(mod_name)
            versions[key] = str(getattr(mod, "__version__", "installed"))
        except Exception:
            pass
    if shutil.which("ngspice"):
        versions["ngspice"] = "available"
    return versions


def list_capabilities() -> dict[str, Any]:
    """Return machine-readable capabilities for agent & host discovery."""
    adapters = []
    for key in sorted(_ADAPTER_REGISTRY.keys()):
        entry = _ADAPTER_REGISTRY[key]
        adapters.append(
            {
                **entry.spec,
                "adapterDigest": entry.digest,
            }
        )
    return {
        "protocolVersion": PROTOCOL_VERSION,
        "workerVersion": WORKER_VERSION,
        "workerSha256": _source_sha256(),
        "runtime": _optional_runtime_versions(),
        "limits": {
            "maxRequestBytes": MAX_REQUEST_BYTES,
            "maxResponseBytes": MAX_RESPONSE_BYTES,
            "maxVectorLength": MAX_VECTOR_LENGTH,
        },
        "adapters": adapters,
    }


def _validate_inputs(
    spec: dict[str, Any], raw_inputs: Any
) -> dict[str, float | list[float]]:
    if not isinstance(raw_inputs, dict):
        raise ExternalComputeError("Request 'inputs' must be an object", status="rejected")
    ports_by_name = {p["name"]: p for p in spec["inputs"]}
    unknown = sorted(set(raw_inputs.keys()) - set(ports_by_name.keys()))
    if unknown:
        raise ExternalComputeError(
            f"Unknown input port(s): {', '.join(unknown)}", status="rejected"
        )
    validated: dict[str, float | list[float]] = {}
    for port in spec["inputs"]:
        name = port["name"]
        if name not in raw_inputs:
            if port.get("optional"):
                if "default" in port:
                    validated[name] = (
                        list(port["default"])
                        if port["kind"] == "vector"
                        else float(port["default"])
                    )
                continue
            raise ExternalComputeError(
                f"Missing required input port '{name}'", status="rejected"
            )
        val = raw_inputs[name]
        if port["kind"] == "vector":
            validated[name] = _finite_vector(
                val,
                name,
                min_val=port.get("min"),
                max_val=port.get("max"),
                status="rejected",
            )
        else:
            validated[name] = _finite_number(
                val,
                name,
                min_val=port.get("min"),
                max_val=port.get("max"),
                status="rejected",
            )
    return validated


def _validate_outputs(
    spec: dict[str, Any], raw_outputs: Any
) -> dict[str, float | list[float]]:
    if not isinstance(raw_outputs, dict):
        raise ExternalComputeError(
            "Adapter returned non-object outputs", status="error"
        )
    ports_by_name = {p["name"]: p for p in spec["outputs"]}
    unknown = sorted(set(raw_outputs.keys()) - set(ports_by_name.keys()))
    if unknown:
        raise ExternalComputeError(
            f"Adapter returned undeclared output port(s): {', '.join(unknown)}",
            status="error",
        )
    validated: dict[str, float | list[float]] = {}
    for port in spec["outputs"]:
        name = port["name"]
        if name not in raw_outputs:
            if port.get("optional"):
                continue
            raise ExternalComputeError(
                f"Adapter omitted required output port '{name}'", status="error"
            )
        val = raw_outputs[name]
        if port["kind"] == "vector":
            validated[name] = _finite_vector(
                val,
                name,
                min_val=port.get("min"),
                max_val=port.get("max"),
                status="error",
            )
        else:
            validated[name] = _finite_number(
                val,
                name,
                min_val=port.get("min"),
                max_val=port.get("max"),
                status="error",
            )
    return validated


def execute_request(payload: Any) -> dict[str, Any]:
    """Validate and execute a single external compute request."""
    started = time.perf_counter()
    adapter_id = ""
    adapter_version = ""
    adapter_digest = ""
    try:
        if not isinstance(payload, dict):
            raise ExternalComputeError("Request payload must be a JSON object", status="rejected")
        allowed_fields = {"protocolVersion", "adapterId", "adapterVersion", "inputs", "options"}
        extra_fields = sorted(set(payload.keys()) - allowed_fields)
        if extra_fields:
            raise ExternalComputeError(
                f"Unsupported request field(s): {', '.join(extra_fields)}",
                status="rejected",
            )
        proto = payload.get("protocolVersion", PROTOCOL_VERSION)
        if type(proto) is not int or proto != PROTOCOL_VERSION:
            raise ExternalComputeError(
                f"Unsupported protocolVersion {proto!r}; expected {PROTOCOL_VERSION}",
                status="rejected",
            )
        raw_id = payload.get("adapterId")
        raw_ver = payload.get("adapterVersion")
        if not isinstance(raw_id, str) or not isinstance(raw_ver, str):
            raise ExternalComputeError(
                "Request requires string 'adapterId' and 'adapterVersion'",
                status="rejected",
            )
        adapter_id = raw_id
        adapter_version = raw_ver
        entry = _ADAPTER_REGISTRY.get((adapter_id, adapter_version))
        if entry is None:
            raise ExternalComputeError(
                f"Unknown adapter '{adapter_id}@{adapter_version}'",
                status="rejected",
            )
        adapter_digest = entry.digest
        options = payload.get("options", {})
        if options is None:
            options = {}
        if not isinstance(options, dict):
            raise ExternalComputeError(
                "Request 'options' must be a JSON object", status="rejected"
            )
        validated_inputs = _validate_inputs(entry.spec, payload.get("inputs"))
        raw_result = entry.handler(validated_inputs, dict(options))
        if isinstance(raw_result, tuple) and len(raw_result) == 2:
            raw_outputs, diagnostics = raw_result
            if not isinstance(diagnostics, list) or not all(
                isinstance(d, str) for d in diagnostics
            ):
                raise ExternalComputeError(
                    "Adapter diagnostics must be a list of strings", status="error"
                )
        else:
            raw_outputs = raw_result
            diagnostics = []
        validated_outputs = _validate_outputs(entry.spec, raw_outputs)
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 3)
        return {
            "protocolVersion": PROTOCOL_VERSION,
            "adapterId": adapter_id,
            "adapterVersion": adapter_version,
            "adapterDigest": adapter_digest,
            "status": "ok",
            "outputs": validated_outputs,
            "diagnostics": diagnostics,
            "elapsedMs": elapsed_ms,
            "physicalValidity": "not-assessed",
        }
    except ExternalComputeError as exc:
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 3)
        return {
            "protocolVersion": PROTOCOL_VERSION,
            "adapterId": adapter_id,
            "adapterVersion": adapter_version,
            "adapterDigest": adapter_digest,
            "status": exc.status,
            "diagnostics": [str(exc)],
            "elapsedMs": elapsed_ms,
            "physicalValidity": "not-assessed",
        }
    except (ArithmeticError, ValueError, TypeError) as exc:
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 3)
        return {
            "protocolVersion": PROTOCOL_VERSION,
            "adapterId": adapter_id,
            "adapterVersion": adapter_version,
            "adapterDigest": adapter_digest,
            "status": "error",
            "diagnostics": [f"Adapter computation failed: {exc}"],
            "elapsedMs": elapsed_ms,
            "physicalValidity": "not-assessed",
        }


# ---------------------------------------------------------------------------
# Built-in Adapter 1: atmosphere.isa (ISA 1976 Standard Atmosphere, 0-86 km)
# ---------------------------------------------------------------------------

_ISA_G0 = 9.80665  # m/s^2
_ISA_R = 287.05287  # J/(kg*K)  (= 8314.32 / 28.9644)
_ISA_GAMMA = 1.4
_ISA_RE = 6_356_766.0  # m, Earth mean radius for geometric -> geopotential
_ISA_BETA_S = 1.458e-6  # kg/(m*s*K^(1/2)), Sutherland constant
_ISA_S = 110.4  # K, Sutherland temperature

# (base geopotential altitude [m], base temperature [K], lapse rate [K/m])
_ISA_LAYERS: tuple[tuple[float, float, float], ...] = (
    (0.0, 288.15, -0.0065),
    (11_000.0, 216.65, 0.0),
    (20_000.0, 216.65, 0.0010),
    (32_000.0, 228.65, 0.0028),
    (47_000.0, 270.65, 0.0),
    (51_000.0, 270.65, -0.0028),
    (71_000.0, 214.65, -0.0020),
)


def _isa_layer_pressures() -> tuple[float, ...]:
    pressures = [101_325.0]
    for i in range(len(_ISA_LAYERS) - 1):
        h_b, t_b, lapse = _ISA_LAYERS[i]
        h_next = _ISA_LAYERS[i + 1][0]
        p_b = pressures[-1]
        dh = h_next - h_b
        if lapse == 0.0:
            p_next = p_b * math.exp(-_ISA_G0 * dh / (_ISA_R * t_b))
        else:
            t_next = t_b + lapse * dh
            p_next = p_b * (t_next / t_b) ** (-_ISA_G0 / (_ISA_R * lapse))
        pressures.append(p_next)
    return tuple(pressures)


_ISA_BASE_PRESSURES = _isa_layer_pressures()


def _req_float(inputs: dict[str, float | list[float]], name: str) -> float:
    val = inputs[name]
    if not isinstance(val, (int, float)):
        raise ExternalComputeError(f"Expected scalar float for '{name}'", status="rejected")
    return float(val)


def _opt_float(
    inputs: dict[str, float | list[float]], name: str, default: float
) -> float:
    if name not in inputs:
        return default
    return _req_float(inputs, name)


def _req_vec(inputs: dict[str, float | list[float]], name: str) -> list[float]:
    val = inputs[name]
    if not isinstance(val, list):
        raise ExternalComputeError(f"Expected float vector for '{name}'", status="rejected")
    return [float(v) for v in val]


def _opt_vec(inputs: dict[str, float | list[float]], name: str) -> list[float]:
    if name not in inputs:
        return []
    return _req_vec(inputs, name)


def _adapter_atmosphere_isa(
    inputs: dict[str, float | list[float]], options: dict[str, Any]
) -> tuple[dict[str, float], list[str]]:
    alt = _req_float(inputs, "altitude")
    delta_t = _opt_float(inputs, "delta_T", 0.0)
    mode = options.get("altitude_mode", "geopotential")
    if mode not in ("geopotential", "geometric"):
        raise ExternalComputeError(
            "options.altitude_mode must be 'geopotential' or 'geometric'",
            status="rejected",
        )
    h = (_ISA_RE * alt) / (_ISA_RE + alt) if mode == "geometric" else alt
    if h < -5_000.0 or h > 86_000.0:
        raise ExternalComputeError(
            f"Geopotential altitude {h} m outside supported range [-5000, 86000] m",
            status="rejected",
        )
    layer_idx = 0
    for idx, (h_b, _t_b, _lapse) in enumerate(_ISA_LAYERS):
        if h >= h_b:
            layer_idx = idx
        else:
            break
    h_b, t_b, lapse = _ISA_LAYERS[layer_idx]
    p_b = _ISA_BASE_PRESSURES[layer_idx]
    dh = h - h_b
    t_isa = t_b + lapse * dh
    if lapse == 0.0:
        pressure = p_b * math.exp(-_ISA_G0 * dh / (_ISA_R * t_b))
    else:
        pressure = p_b * (t_isa / t_b) ** (-_ISA_G0 / (_ISA_R * lapse))
    temperature = t_isa + delta_t
    if temperature <= 1.0:
        raise ExternalComputeError(
            f"Resulting temperature {temperature} K must be > 1 K",
            status="rejected",
        )
    density = pressure / (_ISA_R * temperature)
    speed_of_sound = math.sqrt(_ISA_GAMMA * _ISA_R * temperature)
    dynamic_viscosity = (_ISA_BETA_S * (temperature**1.5)) / (temperature + _ISA_S)
    diagnostics = [f"ISA 1976 layer {layer_idx} ({mode} altitude = {h:.3f} m)"]
    if delta_t != 0.0:
        diagnostics.append(f"Applied non-standard ISA offset delta_T = {delta_t:+.3f} K")
    return (
        {
            "temperature": temperature,
            "pressure": pressure,
            "density": density,
            "speed_of_sound": speed_of_sound,
            "dynamic_viscosity": dynamic_viscosity,
        },
        diagnostics,
    )


# ---------------------------------------------------------------------------
# Built-in Adapter 2: root.brent (Brent's method / Colebrook-White solver)
# ---------------------------------------------------------------------------


def _brentq_pure(
    fn: Callable[[float], float],
    a: float,
    b: float,
    *,
    xtol: float = 1e-12,
    rtol: float = 4.0 * sys.float_info.epsilon,
    maxiter: int = 200,
) -> tuple[float, int, bool]:
    """Pure-Python Brent's method (Richard Brent 1973) with guaranteed bracket."""
    fa = fn(a)
    fb = fn(b)
    if not math.isfinite(fa) or not math.isfinite(fb):
        raise ExternalComputeError(
            "Residual evaluated to a non-finite number at bracket endpoints",
            status="error",
        )
    if fa == 0.0:
        return a, 0, True
    if fb == 0.0:
        return b, 0, True
    if (fa > 0.0 and fb > 0.0) or (fa < 0.0 and fb < 0.0):
        raise ExternalComputeError(
            "Root is not bracketed by [bracket_low, bracket_high]", status="error"
        )
    c, fc = a, fa
    d = e = b - a
    for iteration in range(1, maxiter + 1):
        if (fb > 0.0 and fc > 0.0) or (fb < 0.0 and fc < 0.0):
            c, fc = a, fa
            d = e = b - a
        if abs(fc) < abs(fb):
            a, b, c = b, c, b
            fa, fb, fc = fb, fc, fb
        tol = 2.0 * rtol * abs(b) + 0.5 * xtol
        xm = 0.5 * (c - b)
        if abs(xm) <= tol or fb == 0.0:
            return b, iteration, True
        if abs(e) >= tol and abs(fa) > abs(fb):
            s = fb / fa
            if a == c:
                p = 2.0 * xm * s
                q = 1.0 - s
            else:
                q = fa / fc
                r = fb / fc
                p = s * (2.0 * xm * q * (q - r) - (b - a) * (r - 1.0))
                q = (q - 1.0) * (r - 1.0) * (s - 1.0)
            if p > 0.0:
                q = -q
            p = abs(p)
            min1 = 3.0 * xm * q - abs(tol * q)
            min2 = abs(e * q)
            if 2.0 * p < (min1 if min1 < min2 else min2):
                e = d
                d = p / q
            else:
                d = xm
                e = d
        else:
            d = xm
            e = d
        a, fa = b, fb
        if abs(d) > tol:
            b += d
        else:
            b += tol if xm >= 0.0 else -tol
        fb = fn(b)
        if not math.isfinite(fb):
            raise ExternalComputeError(
                "Residual evaluated to a non-finite number during Brent search",
                status="error",
            )
    return b, maxiter, False


def _solve_brentq(
    fn: Callable[[float], float],
    low: float,
    high: float,
    *,
    xtol: float,
    maxiter: int = 200,
) -> tuple[float, int, bool, str]:
    try:
        from scipy import optimize  # type: ignore[import-not-found]

        root, report = optimize.brentq(
            fn,
            low,
            high,
            xtol=xtol,
            rtol=4.0 * sys.float_info.epsilon,
            maxiter=maxiter,
            full_output=True,
            disp=False,
        )
        return float(root), int(report.iterations), bool(report.converged), "scipy.optimize.brentq"
    except ImportError:
        root, iterations, converged = _brentq_pure(
            fn, low, high, xtol=xtol, maxiter=maxiter
        )
        return float(root), int(iterations), bool(converged), "stdlib.brentq"


def _adapter_root_brent(
    inputs: dict[str, float | list[float]], options: dict[str, Any]
) -> tuple[dict[str, float], list[str]]:
    reynolds = _req_float(inputs, "reynolds")
    rel_rough = _req_float(inputs, "relative_roughness")
    low = _opt_float(inputs, "bracket_low", 1e-5)
    high = _opt_float(inputs, "bracket_high", 1.0)
    xtol = _opt_float(inputs, "xtol", 1e-12)
    raw_force = options.get("force_turbulent", False)
    if not isinstance(raw_force, bool):
        raise ExternalComputeError(
            "options.force_turbulent must be a boolean", status="rejected"
        )
    force_turbulent = raw_force
    if low >= high:
        raise ExternalComputeError(
            "bracket_low must be strictly less than bracket_high", status="rejected"
        )
    if reynolds < 2300.0 and not force_turbulent:
        f_laminar = 64.0 / reynolds
        return (
            {
                "friction_factor": f_laminar,
                "residual": 0.0,
                "iterations": 0.0,
                "converged": 1.0,
            },
            [f"Laminar flow regime (Re = {reynolds:g} < 2300): analytical f = 64/Re"],
        )

    def colebrook_residual(f: float) -> float:
        sqrt_f = math.sqrt(f)
        arg = rel_rough / 3.7 + 2.51 / (reynolds * sqrt_f)
        if arg <= 0.0:
            raise ValueError("Invalid Colebrook-White logarithm argument")
        return 1.0 / sqrt_f + 2.0 * math.log10(arg)

    root, iterations, converged, backend = _solve_brentq(
        colebrook_residual, low, high, xtol=xtol, maxiter=200
    )
    residual = colebrook_residual(root)
    return (
        {
            "friction_factor": root,
            "residual": residual,
            "iterations": float(iterations),
            "converged": 1.0 if converged else 0.0,
        },
        [f"Colebrook-White solved via {backend} in {iterations} iterations"],
    )


# ---------------------------------------------------------------------------
# Built-in Adapter 3: ode.rk45 (Dormand-Prince RK45 adaptive ODE integrator)
# ---------------------------------------------------------------------------

# Dormand-Prince 5(4) Butcher tableau
_DP_C = (0.0, 1.0 / 5.0, 3.0 / 10.0, 4.0 / 5.0, 8.0 / 9.0, 1.0, 1.0)
_DP_A = (
    (),
    (1.0 / 5.0,),
    (3.0 / 40.0, 9.0 / 40.0),
    (44.0 / 45.0, -56.0 / 15.0, 32.0 / 9.0),
    (19372.0 / 6561.0, -25360.0 / 2187.0, 64448.0 / 6561.0, -212.0 / 729.0),
    (9017.0 / 3168.0, -355.0 / 33.0, 46732.0 / 5247.0, 49.0 / 176.0, -5103.0 / 18656.0),
    (35.0 / 384.0, 0.0, 500.0 / 1113.0, 125.0 / 192.0, -2187.0 / 6784.0, 11.0 / 84.0),
)
# Difference b5 - b4 for 4th-order error estimate
_DP_E = (
    71.0 / 57600.0,
    0.0,
    -71.0 / 16695.0,
    71.0 / 1920.0,
    -17253.0 / 339200.0,
    22.0 / 525.0,
    -1.0 / 40.0,
)
# Quartic dense output polynomial coefficients (Shampine / SciPy RK45)
_DP_P = (
    (1.0, -8048581381.0 / 2820520608.0, 8663915743.0 / 2820520608.0, -12715105075.0 / 11282082432.0),
    (0.0, 0.0, 0.0, 0.0),
    (0.0, 131558114200.0 / 32700410799.0, -68118460800.0 / 10900136933.0, 87487479700.0 / 32700410799.0),
    (0.0, -1754552775.0 / 470086768.0, 14199869525.0 / 1410260304.0, -10690763975.0 / 1880347072.0),
    (0.0, 127303824393.0 / 49829197408.0, -318862633887.0 / 49829197408.0, 701980252875.0 / 199316789632.0),
    (0.0, -282668133.0 / 205662961.0, 2019193451.0 / 616988883.0, -1453857185.0 / 822651844.0),
    (0.0, 40617522.0 / 29380423.0, -110615467.0 / 29380423.0, 69997945.0 / 29380423.0),
)


def _rk45_dense_eval(
    y_old: list[float],
    h: float,
    ks: list[list[float]],
    theta: float,
) -> list[float]:
    n = len(y_old)
    t1 = theta
    t2 = t1 * theta
    t3 = t2 * theta
    t4 = t3 * theta
    weights = [
        p[0] * t1 + p[1] * t2 + p[2] * t3 + p[3] * t4 for p in _DP_P
    ]
    out = [y_old[i] for i in range(n)]
    for s_idx, w in enumerate(weights):
        if w != 0.0:
            ks_s = ks[s_idx]
            hw = h * w
            for i in range(n):
                out[i] += hw * ks_s[i]
    return out


def _rk45_integrate_pure(
    rhs: Callable[[float, list[float]], list[float]],
    t_start: float,
    t_end: float,
    y0: list[float],
    t_eval: list[float],
    *,
    rtol: float = 1e-8,
    atol: float = 1e-10,
    max_steps: int = 20_000,
) -> tuple[list[list[float]], int]:
    """Adaptive Dormand-Prince RK45(4) with quartic dense interpolation."""
    n = len(y0)
    t = t_start
    y = list(y0)
    f0 = rhs(t, y)
    span = t_end - t_start
    h_max = max(span / 10.0, 1e-12)
    h_min = 1e-14 * max(1.0, abs(t_start), abs(t_end))
    # Initial step estimate
    d0 = math.sqrt(sum((y[i] / (atol + rtol * abs(y[i]))) ** 2 for i in range(n)) / n)
    d1 = math.sqrt(sum((f0[i] / (atol + rtol * abs(y[i]))) ** 2 for i in range(n)) / n)
    h = 1e-6 if d0 < 1e-5 or d1 < 1e-5 else 0.01 * d0 / d1
    h = min(max(h, h_min), h_max, span)

    samples: list[list[float]] = []
    eval_idx = 0
    while eval_idx < len(t_eval) and t_eval[eval_idx] <= t_start:
        samples.append(list(y))
        eval_idx += 1

    steps = 0
    while t < t_end and steps < max_steps:
        if t + h > t_end:
            h = t_end - t
        if h <= 0.0:
            break
        ks: list[list[float]] = [f0]
        for stage in range(1, 7):
            coeffs = _DP_A[stage]
            y_stage = [
                y[i] + h * sum(coeffs[j] * ks[j][i] for j in range(stage))
                for i in range(n)
            ]
            t_stage = t + _DP_C[stage] * h
            ks.append(rhs(t_stage, y_stage))

        # 5th-order solution is the 7th stage's y_stage (FSAL)
        coeffs6 = _DP_A[6]
        y_new = [
            y[i] + h * sum(coeffs6[j] * ks[j][i] for j in range(6))
            for i in range(n)
        ]
        err_sq = 0.0
        for i in range(n):
            err_i = h * sum(_DP_E[j] * ks[j][i] for j in range(7))
            scale = atol + rtol * max(abs(y[i]), abs(y_new[i]))
            err_sq += (err_i / scale) ** 2
        err_norm = math.sqrt(err_sq / n)
        state_finite = math.isfinite(err_norm) and all(
            math.isfinite(v) for v in y_new
        )

        if state_finite and (err_norm <= 1.0 or h <= h_min * 1.01):
            t_new = t + h
            while eval_idx < len(t_eval) and t_eval[eval_idx] <= t_new + 1e-15 * max(1.0, abs(t_end)):
                target_t = t_eval[eval_idx]
                if target_t >= t_new:
                    samples.append(list(y_new))
                else:
                    theta = (target_t - t) / h
                    samples.append(_rk45_dense_eval(y, h, ks, theta))
                eval_idx += 1
            t = t_new
            y = y_new
            f0 = ks[6]  # FSAL reuse
            steps += 1
            factor = 5.0 if err_norm == 0.0 else min(5.0, max(0.2, 0.9 * err_norm ** (-0.2)))
            h = min(h * factor, h_max)
        else:
            if not state_finite and h <= h_min * 1.01:
                raise ExternalComputeError(
                    "ODE integrator encountered non-finite state", status="error"
                )
            factor = (
                0.25
                if not state_finite
                else max(0.1, min(0.5, 0.9 * err_norm ** (-0.2)))
            )
            h = max(h * factor, h_min)

    if t < t_end - 1e-12 * max(1.0, span):
        raise ExternalComputeError(
            f"ODE integrator reached max_steps={max_steps} before t_end={t_end}",
            status="error",
        )
    while eval_idx < len(t_eval):
        samples.append(list(y))
        eval_idx += 1
    return samples, steps


def _build_ode_model(
    model: str, y0: list[float], params: list[float]
) -> tuple[Callable[[float, list[float]], list[float]], str]:
    if model == "damped_oscillator":
        if len(y0) != 2:
            raise ExternalComputeError(
                "damped_oscillator requires 2 initial states [x0, v0]", status="rejected"
            )
        p = list(params) + [1.0, 0.0, 1.0, 0.0, 0.0, 0.0][len(params) :]
        m, c, k, f0, omega, k_cubic = p[:6]
        if m <= 0.0:
            raise ExternalComputeError("Oscillator mass m must be > 0", status="rejected")

        def rhs(t: float, y: list[float]) -> list[float]:
            x, v = y[0], y[1]
            drive = f0 * math.cos(omega * t) if f0 != 0.0 else 0.0
            a = (drive - c * v - k * x - k_cubic * (x**3)) / m
            return [v, a]

        return rhs, f"damped_oscillator(m={m:g}, c={c:g}, k={k:g})"

    if model == "thermal_rc":
        if len(y0) != 2:
            raise ExternalComputeError(
                "thermal_rc requires 2 initial temperatures [T1_0, T2_0]", status="rejected"
            )
        defaults = [10.0, 50.0, 20.0, 100.0, 5.0, 10.0, 298.15, 0.0]
        p = list(params) + defaults[len(params) :]
        r1, c1, r2, c2, r12, q1, t_amb, eps_sig_a = p[:8]
        if any(v <= 0.0 for v in (r1, c1, r2, c2, r12)):
            raise ExternalComputeError(
                "thermal_rc resistances and capacitances must be > 0", status="rejected"
            )

        def rhs(_t: float, y: list[float]) -> list[float]:
            t1, t2 = y[0], y[1]
            q_rad = eps_sig_a * (t1**4 - t_amb**4) if eps_sig_a != 0.0 else 0.0
            dt1 = (q1 - (t1 - t_amb) / r1 - (t1 - t2) / r12 - q_rad) / c1
            dt2 = ((t1 - t2) / r12 - (t2 - t_amb) / r2) / c2
            return [dt1, dt2]

        return rhs, f"thermal_rc(R1={r1:g}, C1={c1:g}, R2={r2:g}, C2={c2:g}, R12={r12:g})"

    if model == "rocket_ascent":
        if len(y0) != 3:
            raise ExternalComputeError(
                "rocket_ascent requires 3 initial states [h0, v0, m0]", status="rejected"
            )
        defaults = [50_000.0, 20.0, 1000.0, 0.5, 9.80665, 1.225, 8500.0]
        p = list(params) + defaults[len(params) :]
        thrust, m_dot, m_dry, cd_a, g0, rho0, h_scale = p[:7]
        if m_dry <= 0.0 or y0[2] < m_dry or h_scale <= 0.0:
            raise ExternalComputeError(
                "rocket_ascent requires m0 >= m_dry > 0 and H_scale > 0", status="rejected"
            )

        def rhs(_t: float, y: list[float]) -> list[float]:
            h_alt, v, mass = y[0], y[1], y[2]
            eff_mass = mass if mass > m_dry else m_dry
            burning = mass > m_dry and m_dot > 0.0
            t_force = thrust if burning else 0.0
            dm_dt = -m_dot if burning else 0.0
            rho = rho0 * math.exp(-max(h_alt, 0.0) / h_scale) if rho0 > 0.0 else 0.0
            drag = 0.5 * rho * v * abs(v) * cd_a
            dv_dt = (t_force - drag) / eff_mass - g0
            return [v, dv_dt, dm_dt]

        return rhs, f"rocket_ascent(T={thrust:g} N, m_dot={m_dot:g} kg/s, m_dry={m_dry:g} kg)"

    if model == "battery_rc":
        if len(y0) != 2:
            raise ExternalComputeError(
                "battery_rc requires 2 initial states [SoC_0, V_rc_0]", status="rejected"
            )
        defaults = [18_000.0, 0.025, 1200.0, 5.0]
        p = list(params) + defaults[len(params) :]
        q_cap, r1, c1, i_load = p[:4]
        if q_cap <= 0.0 or r1 <= 0.0 or c1 <= 0.0:
            raise ExternalComputeError(
                "battery_rc requires Q_cap, R1, C1 > 0", status="rejected"
            )

        def rhs(_t: float, y: list[float]) -> list[float]:
            _soc, v_rc = y[0], y[1]
            d_soc = -i_load / q_cap
            d_vrc = -v_rc / (r1 * c1) + i_load / c1
            return [d_soc, d_vrc]

        return rhs, f"battery_rc(Q={q_cap:g} As, R1={r1:g} ohm, C1={c1:g} F, I={i_load:g} A)"

    raise ExternalComputeError(
        f"Unsupported ODE model '{model}'. Choose from: thermal_rc, damped_oscillator, rocket_ascent, battery_rc",
        status="rejected",
    )


def _adapter_ode_rk45(
    inputs: dict[str, float | list[float]], options: dict[str, Any]
) -> tuple[dict[str, float | list[float]], list[str]]:
    t_start = _req_float(inputs, "t_start")
    t_end = _req_float(inputs, "t_end")
    y0 = _req_vec(inputs, "y0")
    params = _opt_vec(inputs, "params")
    num_points_raw = _opt_float(inputs, "num_points", 101.0)
    if not num_points_raw.is_integer() or not 2 <= int(num_points_raw) <= 1001:
        raise ExternalComputeError(
            "num_points must be an integer in [2, 1001]", status="rejected"
        )
    num_points = int(num_points_raw)
    if t_end <= t_start:
        raise ExternalComputeError("t_end must be strictly greater than t_start", status="rejected")
    if not 1 <= len(y0) <= 16:
        raise ExternalComputeError("y0 must contain 1 to 16 states", status="rejected")

    raw_model = options.get("model", "damped_oscillator")
    if not isinstance(raw_model, str):
        raise ExternalComputeError(
            "options.model must be a string", status="rejected"
        )
    model = raw_model
    rtol = _finite_number(options.get("rtol", 1e-8), "options.rtol", min_val=1e-12, max_val=1e-2)
    atol = _finite_number(options.get("atol", 1e-10), "options.atol", min_val=1e-14, max_val=1e-2)
    max_steps_raw = options.get("max_steps", 20_000)
    if type(max_steps_raw) is not int or not 10 <= max_steps_raw <= 100_000:
        raise ExternalComputeError(
            "options.max_steps must be an integer in [10, 100000]", status="rejected"
        )

    rhs, model_label = _build_ode_model(model, y0, params)
    t_eval = [
        t_start + (t_end - t_start) * i / (num_points - 1)
        for i in range(num_points)
    ]

    backend = "stdlib.rk45"
    try:
        from scipy.integrate import solve_ivp  # type: ignore[import-not-found]

        sol = solve_ivp(
            lambda t, y: rhs(float(t), [float(v) for v in y]),
            (t_start, t_end),
            y0,
            method="RK45",
            t_eval=t_eval,
            rtol=rtol,
            atol=atol,
        )
        if not sol.success:
            raise ExternalComputeError(f"SciPy RK45 failed: {sol.message}", status="error")
        samples = [
            [float(sol.y[state_idx][k]) for state_idx in range(len(y0))]
            for k in range(len(t_eval))
        ]
        steps = int(sol.nfev // 6)
        backend = "scipy.integrate.RK45"
    except ImportError:
        samples, steps = _rk45_integrate_pure(
            rhs,
            t_start,
            t_end,
            y0,
            t_eval,
            rtol=rtol,
            atol=atol,
            max_steps=max_steps_raw,
        )

    y0_series = [row[0] for row in samples]
    y1_series = [row[1] if len(row) > 1 else 0.0 for row in samples]
    y_final = list(samples[-1])
    outputs: dict[str, float | list[float]] = {
        "t": t_eval,
        "y0_series": y0_series,
        "y1_series": y1_series,
        "y_final": y_final,
        "peak": max(y0_series),
        "min": min(y0_series),
        "end": y0_series[-1],
        "steps": float(steps),
    }
    if len(y0) >= 3:
        outputs["y2_series"] = [row[2] for row in samples]
    return outputs, [f"Integrated {model_label} via {backend} ({steps} steps)"]


# ---------------------------------------------------------------------------
# Built-in Adapter 4: materials.beam (Handbook material & cantilever beam)
# ---------------------------------------------------------------------------

_MATERIALS_DB: dict[str, dict[str, float]] = {
    "Al-6061-T6": {
        "youngs_modulus": 68.9e9,
        "yield_strength": 276.0e6,
        "density": 2700.0,
        "thermal_conductivity": 167.0,
        "specific_heat": 896.0,
        "cte": 23.6e-6,
        "electrical_resistivity": 3.99e-8,
    },
    "Al-7075-T6": {
        "youngs_modulus": 71.7e9,
        "yield_strength": 503.0e6,
        "density": 2810.0,
        "thermal_conductivity": 130.0,
        "specific_heat": 960.0,
        "cte": 23.4e-6,
        "electrical_resistivity": 5.15e-8,
    },
    "Ti-6Al-4V": {
        "youngs_modulus": 113.8e9,
        "yield_strength": 880.0e6,
        "density": 4430.0,
        "thermal_conductivity": 6.7,
        "specific_heat": 526.3,
        "cte": 8.6e-6,
        "electrical_resistivity": 1.78e-6,
    },
    "CFRP-UD": {
        "youngs_modulus": 135.0e9,
        "yield_strength": 1500.0e6,
        "density": 1600.0,
        "thermal_conductivity": 7.0,
        "specific_heat": 1000.0,
        "cte": -0.5e-6,
        "electrical_resistivity": 1.5e-5,
    },
    "4130-Steel": {
        "youngs_modulus": 205.0e9,
        "yield_strength": 460.0e6,
        "density": 7850.0,
        "thermal_conductivity": 42.7,
        "specific_heat": 477.0,
        "cte": 11.2e-6,
        "electrical_resistivity": 2.23e-7,
    },
    "Cu-C110": {
        "youngs_modulus": 117.0e9,
        "yield_strength": 250.0e6,
        "density": 8940.0,
        "thermal_conductivity": 388.0,
        "specific_heat": 385.0,
        "cte": 16.5e-6,
        "electrical_resistivity": 1.71e-8,
    },
}


def _adapter_materials_beam(
    inputs: dict[str, float | list[float]], options: dict[str, Any]
) -> tuple[dict[str, float], list[str]]:
    raw_material = options.get("material", "Al-6061-T6")
    if not isinstance(raw_material, str):
        raise ExternalComputeError(
            "options.material must be a string", status="rejected"
        )
    material = raw_material
    props = _MATERIALS_DB.get(material)
    if props is None:
        supported = ", ".join(sorted(_MATERIALS_DB.keys()))
        raise ExternalComputeError(
            f"Unknown material '{material}'. Supported: {supported}", status="rejected"
        )
    outputs = dict(props)
    diagnostics = [f"Material reference lookup: {material} (room-temperature handbook SI)"]
    if "width" in inputs and "height" in inputs:
        b = _req_float(inputs, "width")
        h = _req_float(inputs, "height")
        area = b * h
        second_moment = (b * (h**3)) / 12.0
        section_modulus = (b * (h**2)) / 6.0
        outputs["area"] = area
        outputs["second_moment"] = second_moment
        outputs["section_modulus"] = section_modulus
        if "length" in inputs:
            length = _req_float(inputs, "length")
            outputs["beam_mass"] = props["density"] * area * length
            if "tip_load" in inputs:
                load = _req_float(inputs, "tip_load")
                deflection = (load * (length**3)) / (3.0 * props["youngs_modulus"] * second_moment)
                max_stress = (load * length) / section_modulus
                outputs["tip_deflection"] = deflection
                outputs["max_bending_stress"] = max_stress
                if max_stress > 0.0:
                    outputs["safety_factor"] = props["yield_strength"] / max_stress
                diagnostics.append(
                    f"Evaluated rectangular cantilever beam ({b:g} m x {h:g} m x {length:g} m)"
                )
    return outputs, diagnostics


# ---------------------------------------------------------------------------
# Built-in Adapter 5: thermo.fluid (CoolProp or NIST/Sutherland/handbook)
# ---------------------------------------------------------------------------

_SUPPORTED_FLUIDS = ("Air", "Water", "R134a", "Nitrogen", "Glycol50")
_COOLPROP_FLUID_MAP: dict[str, str] = {
    "Air": "Air",
    "Water": "Water",
    "R134a": "R134a",
    "Nitrogen": "Nitrogen",
    "Glycol50": "INCOMP::MEG[0.5]",
}


def _try_coolprop_fluid(
    fluid: str, temperature: float, pressure: float
) -> dict[str, float] | None:
    try:
        from CoolProp.CoolProp import PropsSI  # type: ignore[import-not-found]
    except Exception:
        return None
    cp_name = _COOLPROP_FLUID_MAP[fluid]
    try:
        density = float(PropsSI("D", "T", temperature, "P", pressure, cp_name))
        cp = float(PropsSI("C", "T", temperature, "P", pressure, cp_name))
        viscosity = float(PropsSI("V", "T", temperature, "P", pressure, cp_name))
        conductivity = float(PropsSI("L", "T", temperature, "P", pressure, cp_name))
        try:
            speed_of_sound = float(PropsSI("A", "T", temperature, "P", pressure, cp_name))
        except Exception:
            # Incompressible mixtures in CoolProp may not expose speed of sound
            speed_of_sound = 1640.0 if fluid == "Glycol50" else 1500.0
        prandtl = (viscosity * cp) / conductivity
        vals = (density, cp, viscosity, conductivity, prandtl, speed_of_sound)
        if not all(math.isfinite(v) and v > 0.0 for v in vals):
            return None
        return {
            "density": density,
            "cp": cp,
            "viscosity": viscosity,
            "conductivity": conductivity,
            "prandtl": prandtl,
            "speed_of_sound": speed_of_sound,
        }
    except Exception:
        return None


def _water_sat_temp_k(pressure_pa: float) -> float:
    # Antoine inversion for water (valid ~600 Pa to 2e7 Pa)
    p_mmhg = max(pressure_pa / 133.322368, 1e-3)
    # Use high-T Antoine above 1 atm, low-T Antoine below
    if pressure_pa >= 101_325.0:
        a, b, c = 8.14019, 1810.94, 244.485
    else:
        a, b, c = 8.07131, 1730.63, 233.426
    t_c = b / (a - math.log10(p_mmhg)) - c
    return t_c + 273.15


def _r134a_sat_pressure_pa(temperature_k: float) -> float:
    # Vapor pressure correlation for R134a (NIST / Tillner-Roth)
    t_c = temperature_k - 273.15
    # Antoine coefficients for P in bar
    a, b, c = 4.23406, 896.171, 238.3
    denom = t_c + c
    if denom <= 1.0:
        return 1.0
    return (10.0 ** (a - b / denom)) * 1e5


def _handbook_thermo_fluid(
    fluid: str, temperature: float, pressure: float
) -> tuple[dict[str, float], str]:
    if fluid == "Air":
        if not 100.0 <= temperature <= 2500.0:
            raise ExternalComputeError(
                f"Air temperature {temperature} K outside handbook range [100, 2500] K",
                status="rejected",
            )
        r_gas = 287.05287
        t_k = temperature / 1000.0
        cp = 1000.0 * (
            1.04841
            - 0.383719 * t_k
            + 0.945378 * (t_k**2)
            - 0.549031 * (t_k**3)
            + 0.0792981 * (t_k**4)
        )
        cp = max(cp, 990.0)
        density = pressure / (r_gas * temperature)
        gamma = cp / (cp - r_gas)
        speed_of_sound = math.sqrt(gamma * r_gas * temperature)
        viscosity = 1.458e-6 * (temperature**1.5) / (temperature + 110.4)
        conductivity = 2.495e-3 * (temperature**1.5) / (temperature + 194.0)
        prandtl = (viscosity * cp) / conductivity
        phase = "gas"
    elif fluid == "Nitrogen":
        if not 80.0 <= temperature <= 2500.0:
            raise ExternalComputeError(
                f"Nitrogen temperature {temperature} K outside handbook range [80, 2500] K",
                status="rejected",
            )
        r_gas = 296.803
        t_k = temperature / 1000.0
        cp = 1000.0 * (
            1.0566
            - 0.1489 * t_k
            + 0.4220 * (t_k**2)
            - 0.1812 * (t_k**3)
            + 0.0218 * (t_k**4)
        )
        cp = max(cp, 1020.0)
        density = pressure / (r_gas * temperature)
        gamma = cp / (cp - r_gas)
        speed_of_sound = math.sqrt(gamma * r_gas * temperature)
        viscosity = 1.4067e-6 * (temperature**1.5) / (temperature + 111.0)
        conductivity = 2.41e-3 * (temperature**1.5) / (temperature + 185.0)
        prandtl = (viscosity * cp) / conductivity
        phase = "gas"
    elif fluid == "Water":
        t_sat = _water_sat_temp_k(pressure)
        if temperature <= t_sat:
            if temperature < 273.15 or temperature > 640.0:
                raise ExternalComputeError(
                    f"Liquid water temperature {temperature} K outside handbook range [273.15, 640] K",
                    status="rejected",
                )
            tc = min(max(temperature - 273.15, 0.0), 360.0)
            if tc <= 150.0:
                # Kell (1975) high-accuracy liquid water density correlation
                rho_0 = (
                    999.83952
                    + 16.945176 * tc
                    - 7.9870401e-3 * (tc**2)
                    - 46.170461e-6 * (tc**3)
                    + 105.56302e-9 * (tc**4)
                    - 280.54253e-12 * (tc**5)
                ) / (1.0 + 16.879850e-3 * tc)
            else:
                rho_0 = max(550.0, 1000.0 - 0.12 * tc - 0.0029 * (tc**2))
            density = rho_0 * (1.0 + 4.5e-10 * (pressure - 101_325.0))
            x = (temperature - 300.0) / 100.0
            cp = 4180.6 - 7.0 * x + 135.0 * (x**2) - 140.0 * (x**3) + 120.0 * (x**4)
            cp = max(cp, 4150.0)
            viscosity = 2.414e-5 * (10.0 ** (247.8 / (temperature - 140.0)))
            tr = temperature / 298.15
            conductivity = max(
                0.35, 0.6065 * (-1.48445 + 4.12292 * tr - 1.63866 * (tr**2))
            )
            speed_of_sound = max(
                800.0,
                1402.38744
                + 5.03821344 * tc
                - 5.80539349e-2 * (tc**2)
                + 3.34000870e-4 * (tc**3)
                - 1.47800417e-6 * (tc**4)
                + 3.14643091e-9 * (tc**5),
            )
            prandtl = (viscosity * cp) / conductivity
            phase = "liquid"
        else:
            if temperature > 2000.0:
                raise ExternalComputeError(
                    f"Water vapor temperature {temperature} K outside handbook range [<= 2000 K]",
                    status="rejected",
                )
            r_gas = 461.52
            density = pressure / (r_gas * temperature)
            cp = 1860.0 + 0.45 * (temperature - 373.15)
            gamma = cp / (cp - r_gas)
            speed_of_sound = math.sqrt(gamma * r_gas * temperature)
            viscosity = 1.25e-5 * ((temperature / 373.15) ** 1.05)
            conductivity = 0.0248 * ((temperature / 373.15) ** 1.25)
            prandtl = (viscosity * cp) / conductivity
            phase = "vapor"
    elif fluid == "R134a":
        if not 200.0 <= temperature <= 600.0:
            raise ExternalComputeError(
                f"R134a temperature {temperature} K outside handbook range [200, 600] K",
                status="rejected",
            )
        p_sat = _r134a_sat_pressure_pa(temperature)
        if pressure >= p_sat and temperature < 374.0:
            # Compressed liquid R134a (NIST / ASHRAE correlations around 220-360 K)
            dt = temperature - 300.0
            density = max(700.0, 1199.7 - 3.68 * dt - 0.015 * (dt**2))
            cp = max(1200.0, 1432.0 + 3.8 * dt + 0.035 * (dt**2))
            viscosity = max(5e-5, 1.91e-4 * math.exp(-0.0125 * dt))
            conductivity = max(0.04, 0.0803 - 4.3e-4 * dt)
            speed_of_sound = max(220.0, 512.0 - 4.4 * dt)
            prandtl = (viscosity * cp) / conductivity
            phase = "liquid"
        else:
            # Superheated R134a vapor
            r_gas = 81.489
            dt = temperature - 300.0
            density = pressure / (r_gas * temperature)
            cp = max(700.0, 855.0 + 1.95 * dt)
            gamma = cp / (cp - r_gas)
            speed_of_sound = math.sqrt(gamma * r_gas * temperature)
            viscosity = max(5e-6, 1.20e-5 * ((temperature / 300.0) ** 0.85))
            conductivity = max(0.005, 0.0140 * ((temperature / 300.0) ** 1.35))
            prandtl = (viscosity * cp) / conductivity
            phase = "vapor"
    elif fluid == "Glycol50":
        if not 238.0 <= temperature <= 395.0:
            raise ExternalComputeError(
                f"Glycol50 temperature {temperature} K outside handbook liquid range [238, 395] K",
                status="rejected",
            )
        dt = temperature - 300.0
        # 50% ethylene glycol / 50% water by mass (ASHRAE Fundamentals)
        density = 1063.0 - 0.56 * dt - 0.0012 * (dt**2)
        cp = 3320.0 + 3.6 * dt
        viscosity = 3.15e-3 * math.exp(-0.0275 * dt + 1.2e-4 * (dt**2))
        conductivity = 0.398 + 0.00055 * dt - 3.0e-6 * (dt**2)
        speed_of_sound = max(1200.0, 1640.0 - 2.1 * dt)
        prandtl = (viscosity * cp) / conductivity
        phase = "liquid"
    else:
        raise ExternalComputeError(
            f"Unsupported fluid '{fluid}'. Choose from: {', '.join(_SUPPORTED_FLUIDS)}",
            status="rejected",
        )
    return (
        {
            "density": density,
            "cp": cp,
            "viscosity": viscosity,
            "conductivity": conductivity,
            "prandtl": prandtl,
            "speed_of_sound": speed_of_sound,
        },
        phase,
    )


def _adapter_thermo_fluid(
    inputs: dict[str, float | list[float]], options: dict[str, Any]
) -> tuple[dict[str, float], list[str]]:
    temperature = _req_float(inputs, "temperature")
    pressure = _req_float(inputs, "pressure")
    raw_fluid = options.get("fluid", "Air")
    if not isinstance(raw_fluid, str) or raw_fluid not in _SUPPORTED_FLUIDS:
        raise ExternalComputeError(
            f"options.fluid must be one of: {', '.join(_SUPPORTED_FLUIDS)}",
            status="rejected",
        )
    cp_outputs = _try_coolprop_fluid(raw_fluid, temperature, pressure)
    if cp_outputs is not None:
        return (
            cp_outputs,
            [
                f"backend: coolprop | fluid={raw_fluid} at T={temperature:.2f} K, P={pressure:.1f} Pa"
            ],
        )
    outputs, phase = _handbook_thermo_fluid(raw_fluid, temperature, pressure)
    return (
        outputs,
        [
            f"backend: handbook | fluid={raw_fluid} ({phase}) at T={temperature:.2f} K, P={pressure:.1f} Pa"
        ],
    )


# ---------------------------------------------------------------------------
# Built-in Adapter 6: cad.solid (CadQuery or exact analytical 3D mass props)
# ---------------------------------------------------------------------------

_SUPPORTED_SHAPES = ("box", "cylinder", "tube", "i_beam", "enclosure")


def _try_cadquery_solid(
    shape: str,
    length: float,
    width: float,
    height: float,
    wall: float,
    density: float,
) -> dict[str, float] | None:
    try:
        import cadquery as cq  # type: ignore[import-not-found]
    except Exception:
        return None
    try:
        if shape == "box":
            wp = cq.Workplane("XY").box(length, width, height)
        elif shape == "cylinder":
            r_o = 0.5 * width
            wp = cq.Workplane("YZ").circle(r_o).extrude(length / 2.0, both=True)
        elif shape == "tube":
            r_o = 0.5 * width
            r_i = r_o - wall
            wp = (
                cq.Workplane("YZ")
                .circle(r_o)
                .circle(r_i)
                .extrude(length / 2.0, both=True)
            )
        elif shape == "enclosure":
            outer = cq.Workplane("XY").box(length, width, height)
            inner = cq.Workplane("XY").box(
                length - 2.0 * wall, width - 2.0 * wall, height - 2.0 * wall
            )
            wp = outer.cut(inner)
        elif shape == "i_beam":
            # Build symmetric I-beam centered at origin along X-axis
            outer = cq.Workplane("XY").box(length, width, height)
            cut_w = 0.5 * (width - wall)
            cut_h = height - 2.0 * wall
            y_off = 0.5 * (wall + cut_w)
            cut_pos = cq.Workplane("XY").transformed(offset=(0, y_off, 0)).box(length + 1e-4, cut_w, cut_h)
            cut_neg = cq.Workplane("XY").transformed(offset=(0, -y_off, 0)).box(length + 1e-4, cut_w, cut_h)
            wp = outer.cut(cut_pos).cut(cut_neg)
        else:
            return None
        solid = wp.val()
        volume = float(solid.Volume())
        surface_area = float(solid.Area())
        mass = density * volume
        moi = solid.MatrixOfInertia()
        ixx = float(moi[0][0]) * density
        iyy = float(moi[1][1]) * density
        izz = float(moi[2][2]) * density
        bb = solid.BoundingBox()
        bbox_volume = float((bb.xmax - bb.xmin) * (bb.ymax - bb.ymin) * (bb.zmax - bb.zmin))
        vals = (volume, mass, surface_area, ixx, iyy, izz, bbox_volume)
        if not all(math.isfinite(v) and v > 0.0 for v in vals):
            return None
        return {
            "volume": volume,
            "mass": mass,
            "surface_area": surface_area,
            "Ixx": ixx,
            "Iyy": iyy,
            "Izz": izz,
            "bbox_volume": bbox_volume,
        }
    except Exception:
        return None


def _analytical_cad_solid(
    shape: str,
    length: float,
    width: float,
    height: float,
    wall: float,
    density: float,
) -> dict[str, float]:
    if shape == "box":
        volume = length * width * height
        mass = density * volume
        surface_area = 2.0 * (length * width + length * height + width * height)
        ixx = (mass / 12.0) * (width**2 + height**2)
        iyy = (mass / 12.0) * (length**2 + height**2)
        izz = (mass / 12.0) * (length**2 + width**2)
        bbox_volume = length * width * height
    elif shape == "cylinder":
        r = 0.5 * width
        volume = math.pi * (r**2) * length
        mass = density * volume
        surface_area = 2.0 * math.pi * r * length + 2.0 * math.pi * (r**2)
        ixx = 0.5 * mass * (r**2)
        iyy = (mass / 12.0) * (3.0 * (r**2) + length**2)
        izz = iyy
        bbox_volume = length * width * width
    elif shape == "tube":
        r_o = 0.5 * width
        if wall <= 0.0 or wall >= r_o:
            raise ExternalComputeError(
                f"Tube wall thickness ({wall} m) must satisfy 0 < wall < width/2 ({r_o} m)",
                status="rejected",
            )
        r_i = r_o - wall
        volume = math.pi * (r_o**2 - r_i**2) * length
        mass = density * volume
        surface_area = (
            2.0 * math.pi * (r_o + r_i) * length
            + 2.0 * math.pi * (r_o**2 - r_i**2)
        )
        ixx = 0.5 * mass * (r_o**2 + r_i**2)
        iyy = (mass / 12.0) * (3.0 * (r_o**2 + r_i**2) + length**2)
        izz = iyy
        bbox_volume = length * width * width
    elif shape == "i_beam":
        if wall <= 0.0 or wall >= width or 2.0 * wall >= height:
            raise ExternalComputeError(
                "i_beam wall thickness must satisfy 0 < wall < width and 2*wall < height",
                status="rejected",
            )
        h_web = height - 2.0 * wall
        v_flange = length * width * wall
        v_web = length * wall * h_web
        volume = 2.0 * v_flange + v_web
        m_flange = density * v_flange
        m_web = density * v_web
        mass = 2.0 * m_flange + m_web
        z_f = 0.5 * (height - wall)
        ixx = 2.0 * (
            (m_flange / 12.0) * (width**2 + wall**2) + m_flange * (z_f**2)
        ) + (m_web / 12.0) * (wall**2 + h_web**2)
        iyy = 2.0 * (
            (m_flange / 12.0) * (length**2 + wall**2) + m_flange * (z_f**2)
        ) + (m_web / 12.0) * (length**2 + h_web**2)
        izz = 2.0 * ((m_flange / 12.0) * (length**2 + width**2)) + (
            m_web / 12.0
        ) * (length**2 + wall**2)
        a_section = 2.0 * width * wall + wall * h_web
        p_section = 4.0 * width + 2.0 * height - 2.0 * wall
        surface_area = p_section * length + 2.0 * a_section
        bbox_volume = length * width * height
    elif shape == "enclosure":
        if wall <= 0.0 or 2.0 * wall >= min(length, width, height):
            raise ExternalComputeError(
                "enclosure wall thickness must satisfy 0 < 2*wall < min(length, width, height)",
                status="rejected",
            )
        l_i = length - 2.0 * wall
        w_i = width - 2.0 * wall
        h_i = height - 2.0 * wall
        v_o = length * width * height
        v_i = l_i * w_i * h_i
        volume = v_o - v_i
        m_o = density * v_o
        m_i = density * v_i
        mass = m_o - m_i
        ixx = (m_o / 12.0) * (width**2 + height**2) - (m_i / 12.0) * (
            w_i**2 + h_i**2
        )
        iyy = (m_o / 12.0) * (length**2 + height**2) - (m_i / 12.0) * (
            l_i**2 + h_i**2
        )
        izz = (m_o / 12.0) * (length**2 + width**2) - (m_i / 12.0) * (
            l_i**2 + w_i**2
        )
        surface_area = 2.0 * (
            length * width + length * height + width * height
        ) + 2.0 * (l_i * w_i + l_i * h_i + w_i * h_i)
        bbox_volume = v_o
    else:
        raise ExternalComputeError(
            f"Unsupported shape '{shape}'. Choose from: {', '.join(_SUPPORTED_SHAPES)}",
            status="rejected",
        )
    return {
        "volume": volume,
        "mass": mass,
        "surface_area": surface_area,
        "Ixx": ixx,
        "Iyy": iyy,
        "Izz": izz,
        "bbox_volume": bbox_volume,
    }


def _adapter_cad_solid(
    inputs: dict[str, float | list[float]], options: dict[str, Any]
) -> tuple[dict[str, float], list[str]]:
    length = _req_float(inputs, "length")
    width = _req_float(inputs, "width")
    height = _req_float(inputs, "height")
    wall = _opt_float(inputs, "wall", 0.0)
    density = _req_float(inputs, "density")
    raw_shape = options.get("shape", "box")
    if not isinstance(raw_shape, str) or raw_shape not in _SUPPORTED_SHAPES:
        raise ExternalComputeError(
            f"options.shape must be one of: {', '.join(_SUPPORTED_SHAPES)}",
            status="rejected",
        )
    # Validate geometric constraints first so both backends reject identically
    analytical = _analytical_cad_solid(raw_shape, length, width, height, wall, density)
    cq_out = _try_cadquery_solid(raw_shape, length, width, height, wall, density)
    if cq_out is not None:
        return (
            cq_out,
            [f"backend: cadquery | shape={raw_shape} ({length:g} x {width:g} x {height:g} m)"],
        )
    return (
        analytical,
        [f"backend: analytical | shape={raw_shape} ({length:g} x {width:g} x {height:g} m)"],
    )


# ---------------------------------------------------------------------------
# Built-in Adapter 7: circuit.ac (ngspice or analytical CCM buck / RLC phasor)
# ---------------------------------------------------------------------------

_SUPPORTED_TOPOLOGIES = ("buck", "rlc_series")


def _try_ngspice_rlc_ac(
    v_in: float, f_sw: float, l_ind: float, c_out: float, r_tot: float
) -> tuple[float, float] | None:
    ngspice_bin = shutil.which("ngspice")
    if not ngspice_bin:
        return None
    netlist = (
        "* Manifold RLC series AC sweep\n"
        f"V1 in 0 AC {v_in:.12g} 0\n"
        f"R1 in n1 {max(r_tot, 1e-12):.12g}\n"
        f"L1 n1 n2 {l_ind:.12g}\n"
        f"C1 n2 0 {c_out:.12g}\n"
        f".ac lin 1 {f_sw:.12g} {f_sw:.12g}\n"
        ".control\n"
        "run\n"
        "let zre = real(-v(in)/i(v1))\n"
        "let zim = imag(-v(in)/i(v1))\n"
        "print zre zim\n"
        "quit\n"
        ".endc\n"
        ".end\n"
    )
    try:
        with tempfile.TemporaryDirectory(prefix="manifold_ngspice_") as tmpdir:
            cir_path = Path(tmpdir) / "circuit.cir"
            cir_path.write_text(netlist, encoding="utf-8")
            proc = subprocess.run(
                [ngspice_bin, "-b", str(cir_path)],
                capture_output=True,
                text=True,
                timeout=4,
                check=False,
            )
            if proc.returncode != 0:
                return None
            zre_match = re.search(r"zre\s*=\s*([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)", proc.stdout)
            zim_match = re.search(r"zim\s*=\s*([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)", proc.stdout)
            if not zre_match or not zim_match:
                return None
            z_re = float(zre_match.group(1))
            z_im = float(zim_match.group(1))
            if not (math.isfinite(z_re) and math.isfinite(z_im)):
                return None
            return math.hypot(z_re, z_im), math.degrees(math.atan2(z_im, z_re))
    except Exception:
        return None


def _adapter_circuit_ac(
    inputs: dict[str, float | list[float]], options: dict[str, Any]
) -> tuple[dict[str, float], list[str]]:
    v_in = _req_float(inputs, "v_in")
    v_out = _opt_float(inputs, "v_out", 0.0)
    i_load = _opt_float(inputs, "i_load", 0.0)
    f_sw = _req_float(inputs, "f_sw")
    l_ind = _req_float(inputs, "l_ind")
    c_out = _req_float(inputs, "c_out")
    r_ds = _opt_float(inputs, "r_ds", 0.01)
    r_esr = _opt_float(inputs, "r_esr", 0.01)

    raw_topology = options.get("topology", "buck")
    if not isinstance(raw_topology, str) or raw_topology not in _SUPPORTED_TOPOLOGIES:
        raise ExternalComputeError(
            f"options.topology must be one of: {', '.join(_SUPPORTED_TOPOLOGIES)}",
            status="rejected",
        )
    use_ngspice = options.get("use_ngspice", False)
    if not isinstance(use_ngspice, bool):
        raise ExternalComputeError(
            "options.use_ngspice must be a boolean", status="rejected"
        )
    t_sw = _finite_number(
        options.get("t_sw", 0.0), "options.t_sw", min_val=0.0, max_val=1e-3
    )

    omega = 2.0 * math.pi * f_sw
    diagnostics: list[str] = []

    if raw_topology == "buck":
        if v_out <= 0.0 or v_out >= v_in:
            raise ExternalComputeError(
                f"Buck converter requires 0 < v_out ({v_out} V) < v_in ({v_in} V)",
                status="rejected",
            )
        if i_load <= 0.0:
            raise ExternalComputeError(
                f"Buck converter requires i_load > 0 (received {i_load} A)",
                status="rejected",
            )
        duty_cycle = v_out / v_in
        i_ripple = (v_out * (1.0 - duty_cycle)) / (l_ind * f_sw)
        v_ripple = i_ripple * (r_esr + 1.0 / (8.0 * c_out * f_sw))
        i_rms_sq = (i_load**2) + (i_ripple**2) / 12.0
        p_cond = i_rms_sq * r_ds
        p_esr = ((i_ripple**2) / 12.0) * r_esr
        p_sw = 0.5 * v_in * i_load * t_sw * f_sw
        p_total_loss = p_cond + p_esr + p_sw
        p_out = v_out * i_load
        efficiency = p_out / (p_out + p_total_loss)

        # Output LC filter input impedance at switching frequency f_sw
        r_load = v_out / i_load
        z_l = complex(r_ds, omega * l_ind)
        z_c = complex(r_esr, -1.0 / (omega * c_out))
        z_load = 1.0 / ((1.0 / r_load) + (1.0 / z_c))
        z_tot = z_l + z_load
        z_mag = abs(z_tot)
        z_phase_deg = math.degrees(math.atan2(z_tot.imag, z_tot.real))

        backend = "analytical"
        if use_ngspice:
            diagnostics.append("ngspice requested; using exact analytical CCM buck equations")
        diagnostics.append(
            f"backend: {backend} | CCM buck D={duty_cycle:.4f}, dI={i_ripple:.4g} A, eta={efficiency * 100.0:.2f}%"
        )
        if i_ripple > 2.0 * i_load:
            diagnostics.append(
                "Warning: dI > 2*I_load (converter approaching boundary/discontinuous conduction)"
            )
        return (
            {
                "duty_cycle": duty_cycle,
                "i_ripple": i_ripple,
                "v_ripple": v_ripple,
                "p_cond": p_cond,
                "p_total_loss": p_total_loss,
                "efficiency": efficiency,
                "z_mag": z_mag,
                "z_phase_deg": z_phase_deg,
            },
            diagnostics,
        )

    # topology == "rlc_series"
    r_tot = r_ds + r_esr
    x_net = omega * l_ind - 1.0 / (omega * c_out)
    z_mag = math.hypot(r_tot, x_net)
    if z_mag <= 0.0:
        raise ExternalComputeError(
            "Series RLC impedance magnitude is zero (lossless resonance singularity)",
            status="error",
        )
    z_phase_deg = math.degrees(math.atan2(x_net, r_tot))
    backend = "analytical"
    if use_ngspice:
        ng_res = _try_ngspice_rlc_ac(v_in, f_sw, l_ind, c_out, r_tot)
        if ng_res is not None:
            z_mag, z_phase_deg = ng_res
            backend = "ngspice"
        else:
            diagnostics.append("ngspice not installed; falling back to exact analytical AC phasor equations")
    i_rms = v_in / z_mag
    p_cond = (i_rms**2) * r_tot
    v_cap = i_rms / (omega * c_out)
    power_factor = min(1.0, max(0.0, r_tot / z_mag))
    diagnostics.append(
        f"backend: {backend} | series RLC |Z|={z_mag:.4g} ohm, phase={z_phase_deg:.2f} deg"
    )
    return (
        {
            "duty_cycle": 0.5,
            "i_ripple": i_rms,
            "v_ripple": v_cap,
            "p_cond": p_cond,
            "p_total_loss": p_cond,
            "efficiency": power_factor,
            "z_mag": z_mag,
            "z_phase_deg": z_phase_deg,
        },
        diagnostics,
    )


# ---------------------------------------------------------------------------
# Built-in Adapter 8: catalog.normalize (Deterministic BOM / part-table normalizer)
# ---------------------------------------------------------------------------

_CATALOG_UNIT_TO_SI: dict[str, float] = {
    "1": 1.0,
    "USD": 1.0,
    "EUR": 1.0,
    "m": 1.0,
    "cm": 1e-2,
    "mm": 1e-3,
    "um": 1e-6,
    "in": 0.0254,
    "ft": 0.3048,
    "kg": 1.0,
    "g": 1e-3,
    "mg": 1e-6,
    "lb": 0.45359237,
    "ohm": 1.0,
    "mOhm": 1e-3,
    "kOhm": 1e3,
    "MOhm": 1e6,
    "F": 1.0,
    "mF": 1e-3,
    "uF": 1e-6,
    "nF": 1e-9,
    "pF": 1e-12,
    "H": 1.0,
    "mH": 1e-3,
    "uH": 1e-6,
    "nH": 1e-9,
    "W": 1.0,
    "mW": 1e-3,
    "kW": 1e3,
    "V": 1.0,
    "mV": 1e-3,
    "A": 1.0,
    "mA": 1e-3,
    "Hz": 1.0,
    "kHz": 1e3,
    "MHz": 1e6,
}

_NUMBER_CELL_RE = re.compile(
    r"^\s*[$€£]?\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*([A-Za-z_][A-Za-z0-9_]*)?\s*$"
)


def _parse_catalog_cell(raw_cell: str, default_unit_scale: float) -> float | None:
    text = raw_cell.strip()
    if not text:
        return None
    m = _NUMBER_CELL_RE.match(text)
    if not m:
        return None
    num_str = m.group(1).replace(",", "")
    unit_tok = m.group(2)
    try:
        val = float(num_str)
    except ValueError:
        return None
    if not math.isfinite(val):
        return None
    if unit_tok is not None:
        if unit_tok in _CATALOG_UNIT_TO_SI:
            return val * _CATALOG_UNIT_TO_SI[unit_tok]
        if unit_tok.upper() in ("USD", "EUR", "GBP"):
            return val
        return None
    return val * default_unit_scale


def _adapter_catalog_normalize(
    inputs: dict[str, float | list[float]], options: dict[str, Any]
) -> tuple[dict[str, float | list[float]], list[str]]:
    scale = _opt_float(inputs, "scale", 1.0)
    offset = _opt_float(inputs, "offset", 0.0)
    raw_csv = options.get("csv_text")
    raw_unit_from = options.get("unit_from")
    raw_unit_to = options.get("unit_to")

    unit_factor = 1.0
    if raw_unit_from is not None or raw_unit_to is not None:
        if not isinstance(raw_unit_from, str) or raw_unit_from not in _CATALOG_UNIT_TO_SI:
            raise ExternalComputeError(
                f"Unsupported options.unit_from: {raw_unit_from!r}", status="rejected"
            )
        target_unit = "1" if raw_unit_to is None else raw_unit_to
        if not isinstance(target_unit, str) or target_unit not in _CATALOG_UNIT_TO_SI:
            raise ExternalComputeError(
                f"Unsupported options.unit_to: {target_unit!r}", status="rejected"
            )
        unit_factor = _CATALOG_UNIT_TO_SI[raw_unit_from] / _CATALOG_UNIT_TO_SI[target_unit]

    diagnostics: list[str] = []
    parsed_values: list[float] = []

    if raw_csv is not None:
        if not isinstance(raw_csv, str) or not raw_csv.strip():
            raise ExternalComputeError(
                "options.csv_text must be a non-empty CSV string", status="rejected"
            )
        if len(raw_csv.encode("utf-8")) > 512_000:
            raise ExternalComputeError(
                "options.csv_text exceeds 512 KB limit", status="rejected"
            )
        reader = csv.reader(io.StringIO(raw_csv.strip()))
        rows = [row for row in reader if any(cell.strip() for cell in row)]
        if len(rows) < 2:
            raise ExternalComputeError(
                "options.csv_text must contain a header row and at least one data row",
                status="rejected",
            )
        headers = [h.strip() for h in rows[0]]
        lower_headers = [h.lower() for h in headers]
        requested_col = options.get("cost_column")
        col_idx: int | None = None
        if requested_col is not None:
            if not isinstance(requested_col, str):
                raise ExternalComputeError(
                    "options.cost_column must be a string", status="rejected"
                )
            if requested_col in headers:
                col_idx = headers.index(requested_col)
            elif requested_col.lower() in lower_headers:
                col_idx = lower_headers.index(requested_col.lower())
            else:
                raise ExternalComputeError(
                    f"Column '{requested_col}' not found in CSV headers: {', '.join(headers)}",
                    status="rejected",
                )
        else:
            for candidate in ("cost", "unit_cost", "price", "unit_price", "value"):
                if candidate in lower_headers:
                    col_idx = lower_headers.index(candidate)
                    break
            if col_idx is None:
                # Fall back to first column that parses numerically on row 1
                for idx in range(len(headers)):
                    if idx < len(rows[1]) and _parse_catalog_cell(rows[1][idx], 1.0) is not None:
                        col_idx = idx
                        break
        if col_idx is None:
            raise ExternalComputeError(
                "No numeric cost/value column found in options.csv_text",
                status="rejected",
            )
        skipped = 0
        for data_row in rows[1:]:
            if col_idx >= len(data_row):
                skipped += 1
                continue
            val = _parse_catalog_cell(data_row[col_idx], unit_factor)
            if val is None:
                skipped += 1
                continue
            scaled = val * scale + offset
            if not math.isfinite(scaled):
                raise ExternalComputeError(
                    "Normalized catalog value overflowed float64", status="error"
                )
            parsed_values.append(scaled)
        if not parsed_values:
            raise ExternalComputeError(
                f"CSV column '{headers[col_idx]}' contained zero valid numeric rows",
                status="rejected",
            )
        if len(parsed_values) > MAX_VECTOR_LENGTH:
            raise ExternalComputeError(
                f"Catalog row count {len(parsed_values)} exceeds vector limit {MAX_VECTOR_LENGTH}",
                status="rejected",
            )
        diagnostics.append(
            f"Normalized CSV column '{headers[col_idx]}' ({len(parsed_values)} valid rows, {skipped} skipped)"
        )
    else:
        raw_vec = _opt_vec(inputs, "values")
        if not raw_vec:
            raise ExternalComputeError(
                "Provide either options.csv_text or a non-empty 'values' input vector",
                status="rejected",
            )
        parsed_values = [v * unit_factor * scale + offset for v in raw_vec]
        diagnostics.append(
            f"Normalized numeric vector ({len(parsed_values)} entries, factor={unit_factor * scale:g})"
        )

    row_count = float(len(parsed_values))
    min_cost = min(parsed_values)
    max_cost = max(parsed_values)
    median_cost = float(statistics.median(parsed_values))
    total_cost = sum(parsed_values)
    mean_cost = total_cost / row_count

    return (
        {
            "row_count": row_count,
            "min_cost": min_cost,
            "max_cost": max_cost,
            "median_cost": median_cost,
            "mean_cost": mean_cost,
            "total_cost": total_cost,
            "normalized_values": parsed_values,
        },
        diagnostics,
    )


def _register_builtin_adapters() -> None:
    register_adapter(
        {
            "id": "atmosphere.isa",
            "version": "1.0.0",
            "label": "ISA 1976 Standard Atmosphere",
            "description": "International Standard Atmosphere (0-86 km) with optional delta_T offset and Sutherland viscosity.",
            "deterministic": True,
            "timeoutMs": 5_000,
            "inputs": [
                {
                    "name": "altitude",
                    "unit": "m",
                    "min": -5_000,
                    "max": 86_000,
                    "description": "Altitude above mean sea level",
                },
                {
                    "name": "delta_T",
                    "unit": "K",
                    "min": -100,
                    "max": 100,
                    "optional": True,
                    "default": 0,
                    "description": "ISA temperature offset (e.g. +15 K for ISA+15)",
                },
            ],
            "outputs": [
                {"name": "temperature", "unit": "K", "description": "Static air temperature"},
                {"name": "pressure", "unit": "Pa", "description": "Static air pressure"},
                {"name": "density", "unit": "kg/m^3", "description": "Air density"},
                {"name": "speed_of_sound", "unit": "m/s", "description": "Local speed of sound"},
                {"name": "dynamic_viscosity", "unit": "Pa*s", "description": "Dynamic viscosity (Sutherland)"},
            ],
        },
        _adapter_atmosphere_isa,
        overwrite=True,
    )

    register_adapter(
        {
            "id": "root.brent",
            "version": "1.0.0",
            "label": "Brent Root Finder (Colebrook-White)",
            "description": "High-precision bracketed Darcy friction factor solver for implicit Colebrook-White pipe flow.",
            "deterministic": True,
            "timeoutMs": 5_000,
            "inputs": [
                {
                    "name": "reynolds",
                    "unit": "1",
                    "min": 1e-3,
                    "max": 1e12,
                    "description": "Reynolds number Re = rho*V*D/mu",
                },
                {
                    "name": "relative_roughness",
                    "unit": "1",
                    "min": 0,
                    "max": 0.5,
                    "description": "Pipe relative roughness epsilon/D",
                },
                {
                    "name": "bracket_low",
                    "unit": "1",
                    "min": 1e-8,
                    "max": 0.99,
                    "optional": True,
                    "default": 1e-5,
                    "description": "Lower friction-factor search bracket",
                },
                {
                    "name": "bracket_high",
                    "unit": "1",
                    "min": 1e-6,
                    "max": 2.0,
                    "optional": True,
                    "default": 1.0,
                    "description": "Upper friction-factor search bracket",
                },
                {
                    "name": "xtol",
                    "unit": "1",
                    "min": 1e-15,
                    "max": 1e-2,
                    "optional": True,
                    "default": 1e-12,
                    "description": "Absolute convergence tolerance",
                },
            ],
            "outputs": [
                {"name": "friction_factor", "unit": "1", "description": "Darcy-Weisbach friction factor f"},
                {"name": "residual", "unit": "1", "description": "Colebrook-White residual g(f)"},
                {"name": "iterations", "unit": "1", "description": "Solver iterations performed"},
                {"name": "converged", "unit": "1", "description": "1 if converged, 0 otherwise"},
            ],
        },
        _adapter_root_brent,
        overwrite=True,
    )

    register_adapter(
        {
            "id": "ode.rk45",
            "version": "1.0.0",
            "label": "RK45 Nonlinear ODE Integrator",
            "description": "Adaptive Dormand-Prince RK45 integrator for registered canonical engineering models (thermal_rc, damped_oscillator, rocket_ascent, battery_rc).",
            "deterministic": True,
            "timeoutMs": 15_000,
            "inputs": [
                {
                    "name": "t_start",
                    "unit": "s",
                    "min": 0,
                    "max": 1e9,
                    "description": "Integration start time",
                },
                {
                    "name": "t_end",
                    "unit": "s",
                    "min": 0,
                    "max": 1e9,
                    "description": "Integration end time",
                },
                {
                    "name": "y0",
                    "unit": "1",
                    "kind": "vector",
                    "description": "Initial state vector (SI values)",
                },
                {
                    "name": "params",
                    "unit": "1",
                    "kind": "vector",
                    "optional": True,
                    "description": "Model parameter vector (SI values)",
                },
                {
                    "name": "num_points",
                    "unit": "1",
                    "min": 2,
                    "max": 1001,
                    "optional": True,
                    "default": 101,
                    "description": "Number of uniformly sampled output points",
                },
            ],
            "outputs": [
                {"name": "t", "unit": "s", "kind": "vector", "description": "Sampled time vector"},
                {"name": "y0_series", "unit": "1", "kind": "vector", "description": "Primary state trajectory y[0](t)"},
                {"name": "y1_series", "unit": "1", "kind": "vector", "description": "Secondary state trajectory y[1](t)"},
                {"name": "y2_series", "unit": "1", "kind": "vector", "optional": True, "description": "Third state trajectory y[2](t) when present"},
                {"name": "y_final", "unit": "1", "kind": "vector", "description": "Final state vector y(t_end)"},
                {"name": "peak", "unit": "1", "description": "Maximum of primary state y[0](t)"},
                {"name": "min", "unit": "1", "description": "Minimum of primary state y[0](t)"},
                {"name": "end", "unit": "1", "description": "Final value of primary state y[0](t_end)"},
                {"name": "steps", "unit": "1", "description": "Accepted RK45 adaptive steps"},
            ],
        },
        _adapter_ode_rk45,
        overwrite=True,
    )

    register_adapter(
        {
            "id": "materials.beam",
            "version": "1.0.0",
            "label": "Engineering Materials & Beam Evaluator",
            "description": "Handbook SI material properties (Al-6061-T6, Al-7075-T6, Ti-6Al-4V, CFRP-UD, 4130-Steel, Cu-C110) plus optional rectangular cantilever beam mechanics.",
            "deterministic": True,
            "timeoutMs": 5_000,
            "inputs": [
                {"name": "width", "unit": "m", "min": 1e-6, "max": 100, "optional": True, "description": "Beam section width b"},
                {"name": "height", "unit": "m", "min": 1e-6, "max": 100, "optional": True, "description": "Beam section height h"},
                {"name": "length", "unit": "m", "min": 1e-6, "max": 1000, "optional": True, "description": "Cantilever beam span L"},
                {"name": "tip_load", "unit": "N", "min": 0, "max": 1e12, "optional": True, "description": "Transverse cantilever tip force F"},
            ],
            "outputs": [
                {"name": "youngs_modulus", "unit": "Pa", "description": "Young's modulus E"},
                {"name": "yield_strength", "unit": "Pa", "description": "Yield / allowable strength"},
                {"name": "density", "unit": "kg/m^3", "description": "Mass density rho"},
                {"name": "thermal_conductivity", "unit": "W/(m*K)", "description": "Thermal conductivity k"},
                {"name": "specific_heat", "unit": "J/(kg*K)", "description": "Specific heat capacity c_p"},
                {"name": "cte", "unit": "1/K", "description": "Linear coefficient of thermal expansion"},
                {"name": "electrical_resistivity", "unit": "ohm*m", "description": "Electrical resistivity"},
                {"name": "area", "unit": "m^2", "optional": True, "description": "Cross-sectional area A"},
                {"name": "second_moment", "unit": "m^4", "optional": True, "description": "Area moment of inertia I"},
                {"name": "section_modulus", "unit": "m^3", "optional": True, "description": "Elastic section modulus S"},
                {"name": "beam_mass", "unit": "kg", "optional": True, "description": "Total beam mass"},
                {"name": "tip_deflection", "unit": "m", "optional": True, "description": "Cantilever tip deflection"},
                {"name": "max_bending_stress", "unit": "Pa", "optional": True, "description": "Maximum root bending stress"},
                {"name": "safety_factor", "unit": "1", "optional": True, "description": "Yield safety factor"},
            ],
        },
        _adapter_materials_beam,
        overwrite=True,
    )

    register_adapter(
        {
            "id": "thermo.fluid",
            "version": "1.0.0",
            "label": "Thermophysical Fluid Properties",
            "description": "Fluid density, cp, viscosity, thermal conductivity, Prandtl number, and speed of sound for Air, Water, R134a, Nitrogen, and Glycol50 (CoolProp if installed, else NIST/Sutherland/ASHRAE handbook correlations).",
            "deterministic": True,
            "timeoutMs": 5_000,
            "inputs": [
                {
                    "name": "temperature",
                    "unit": "K",
                    "min": 50,
                    "max": 3000,
                    "description": "Fluid static temperature",
                },
                {
                    "name": "pressure",
                    "unit": "Pa",
                    "min": 100,
                    "max": 1e9,
                    "description": "Fluid static pressure",
                },
            ],
            "outputs": [
                {"name": "density", "unit": "kg/m^3", "description": "Mass density"},
                {"name": "cp", "unit": "J/(kg*K)", "description": "Isobaric specific heat capacity"},
                {"name": "viscosity", "unit": "Pa*s", "description": "Dynamic viscosity"},
                {"name": "conductivity", "unit": "W/(m*K)", "description": "Thermal conductivity"},
                {"name": "prandtl", "unit": "1", "description": "Prandtl number"},
                {"name": "speed_of_sound", "unit": "m/s", "description": "Acoustic speed of sound"},
            ],
        },
        _adapter_thermo_fluid,
        overwrite=True,
    )

    register_adapter(
        {
            "id": "cad.solid",
            "version": "1.0.0",
            "label": "Parametric 3D Solid Mass Properties",
            "description": "3D solid volume, mass, surface area, principal inertia tensor (Ixx, Iyy, Izz), and bounding-box volume for box, cylinder, tube, i_beam, and enclosure (CadQuery if installed, else exact analytical formulas).",
            "deterministic": True,
            "timeoutMs": 10_000,
            "inputs": [
                {"name": "length", "unit": "m", "min": 1e-6, "max": 1e4, "description": "Overall X-axis length"},
                {"name": "width", "unit": "m", "min": 1e-6, "max": 1e4, "description": "Overall Y-axis width or outer diameter"},
                {"name": "height", "unit": "m", "min": 1e-6, "max": 1e4, "description": "Overall Z-axis height"},
                {"name": "wall", "unit": "m", "min": 0, "max": 1e3, "optional": True, "default": 0, "description": "Wall / flange thickness for hollow shapes"},
                {"name": "density", "unit": "kg/m^3", "min": 1, "max": 1e5, "description": "Solid material density"},
            ],
            "outputs": [
                {"name": "volume", "unit": "m^3", "description": "Solid volume"},
                {"name": "mass", "unit": "kg", "description": "Total solid mass"},
                {"name": "surface_area", "unit": "m^2", "description": "Total wetted surface area"},
                {"name": "Ixx", "unit": "kg*m^2", "description": "Principal mass moment of inertia about X (length) axis"},
                {"name": "Iyy", "unit": "kg*m^2", "description": "Principal mass moment of inertia about Y (width) axis"},
                {"name": "Izz", "unit": "kg*m^2", "description": "Principal mass moment of inertia about Z (height) axis"},
                {"name": "bbox_volume", "unit": "m^3", "description": "Axis-aligned bounding box volume"},
            ],
        },
        _adapter_cad_solid,
        overwrite=True,
    )

    register_adapter(
        {
            "id": "circuit.ac",
            "version": "1.0.0",
            "label": "Power Electronics & AC RLC Network Analyzer",
            "description": "Continuous-conduction-mode (CCM) buck converter and AC series RLC phasor analyzer (optional ngspice when installed and requested, else exact analytical equations).",
            "deterministic": True,
            "timeoutMs": 10_000,
            "inputs": [
                {"name": "v_in", "unit": "V", "min": 1e-6, "max": 1e6, "description": "Input DC or AC source voltage"},
                {"name": "v_out", "unit": "V", "min": 0, "max": 1e6, "optional": True, "default": 0, "description": "Regulated output voltage (buck topology)"},
                {"name": "i_load", "unit": "A", "min": 0, "max": 1e6, "optional": True, "default": 0, "description": "DC load current (buck topology)"},
                {"name": "f_sw", "unit": "Hz", "min": 1e-3, "max": 1e11, "description": "Switching or AC excitation frequency"},
                {"name": "l_ind", "unit": "H", "min": 1e-12, "max": 1e3, "description": "Inductance L"},
                {"name": "c_out", "unit": "F", "min": 1e-15, "max": 1e3, "description": "Capacitance C"},
                {"name": "r_ds", "unit": "ohm", "min": 0, "max": 1e9, "optional": True, "default": 0.01, "description": "Switch/series on-resistance"},
                {"name": "r_esr", "unit": "ohm", "min": 0, "max": 1e9, "optional": True, "default": 0.01, "description": "Capacitor equivalent series resistance"},
            ],
            "outputs": [
                {"name": "duty_cycle", "unit": "1", "description": "Converter duty cycle D (or 0.5 for symmetric AC)"},
                {"name": "i_ripple", "unit": "A", "description": "Peak-to-peak inductor ripple current (or AC RMS current)"},
                {"name": "v_ripple", "unit": "V", "description": "Peak-to-peak output voltage ripple (or capacitor AC voltage)"},
                {"name": "p_cond", "unit": "W", "description": "Conduction power loss"},
                {"name": "p_total_loss", "unit": "W", "description": "Total power dissipation"},
                {"name": "efficiency", "unit": "1", "description": "Converter efficiency (or AC power factor)"},
                {"name": "z_mag", "unit": "ohm", "description": "Network impedance magnitude |Z| at f_sw"},
                {"name": "z_phase_deg", "unit": "deg", "description": "Network impedance phase angle at f_sw"},
            ],
        },
        _adapter_circuit_ac,
        overwrite=True,
    )

    register_adapter(
        {
            "id": "catalog.normalize",
            "version": "1.0.0",
            "label": "Distributor BOM & Part-Table Normalizer",
            "description": "Deterministic CSV or numeric vector unit/currency normalizer producing validated scalar summary statistics.",
            "deterministic": True,
            "timeoutMs": 5_000,
            "inputs": [
                {"name": "values", "unit": "1", "kind": "vector", "optional": True, "description": "Optional numeric vendor column vector"},
                {"name": "scale", "unit": "1", "min": 1e-12, "max": 1e12, "optional": True, "default": 1.0, "description": "Scale multiplier"},
                {"name": "offset", "unit": "1", "optional": True, "default": 0.0, "description": "Optional additive offset"},
            ],
            "outputs": [
                {"name": "row_count", "unit": "1", "description": "Count of normalized valid rows"},
                {"name": "min_cost", "unit": "1", "description": "Minimum normalized value"},
                {"name": "max_cost", "unit": "1", "description": "Maximum normalized value"},
                {"name": "median_cost", "unit": "1", "description": "Median normalized value"},
                {"name": "mean_cost", "unit": "1", "description": "Arithmetic mean of normalized values"},
                {"name": "total_cost", "unit": "1", "description": "Sum of normalized values"},
                {"name": "normalized_values", "unit": "1", "kind": "vector", "optional": True, "description": "Normalized numeric vector"},
            ],
        },
        _adapter_catalog_normalize,
        overwrite=True,
    )


_register_builtin_adapters()


def _write_bounded_json(obj: dict[str, Any]) -> int:
    encoded = _canonical_json(obj)
    if len(encoded.encode("utf-8")) > MAX_RESPONSE_BYTES:
        fallback = {
            "protocolVersion": PROTOCOL_VERSION,
            "adapterId": str(obj.get("adapterId", "")),
            "adapterVersion": str(obj.get("adapterVersion", "")),
            "adapterDigest": str(obj.get("adapterDigest", "")),
            "status": "error",
            "diagnostics": [
                f"Response exceeds maximum size of {MAX_RESPONSE_BYTES} bytes"
            ],
            "elapsedMs": float(obj.get("elapsedMs", 0.0)),
            "physicalValidity": "not-assessed",
        }
        sys.stdout.write(_canonical_json(fallback) + "\n")
        sys.stdout.flush()
        return 1
    sys.stdout.write(encoded + "\n")
    sys.stdout.flush()
    return 0


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if args == ["--capabilities"]:
        return _write_bounded_json(list_capabilities())
    if args in ([], ["--execute"]):
        raw = sys.stdin.buffer.read(MAX_REQUEST_BYTES + 1)
        try:
            payload = _parse_json_strict(raw)
        except ExternalComputeError as exc:
            _write_bounded_json(
                {
                    "protocolVersion": PROTOCOL_VERSION,
                    "adapterId": "",
                    "adapterVersion": "",
                    "adapterDigest": "",
                    "status": exc.status,
                    "diagnostics": [str(exc)],
                    "elapsedMs": 0.0,
                    "physicalValidity": "not-assessed",
                }
            )
            return 0
        response = execute_request(payload)
        return _write_bounded_json(response)
    _write_bounded_json(
        {
            "protocolVersion": PROTOCOL_VERSION,
            "adapterId": "",
            "adapterVersion": "",
            "adapterDigest": "",
            "status": "rejected",
            "diagnostics": [
                "Usage: external_compute.py [--capabilities | --execute]"
            ],
            "elapsedMs": 0.0,
            "physicalValidity": "not-assessed",
        }
    )
    return 2


if __name__ == "__main__":
    sys.exit(main())
