import { unscaleUnitValue } from "../notebook/scientific.ts";
import { unitLabel } from "../notebook/math.ts";
import { adaptiveCapacity } from "./adaptiveSampling.ts";
import { branchInputs } from "./branchAssumptions.ts";
import { designFrontier } from "./designPareto.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { createLiveSolver, type LiveRequest } from "./liveDesign.ts";
import { responseQuantity } from "./responsePlot.ts";
import { project } from "./worksheetProjection.ts";
import type { ParetoAxisOption, ParetoPoint } from "./searchAnalysis.ts";

export type KneeConcept = {
  role: "min-x" | "knee" | "max-y";
  label: string;
  point: ParetoPoint;
};

export type MultiVarFrontierResult = {
  xAxis: ParetoAxisOption;
  yAxis: { id: string; label: string; unit: string; mode: "min" | "max" };
  options: ParetoAxisOption[];
  evaluated: number;
  feasibleCount: number;
  points: ParetoPoint[];
  frontier: ParetoPoint[];
  knees: KneeConcept[];
};

const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43];

function halton(index: number, base: number) {
  let f = 1;
  let r = 0;
  let i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

/** Deterministic multi-variable Pareto frontier solver across ALL design variables.
 * Phase 1: Halton quasi-random exploration across full N-D variable bounds.
 * Phase 2: Pareto-guided local refinement around discovered non-dominated points.
 * Extracts the exact non-dominated frontier via designFrontier plus 3 anchor/knee concepts. */
export function solveParetoFrontier(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
  options?: { xAxis?: string; budget?: number },
): MultiVarFrontierResult {
  const rawBudget = options?.budget ?? 160;
  if (!Number.isSafeInteger(rawBudget) || rawBudget < 12 || rawBudget > 400)
    throw Error("Choose a frontier budget between 12 and 400 evaluations.");

  const p = project(page);
  const goals = [problem.space.objective, ...(problem.space.objectives ?? [])];
  const goalIdx = Math.max(
    0,
    goals.findIndex((g) => g.id === request.objective),
  );
  const goal = goals[goalIdx] ?? problem.space.objective;
  const yMode: "min" | "max" = goal.mode === "max" ? "max" : "min";
  const allInputs = new Map(branchInputs(page, problem).map((b) => [b.id, b]));

  const goalMeta = (g: (typeof goals)[number]) => {
    const qty = responseQuantity(p, g.id);
    return {
      label: p.statements.get(g.id)?.name || p.texts[g.id] || g.id,
      unit: qty ? unitLabel(qty) : "",
    };
  };
  const primaryMeta = goalMeta(goal);

  const axisOptions: ParetoAxisOption[] = [];
  for (const g of goals) {
    if (g.id === goal.id) continue;
    const gm = goalMeta(g);
    axisOptions.push({
      id: "obj:" + g.id,
      label: gm.label,
      unit: gm.unit,
      kind: "objective",
      mode: g.mode === "max" ? "max" : "min",
    });
  }
  for (const v of problem.space.variables) {
    const meta = allInputs.get(v.id);
    axisOptions.push({
      id: "var:" + v.id,
      label: meta?.name ?? p.statements.get(v.id)?.name ?? v.id,
      unit: meta?.unit ?? "",
      kind: "variable",
      mode: "min",
    });
  }
  if (problem.space.requirements.length > 0) {
    axisOptions.push({
      id: "margin",
      label: "Worst check margin",
      unit: "",
      kind: "margin",
      mode: "max",
    });
  }

  const xAxis = (options?.xAxis &&
    axisOptions.find((o) => o.id === options.xAxis)) ||
    axisOptions.find((o) => o.kind === "variable") ||
    axisOptions[0] || {
      id: "margin",
      label: "Margin",
      unit: "",
      kind: "margin" as const,
      mode: "max" as const,
    };

  if (options?.xAxis && !axisOptions.some((o) => o.id === options.xAxis)) {
    throw Error("Choose a valid Pareto horizontal axis from this problem.");
  }

  const vars = problem.space.variables;
  const solve = createLiveSolver(page, problem, request.stress);
  const cap = adaptiveCapacity(
    problem.space,
    request.stress ? problem.stress : undefined,
  );
  const totalBudget = Math.min(rawBudget, Math.max(24, cap));
  const exploreCount = Math.max(12, Math.round(totalBudget * 0.68));
  const refineCount = Math.max(0, totalBudget - exploreCount);

  const extractX = (
    scores: (number | null)[],
    cases: ReturnType<typeof solve>["point"]["cases"],
    inputs: LiveRequest["inputs"],
  ): number | null => {
    if (xAxis.kind === "objective") {
      const id = xAxis.id.slice(4);
      const j = goals.findIndex((g) => g.id === id);
      return j >= 0 ? (scores[j] ?? null) : null;
    }
    if (xAxis.kind === "margin") {
      let least = Infinity;
      for (const c of cases) {
        for (const ch of c.checks) {
          if (ch.margin == null) return null;
          least = Math.min(least, ch.margin);
        }
      }
      return Number.isFinite(least) ? least : null;
    }
    const id = xAxis.id.slice(4);
    const raw = inputs[id];
    if (raw == null) return null;
    const meta = allInputs.get(id);
    return meta ? unscaleUnitValue(raw - meta.offset, meta.scale) : raw;
  };

  const points: ParetoPoint[] = [];
  const seen = new Set<string>();
  let evaluated = 0;

  const evaluate = (inputs: LiveRequest["inputs"], current?: boolean) => {
    const key = vars.map((v) => inputs[v.id].toPrecision(5)).join("|");
    if (!current && seen.has(key)) return;
    seen.add(key);
    evaluated++;
    const res = solve({ ...request, inputs, free: [], budget: 1 });
    const y = res.point.scores[goalIdx];
    if (y == null || !Number.isFinite(y)) return;
    const x = extractX(res.point.scores, res.point.cases, res.point.inputs);
    if (x == null || !Number.isFinite(x)) return;
    points.push({
      index: points.length,
      x,
      y,
      pass: res.point.pass,
      match: res.match,
      frontier: false,
      ...(current && { current: true }),
      inputs: res.point.inputs,
    });
  };

  // Seed with current probe and extreme corners first
  evaluate(request.inputs, true);
  if (vars.length > 0) {
    evaluate(Object.fromEntries(vars.map((v) => [v.id, v.low])));
    evaluate(Object.fromEntries(vars.map((v) => [v.id, v.high])));
  }

  // Phase 1: Halton quasi-random N-D sweep across all design variables
  for (let k = 1; k <= exploreCount && evaluated < totalBudget; k++) {
    const inputs: LiveRequest["inputs"] = { ...request.inputs };
    vars.forEach((v, j) => {
      const u = halton(k, PRIMES[j % PRIMES.length]);
      inputs[v.id] = v.low + (v.high - v.low) * u;
    });
    evaluate(inputs);
  }

  const computeCurrentFrontier = () => {
    const eligible = points
      .map((pt, idx) => ({ pt, idx }))
      .filter(({ pt }) => pt.pass !== false);
    const pool = eligible.length
      ? eligible
      : points.map((pt, idx) => ({ pt, idx }));
    const ranked = pool
      .sort((a, b) => (yMode === "max" ? b.pt.y - a.pt.y : a.pt.y - b.pt.y))
      .map((item) => item.idx);
    const syntheticGoals = [
      { ...goal, mode: yMode },
      { ...goal, id: xAxis.id, mode: xAxis.mode },
    ];
    return designFrontier(
      ranked,
      points.map((pt) => ({ scores: [pt.y, pt.x] })),
      syntheticGoals,
    );
  };

  // Phase 2: Pareto-guided local refinement around Phase 1 frontier seeds
  if (refineCount > 0 && points.length > 2) {
    const seeds = computeCurrentFrontier().map((idx) => points[idx]);
    if (seeds.length > 0) {
      for (let r = 0; r < refineCount && evaluated < totalBudget; r++) {
        const a = seeds[r % seeds.length];
        const b = seeds[(r + 1) % seeds.length];
        const inputs: LiveRequest["inputs"] = { ...a.inputs };
        vars.forEach((v, j) => {
          const span = v.high - v.low;
          if (seeds.length > 1 && r % 2 === 0) {
            // Interpolate + slight jitter between adjacent frontier parents
            const t = halton(r + 7, PRIMES[j % PRIMES.length]);
            const jitter =
              (halton(r + 31, PRIMES[(j + 3) % PRIMES.length]) - 0.5) *
              span *
              0.12;
            const raw = a.inputs[v.id] * (1 - t) + b.inputs[v.id] * t + jitter;
            inputs[v.id] = Math.max(v.low, Math.min(v.high, raw));
          } else {
            // Local step around a frontier parent
            const delta =
              (halton(r + 19, PRIMES[j % PRIMES.length]) - 0.5) * span * 0.16;
            inputs[v.id] = Math.max(
              v.low,
              Math.min(v.high, a.inputs[v.id] + delta),
            );
          }
        });
        evaluate(inputs);
      }
    }
  }

  // Final non-dominated frontier extraction
  const frontierIdx = new Set(computeCurrentFrontier());
  for (const pt of points) pt.frontier = frontierIdx.has(pt.index);
  const frontier = points.filter((pt) => pt.frontier).sort((a, b) => a.x - b.x);

  // Extract up to 3 contrasting Knee / Anchor concepts along the frontier
  const knees: KneeConcept[] = [];
  if (frontier.length === 1) {
    knees.push({ role: "knee", label: "Optimum", point: frontier[0] });
  } else if (frontier.length >= 2) {
    const bestXPt =
      xAxis.mode === "min" ? frontier[0] : frontier[frontier.length - 1];
    const maxYPt =
      yMode === "max"
        ? frontier.reduce(
            (best, pt) => (pt.y > best.y ? pt : best),
            frontier[0],
          )
        : frontier.reduce(
            (best, pt) => (pt.y < best.y ? pt : best),
            frontier[0],
          );

    knees.push({
      role: "min-x",
      label: xAxis.mode === "min" ? `Low ${xAxis.label}` : `Conservative`,
      point: bestXPt,
    });

    if (frontier.length >= 3) {
      // Utopia-distance knee point in normalized [0, 1] objective space
      const xMin = frontier[0].x;
      const xMax = frontier[frontier.length - 1].x;
      const yMin = Math.min(...frontier.map((f) => f.y));
      const yMax = Math.max(...frontier.map((f) => f.y));
      const xSpan = xMax - xMin || 1;
      const ySpan = yMax - yMin || 1;
      let bestDist = Infinity;
      let kneePt = frontier[Math.floor(frontier.length / 2)];
      for (const pt of frontier) {
        if (pt === bestXPt || pt === maxYPt) continue;
        const nx =
          xAxis.mode === "min" ? (pt.x - xMin) / xSpan : (xMax - pt.x) / xSpan;
        const ny =
          yMode === "max" ? (yMax - pt.y) / ySpan : (pt.y - yMin) / ySpan;
        const d = Math.hypot(nx, ny);
        if (d < bestDist) {
          bestDist = d;
          kneePt = pt;
        }
      }
      if (kneePt !== bestXPt && kneePt !== maxYPt) {
        knees.push({ role: "knee", label: "Balanced knee", point: kneePt });
      }
    }

    if (maxYPt.x !== bestXPt.x || maxYPt.y !== bestXPt.y) {
      knees.push({
        role: "max-y",
        label:
          yMode === "max"
            ? `Peak ${primaryMeta.label}`
            : `Min ${primaryMeta.label}`,
        point: maxYPt,
      });
    }
  }

  return {
    xAxis,
    yAxis: {
      id: goal.id,
      label: primaryMeta.label,
      unit: primaryMeta.unit,
      mode: yMode,
    },
    options: axisOptions,
    evaluated,
    feasibleCount: points.filter((pt) => pt.pass !== false).length,
    points,
    frontier,
    knees,
  };
}
