import { contract, down, up, outer } from "./boundIntervals.ts";
import { project } from "./worksheetProjection.ts";
import { responseQuantity } from "./responsePlot.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { unitLabel } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import type { JointResult } from "./jointTarget.ts";

type Context = {
  caseIndex?: number;
  name: string;
  source: string;
  equation: string;
};
type Range = { low: number; high: number };
type Bound = Range & { input: string };
type Reading = Range & { label: string; unit: string };
type Step = Context &
  Reading & {
    input: string;
    path: string[];
    edge: "low" | "high";
    excluded?: Range;
  };
type Contradiction = Context &
  Reading & { requiredLow?: number; requiredHigh?: number };
export type NecessaryBounds = {
  bounds: Bound[];
  steps: Step[];
  conflict: boolean;
  contradiction?: Contradiction;
  conflictAt?: Context;
};

type Condition = {
  caseIndex?: number;
  name: string;
  inputs: Record<string, number>;
};
type Rule = {
  source: string;
  required: Range;
  label: string;
  unit: string;
  fromBase: (v: number) => number;
};

// All facts are conditional on the supplied ranges, held worksheet, and
// selected overrides. Bounds are outer approximations, never witnesses.
export function necessaryBounds(
  page: Page,
  result: JointResult,
): NecessaryBounds | undefined {
  try {
    const report = derive(page, result);
    if (!report) return;
    if (!supportsSolutions(report, result.solutions)) return;
    return report;
  } catch {
    // Numerical search remains available for unsupported or oversized graphs.
    return;
  }
}

export function supportsSolutions(
  report: NecessaryBounds,
  solutions: JointResult["solutions"],
): boolean {
  // Never show a restriction refuted by a verified worksheet replay.
  for (const solution of solutions) {
    if (!solution.matched) continue;
    if (report.conflict) return false;
    const values = new Map(solution.values.map((v) => [v.input, v.value]));
    for (const b of report.bounds) {
      const v = values.get(b.input);
      if (v === undefined || !(v >= b.low && v <= b.high)) return false;
    }
  }
  return true;
}

// A trace supplies verified interior points. Tighten either end by testing
// the entire exterior interval up to each probe. Searching a smaller box
// can expose dependencies missed by propagation over the original box.
// No monotonicity of the worksheet or of the numerical solver is assumed.
export function traceBounds(
  page: Page,
  result: JointResult,
  axis: JointResult["inputs"][number],
  initial: NecessaryBounds | undefined,
  solutions: JointResult["solutions"],
): NecessaryBounds | undefined {
  if (initial && !supportsSolutions(initial, solutions)) return;
  const index = result.inputs.indexOf(axis);
  const matches = solutions
    .filter((s) => s.matched)
    .map((s) => s.values[index].value);
  if (!matches.length || initial?.conflict) return initial;
  const bounds =
    initial?.bounds.map((b) => ({ ...b })) ??
    result.inputs.map(({ input, low, high }) => ({ input, low, high }));
  const steps = initial?.steps.slice() ?? [];
  const bound = bounds[index];
  for (const edge of ["low", "high"] as const) {
    const lower = edge === "low";
    let outside = bound[edge],
      inside = lower ? Math.min(...matches) : Math.max(...matches);
    const budget = { remaining: 250000 };
    let best: Step | undefined;
    for (let i = 0; i < 16; i++) {
      const mid = outside + (inside - outside) / 2;
      if (
        !Number.isFinite(mid) ||
        mid === inside ||
        mid === outside ||
        Math.abs(inside - outside) < (axis.high - axis.low) * 1e-8
      )
        break;
      const excluded = lower
        ? { low: axis.low, high: mid }
        : { low: mid, high: axis.high };
      const inputs = result.inputs.slice();
      inputs[index] = { ...axis, ...excluded };
      let probe;
      try {
        probe = derive(page, { ...result, inputs }, budget);
      } catch {
        break;
      }
      const cause = probe?.conflictAt;
      if (!cause) {
        inside = mid;
        continue;
      }
      outside = mid;
      bound[edge] = mid;
      best = {
        ...cause,
        ...bound,
        label: axis.label,
        unit: axis.unit,
        edge,
        path: [cause.source],
        excluded,
      };
    }
    if (best) steps.push(best);
  }
  return steps.length ? { bounds, steps, conflict: false } : undefined;
}

