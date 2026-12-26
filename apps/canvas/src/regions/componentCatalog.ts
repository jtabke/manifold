import { scaleUnitValue, unscaleUnitValue } from "../notebook/scientific.ts";
import { adaptiveCapacity } from "./adaptiveSampling.ts";
import {
  branchInputs,
  branchStudy,
  branchValue,
  type AssumptionEdit,
} from "./branchAssumptions.ts";
import { numericCell, readCsv } from "./dataSources.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { createLiveSolver, type LiveRequest } from "./liveDesign.ts";
import { batched } from "./liveModels.ts";

export type HardwareOption = {
  id: string;
  name: string;
  source?: string;
  /** Map of input region ID -> numeric value in the input's display unit. */
  overrides: Record<string, number>;
};

export type EvaluatedHardwareOption = {
  id: string;
  name: string;
  source?: string;
  summary: string;
  score: number | null;
  delta: number | null;
  pass: boolean | null;
  match: boolean;
  referenceScore: number | null;
  referenceMatch: boolean;
  appliedCount: number;
  inputs?: LiveRequest["inputs"];
  branchEdit?: Record<string, AssumptionEdit>;
  error?: string;
};

const shortNum = (n: number) => String(Number(n.toPrecision(4)));

/** Discover any CSV regions on the canvas whose column headers match model input
 * names (e.g., a battery/motor datasheet CSV) and convert rows into hardware swap options. */
export function discoverCsvHardwareCatalogs(
  page: Page,
  problem: EngineeringProblem,
): HardwareOption[] {
  const inputs = branchInputs(page, problem);
  const byName = new Map(
    inputs.map((inp) => [inp.name.trim().toLowerCase(), inp]),
  );
  const options: HardwareOption[] = [];

  for (const region of page.regions) {
    if (!region.data) continue;
    let table;
    try {
      table = readCsv(region.data);
    } catch {
      continue;
    }
    if (!table.headers.length || !table.rows.length) continue;

    // Match headers (stripping optional "[unit]" or "(unit)" suffixes) to model inputs
    const matchedCols: { col: number; inputId: string }[] = [];
    let labelCol = 0;
    table.headers.forEach((rawHeader, col) => {
      const clean = rawHeader
        .replace(/\s*[\[(][^\]()]+[\])]\s*$/, "")
        .trim()
        .toLowerCase();
      const match = byName.get(clean);
      if (match) matchedCols.push({ col, inputId: match.id });
      else if (
        [
          "name",
          "part",
          "option",
          "component",
          "architecture",
          "model",
        ].includes(clean)
      ) {
        labelCol = col;
      }
    });
    if (matchedCols.length < 1) continue;

    const sourceName = region.data.name || "CSV catalog";
    for (let r = 0; r < Math.min(table.rows.length, 16); r++) {
      const row = table.rows[r];
      const overrides: Record<string, number> = {};
      for (const { col, inputId } of matchedCols) {
        const raw = row[col] ?? "";
        if (numericCell(raw)) overrides[inputId] = Number(raw);
      }
      if (!Object.keys(overrides).length) continue;
      const label =
        String(row[labelCol] || "").trim() || `${sourceName} #${r + 1}`;
      options.push({
        id: `csv:${region.id}:${r}`,
        name: label,
        source: sourceName,
        overrides,
      });
    }
  }

  return options;
}

/** Evaluate a list of discrete hardware / architecture option bundles against all
 * study stress cases, optionally optimizing free continuous sizing variables per option. */
