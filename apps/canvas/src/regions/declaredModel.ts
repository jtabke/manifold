/** Models that live outside Manifold: a declaration of inputs, gates and corners,
 * plus a function that some host evaluates. The checks are the worksheet's own.
 *
 * Manifold sees only numbers going in and out. It cannot check units inside the
 * function or trace how its results depend on each other, and says so. */
import {
  DEFAULT_THIN_MARGIN,
  critiqueFinding,
  critiquePlan,
  finishCritique,
  type CritiqueInput,
  type ModelCritiqueReport,
} from "./critiquePlan.ts";
import { runPlanAsync, type EvaluationPoint } from "./evaluationPlan.ts";
import {
  flipPlan,
  untestableFlip,
  validateFlipLimits,
  type DecisionFlipResult,
  type FlipCandidate,
} from "./flipPlan.ts";
import { QUANTITY_ROLES, type QuantityRole } from "./quantityRoles.ts";
import { formatCompactNumber } from "./solverMath.ts";
import {
  summarizeGates,
  type UnifiedEvalSummary,
  type UnifiedGate,
} from "./unifiedSystem.ts";
import { yieldPlan, type UnifiedYieldResult } from "./yieldPlan.ts";

export type DeclaredInput = {
  name: string;
  value: number;
  unit: string;
  role?: QuantityRole;
  low?: number;
  high?: number;
};
export type DeclaredGate = {
  id: string;
  output: string;
  kind: "max" | "min";
  limit: number;
  unit: string;
  label: string;
};
export type DeclaredCorner = {
  id: string;
  label: string;
  inputs: Readonly<Record<string, number>>;
};
export type ModelDeclaration = {
  name: string;
  /** Path to the Python file, relative to the declaration. */
  file: string;
  function: string;
  /** Optional paired fast surrogate function in the same file (e.g. `evaluate_fast`). */
  fastFunction?: string;
  inputs: readonly DeclaredInput[];
  gates: readonly DeclaredGate[];
  corners: readonly DeclaredCorner[];
  /** Results without a limit, or all results of a function that lists them. */
  outputs?: readonly { name: string; unit: string }[];
  /** Non-scalar structured/array input port names (default None/{}/[]). */
  dataInputs?: readonly string[];
  /** Non-scalar structured/array output port names passed by handle to downstream blocks. */
  dataOutputs?: readonly string[];
};

/** One run of the function: complete inputs, and factors for tracked results. */
export type ModelCall = Readonly<{
  inputs: Readonly<Record<string, number>>;
  factors: Readonly<Record<string, number>>;
  dataInputs?: Readonly<Record<string, unknown>>;
  dataOutputs?: readonly string[];
}>;
export type RegimeCheck = Readonly<{
  name: string;
  ok: boolean;
  detail?: string;
}>;

export type ModelCallResult = Readonly<
  | {
      outputs: Readonly<Record<string, number>>;
      /** Results the function reported through `track`. */
      tracked: Readonly<Record<string, number>>;
      /** Physical validity regime checks reported by the model. */
      regimes?: readonly RegimeCheck[];
      /** Content-addressed handles (or payloads in direct worker mode) for declared data outputs. */
      dataOutputs?: Readonly<Record<string, string>>;
    }
  | { error: string }
>;
export type ModelHost = (
  calls: readonly ModelCall[],
) => Promise<readonly ModelCallResult[]>;

const ORIGINAL = "original";
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/;

function record(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error(`${what} must be an object.`);
  return value as Record<string, unknown>;
}
function only(
  value: Record<string, unknown>,
  allowed: readonly string[],
  what: string,
) {
  for (const key of Object.keys(value))
    if (!allowed.includes(key))
      throw Error(
        `Unknown field "${key}" in ${what}. Expected ${allowed.join(", ")}.`,
      );
}
function text(value: unknown, what: string, max = 160): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    throw Error(`${what} must be text of 1–${max} characters.`);
  return value.trim();
}
function finite(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw Error(`${what} must be a finite number.`);
  return value;
}
function identifier(value: unknown, what: string): string {
  const name = text(value, what, 80);
  if (!NAME.test(name))
    throw Error(`${what} "${name}" must be a name such as r_ds or t_junction.`);
  return name;
}

