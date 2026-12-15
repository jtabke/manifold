import { validatedStudySpace } from "./studySpace.ts";
import type {
  TradeCase,
  TradeCheck,
  TradeGoals,
  TradePoint,
} from "./candidateTradeSpace.ts";
import {
  createDesignSolver,
  MAX_DESIGN_CHECKS,
  MAX_DESIGN_EVALUATIONS,
  type DesignCaseResult,
  type DesignSpace,
  type DesignCheck,
} from "./designSpace.ts";
import { scenarioPage } from "./designScenarios.ts";
import type { Page } from "./document.ts";
import { deeplyFrozen } from "./immutableJson.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { magnitude } from "./systemAssessment.ts";
import { project, type Projection } from "./worksheetProjection.ts";

export type TradeScope = { plot: string; caseIndex: number | "all" };

export function tradeStudies(page: Page) {
  const p = project(page);
  const label = (id: string) =>
    page.regions.find((r) => r.id === id)?.label ||
    p.statements.get(id)?.name ||
    p.texts[id];
  const describe = (plot: string, label: string, space: DesignSpace) => ({
    plot,
    label,
    requirements: space.requirements,
    cases: [
      { caseIndex: 0, name: "Nominal", inputs: {} as Record<string, number> },
      ...space.cases.map((c, i) => ({ ...c, caseIndex: i + 1 })),
    ],
  });
  return [
    ...page.plots.flatMap(({ id, output, input, study }) =>
      study?.space
        ? [describe(id, label(output) + " vs " + label(input), study.space)]
        : [],
    ),
    ...(page.problems ?? []).map(({ id, name, space }) =>
      describe(id, name, space),
    ),
  ];
}

export function designCheckReading(
  p: Projection,
  check: DesignCheck,
  provisional: boolean | undefined,
  caseIndex: number,
): TradeCheck {
  const { id, pass, margin, unit, error, relation } = check;
  const q = responseQuantity(p, id);
  const result: TradeCheck = {
    id,
    label: p.texts[id],
    pass: pass ?? undefined,
    caseIndex,
    provisional,
    error,
    binding: margin === 0,
  };
  if (margin !== null) {
    result.marginValue = margin;
    result.unit = unit;
    const size = q
      ? magnitude({ ...q, absolute: undefined, value: margin })
      : [Number(Math.abs(margin).toPrecision(6)), unit].join(" ").trim();
    result.margin = pass
      ? size + " margin"
      : margin === 0
        ? "At excluded boundary"
        : size + (relation?.startsWith("<") ? " over" : " short");
  }
  return result;
}

function limiting(a: TradeCheck, b: TradeCheck) {
  const priority = (c: TradeCheck) =>
    c.pass === false ? 0 : c.pass === undefined ? 1 : 2;
  if (a.pass !== b.pass) return priority(a) < priority(b) ? a : b;
  return (b.marginValue ?? -Infinity) < (a.marginValue ?? -Infinity) ? b : a;
}

// Retain one study configuration per immutable worksheet, with the last visible
// candidates only. Neither moving a trial nor changing case scope re-solves
// every saved design. Keep raw results private, separate from returned reports.
const recent = new WeakMap<
  Page,
  { key: string; results: Map<string, DesignCaseResult[]> }
>();

