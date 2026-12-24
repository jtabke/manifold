"""Read the models a Python file defines, without running it.

A model is a function whose parameters all have numeric defaults and which returns a
dict of results:

    def evaluate(
        load: "A" = 65,                  # unit
        width: "mm [40, 140]" = 84,      # unit and the range you may choose from
    ) -> {"temperature": "°C <= 95", "gap": "mm >= 10"}:

The return annotation is optional. Without it, results are the keys of the returned
dict and are plain numbers. Usage: model_inspect.py FILE [FUNCTION]
"""

from __future__ import annotations

import ast
import json
import re
import sys
from pathlib import Path
from typing import Any

HELPERS = {"track", "progress", "valid"}
DATA_KINDS = {"data", "array", "table", "series", "dict", "list", "json"}
_NUMBER = r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?"
_RANGE = re.compile(rf"^(.*?)\s*\[\s*({_NUMBER})\s*,\s*({_NUMBER})\s*\]$")
_LIMIT = re.compile(rf"\s*(<=|>=|≤|≥)\s*({_NUMBER})")


def _number(node: ast.expr | None) -> float | int | None:
    try:
        value = ast.literal_eval(node) if node is not None else None
    except (ValueError, TypeError, SyntaxError, MemoryError, RecursionError):
        return None
    return value if type(value) in (int, float) else None


def _is_data_default(node: ast.expr | None) -> bool:
    if node is None:
        return False
    try:
        value = ast.literal_eval(node)
    except (ValueError, TypeError, SyntaxError, MemoryError, RecursionError):
        return False
    return value is None or isinstance(value, (dict, list, tuple))


def _text(node: ast.expr | None) -> str:
    """A unit written as "K/W" or, with postponed annotations, as K / W."""
    if node is None:
        return ""
    if isinstance(node, ast.Constant):
        return node.value.strip() if isinstance(node.value, str) else ""
    text = ast.unparse(node)
    return "" if text in ("float", "int") else text.replace(" ", "")


def _parameters(function: ast.FunctionDef) -> list[tuple[ast.arg, ast.expr | None]]:
    a = function.args
    positional = [*a.posonlyargs, *a.args]
    defaults = [None] * (len(positional) - len(a.defaults)) + list(a.defaults)
    return [*zip(positional, defaults, strict=True), *zip(a.kwonlyargs, a.kw_defaults, strict=True)]


def _returned_keys(function: ast.FunctionDef) -> list[str]:
    keys: list[str] = []

    def visit(node: ast.AST) -> None:
        for child in ast.iter_child_nodes(node):
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)):
                continue
            if isinstance(child, ast.Return):
                value = child.value
                if isinstance(value, ast.Dict):
                    names = [k.value for k in value.keys if isinstance(k, ast.Constant)]
                elif (
                    isinstance(value, ast.Call)
                    and isinstance(value.func, ast.Name)
                    and value.func.id == "dict"
                ):
                    names = [k.arg for k in value.keywords]
                else:
                    names = []
                keys.extend(n for n in names if isinstance(n, str) and n not in keys)
            visit(child)

    visit(function)
    return keys


def _describe(function: ast.FunctionDef, file: str) -> dict[str, Any] | None:
    inputs: dict[str, Any] = {}
    data_inputs: list[str] = []
    for arg, default in _parameters(function):
        if arg.arg in HELPERS:
            continue
        unit = _text(arg.annotation)
        if unit.lower() in DATA_KINDS and _is_data_default(default):
            data_inputs.append(arg.arg)
            continue
        value = _number(default)
        if value is None:
            return None
        entry: dict[str, Any] = {"value": value}
        ranged = _RANGE.match(unit)
        if ranged:
            unit = ranged[1]
            # A stated range is what the solver may choose from.
            entry.update(role="decision", range=[float(ranged[2]), float(ranged[3])])
        if unit:
            entry["unit"] = unit
        inputs[arg.arg] = entry
    if (not inputs and not data_inputs) or function.args.vararg or function.args.kwarg:
        return None

    outputs: dict[str, Any] = {}
    data_outputs: list[str] = []
    gates: list[dict[str, Any]] = []
    if isinstance(function.returns, ast.Dict):
        for key, value in zip(function.returns.keys, function.returns.values, strict=True):
            if not (isinstance(key, ast.Constant) and isinstance(key.value, str)):
                continue
            text = _text(value)
            if text.lower() in DATA_KINDS:
                data_outputs.append(key.value)
                continue
            limits = _LIMIT.findall(text)
            unit = _LIMIT.sub("", text).strip()
            outputs[key.value] = {"unit": unit} if unit else {}
            if limits:
                gate: dict[str, Any] = {"output": key.value, **({"unit": unit} if unit else {})}
                for relation, limit in limits:
                    gate["max" if relation in ("<=", "≤") else "min"] = float(limit)
                gates.append(gate)
    else:
        outputs = {name: {} for name in _returned_keys(function)}
    if not outputs and not data_outputs:
        return None
    return {
        "manifoldModel": 1,
        "name": (ast.get_docstring(function) or "").split("\n")[0].strip().rstrip(".")[:120]
        or function.name.replace("_", " "),
        "python": {"file": file, "function": function.name},
        "inputs": inputs,
        "outputs": outputs,
        "gates": gates,
        **({"dataInputs": data_inputs} if data_inputs else {}),
        **({"dataOutputs": data_outputs} if data_outputs else {}),
    }


def read_models(path: Path) -> dict[str, dict[str, Any]]:
    """Function name -> declaration, for every model in the file."""
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=path.name)
    found: dict[str, dict[str, Any]] = {}
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and not node.name.startswith("_"):
            model = _describe(node, path.name)
            if model:
                found[node.name] = model
    # Pair `<fn>_fast` with `<fn>` as a fast multi-fidelity surrogate instead of a duplicate model.
    paired: list[str] = []
    for name in list(found):
        if name.endswith("_fast"):
            base = name[: -len("_fast")]
            if base in found:
                found[base]["python"]["fastFunction"] = name
                paired.append(name)
    for name in paired:
        found.pop(name, None)
    module = (ast.get_docstring(tree) or "").split("\n")[0].strip().rstrip(".")
    # A file with one model is usually named by its own first line.
    if module and len(found) == 1:
        only = next(iter(found.values()))
        if only["name"] == only["python"]["function"].replace("_", " "):
            only["name"] = module[:120]
    return found


def main(argv: list[str]) -> int:
    path = Path(argv[0])
    try:
        models = read_models(path)
    except (OSError, SyntaxError, ValueError, RecursionError) as exc:
        print(json.dumps({"error": f"{path.name} could not be read: {exc}"}))
        return 1
    wanted = argv[1] if len(argv) > 1 else None
    if wanted:
        models = {k: v for k, v in models.items() if k == wanted}
    print(json.dumps({"models": models}))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
