/** Identity and units of a Python model block. Depends on nothing that reads a page,
 * so the worksheet engine can use it. */
import type { Dimension } from "../notebook/math.ts";
import { scientificQuantity } from "../notebook/scientific.ts";
import type { ExternalComputeNodeSpec } from "./externalComputeNode.ts";

export const PYTHON_MODEL_ADAPTER = "python.model";

export type ModelUnit = Readonly<{
  scale: number;
  offset: number;
  text: string;
}>;
const PLAIN: ModelUnit = { scale: 1, offset: 0, text: "" };

/** A unit the worksheet does not know, such as EUR, stays a plain number. */
export function modelUnit(unit: string): ModelUnit {
  if (!unit || unit === "1") return PLAIN;
  if (unit === "°C" || unit === "degC")
    return { scale: 1, offset: 273.15, text: "degC" };
  try {
    return {
      scale: scientificQuantity(1, unit).value,
      offset: 0,
      text: unit,
    };
  } catch {
    return PLAIN;
  }
}
export const toModel = (si: number, unit: string) => {
  const u = modelUnit(unit);
  // Drop conversion noise, so 84 mm reaches the function as 84.
  return Number(((si - u.offset) / u.scale).toPrecision(14));
};
export const fromModel = (value: number, unit: string) => {
  const u = modelUnit(unit);
  return value * u.scale + u.offset;
};
export const written = (value: number, unit: string) => {
  const { text } = modelUnit(unit);
  return `${value}${text ? ` ${text}` : ""}`;
};

export type PythonDataBinding = Readonly<{
  region: string;
  panel: string;
  port: string;
}>;

export type PythonModelNode = Readonly<{
  model: string;
  file: string;
  function: string;
  units: Readonly<Record<string, string>>;
  prefix?: string;
  dataInputs?: readonly string[];
  dataOutputs?: readonly string[];
  dataBindings?: Readonly<Record<string, PythonDataBinding>>;
}>;

/** Identity and units stored in the block, or undefined for other nodes. */
export function pythonModelNode(
  spec: Pick<ExternalComputeNodeSpec, "adapterId" | "options">,
): PythonModelNode | undefined {
  if (spec.adapterId !== PYTHON_MODEL_ADAPTER) return undefined;
  const o = spec.options ?? {};
  const units = o.units;
  const stringList = (v: unknown) =>
    Array.isArray(v) && v.every((x) => typeof x === "string")
      ? (v as readonly string[])
      : undefined;
  const rawDataBindings = o.dataBindings;
  let dataBindings: Record<string, PythonDataBinding> | undefined;
  if (
    rawDataBindings &&
    typeof rawDataBindings === "object" &&
    !Array.isArray(rawDataBindings)
  ) {
    const entries: [string, PythonDataBinding][] = [];
    for (const [k, v] of Object.entries(
      rawDataBindings as Record<string, unknown>,
    )) {
      if (
        v &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        typeof (v as Record<string, unknown>).region === "string" &&
        typeof (v as Record<string, unknown>).panel === "string" &&
        typeof (v as Record<string, unknown>).port === "string"
      ) {
        entries.push([
          k,
          {
            region: (v as Record<string, string>).region,
            panel: (v as Record<string, string>).panel,
            port: (v as Record<string, string>).port,
          },
        ]);
      }
    }
    if (entries.length) dataBindings = Object.fromEntries(entries);
  }
  const dataInputs = stringList(o.dataInputs);
  const dataOutputs = stringList(o.dataOutputs);
  return {
    model: typeof o.model === "string" ? o.model : "",
    file: typeof o.file === "string" ? o.file : "",
    function: typeof o.function === "string" ? o.function : "",
    units:
      units && typeof units === "object"
        ? (units as Record<string, string>)
        : {},
    ...(typeof o.prefix === "string" && o.prefix ? { prefix: o.prefix } : {}),
    ...(dataInputs?.length ? { dataInputs } : {}),
    ...(dataOutputs?.length ? { dataOutputs } : {}),
    ...(dataBindings ? { dataBindings } : {}),
  };
}

/** Dimension of a declared unit, or undefined when the worksheet does not know it. */
export function unitDimension(
  unit: string,
): { dimension: Dimension; absolute: boolean } | undefined {
  const u = modelUnit(unit);
  if (u.offset) return { dimension: [0, 0, 0, 1], absolute: true };
  if (!u.text)
    return unit && unit !== "1"
      ? undefined
      : { dimension: [0, 0, 0, 0], absolute: false };
  return {
    dimension: scientificQuantity(1, u.text).dimension,
    absolute: false,
  };
}
