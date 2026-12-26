import { unscaleUnitValue } from "../notebook/scientific.ts";
import {
  branchInputs,
  branchStudy,
  branchValue,
  type AssumptionEdit,
  type BranchInput,
} from "./branchAssumptions.ts";
import { adaptiveCapacity } from "./adaptiveSampling.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import {
  createLiveSolver,
  type LiveRequest,
  type LiveResult,
} from "./liveDesign.ts";
import { likelyConstant } from "./surfaceStudy.ts";
import { ancestors, project } from "./worksheetProjection.ts";

export type InverseLever = {
  id: string;
  name: string;
  unit: string;
  kind: "variable" | "bound" | "case" | "assumption";
  current: number;
  proposed: number;
  valueText: string;
  deltaText: string;
  score: number | null;
  match: boolean;
  pass: boolean | null;
  relativeStep: number;
  inputs?: LiveRequest["inputs"];
  branchEdit?: Record<string, AssumptionEdit>;
  caseNames?: string[];
};

const shortNum = (n: number) => String(Number(n.toPrecision(4)));

function formatLeverValue(a: BranchInput, base: number) {
  const shown = unscaleUnitValue(base - a.offset, a.scale);
  return (shortNum(shown) + (a.unit ? " " + a.unit : "")).trim();
}

function formatLeverDelta(a: BranchInput, from: number, to: number) {
  const diff = unscaleUnitValue(to - from, a.scale);
  return (
    (diff > 0 ? "+" : "") +
    shortNum(diff) +
    (a.unit ? " " + a.unit : "")
  ).trim();
}

function worstMargin(result: LiveResult) {
  let worst = Infinity;
  for (const c of result.point.cases) {
    for (const check of c.checks) {
      if (check.margin == null) return -Infinity;
      worst = Math.min(worst, check.margin);
    }
  }
  return Number.isFinite(worst) ? worst : 0;
}

/** Find evaluated, ranked single-lever moves that reach a missed goal or failed check.
 * Every reported lever is backed by a real solver evaluation within a tight budget. */
