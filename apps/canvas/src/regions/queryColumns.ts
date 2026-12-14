/** Prepare an ordered set of columns without reading any records. */
import { parse, references } from "../notebook/math.ts";
import {
  comparisons,
  summaries,
  liveQuerySchema,
  type LiveQuery,
} from "./querySchema.ts";

const schema = liveQuerySchema.properties;
export const text = (s: unknown) => typeof s === "string" && !!s.trim();
export function fields(value: unknown, properties: object) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !Object.hasOwn(properties, k))
  )
    throw Error("Use only supported live table fields.");
}
export function checkColumn(index: number, count: number) {
  if (!Number.isInteger(index) || index < 0 || index >= count)
    throw Error("Choose an available live table column.");
}

export function splitHeaders(headers: string[]) {
  const names: string[] = [],
    units: string[] = [];
  for (const header of headers) {
    const match = /^([^\[\]]+)\[([^\[\]]+)\]\s*$/.exec(header);
    names.push(match?.[1].trim() || header);
    units.push(match?.[2].trim() || "");
  }
  return { headers: names, units };
}

export function appendDerivedColumns<T extends { columns: number[] } = never>(
  headers: string[],
  units: string[],
  derive: LiveQuery["derive"],
  transform?: (formula: string, width: number) => T | undefined,
) {
  if (derive !== undefined && !Array.isArray(derive))
    throw Error("Use a list of derived columns.");
  const expressions = (derive ?? []).map((d) => {
    fields(d, schema.derive.items.properties);
    if (!text(d.name) || !text(d.formula))
      throw Error("Enter a column name and formula.");
    const step =
      transform?.(d.formula, headers.length) ??
      arithmetic(d.formula, headers.length);
    headers.push(d.name);
    units.push("");
    return step;
  });
  return expressions;
}

function arithmetic(formula: string, width: number) {
  const expression = parse("result = " + formula, undefined, 3).expression;
  const columns = references(expression).map((name) => {
    if (!/^c(0|[1-9]\d*)$/.test(name))
      throw Error("Use column references c0, c1 and so on in formulas.");
    const index = Number(name.slice(1));
    checkColumn(index, width);
    return index;
  });
  return { expression, columns };
}

export function checkFilter(
  filter: NonNullable<LiveQuery["filter"]>,
  count: number,
) {
  fields(filter, schema.filter.properties);
  checkColumn(filter.column, count);
  if (
    !comparisons.includes(filter.op) ||
    !(typeof filter.value === "string" || Number.isFinite(filter.value))
  )
    throw Error("Choose a comparison and a finite number or text.");
}

export function checkGroup(
  group: NonNullable<LiveQuery["group"]>,
  count: number,
) {
  fields(group, schema.group.properties);
  checkColumn(group.column, count);
  if (
    !Array.isArray(group.by) ||
    new Set(group.by).size !== group.by.length ||
    !summaries.includes(group.op)
  )
    throw Error("Choose distinct grouping columns and a summary.");
  for (const c of group.by) checkColumn(c, count);
}