export function candidateCases(
  page: Page,
  columns: { id: string; trial?: boolean }[],
  goals: TradeGoals,
  scope: TradeScope,
  convert: ((value: number) => number)[],
  trial?: Page,
) {
  const space = validatedStudySpace(page, scope?.plot);
  const { caseIndex } = scope;
  if (
    caseIndex !== "all" &&
    (!Number.isInteger(caseIndex) ||
      caseIndex < 0 ||
      caseIndex > space.cases.length)
  )
    throw Error("Choose nominal, a saved case or all cases from this study.");
  const evaluations = columns.length * (space.cases.length + 1);
  if (
    evaluations > MAX_DESIGN_EVALUATIONS ||
    evaluations * space.requirements.length > MAX_DESIGN_CHECKS
  )
    throw Error(
      "Show fewer candidates or reduce the study cases to fit the Design Space evaluation and check budgets.",
    );
  const p = project(page);
  const scenarios = [{ name: "Nominal", inputs: {} }, ...space.cases];
  const cases = scenarios.map(({ name }, caseIndex) => ({
    name,
    caseIndex,
    passed: 0,
    failed: 0,
    unresolved: 0,
  }));
  const key = JSON.stringify([scope.plot, goals.x, goals.y]);
  const cached = recent.get(page);
  const results = new Map<string, DesignCaseResult[]>();
  const provisional = new Map(page.regions.map((r) => [r.id, r.provisional]));
  const inputs = new Set(space.cases.flatMap((c) => Object.keys(c.inputs)));
  const solve = (design: Page) => {
    const candidate = project(design);
    for (const id of inputs) {
      if (
        candidate.kinds[id] !== "quantity" ||
        candidate.statements.get(id)?.name !== p.statements.get(id)?.name ||
        !sameResponseUnits(
          responseQuantity(candidate, id),
          responseQuantity(p, id),
        )
      )
        throw Error(
          "Resolve the saved case inputs in compatible units before comparing these designs.",
        );
    }
    const evaluate = createDesignSolver(
      design,
      {
        ...space,
        objective: { id: goals.x, mode: goals.xMode },
        objectives: [{ id: goals.y, mode: goals.yMode }],
      },
      p,
    );
    return scenarios.map(({ name, inputs }) => evaluate(inputs, name));
  };
  const rows = columns.map((column) => {
    const prior =
      cached?.key === key ? cached.results.get(column.id) : undefined;
    const raw = column.trial
      ? solve(trial!)
      : (prior ?? solve(scenarioPage(page, column.id)));
    if (!column.trial) results.set(column.id, raw);
    const all = raw.map((c, i): TradeCase => {
      const item: TradeCase = {
        caseIndex: i,
        name: c.name,
        pass: c.pass ?? undefined,
        checks: c.checks.map((check) =>
          designCheckReading(p, check, provisional.get(check.id), i),
        ),
      };
      for (const [j, axis] of (["x", "y"] as const).entries()) {
        const value = c.values[j];
        if (value === null) {
          item[`${axis}Error`] =
            c.values.indexOf(null) === j && c.error
              ? c.error
              : "Unresolved worksheet value.";
          continue;
        }
        const coordinate = convert[j](value);
        if (Number.isFinite(coordinate)) item[axis] = coordinate;
        else {
          item[`${axis}Error`] = "Out of range in this display unit.";
          if (item.pass) item.pass = undefined;
        }
      }
      cases[i][
        item.pass === undefined ? "unresolved" : item.pass ? "passed" : "failed"
      ]++;
      return item;
    });
    const chosen = caseIndex === "all" ? all : [all[caseIndex]];
    const point: Omit<TradePoint, "id" | "label" | "active"> & {
      pair?: number[];
    } = {
      status: chosen.some((c) => c.pass === false) ? "failed" : "unresolved",
      cases: all,
      checks: space.requirements.map((_, i) =>
        chosen.map((c) => c.checks[i]).reduce(limiting),
      ),
    };
    const pair: number[] = [];
    for (const [j, axis] of (["x", "y"] as const).entries()) {
      const missing = chosen.find((c) => c[axis] === undefined);
      if (missing) {
        point[`${axis}Error`] = missing.name + " · " + missing[`${axis}Error`];
        continue;
      }
      const sign = goals[`${axis}Mode`] === "max" ? 1 : -1;
      const value = (c: TradeCase) => raw[c.caseIndex].values[j]!;
      const worst = chosen.reduce((a, b) =>
        sign * value(a) <= sign * value(b) ? a : b,
      );
      point[axis] = worst[axis];
      point[`${axis}Case`] = worst.caseIndex;
      pair.push(value(worst));
    }
    if (chosen.every((c) => c.pass)) point.pair = pair;
    return point;
  });
  // A target preview contains only a trial. Preserve the visible shelf cache.
  if (results.size && deeplyFrozen(page)) recent.set(page, { key, results });
  return { evaluations: rows, cases };
}