export function findInverseLevers(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
  current?: LiveResult,
): InverseLever[] {
  const solve = createLiveSolver(page, problem, request.stress);
  const base = current ?? solve(request);
  if (base.match) return [];

  const goals = [problem.space.objective, ...(problem.space.objectives ?? [])];
  const goalIndex = goals.findIndex((g) => g.id === request.objective);
  if (goalIndex < 0) return [];
  const goal = goals[goalIndex];
  const sign = goal.mode === "max" ? 1 : -1;
  const compareScore = (a: number | null, b: number | null) => {
    if (a === b) return 0;
    if (a === null) return -1;
    if (b === null) return 1;
    return sign * (a - b);
  };
  const baseScore = base.point.scores[goalIndex];
  const basePass = base.point.pass;
  const baseMargin = worstMargin(base);
  const p = project(page);
  const upstream = new Set([
    request.objective,
    ...ancestors(p, request.objective),
    ...problem.space.requirements.flatMap((id) => [id, ...ancestors(p, id)]),
  ]);

  const inputsMeta = branchInputs(page, problem);
  const byId = new Map(inputsMeta.map((a) => [a.id, a]));
  const evalBudget = Math.min(request.budget, request.stress ? 8 : 16);
  let remaining = 36;
  let assumptionRemaining = 24;

  const isBetter = (candidate: LiveResult) => {
    if (candidate.match) return true;
    if (basePass === false && candidate.point.pass === true) return true;
    if (basePass === false && candidate.point.pass === false) {
      return worstMargin(candidate) > baseMargin + 1e-12;
    }
    const candScore = candidate.point.scores[goalIndex];
    if (candScore === null || candidate.point.pass === null) return false;
    if (baseScore === null) return true;
    return (
      sign * (candScore - baseScore) >
      Number.EPSILON *
        64 *
        Math.max(1, Math.abs(baseScore), Math.abs(candScore))
    );
  };

  const levers: InverseLever[] = [];

  // 1. In-space held variables: use the solver's own 1D constrained refinement
  // so interior feasible regions are found even when endpoints fail checks,
  // then bisect toward start to find the minimal move reaching the goal.
  for (const v of problem.space.variables) {
    if (remaining <= 0) break;
    if (request.free.includes(v.id) || !upstream.has(v.id)) continue;
    const meta = byId.get(v.id);
    if (!meta) continue;
    const start = request.inputs[v.id];
    const span = v.high - v.low;
    if (!(span > 0)) continue;

    const lineBudget = Math.min(
      evalBudget,
      Math.max(4, Math.min(6, remaining)),
    );
    const opt = solve({
      ...request,
      free: [...request.free, v.id],
      budget: lineBudget,
    });
    remaining = Math.max(0, remaining - opt.evaluations);
    let best: { value: number; result: LiveResult } | undefined;
    if (isBetter(opt) && opt.point.inputs[v.id] !== start) {
      best = { value: opt.point.inputs[v.id], result: opt };
    }

    if (best) {
      let chosen = best.value;
      let chosenResult = best.result;
      // Bisect 4 steps to find the smallest change that still reaches match.
      if (chosenResult.match) {
        let miss = start;
        let hit = chosen;
        for (let step = 0; step < 4 && remaining > 0; step++) {
          const mid = miss + (hit - miss) / 2;
          if (mid === miss || mid === hit) break;
          remaining--;
          const midRes = solve({
            ...request,
            inputs: { ...request.inputs, [v.id]: mid },
            budget: evalBudget,
          });
          if (midRes.match) {
            hit = mid;
            chosen = mid;
            chosenResult = midRes;
          } else {
            miss = mid;
          }
        }
      }
      levers.push({
        id: v.id,
        name: meta.name,
        unit: meta.unit,
        kind: "variable",
        current: start,
        proposed: chosen,
        valueText: formatLeverValue(meta, chosen),
        deltaText: formatLeverDelta(meta, start, chosen),
        score: chosenResult.point.scores[goalIndex],
        match: chosenResult.match,
        pass: chosenResult.point.pass,
        relativeStep: Math.abs(chosen - start) / span,
        inputs: { ...request.inputs, [v.id]: chosen },
      });
    }

    // 2. If variable couldn't reach match within bounds, test expanding its bound.
    if (!best?.result.match && remaining > 0) {
      const expandDir =
        best && best.value < start
          ? -1
          : best && best.value > start
            ? 1
            : start <= v.low + span * 0.05
              ? -1
              : start >= v.high - span * 0.05
                ? 1
                : 0;
      if (expandDir !== 0) {
        const target =
          expandDir < 0 ? v.low - span * 0.25 : v.high + span * 0.25;
        const edit: Record<string, AssumptionEdit> = {
          [v.id]:
            expandDir < 0
              ? { low: branchValue(meta, target) }
              : { high: branchValue(meta, target) },
        };
        try {
          const branched = branchStudy(
            page,
            problem,
            request,
            problem.name + " · Expand " + meta.name,
            edit,
            {},
          );
          const candidateProblem: EngineeringProblem = {
            ...problem,
            ...branched.settings,
          };
          const candSolve = createLiveSolver(
            page,
            candidateProblem,
            branched.live.stress,
          );
          remaining--;
          const candLive: LiveRequest = {
            ...branched.live,
            inputs: { ...branched.live.inputs, [v.id]: target },
            budget: Math.min(
              evalBudget,
              adaptiveCapacity(
                candidateProblem.space,
                branched.live.stress ? candidateProblem.stress : undefined,
              ),
            ),
          };
          const res = candSolve(candLive);
          if (
            isBetter(res) &&
            (!best ||
              (res.match && !best.result.match) ||
              compareScore(
                res.point.scores[goalIndex],
                best.result.point.scores[goalIndex],
              ) > 0)
          ) {
            levers.push({
              id: v.id,
              name: meta.name,
              unit: meta.unit,
              kind: "bound",
              current: start,
              proposed: target,
              valueText: formatLeverValue(meta, target),
              deltaText: formatLeverDelta(meta, start, target),
              score: res.point.scores[goalIndex],
              match: res.match,
              pass: res.point.pass,
              relativeStep: Math.abs(target - start) / span,
              branchEdit: edit,
            });
          }
        } catch {
          /* Skip invalid or out-of-domain expansions. */
        }
      }
    }
  }

  // 3. Case-override & fixed-assumption levers (skip physical constants).
  const assumptionCandidates = inputsMeta
    .filter(
      (a) =>
        !a.axis &&
        !a.fixed &&
        upstream.has(a.id) &&
        !likelyConstant(a.name) &&
        (a.cases.length > 0 || a.proposal),
    )
    .sort((a, b) => Number(b.cases.length > 0) - Number(a.cases.length > 0))
    .slice(0, 6);

  for (const a of assumptionCandidates) {
    if (assumptionRemaining <= 0) break;
    if (a.cases.length > 0) {
      // Shift case overrides by -15% / +15% (or -25% / +25% if needed).
      const caseVals = a.cases.map((i) => problem.space.cases[i].inputs[a.id]);
      const pivot = caseVals[0];
      const mag = Math.abs(pivot - a.offset) || a.scale;
      let bestCase:
        | {
            factor: number;
            proposed: number;
            result: LiveResult;
            edit: Record<string, AssumptionEdit>;
          }
        | undefined;
      for (const factor of [-0.15, 0.15, -0.3, 0.3]) {
        if (assumptionRemaining <= 0) break;
        const shift = mag * factor;
        const overrides: Record<number, string> = {};
        for (const ci of a.cases) {
          overrides[ci] = branchValue(
            a,
            problem.space.cases[ci].inputs[a.id] + shift,
          );
        }
        const edit: Record<string, AssumptionEdit> = {
          [a.id]: { overrides },
        };
        try {
          const branched = branchStudy(
            page,
            problem,
            request,
            problem.name + " · " + a.name,
            edit,
            {},
          );
          const candProblem: EngineeringProblem = {
            ...problem,
            ...branched.settings,
          };
          const candSolve = createLiveSolver(
            page,
            candProblem,
            branched.live.stress,
          );
          assumptionRemaining--;
          const res = candSolve({
            ...branched.live,
            budget: Math.min(
              evalBudget,
              adaptiveCapacity(
                candProblem.space,
                branched.live.stress ? candProblem.stress : undefined,
              ),
            ),
          });
          if (!isBetter(res)) continue;
          const proposed = pivot + shift;
          if (
            !bestCase ||
            (res.match && !bestCase.result.match) ||
            (res.match === bestCase.result.match &&
              (res.match
                ? Math.abs(factor) < Math.abs(bestCase.factor)
                : compareScore(
                    res.point.scores[goalIndex],
                    bestCase.result.point.scores[goalIndex],
                  ) > 0))
          ) {
            bestCase = { factor, proposed, result: res, edit };
          }
          if (bestCase?.result.match && Math.abs(factor) <= 0.15) break;
        } catch {
          /* Skip invalid perturbations (e.g. negative physical values). */
        }
      }
      if (bestCase) {
        levers.push({
          id: a.id,
          name: a.name,
          unit: a.unit,
          kind: "case",
          current: pivot,
          proposed: bestCase.proposed,
          valueText: formatLeverValue(a, bestCase.proposed),
          deltaText: formatLeverDelta(a, pivot, bestCase.proposed),
          score: bestCase.result.point.scores[goalIndex],
          match: bestCase.result.match,
          pass: bestCase.result.point.pass,
          relativeStep: Math.abs(bestCase.factor),
          branchEdit: bestCase.edit,
          caseNames: a.cases.map((i) => problem.space.cases[i].name),
        });
      }
    } else if (a.proposal) {
      const mag = Math.abs(a.value - a.offset) || a.scale;
      let bestFixed:
        | {
            factor: number;
            proposed: number;
            result: LiveResult;
            edit: Record<string, AssumptionEdit>;
          }
        | undefined;
      for (const factor of [-0.15, 0.15]) {
        if (assumptionRemaining <= 0) break;
        const proposed = a.value + mag * factor;
        const low = Math.min(a.proposal.low, proposed, a.value);
        const high = Math.max(a.proposal.high, proposed, a.value);
        const edit: Record<string, AssumptionEdit> = {
          [a.id]: {
            include: true,
            low: branchValue(a, low),
            high: branchValue(a, high),
          },
        };
        try {
          const branched = branchStudy(
            page,
            problem,
            request,
            problem.name + " · " + a.name,
            edit,
            {},
          );
          const candProblem: EngineeringProblem = {
            ...problem,
            ...branched.settings,
          };
          const candSolve = createLiveSolver(
            page,
            candProblem,
            branched.live.stress,
          );
          assumptionRemaining--;
          const res = candSolve({
            ...branched.live,
            inputs: { ...branched.live.inputs, [a.id]: proposed },
            budget: Math.min(
              evalBudget,
              adaptiveCapacity(
                candProblem.space,
                branched.live.stress ? candProblem.stress : undefined,
              ),
            ),
          });
          if (!isBetter(res)) continue;
          if (
            !bestFixed ||
            (res.match && !bestFixed.result.match) ||
            (res.match === bestFixed.result.match &&
              compareScore(
                res.point.scores[goalIndex],
                bestFixed.result.point.scores[goalIndex],
              ) > 0)
          ) {
            bestFixed = { factor, proposed, result: res, edit };
          }
        } catch {
          /* Skip invalid perturbations. */
        }
      }
      if (bestFixed) {
        levers.push({
          id: a.id,
          name: a.name,
          unit: a.unit,
          kind: "assumption",
          current: a.value,
          proposed: bestFixed.proposed,
          valueText: formatLeverValue(a, bestFixed.proposed),
          deltaText: formatLeverDelta(a, a.value, bestFixed.proposed),
          score: bestFixed.result.point.scores[goalIndex],
          match: bestFixed.result.match,
          pass: bestFixed.result.point.pass,
          relativeStep: Math.abs(bestFixed.factor),
          branchEdit: bestFixed.edit,
        });
      }
    }
  }

  // Deduplicate by input ID (prefer matching or variable over bound if same score).
  const byInput = new Map<string, InverseLever>();
  for (const lever of levers) {
    const existing = byInput.get(lever.id);
    if (
      !existing ||
      (lever.match && !existing.match) ||
      (lever.match === existing.match &&
        lever.relativeStep < existing.relativeStep)
    ) {
      byInput.set(lever.id, lever);
    }
  }

  return [...byInput.values()]
    .sort((a, b) => {
      if (a.match !== b.match) return Number(b.match) - Number(a.match);
      if (a.pass !== b.pass)
        return Number(b.pass === true) - Number(a.pass === true);
      if (a.match && b.match) {
        // Prefer in-space adjustments before branches when both reach the goal, then smallest move.
        const aLocal = a.kind === "variable" ? 0 : 1;
        const bLocal = b.kind === "variable" ? 0 : 1;
        if (aLocal !== bLocal) return aLocal - bLocal;
        return a.relativeStep - b.relativeStep;
      }
      return compareScore(b.score, a.score) || a.relativeStep - b.relativeStep;
    })
    .slice(0, 4);
}