/** Parse untrusted declaration JSON. */
export function parseModelDeclaration(raw: unknown): ModelDeclaration {
  const root = record(raw, "The model declaration");
  only(
    root,
    [
      "manifoldModel",
      "name",
      "python",
      "inputs",
      "outputs",
      "gates",
      "corners",
      "dataInputs",
      "dataOutputs",
    ],
    "the model declaration",
  );
  if (root.manifoldModel !== 1)
    throw Error('Start the declaration with "manifoldModel": 1.');
  const python = record(root.python, "python");
  only(python, ["file", "function", "fastFunction"], "python");
  const file = text(python.file, "python.file", 400);
  if (!file.endsWith(".py")) throw Error("python.file must name a .py file.");
  const fastFunction =
    python.fastFunction === undefined
      ? undefined
      : identifier(python.fastFunction, "python.fastFunction");

  const parseDataPorts = (rawPorts: unknown, what: string): string[] => {
    if (rawPorts === undefined) return [];
    if (!Array.isArray(rawPorts) || rawPorts.length > 32)
      throw Error(`${what} must be a list of at most 32 port names.`);
    const seen = new Set<string>();
    return rawPorts.map((item) => {
      const name = identifier(item, what);
      if (seen.has(name)) throw Error(`Duplicate port "${name}" in ${what}.`);
      seen.add(name);
      return name;
    });
  };
  const dataInputs = parseDataPorts(root.dataInputs, "dataInputs");
  const dataOutputs = parseDataPorts(root.dataOutputs, "dataOutputs");
  const inputEntries = Object.entries(
    root.inputs === undefined ? {} : record(root.inputs, "inputs"),
  );
  if ((!inputEntries.length && !dataInputs.length) || inputEntries.length > 128)
    throw Error("Declare 1–128 inputs.");
  const inputs = inputEntries.map(([key, value]): DeclaredInput => {
    const name = identifier(key, "Input");
    const at = `inputs.${name}`;
    const v = typeof value === "number" ? { value } : record(value, at);
    only(v, ["value", "unit", "role", "range"], at);
    const role = v.role as QuantityRole | undefined;
    if (role !== undefined && !QUANTITY_ROLES.includes(role))
      throw Error(`${at}.role must be one of ${QUANTITY_ROLES.join(", ")}.`);
    let range: [number, number] | undefined;
    if (v.range !== undefined) {
      if (!Array.isArray(v.range) || v.range.length !== 2)
        throw Error(`${at}.range must be [low, high].`);
      range = [
        finite(v.range[0], `${at}.range[0]`),
        finite(v.range[1], `${at}.range[1]`),
      ];
      if (range[0] >= range[1])
        throw Error(`${at}.range needs low below high.`);
    }
    return {
      name,
      value: finite(v.value, `${at}.value`),
      unit: v.unit === undefined ? "" : text(v.unit, `${at}.unit`, 40),
      ...(role ? { role } : {}),
      ...(range ? { low: range[0], high: range[1] } : {}),
    };
  });
  const byName = new Set(inputs.map((i) => i.name));

  const outputs = Object.entries(
    root.outputs === undefined ? {} : record(root.outputs, "outputs"),
  ).map(([key, value]) => {
    const name = identifier(key, "Output");
    const v = record(value, `outputs.${name}`);
    only(v, ["unit"], `outputs.${name}`);
    return {
      name,
      unit:
        v.unit === undefined ? "" : text(v.unit, `outputs.${name}.unit`, 40),
    };
  });
  if (outputs.length > 64) throw Error("Declare at most 64 outputs.");
  const rawGates = root.gates ?? [];
  if (!Array.isArray(rawGates) || rawGates.length > 64)
    throw Error("Declare at most 64 gates.");
  if (!rawGates.length && !outputs.length && !dataOutputs.length)
    throw Error("Declare the results: gates, outputs or both.");
  const gates = rawGates.flatMap((value, i): DeclaredGate[] => {
    const at = `gates[${i}]`;
    const g = record(value, at);
    only(g, ["output", "max", "min", "unit", "label"], at);
    const output = identifier(g.output, `${at}.output`);
    const unit = g.unit === undefined ? "" : text(g.unit, `${at}.unit`, 40);
    const kinds = (["max", "min"] as const).filter((k) => g[k] !== undefined);
    if (!kinds.length) throw Error(`${at} needs max or min.`);
    return kinds.map((kind) => {
      const limit = finite(g[kind], `${at}.${kind}`);
      return {
        id: `${output}:${kind}`,
        output,
        kind,
        limit,
        unit,
        label:
          g.label === undefined
            ? `${output} ${kind === "max" ? "<=" : ">="} ${limit}${unit ? ` ${unit}` : ""}`
            : text(g.label, `${at}.label`, 120),
      };
    });
  });
  if (new Set(gates.map((g) => g.id)).size !== gates.length)
    throw Error("Declare each output's max and min once.");

  const corners = Object.entries(
    root.corners === undefined ? {} : record(root.corners, "corners"),
  ).map(([key, value]): DeclaredCorner => {
    const id = identifier(key, "Corner");
    if (id === ORIGINAL) throw Error(`"${ORIGINAL}" is the design itself.`);
    const at = `corners.${id}`;
    const c = record(value, at);
    only(c, ["label", "inputs"], at);
    const own = Object.entries(record(c.inputs, `${at}.inputs`)).map(
      ([name, v]) => {
        if (!byName.has(name))
          throw Error(`${at} sets "${name}", which is not a declared input.`);
        return [name, finite(v, `${at}.inputs.${name}`)] as const;
      },
    );
    if (!own.length) throw Error(`${at} must change at least one input.`);
    return {
      id,
      label: c.label === undefined ? id : text(c.label, `${at}.label`, 80),
      inputs: Object.fromEntries(own),
    };
  });
  if (corners.length > 16) throw Error("Declare at most 16 corners.");
  return {
    name: text(root.name ?? file, "name", 120),
    file,
    function: identifier(python.function ?? "evaluate", "python.function"),
    ...(fastFunction ? { fastFunction } : {}),
    inputs,
    gates,
    corners,
    ...(outputs.length ? { outputs } : {}),
    ...(dataInputs.length ? { dataInputs } : {}),
    ...(dataOutputs.length ? { dataOutputs } : {}),
  };
}

