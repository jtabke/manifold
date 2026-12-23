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

import contextlib
import hashlib
import importlib.util
import inspect
import json
import os
import re
import shutil
import sys
import time
from pathlib import Path
from types import ModuleType
from typing import Any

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
MAX_RESPONSE_BYTES = 1_048_576  # 1 MiB (large files/fields live out-of-band in ArtifactStore)
MAX_ADAPTER_TIMEOUT_MS = 3_600_000  # 1 hour for async FEA/CFD/CAD jobs
_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
_SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")

_ADAPTERS_PATH = Path(__file__).resolve().with_name("external_compute_adapters.py")
_SOURCE_SHA256: str | None = None


def _load_adapters_module() -> ModuleType:
    """Load sibling `external_compute_adapters.py` safely, including under `python3 -I`."""
    existing = sys.modules.get("external_compute_adapters")
    if existing is not None:
        return existing
    spec = importlib.util.spec_from_file_location(
        "external_compute_adapters", _ADAPTERS_PATH
    )
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load built-in adapters from {_ADAPTERS_PATH}")
    module = importlib.util.module_from_spec(spec)
    sys.modules["external_compute_adapters"] = module
    spec.loader.exec_module(module)
    return module


_ADAPTERS_MODULE = _load_adapters_module()

# Re-export shared constants and error type from the adapters module.
MAX_VECTOR_LENGTH: int = _ADAPTERS_MODULE.MAX_VECTOR_LENGTH
MAX_SCALAR_MAGNITUDE: float = _ADAPTERS_MODULE.MAX_SCALAR_MAGNITUDE
ExternalComputeError = _ADAPTERS_MODULE.ExternalComputeError
AdapterHandler = _ADAPTERS_MODULE.AdapterHandler
_finite_number = _ADAPTERS_MODULE._finite_number


def _source_sha256() -> str:
    global _SOURCE_SHA256
    if _SOURCE_SHA256 is None:
        hasher = hashlib.sha256()
        hasher.update(Path(__file__).read_bytes())
        hasher.update(_ADAPTERS_PATH.read_bytes())
        _SOURCE_SHA256 = hasher.hexdigest()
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
        raise ExternalComputeError(
            f"Malformed JSON payload: {exc}", status="rejected"
        ) from exc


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
        _finite_number(
            item, f"{name}[{i}]", min_val=min_val, max_val=max_val, status=status
        )
        for i, item in enumerate(value)
    ]


def _validate_file_ref(
    value: Any, name: str, *, status: str = "rejected"
) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ExternalComputeError(
            f"File port '{name}' must be a content-addressed file artifact object",
            status=status,
        )
    if value.get("kind") != "file":
        raise ExternalComputeError(
            f"File port '{name}' requires kind='file'", status=status
        )
    aid = value.get("artifactId")
    sha = value.get("sha256", aid)
    if not isinstance(aid, str) or not _SHA256_PATTERN.match(aid):
        raise ExternalComputeError(
            f"File port '{name}' has invalid SHA-256 artifactId", status=status
        )
    if not isinstance(sha, str) or sha != aid:
        raise ExternalComputeError(
            f"File port '{name}' sha256 must match artifactId", status=status
        )
    filename = value.get("filename")
    media_type = value.get("mediaType", "application/octet-stream")
    size_bytes = value.get("sizeBytes")
    if not isinstance(filename, str) or not 1 <= len(filename) <= 128:
        raise ExternalComputeError(
            f"File port '{name}' requires a valid filename (1..128 chars)",
            status=status,
        )
    if not isinstance(media_type, str) or not 1 <= len(media_type) <= 128:
        raise ExternalComputeError(
            f"File port '{name}' requires a valid mediaType", status=status
        )
    if type(size_bytes) is not int or size_bytes < 1:
        raise ExternalComputeError(
            f"File port '{name}' requires a positive integer sizeBytes", status=status
        )
    return {
        "kind": "file",
        "artifactId": aid,
        "filename": filename,
        "mediaType": media_type,
        "sizeBytes": size_bytes,
        "sha256": sha,
    }


