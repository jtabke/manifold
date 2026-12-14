import { candidateColumns, candidateHeaders } from "./candidateDesigns.ts";
import { baseUnit } from "./designSpaceInputs.ts";
import { candidateCases, type TradeScope } from "./candidateCases.ts";
export { tradeStudies, type TradeScope } from "./candidateCases.ts";
import { designFrontier } from "./designPareto.ts";
import type { Page } from "./document.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { project, type Projection } from "./worksheetProjection.ts";

export type TradeGoals = {
  x: string;
  y: string;
  xMode: "min" | "max";
  yMode: "min" | "max";
};

export type TradeCheck = {
  id: string;
  label: string;
  pass?: boolean;
  margin?: string;
  error?: string;
  provisional?: boolean;
  binding?: boolean;
  caseIndex?: number;
  marginValue?: number;
  unit?: string;
};

export type TradeCase = {
  name: string;
  caseIndex: number;
  pass?: boolean;
  x?: number;
  y?: number;
  xError?: string;
  yError?: string;
  checks: TradeCheck[];
};

export type TradePoint = {
  id: string;
  label: string;
  active: boolean;
  trial?: boolean;
  x?: number;
  y?: number;
  xError?: string;
  yError?: string;
  status: "frontier" | "dominated" | "failed" | "unresolved";
  dominatedBy?: string;
  cases?: TradeCase[];
  xCase?: number;
  yCase?: number;
  checks: TradeCheck[];
};

// Use one set of units across designs even when overrides use other literals.
function metric(p: Projection, region?: Page["regions"][number]) {
  if (!region) return;
  const { id, label, displayUnit } = region;
  const kind = p.kinds[id];
  if (kind !== "quantity" && kind !== "equation") return;
  const quantity = responseQuantity(p, id);
  if (!quantity) return;
  const statement = p.statements.get(id);
  const unit =
    preferredWorksheetUnit(quantity, displayUnit) ??
    worksheetInputUnit(kind === "quantity" ? statement : undefined, quantity);
  return {
    info: {
      id,
      label: label || statement?.name || p.texts[id],
      unit: unit.label,
      kind,
    },
    quantity,
    fromBase: unit.fromBase,
  };
}

export function candidateMetrics(page: Page) {
  const p = project(page);
  return page.regions.flatMap((region) => {
    const axis = metric(p, region);
    return axis ? [axis.info] : [];
  });
}

export function candidateTradeSpace(
  page: Page,
  ids: readonly string[],
  goals: TradeGoals,
  trial?: Page,
  scope?: TradeScope,
) {
  if (
    !goals ||
    ![goals.xMode, goals.yMode].every(
      (mode) => mode === "min" || mode === "max",
    )
  )
    throw Error("Choose min or max for each trade axis.");
  const p = project(page);
  const x = metric(
    p,
    page.regions.find((r) => r.id === goals.x),
  );
  const y = metric(
    p,
    page.regions.find((r) => r.id === goals.y),
  );
  if (!x || !y || goals.x === goals.y)
    throw Error("Choose two distinct resolved worksheet inputs or equations.");
  const { columns, values } =
    scope === undefined
      ? candidateColumns(page, ids, trial)
      : { columns: candidateHeaders(page, ids, trial), values: [] };
  const study =
    scope !== undefined
      ? candidateCases(
          page,
          columns,
          goals,
          scope,
          [x.fromBase, y.fromBase],
          trial,
        )
      : undefined;
  const requirements = page.regions.filter(
    (r) => p.kinds[r.id] === "constraint",
  );
  const scores: { scores: number[] }[] = [];
  const ranked: number[] = [];
  const points = columns.map((column, i): TradePoint => {
    if (study) {
      const { pair, ...evaluation } = study.evaluations[i];
      if (pair) {
        scores[i] = { scores: pair };
        ranked.push(i);
      }
      return { ...column, ...evaluation };
    }
    const readings = values[i];
    const checks = requirements.map(({ id, provisional }): TradeCheck => {
      const { label, cell, binding, marginValue, quantity } = readings.get(id)!;
      const { pass, margin, error } = cell;
      return {
        id,
        label,
        pass,
        margin,
        error,
        provisional,
        binding,
        ...(quantity && Number.isFinite(marginValue)
          ? { marginValue, unit: baseUnit(quantity) }
          : {}),
      };
    });
    const point: TradePoint = { ...column, checks, status: "unresolved" };
    const pair: number[] = [];
    for (const [key, axis] of [
      ["x", x],
      ["y", y],
    ] as const) {
      const reading = readings.get(axis.info.id);
      const q = reading?.quantity;
      if (!q) {
        point[`${key}Error`] =
          reading?.cell.error ?? "Unresolved worksheet value.";
      } else if (!sameResponseUnits(axis.quantity, q)) {
        point[`${key}Error`] = "Incompatible units for this axis.";
      } else {
        const value = axis.fromBase(q.value);
        if (Number.isFinite(value)) {
          point[key] = value;
          pair.push(q.value);
        } else point[`${key}Error`] = "Out of range in this display unit.";
      }
    }
    if (checks.some((c) => c.pass === false)) point.status = "failed";
    else if (pair.length === 2 && checks.every((c) => c.pass)) {
      scores[i] = { scores: pair };
      ranked.push(i);
    }
    return point;
  });

  // Rank exact quantities. Break primary ties with the secondary objective so
  // the last frontier point in this order always dominates the next non-member.
  const xSign = goals.xMode === "max" ? -1 : 1;
  const ySign = goals.yMode === "max" ? -1 : 1;
  ranked.sort(
    (a, b) =>
      xSign * (scores[a].scores[0] - scores[b].scores[0]) ||
      ySign * (scores[a].scores[1] - scores[b].scores[1]),
  );
  const frontier = new Set(
    designFrontier(ranked, scores, [
      { id: goals.x, mode: goals.xMode },
      { id: goals.y, mode: goals.yMode },
    ]),
  );
  let best: string | undefined;
  for (const i of ranked) {
    const point = points[i];
    if (frontier.has(i)) {
      point.status = "frontier";
      best = point.id;
    } else {
      point.status = "dominated";
      point.dominatedBy = best;
    }
  }
  return {
    goals,
    points,
    frontier: [...frontier].map((i) => points[i].id),
    ...(study ? { scope, cases: study.cases } : {}),
  };
}