function derive(
  page: Page,
  result: JointResult,
  budget = { remaining: 250000 },
): NecessaryBounds | undefined {
  const p = project(page);
  const { study } = result;
  const space = study
    ? page.plots.find((q) => q.id === study.plot)?.study?.space
    : undefined;
  if (study && !space) return;
  const conditions: Condition[] = study
    ? study.cases.map((caseIndex) =>
        caseIndex === 0
          ? { caseIndex, name: "Nominal", inputs: {} }
          : { caseIndex, ...space!.cases[caseIndex - 1] },
      )
    : [{ name: "Worksheet", inputs: {} }];
  const inputs = new Map<string, Range>();
  const axes = new Map(
    result.inputs.map((a) => {
      const q = responseQuantity(p, a.input)!;
      const u = worksheetInputUnit(p.statements.get(a.input), q);
      inputs.set(a.input, outer(u.toBase(down(a.low)), u.toBase(up(a.high))));
      return [a.input, { ...a, fromBase: u.fromBase }];
    }),
  );
  const displayUnits = new Map(page.regions.map((r) => [r.id, r.displayUnit]));
  const rules: Rule[] = result.goals.map((g) => {
    const q = responseQuantity(p, g.output)!;
    const unit =
      preferredWorksheetUnit(q, displayUnits.get(g.output)) ??
      worksheetInputUnit(undefined, q);
    const low =
      g.mode === "atMost"
        ? -Infinity
        : down(unit.toBase(down(g.target - up(g.tolerance))));
    const high =
      g.mode === "atLeast"
        ? Infinity
        : up(unit.toBase(up(g.target + up(g.tolerance))));
    return {
      source: g.output,
      required: { low, high },
      label: g.label,
      unit: g.unit,
      fromBase: unit.fromBase,
    };
  });
  // A saved inequality also constrains every selected case. Relax strict
  // comparisons to closed intervals, and leave equality to actual replays.
  for (const source of space?.requirements ?? []) {
    const check = p.solved.constraints.get(source);
    if (!check) continue;
    const less = check.statement.relation.startsWith("<");
    rules.push({
      source,
      label: "Left minus right",
      unit: check.bound.absolute ? "K" : unitLabel(check.bound),
      fromBase: (v) => v,
      required: less ? { low: -Infinity, high: 0 } : { low: 0, high: Infinity },
    });
  }

  function spend(n: number) {
    budget.remaining -= n;
    if (budget.remaining < 0) throw Error("Bound analysis budget exhausted.");
  }
  const steps = new Map<string, Step>();
  const published = new Map(
    result.inputs.map(({ input, low, high }) => [input, { input, low, high }]),
  );
  let conflictAt: Context | undefined;
  let contradiction: Contradiction | undefined;
  outerLoop: for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (const c of conditions)
      for (const rule of rules) {
        spend(1);
        const { source, required } = rule;
        const solved = contract({
          p,
          source,
          inputs,
          fixed: c.inputs,
          required,
          spend,
        });
        if (!solved) continue;
        const context = {
          ...(c.caseIndex === undefined ? {} : { caseIndex: c.caseIndex }),
          name: c.name,
          source,
          equation: p.texts[source],
        };
        if (solved.incompatible) {
          conflictAt = context;
          const { original } = solved;
          if (original.high < required.low || original.low > required.high) {
            const { fromBase, label, unit } = rule;
            const shown = outer(
              fromBase(original.low),
              fromBase(original.high),
            );
            const requiredLow = down(fromBase(required.low)),
              requiredHigh = up(fromBase(required.high));
            if (shown.high < requiredLow || shown.low > requiredHigh)
              contradiction = {
                ...context,
                ...shown,
                label,
                unit,
                ...(Number.isFinite(requiredLow) ? { requiredLow } : {}),
                ...(Number.isFinite(requiredHigh) ? { requiredHigh } : {}),
              };
          }
          break outerLoop;
        }
        for (const t of solved.variables) {
          const input = t.input!;
          const prior = inputs.get(input)!;
          if (prior.low === t.low && prior.high === t.high) continue;
          inputs.set(input, { low: t.low, high: t.high });
          changed = true;
          const a = axes.get(input)!;
          const before = published.get(input)!;
          const shown = outer(a.fromBase(t.low), a.fromBase(t.high));
          const low = Math.max(a.low, shown.low),
            high = Math.min(a.high, shown.high);
          if (low > high) return;
          published.set(input, { input, low, high });
          const step = {
            ...context,
            input,
            label: a.label,
            unit: a.unit,
            low,
            high,
          };
          // Keep the decisive derivation for each endpoint, not every pass.
          if (low > before.low)
            steps.set("low:" + input, {
              ...step,
              edge: "low",
              path: t.lowPath ?? [source],
            });
          if (high < before.high)
            steps.set("high:" + input, {
              ...step,
              edge: "high",
              path: t.highPath ?? [source],
            });
        }
      }
    if (!changed) break;
  }
  if (!steps.size && !conflictAt) return;
  return {
    bounds: [...published.values()],
    steps: [...steps.values()],
    conflict: !!conflictAt,
    ...(conflictAt ? { conflictAt } : {}),
    ...(contradiction ? { contradiction } : {}),
  };
}