def _validate_field_ref(
    value: Any, name: str, *, status: str = "rejected"
) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ExternalComputeError(
            f"Field port '{name}' must be a structured field artifact object",
            status=status,
        )
    if value.get("kind") != "field":
        raise ExternalComputeError(
            f"Field port '{name}' requires kind='field'", status=status
        )
    aid = value.get("artifactId")
    sha = value.get("sha256", aid)
    if not isinstance(aid, str) or not _SHA256_PATTERN.match(aid):
        raise ExternalComputeError(
            f"Field port '{name}' has invalid SHA-256 artifactId", status=status
        )
    if not isinstance(sha, str) or sha != aid:
        raise ExternalComputeError(
            f"Field port '{name}' sha256 must match artifactId", status=status
        )
    shape = value.get("shape")
    if (
        not isinstance(shape, list)
        or not 1 <= len(shape) <= 4
        or any(type(d) is not int or d < 1 for d in shape)
    ):
        raise ExternalComputeError(
            f"Field port '{name}' requires shape as 1..4 positive integers",
            status=status,
        )
    dtype = value.get("dtype", "float64")
    if dtype not in ("float32", "float64"):
        raise ExternalComputeError(
            f"Field port '{name}' dtype must be 'float32' or 'float64'", status=status
        )
    unit = value.get("unit", "1")
    if not isinstance(unit, str) or not 1 <= len(unit) <= 80:
        raise ExternalComputeError(
            f"Field port '{name}' requires a valid unit string", status=status
        )
    size_bytes = value.get("sizeBytes")
    if type(size_bytes) is not int or size_bytes < 1:
        raise ExternalComputeError(
            f"Field port '{name}' requires a positive integer sizeBytes", status=status
        )
    summary = value.get("summary")
    if not isinstance(summary, dict):
        raise ExternalComputeError(
            f"Field port '{name}' requires a summary object", status=status
        )
    clean_summary = {
        "min": _finite_number(summary.get("min"), f"{name}.summary.min", status=status),
        "max": _finite_number(summary.get("max"), f"{name}.summary.max", status=status),
        "mean": _finite_number(
            summary.get("mean"), f"{name}.summary.mean", status=status
        ),
        "l2Norm": _finite_number(
            summary.get("l2Norm"), f"{name}.summary.l2Norm", status=status
        ),
        "count": summary.get("count"),
    }
    if type(clean_summary["count"]) is not int or clean_summary["count"] < 1:
        raise ExternalComputeError(
            f"Field port '{name}.summary.count' must be a positive integer",
            status=status,
        )
    clean: dict[str, Any] = {
        "kind": "field",
        "artifactId": aid,
        "shape": list(shape),
        "dtype": dtype,
        "unit": unit,
        "sizeBytes": size_bytes,
        "sha256": sha,
        "summary": clean_summary,
    }
    if "preview" in value and value["preview"] is not None:
        clean["preview"] = _finite_vector(
            value["preview"], f"{name}.preview", status=status
        )[:256]
    return clean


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
    if kind not in ("scalar", "vector", "file", "field"):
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
    if type(raw_timeout) is not int or not 100 <= raw_timeout <= MAX_ADAPTER_TIMEOUT_MS:
        raise ValueError(
            f"Adapter timeoutMs must be an integer within [100, {MAX_ADAPTER_TIMEOUT_MS}]"
        )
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
    """Identify the whole source file, so a changed helper also changes the digest.

    Imported libraries and external executables are outside this hash; adapters
    report those through the `backend` field of each result.
    """
    try:
        source = inspect.getsourcefile(handler)
        if source is None:
            raise OSError("no source file")
        impl_hash = hashlib.sha256(Path(source).read_bytes()).hexdigest()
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
        with contextlib.suppress(Exception):
            mod = __import__(mod_name)
            versions[key] = str(getattr(mod, "__version__", "installed"))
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
            "maxAsyncTimeoutMs": MAX_ADAPTER_TIMEOUT_MS,
            "portKinds": ["scalar", "vector", "file", "field"],
        },
        "adapters": adapters,
    }


def _validate_inputs(
    spec: dict[str, Any], raw_inputs: Any
) -> dict[str, Any]:
    if not isinstance(raw_inputs, dict):
        raise ExternalComputeError(
            "Request 'inputs' must be an object", status="rejected"
        )
    ports_by_name = {p["name"]: p for p in spec["inputs"]}
    unknown = sorted(set(raw_inputs.keys()) - set(ports_by_name.keys()))
    if unknown:
        raise ExternalComputeError(
            f"Unknown input port(s): {', '.join(unknown)}", status="rejected"
        )
    validated: dict[str, Any] = {}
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
        elif port["kind"] == "file":
            validated[name] = _validate_file_ref(val, name, status="rejected")
        elif port["kind"] == "field":
            validated[name] = _validate_field_ref(val, name, status="rejected")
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
) -> dict[str, Any]:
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
    validated: dict[str, Any] = {}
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
        elif port["kind"] == "file":
            validated[name] = _validate_file_ref(val, name, status="error")
        elif port["kind"] == "field":
            validated[name] = _validate_field_ref(val, name, status="error")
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
            raise ExternalComputeError(
                "Request payload must be a JSON object", status="rejected"
            )
        allowed_fields = {
            "protocolVersion",
            "adapterId",
            "adapterVersion",
            "inputs",
            "options",
        }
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
        identity: dict[str, str] = {}
        if isinstance(raw_result, tuple) and len(raw_result) == 3:
            raw_outputs, diagnostics, raw_identity = raw_result
            if not isinstance(raw_identity, dict) or not all(
                key in ("backend", "substituted")
                and isinstance(value, str)
                and 0 < len(value) <= 240
                for key, value in raw_identity.items()
            ):
                raise ExternalComputeError(
                    "Adapter identity accepts only short backend and substituted strings",
                    status="error",
                )
            identity = dict(raw_identity)
            raw_result = (raw_outputs, diagnostics)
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
            **identity,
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


_ADAPTERS_MODULE.register_builtin_adapters(register_adapter)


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