export type DeclaredModelCheck = {
  model: string;
  /** Gates, repeatability and any requested yield. Critique does not change it. */
  pass: boolean;
  gates: UnifiedEvalSummary;
  /** Same inputs gave the same results at the start and end of the checks. */
  repeatable: boolean;
  critique?: ModelCritiqueReport;
  flip?: DecisionFlipResult;
  yield?: UnifiedYieldResult & { minimumPct?: number };
  /** Results tracked at the design, for each scenario. */
  tracked: Record<string, Record<string, number>>;
  evaluations: number;
  /** Checks that a worksheet gets and this model did not. */
  notRun: { check: string; reason: string }[];
  physicalValidity: "not-assessed";
};

export type DeclaredModelOptions = {
  yieldSigmaPct?: number;
  yieldSamples?: number;
  yieldSeed?: number;
  minYieldPct?: number;
  maxFactor?: number;
  limit?: number;
  /** Function runs allowed across all checks (default 20,000). */
  maxEvaluations?: number;
};

class EvaluationBudgetError extends Error {}

const FACTOR = "result:";

export async function checkDeclaredModel(
  model: ModelDeclaration,
  host: ModelHost,
  options: DeclaredModelOptions = {},
): Promise<DeclaredModelCheck> {
  if (!model.gates.length)
    throw Error(
      "Give at least one result a limit. Without one, there is no verdict.",
    );
  const { maxFactor, limit } = validateFlipLimits(options);
  const maxEvaluations = options.maxEvaluations ?? 20_000;
  const scenarios = [
    { id: ORIGINAL, label: "Original", inputs: {} as Record<string, number> },
    ...model.corners,
  ];
  const nominal = Object.fromEntries(
    model.inputs.map((i) => [i.name, i.value]),
  );
  let evaluations = 0;

  const callsFor = (point: EvaluationPoint): ModelCall[] =>
    scenarios.map((s) => {
      const inputs: Record<string, number> = { ...nominal, ...s.inputs };
      const factors: Record<string, number> = {};
      for (const [key, value] of Object.entries(point.inputs))
        if (key.startsWith(FACTOR)) factors[key.slice(FACTOR.length)] = value;
        else if (!Object.hasOwn(s.inputs, key)) inputs[key] = value;
      Object.assign(inputs, point.cornerInputs?.[s.id]);
      return { inputs, factors };
    });
  const run = async (calls: readonly ModelCall[]) => {
    if (evaluations + calls.length > maxEvaluations)
      throw new EvaluationBudgetError();
    evaluations += calls.length;
    const results = await host(calls);
    if (results.length !== calls.length)
      throw Error("The model host returned the wrong number of results.");
    return results;
  };
  const summarize = (
    calls: readonly ModelCall[],
    results: readonly ModelCallResult[],
  ): UnifiedEvalSummary =>
    summarizeGates(
      scenarios.flatMap((s, i) =>
        model.gates.map((g) => gateOf(g, s, calls[i], results[i])),
      ),
      { worksheet: 0, geometry: 0, transient: 0, scenarios: scenarios.length },
    );
  const gateOf = (
    g: DeclaredGate,
    s: { id: string; label: string },
    call: ModelCall,
    result: ModelCallResult,
  ): UnifiedGate => {
    const suffix = scenarios.length > 1 ? `@${s.id}` : "";
    const base = {
      id: `out:${g.id}${suffix}`,
      baseId: `out:${g.id}`,
      domain: "worksheet" as const,
      scenarioId: s.id,
      scenarioLabel: s.label,
      sourceId: g.output,
      label: g.label,
      limit: g.limit,
      unit: g.unit,
    };
    const raw = "error" in result ? undefined : result.outputs[g.output];
    if (raw === undefined || !Number.isFinite(raw)) {
      const why =
        "error" in result
          ? result.error
          : `The function did not return a finite "${g.output}".`;
      return {
        ...base,
        value: NaN,
        margin: -1e3,
        relMargin: -1e3,
        pass: false,
        unresolved: true,
        message: `${g.label} is unresolved. ${why}`,
      };
    }
    // An output that is not tracked can still be tested for error here.
    const tracked =
      !("error" in result) && Object.hasOwn(result.tracked, g.output);
    const value = tracked ? raw : raw * (call.factors[g.output] ?? 1);
    const margin = g.kind === "max" ? g.limit - value : value - g.limit;
    const size = Math.abs(g.limit) > 1e-6 ? Math.abs(g.limit) : 1;
    const pass = margin >= -1e-9 * size;
    return {
      ...base,
      value,
      margin,
      relMargin: margin / size,
      pass,
      message: `${g.label} ${pass ? "satisfied" : "violated"} (margin ${formatCompactNumber(margin)})`,
    };
  };
  const evaluate = async (points: readonly EvaluationPoint[]) => {
    const calls = points.map(callsFor);
    const results = await run(calls.flat());
    return calls.map((c, i) =>
      summarize(
        c,
        results.slice(i * scenarios.length, (i + 1) * scenarios.length),
      ),
    );
  };

  // The design itself, with everything the function tracked.
  const startCalls = callsFor({ inputs: {} });
  const start = await run(startCalls);
  const base = summarize(startCalls, start);
  const tracked: Record<string, Record<string, number>> = {};
  start.forEach((r, i) => {
    if (!("error" in r)) tracked[scenarios[i].id] = { ...r.tracked };
  });

  const notRun: DeclaredModelCheck["notRun"] = [
    {
      check: "units inside the function",
      reason: "Python passes plain numbers; only the declared units are shown",
    },
    {
      check: "open loops",
      reason: "a function hides which results feed which inputs",
    },
  ];
  /** Run one analysis; a spent budget reports it as not run. */
  const attempt = async <T>(
    check: string,
    analysis: () => Promise<T>,
  ): Promise<T | undefined> => {
    try {
      return await analysis();
    } catch (error) {
      if (!(error instanceof EvaluationBudgetError)) throw error;
      notRun.push({
        check,
        reason: `needs more than the ${maxEvaluations} evaluations allowed`,
      });
      return undefined;
    }
  };

  const unitOf = new Map(model.inputs.map((i) => [i.name, i.unit]));
  const show = (unit: string) => (value: number) =>
    `${formatCompactNumber(value)}${unit ? ` ${unit}` : ""}`;
  const critiqueInput = (i: DeclaredInput): CritiqueInput => {
    const spread = Math.max(Math.abs(i.value), 1e-6);
    return {
      id: i.name,
      name: i.name,
      value: i.value,
      low: i.low,
      high: i.high,
      probe: [
        i.low ?? (i.value > 0 ? i.value / 2 : i.value - spread),
        i.high ?? (i.value > 0 ? i.value * 2 : i.value + spread),
      ],
      show: show(i.unit),
    };
  };
  const decisions = model.inputs
    .filter((i) => i.role === "decision")
    .map(critiqueInput);
  const general = await attempt("critique", () =>
    runPlanAsync(
      critiquePlan({
        base,
        decisions,
        ranged: model.inputs
          .filter((i) => i.low !== undefined)
          .map(critiqueInput),
        corners:
          scenarios.length > 1
            ? scenarios.map((s) => ({
                id: s.id,
                label: s.label,
                sets: Object.keys(s.inputs),
                copies: [],
              }))
            : [],
        thinMargin: DEFAULT_THIN_MARGIN,
        rolesHint:
          'Give the inputs you are free to choose "role": "decision" and a "range" in the declaration.',
      }),
      evaluate,
    ),
  );

  const flip = await attempt("flip", () => flipOf());
  const scatter = await attempt("yield", () => yieldOf());
  if (options.yieldSigmaPct === undefined)
    notRun.push({ check: "yield", reason: "no input scatter was given" });

  // Hidden state or randomness makes every comparison above meaningless.
  const end = await host(startCalls);
  evaluations += end.length;
  const repeatable = start.every((a, i) => sameResult(a, end[i]));
  const findings = general?.findings ?? [];
  if (!repeatable)
    findings.push(
      critiqueFinding({
        kind: "not-repeatable",
        severity: "warning",
        target: model.function,
        label: model.function,
        summary: `${model.function} gave different results for the same inputs, so its checks cannot be trusted.`,
        suggestion:
          "Remove hidden state, or fix the random seed inside the function.",
      }),
    );

  return {
    model: model.name,
    pass:
      base.pass &&
      repeatable &&
      (options.minYieldPct === undefined ||
        (scatter?.yieldPct ?? 0) >= options.minYieldPct),
    gates: base,
    repeatable,
    ...(general
      ? {
          critique: finishCritique(
            findings,
            general.checkedDecisions,
            decisions.length,
          ),
        }
      : {}),
    ...(flip ? { flip } : {}),
    ...(scatter
      ? {
          yield: {
            ...scatter,
            ...(options.minYieldPct !== undefined
              ? { minimumPct: options.minYieldPct }
              : {}),
          },
        }
      : {}),
    tracked,
    evaluations,
    notRun,
    physicalValidity: "not-assessed",
  };

  async function flipOf(): Promise<DecisionFlipResult> {
    const untestable = untestableFlip(base);
    if (untestable) return untestable;
    const untested: DecisionFlipResult["untested"] = [];
    const candidates: FlipCandidate[] = [];
    const cornerSets = new Set(
      model.corners.flatMap((c) => Object.keys(c.inputs)),
    );
    for (const i of model.inputs) {
      if (i.role === "decision") continue;
      const skip = (reason: string) =>
        untested.push({ id: i.name, name: i.name, reason });
      if (i.role === "constant") {
        skip("marked as a constant");
        continue;
      }
      if (i.value === 0 && i.low === undefined) {
        skip("is zero; state a range to test it");
        continue;
      }
      const role =
        i.role ?? (cornerSets.has(i.name) ? "environment" : undefined);
      candidates.push({
        id: i.name,
        name: i.name,
        kind: "input",
        ...(role ? { role } : {}),
        handle: i.name,
        mode: i.value === 0 ? "shift" : "scale",
        ...(i.low !== undefined ? { range: [i.low, i.high!] } : {}),
        nominal: i.value,
        shiftSpan: 0,
        readingSize: Math.max(Math.abs(i.value), 1),
        nominalIn: (id) =>
          scenarios.find((s) => s.id === id)?.inputs[i.name] ?? i.value,
        show: show(unitOf.get(i.name)!),
      });
    }
    // Tracked results, then any gate output the function did not track.
    const results = new Map<string, string>();
    for (const values of Object.values(tracked))
      for (const name of Object.keys(values)) results.set(name, "");
    for (const g of model.gates) results.set(g.output, g.unit);
    for (const [name, unit] of results) {
      const valueIn = (id: string) => {
        const at = start[scenarios.findIndex((s) => s.id === id)];
        return "error" in at ? NaN : (at.tracked[name] ?? at.outputs[name]);
      };
      const value = valueIn(ORIGINAL);
      if (!Number.isFinite(value) || value === 0) {
        untested.push({
          id: name,
          name,
          reason: "is zero or missing, so a proportional error has no meaning",
        });
        continue;
      }
      candidates.push({
        id: `${FACTOR}${name}`,
        name,
        kind: "model",
        handle: `${FACTOR}${name}`,
        mode: "scale",
        nominal: value,
        shiftSpan: 0,
        readingSize: Math.abs(value),
        nominalIn: valueIn,
        show: show(unit),
      });
    }
    return runPlanAsync(
      flipPlan({
        base,
        candidates,
        untested,
        scenarioIds: scenarios.map((s) => s.id),
        activeId: ORIGINAL,
        maxFactor,
        limit,
        // A function can be slow; this still places a flip within 0.01%.
        bisections: 16,
      }),
      evaluate,
    );
  }

  async function yieldOf(): Promise<UnifiedYieldResult | undefined> {
    const pct = options.yieldSigmaPct;
    if (pct === undefined) return undefined;
    const heldFixed: UnifiedYieldResult["heldFixed"] = [];
    const cornerSets = new Set(
      model.corners.flatMap((c) => Object.keys(c.inputs)),
    );
    const varied = model.inputs.filter((i) => {
      const reason = cornerSets.has(i.name)
        ? "set by an operating corner"
        : i.role === "constant"
          ? "constant"
          : i.value === 0
            ? "zero nominal value"
            : undefined;
      if (reason) heldFixed.push({ id: i.name, name: i.name, reason });
      return !reason;
    });
    if (!varied.length)
      throw Error("Yield found no input to vary. Every input is held fixed.");
    return runPlanAsync(
      yieldPlan({
        inputs: varied.map((i) => ({
          id: i.name,
          nominal: i.value,
          sigma: Math.abs(i.value) * (pct / 100),
        })),
        heldFixed,
        samples: options.yieldSamples ?? 500,
        seed: options.yieldSeed ?? 42,
        cornerNominals: [],
      }),
      evaluate,
    );
  }
}