export function evaluateHardwareCatalog(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
  options: HardwareOption[],
  optimizeContinuous = true,
): EvaluatedHardwareOption[] {
  if (!Array.isArray(options) || !options.length)
    throw Error("Provide at least one hardware option with overrides.");
  if (options.length > 24)
    throw Error("Evaluate up to 24 hardware options at a time.");

  const inputs = branchInputs(page, problem);
  const byId = new Map(inputs.map((inp) => [inp.id, inp]));
  const goals = [problem.space.objective, ...(problem.space.objectives ?? [])];
  const goalIdx = Math.max(
    0,
    goals.findIndex((g) => g.id === request.objective),
  );
  const sign = (goals[goalIdx]?.mode ?? "max") === "max" ? 1 : -1;

  const baseSolve = createLiveSolver(page, problem, request.stress);
  const { evaluated } = batched(() => {
    const baseRes = baseSolve({ ...request, free: [], budget: 1 });
    const baseScore = baseRes.point.scores[goalIdx];

    const out: EvaluatedHardwareOption[] = [];

    for (const opt of options) {
      if (!opt || typeof opt.name !== "string" || !opt.name.trim())
        throw Error("Each hardware option needs a non-empty name.");
      if (
        !opt.overrides ||
        typeof opt.overrides !== "object" ||
        Array.isArray(opt.overrides) ||
        !Object.keys(opt.overrides).length
      )
        throw Error(
          `Hardware option "${opt.name}" needs at least one override.`,
        );

      const branchEdits: Record<string, AssumptionEdit> = {};
      const directInputs: Record<string, number> = { ...request.inputs };
      const lockedIds = new Set<string>();
      const summaryParts: string[] = [];

      for (const [id, dispVal] of Object.entries(opt.overrides)) {
        if (typeof dispVal !== "number" || !Number.isFinite(dispVal))
          throw Error(
            `Hardware option "${opt.name}" has a non-numeric override for ${id}.`,
          );
        const meta = byId.get(id);
        if (!meta)
          throw Error(
            `Unknown input "${id}" in hardware option "${opt.name}".`,
          );
        const baseVal = scaleUnitValue(dispVal, meta.scale) + meta.offset;
        summaryParts.push(
          `${meta.name} ${shortNum(dispVal)}${meta.unit ? " " + meta.unit : ""}`,
        );
        lockedIds.add(id);

        if (meta.axis) {
          directInputs[id] = baseVal;
          if (baseVal < meta.axis.low || baseVal > meta.axis.high) {
            const low = Math.min(meta.axis.low, baseVal);
            const high = Math.max(meta.axis.high, baseVal);
            branchEdits[id] = {
              low: branchValue(meta, low),
              high: branchValue(meta, high),
            };
          }
        } else if (meta.cases.length > 0) {
          branchEdits[id] = {
            overrides: Object.fromEntries(
              meta.cases.map((ci) => [ci, branchValue(meta, baseVal)]),
            ),
          };
        } else {
          if (Math.abs(baseVal - meta.value) > 1e-12) {
            const lo = Math.min(meta.value, baseVal);
            const hi = Math.max(meta.value, baseVal);
            const pad = hi > lo ? 0 : Math.max(Math.abs(baseVal) * 0.1, 1e-3);
            branchEdits[id] = {
              include: true,
              low: branchValue(meta, lo - pad),
              high: branchValue(meta, hi + pad),
            };
            directInputs[id] = baseVal;
          }
        }
      }

      const summary = summaryParts.slice(0, 4).join(" · ");

      try {
        const hasBranchEdit = Object.keys(branchEdits).length > 0;
        let targetProblem = problem;
        let targetLive: LiveRequest = {
          ...request,
          inputs: directInputs,
        };
        if (hasBranchEdit) {
          const branched = branchStudy(
            page,
            problem,
            request,
            opt.name.trim(),
            branchEdits,
            {},
          );
          targetProblem = { ...problem, ...branched.settings };
          targetLive = {
            ...branched.live,
            inputs: {
              ...branched.live.inputs,
              ...Object.fromEntries(
                Object.entries(directInputs).filter(([k]) =>
                  Object.hasOwn(branched.live.inputs, k),
                ),
              ),
            },
          };
        }

        const freeVars = optimizeContinuous
          ? targetProblem.space.variables
              .map((v) => v.id)
              .filter((id) => !lockedIds.has(id))
          : [];
        const cap = adaptiveCapacity(
          targetProblem.space,
          targetLive.stress ? targetProblem.stress : undefined,
        );
        const solveOpt = createLiveSolver(
          page,
          targetProblem,
          targetLive.stress,
        );
        const optRes = solveOpt({
          ...targetLive,
          free: freeVars,
          budget: freeVars.length ? Math.min(cap, 32) : 1,
        });

        // Cross-check the continuous coordinates inside the original reference study
        const refInputs = { ...request.inputs };
        for (const v of problem.space.variables) {
          if (Object.hasOwn(optRes.point.inputs, v.id)) {
            refInputs[v.id] = Math.max(
              v.low,
              Math.min(v.high, optRes.point.inputs[v.id]),
            );
          }
        }
        const refRes = baseSolve({
          ...request,
          inputs: refInputs,
          free: [],
          budget: 1,
        });

        const score = optRes.point.scores[goalIdx];
        out.push({
          id: opt.id,
          name: opt.name.trim(),
          source: opt.source,
          summary,
          score,
          delta: score != null && baseScore != null ? score - baseScore : null,
          pass: optRes.point.pass,
          match: optRes.match,
          referenceScore: refRes.point.scores[goalIdx],
          referenceMatch: refRes.match,
          appliedCount: Object.keys(opt.overrides).length,
          inputs: !hasBranchEdit ? optRes.point.inputs : undefined,
          branchEdit: hasBranchEdit ? branchEdits : undefined,
        });
      } catch (e) {
        out.push({
          id: opt.id,
          name: opt.name.trim(),
          source: opt.source,
          summary,
          score: null,
          delta: null,
          pass: false,
          match: false,
          referenceScore: baseScore,
          referenceMatch: baseRes.match,
          appliedCount: Object.keys(opt.overrides).length,
          error: (e as Error).message,
        });
      }
    }
    return { evaluated: out };
  });

  evaluated.sort((a, b) => {
    if (a.match !== b.match) return a.match ? -1 : 1;
    if (a.score == null && b.score == null) return 0;
    if (a.score == null) return 1;
    if (b.score == null) return -1;
    return sign * (b.score - a.score);
  });

  return evaluated;
}

export function formatOverrideInput(
  page: Page,
  problem: EngineeringProblem,
  inputId: string,
  baseVal: number,
) {
  const meta = branchInputs(page, problem).find((b) => b.id === inputId);
  if (!meta) return shortNum(baseVal);
  return shortNum(unscaleUnitValue(baseVal - meta.offset, meta.scale));
}
