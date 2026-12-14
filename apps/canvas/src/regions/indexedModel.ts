/** Transient worksheet plan passed to the CSV worker. It contains only the
 * active definitions needed for a single response, never the whole page. */
import {
  compileRowCalculation,
  prepareCalculation,
  same,
  unitLabel,
  type MathSource,
  type Quantity,
} from "../notebook/math.ts";
import { measurementUnit } from "./dataSources.ts";
import { shown, toBase, type Value } from "./liveValues.ts";

export type IndexedModel = {
  dependencies: string[];
  definitions: MathSource[];
  inputName: string;
  outputName: string;
  axis: Quantity;
  result: Quantity;
  header: string;
};

function compatible(a: Quantity, b: Quantity) {
  return same(a.dimension, b.dimension) && !!a.absolute === !!b.absolute;
}

function inputUnit(model: IndexedModel, unit: string) {
  const one = measurementUnit(unit);
  if (!compatible(one, model.axis))
    throw Error(
      "The column units must match the worksheet input. Supply a unit for unlabeled measurements.",
    );
  return one;
}

export function modelColumns(model: IndexedModel, unit: string) {
  inputUnit(model, unit);
  return { header: model.header, unit: unitLabel(model.result) };
}

/** Compile once per scan. Invalid samples leave a gap without affecting
 * later observations. Preserve the output dimensions of the worksheet. */
export function prepareIndexedModel(model: IndexedModel, unit: string) {
  const one = inputUnit(model, unit);
  const solve = compileRowCalculation(
    model.definitions.map(({ id, text, mathVersion }) =>
      prepareCalculation(id, text, mathVersion),
    ),
  );
  return (raw: Value, coefficients?: Readonly<Record<string, Quantity>>) => {
    if (typeof raw !== "number") return null;
    const value = toBase(one, raw);
    if (!Number.isFinite(value)) return null;
    const answer = solve({
      ...coefficients,
      [model.inputName]: { ...model.axis, value },
    });
    const q = answer.values.get(model.outputName);
    return q && compatible(q, model.result) ? shown(q) : null;
  };
}