/** One page for a design review: verdict, what would flip it, open questions. */
export function modelCheckMarkdown(
  check: DeclaredModelCheck,
  source: { file: string; function: string; sha256: string },
): string {
  const cell = (value: string) =>
    value.replace(/\|/g, "\\|").replace(/\s+/g, " ");
  const n = (value: number) =>
    Number.isFinite(value) ? formatCompactNumber(value) : "—";
  const lines = [
    `## ${cell(check.model)}: **${check.pass ? "PASS" : "FAIL"}**`,
    "",
    `- **Model:** \`${source.function}\` in \`${source.file}\` (sha256 ${source.sha256.slice(0, 12)})`,
    `- **Gates:** ${check.gates.gates.length - check.gates.violatedCount}/${check.gates.gates.length} passed`,
    ...(check.yield
      ? [
          `- **Yield if the model is right:** ${n(check.yield.yieldPct)}% of ${check.yield.samples} samples${check.yield.minimumPct !== undefined ? ` (needs ${check.yield.minimumPct}%)` : ""}`,
        ]
      : []),
    ...(check.repeatable ? [] : ["- **Not repeatable:** results changed"]),
    "",
    "| Gate | Corner | Value | Limit | Status |",
    "| --- | --- | --- | --- | --- |",
    ...check.gates.gates.map(
      (g) =>
        `| ${cell(g.label)} | ${cell(g.scenarioLabel)} | ${n(g.value)} | ${n(g.limit)} | ${g.unresolved ? "UNRESOLVED" : g.pass ? "PASS" : "FAIL"} |`,
    ),
  ];
  for (const g of check.gates.gates)
    if (g.unresolved) lines.push("", `- ${cell(g.message)}`);
  if (check.flip)
    lines.push(
      "",
      "### What would flip this",
      "",
      ...(check.flip.assumptions.length
        ? check.flip.assumptions.slice(0, 5).map((a) => `- ${cell(a.summary)}`)
        : [`- ${cell(check.flip.summary)}`]),
    );
  if (check.critique?.findings.length)
    lines.push(
      "",
      "### Questions about the model",
      "",
      ...check.critique.findings.map(
        (f) => `- **${f.kind}:** ${cell(f.summary)} ${cell(f.suggestion)}`,
      ),
    );
  lines.push(
    "",
    "### Not checked",
    "",
    ...check.notRun.map((r) => `- ${r.check}: ${cell(r.reason)}`),
    "- whether the model matches reality",
  );
  return lines.join("\n");
}

function sameResult(a: ModelCallResult, b: ModelCallResult): boolean {
  if ("error" in a || "error" in b) return "error" in a && "error" in b;
  const close = (
    x: Readonly<Record<string, number>>,
    y: Readonly<Record<string, number>>,
  ) =>
    Object.keys(x).length === Object.keys(y).length &&
    Object.entries(x).every(
      ([k, v]) =>
        Object.is(v, y[k]) ||
        Math.abs(v - y[k]) <= 1e-9 * Math.max(1, Math.abs(v)),
    );
  return close(a.outputs, b.outputs) && close(a.tracked, b.tracked);
}
