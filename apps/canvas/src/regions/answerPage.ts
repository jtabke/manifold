/** The answer a document gives, for the person who has to decide.
 *
 * It holds words and links only. Every number, verdict and range is read from the
 * worksheet, so the answer cannot drift from the calculation behind it. */
import { calculate, quantityLiteral, type Quantity } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import { batched } from "./liveModels.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  createUnifiedEvaluator,
  type UnifiedGate,
  type UnifiedSystemEvaluator,
} from "./unifiedSystem.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  EXTERNAL_RESULT_MISSING,
  externallySet,
  project,
  type Projection,
} from "./worksheetProjection.ts";

export const ANSWER_BASES = ["given", "estimate", "source"] as const;
export type AnswerBasis = (typeof ANSWER_BASES)[number];
export type AnswerOption = {
  label: string;
  detail?: string;
  /** Row ID and the value to assign, such as "75 Ah". */
  values: { region: string; value: string }[];
};
export type AnswerRange = {
  region: string;
  label: string;
  /** Slider ends in the row's own unit. */
  low?: number;
  high?: number;
};
export type AnswerDecision = AnswerRange & {
  note?: string;
  options?: AnswerOption[];
};
export type AnswerAssumption = AnswerRange & {
  /** `given` by the person, an `estimate`, or taken from a `source`. */
  basis: AnswerBasis;
  why?: string;
};
export type AnswerPage = {
  question: string;
  /** Text with `{row ID}` where a live value belongs. */
  answer: string;
  decisions: AnswerDecision[];
  assumptions: AnswerAssumption[];
  /** Plain names for the checks, most important first. */
  checks: { region: string; label: string }[];
  cautions?: string[];
};

const PLACE = /\{([^{}]+)\}/g;
export const answerParts = (text: string) =>
  text.split(/(\{[^{}]+\})/).flatMap((part) => {
    const id = /^\{([^{}]+)\}$/.exec(part)?.[1];
    return part ? [id ? { id } : { text: part }] : [];
  });
export function answerReferences(answer: AnswerPage): string[] {
  return [
    ...new Set([
      ...[...answer.answer.matchAll(PLACE)].map((m) => m[1]),
      ...answer.decisions.flatMap((d) => [
        d.region,
        ...(d.options ?? []).flatMap((o) => o.values.map((v) => v.region)),
      ]),
      ...answer.assumptions.map((a) => a.region),
      ...answer.checks.map((c) => c.region),
    ]),
  ];
}
/** Replace row references, such as names or aliases, with row IDs. */
export function resolveAnswer(
  answer: AnswerPage,
  resolve: (reference: string) => string,
): AnswerPage {
  const at = <T extends { region: string }>(x: T): T => ({
    ...x,
    region: resolve(x.region),
  });
  return {
    ...answer,
    answer: answer.answer.replace(PLACE, (_, id) => `{${resolve(id.trim())}}`),
    decisions: answer.decisions.map((d) => ({
      ...at(d),
      ...(d.options
        ? {
            options: d.options.map((o) => ({ ...o, values: o.values.map(at) })),
          }
        : {}),
    })),
    assumptions: answer.assumptions.map(at),
    checks: answer.checks.map(at),
  };
}
/** The answer without rows that no longer exist. */
export function answerWithout(
  answer: AnswerPage,
  removed: ReadonlySet<string>,
): AnswerPage {
  const kept = <T extends { region: string }>(x: T) => !removed.has(x.region);
  return {
    ...answer,
    answer: answer.answer.replace(PLACE, (whole, id) =>
      removed.has(id) ? "…" : whole,
    ),
    decisions: answer.decisions.filter(kept).map((d) => {
      const options = d.options?.filter((o) => o.values.every(kept));
      const { options: _, ...rest } = d;
      return options?.length ? { ...rest, options } : rest;
    }),
    assumptions: answer.assumptions.filter(kept),
    checks: answer.checks.filter(kept),
  };
}

function fail(what: string): never {
  throw Error(`Answer: ${what}`);
}
function shape(value: unknown, keys: readonly string[], what: string) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail(`${what} must be an object.`);
  for (const key of Object.keys(value))
    if (!keys.includes(key))
      fail(`${what} has an unknown field "${key}". Use ${keys.join(", ")}.`);
  return value as Record<string, unknown>;
}
function words(value: unknown, what: string, max: number, optional = false) {
  if (optional && value === undefined) return;
  if (typeof value !== "string" || !value.trim() || value.length > max)
    fail(`${what} must be text of 1–${max} characters.`);
}
function list(value: unknown, what: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max)
    fail(`${what} must be a list of at most ${max}.`);
  return value as unknown[];
}

/** SI value that a typed value such as "75 Ah" or "-20 degC" assigns. */
export function assignedValue(value: string): Quantity {
  const { values, errors } = calculate([
    { id: "v", text: `v_ = ${value}`, x: 0, y: 0, mathVersion: 3 },
  ]);
  const q = values.get("v_");
  if (!q || errors.size) fail(`"${value}" is not a value with units.`);
  return q!;
}

export function validateAnswer(
  page: Page,
  raw: unknown,
  structureOnly = false,
): asserts raw is AnswerPage {
  const a = shape(
    raw,
    ["question", "answer", "decisions", "assumptions", "checks", "cautions"],
    "the page",
  );
  words(a.question, "question", 600);
  words(a.answer, "answer", 600);
  const range = (x: Record<string, unknown>, what: string) => {
    words(x.region, `${what} region`, 200);
    words(x.label, `${what} label`, 80);
    for (const end of ["low", "high"] as const)
      if (x[end] !== undefined && !Number.isFinite(x[end]))
        fail(`${what} ${end} must be a number in the row's own unit.`);
    if (
      (x.low === undefined) !== (x.high === undefined) ||
      (x.low !== undefined && !((x.low as number) < (x.high as number)))
    )
      fail(`${what} needs low below high, or neither.`);
  };
  for (const raw of list(a.decisions, "decisions", 12)) {
    const d = shape(
      raw,
      ["region", "label", "low", "high", "note", "options"],
      "a decision",
    );
    range(d, "a decision");
    words(d.note, "a decision note", 240, true);
    if (d.options === undefined) continue;
    const options = list(d.options, "options", 24);
    if (options.length < 2) fail("give a decision at least two options.");
    for (const raw of options) {
      const o = shape(raw, ["label", "detail", "values"], "an option");
      words(o.label, "an option label", 80);
      words(o.detail, "an option detail", 120, true);
      const values = list(o.values, "option values", 12);
      if (!values.length) fail("an option must set at least one row.");
      for (const raw of values) {
        const v = shape(raw, ["region", "value"], "an option value");
        words(v.region, "an option region", 200);
        words(v.value, "an option value", 80);
      }
    }
  }
  for (const raw of list(a.assumptions, "assumptions", 32)) {
    const x = shape(
      raw,
      ["region", "label", "low", "high", "basis", "why"],
      "an assumption",
    );
    range(x, "an assumption");
    words(x.why, "an assumption reason", 300, true);
    if (!ANSWER_BASES.includes(x.basis as AnswerBasis))
      fail(`an assumption's basis must be ${ANSWER_BASES.join(", ")}.`);
  }
  for (const raw of list(a.checks, "checks", 32)) {
    const c = shape(raw, ["region", "label"], "a check");
    words(c.region, "a check region", 200);
    words(c.label, "a check label", 80);
  }
  if (a.cautions !== undefined)
    for (const c of list(a.cautions, "cautions", 6)) words(c, "a caution", 300);
  if (structureOnly) return;

  const answer = raw as unknown as AnswerPage;
  const p = project(page);
  const name = (id: string) => p.statements.get(id)?.name ?? id;
  // Nobody can judge an answer whose rows do not compute.
  for (const id of answerReferences(answer)) {
    const error = p.errors.get(id);
    if (error && error !== EXTERNAL_RESULT_MISSING)
      fail(`"${p.texts[id] ?? id}" does not compute. ${error}`);
  }
  const input = (id: string, what: string) => {
    if (p.kinds[id] !== "quantity" || externallySet(p, id))
      fail(
        `${what} "${name(id)}" must be a row with an assigned value, such as x = 5 W.`,
      );
  };
  for (const [, id] of answer.answer.matchAll(PLACE))
    if (p.statements.get(id)?.relation !== "=")
      fail(`the answer text refers to "${id}", which is not a value.`);
  for (const d of answer.decisions) {
    input(d.region, "the decision");
    for (const o of d.options ?? [])
      for (const v of o.values) {
        input(v.region, "the option row");
        const q = assignedValue(v.value);
        const now = responseQuantity(p, v.region);
        if (
          now &&
          (JSON.stringify(trim(q.dimension)) !==
            JSON.stringify(trim(now.dimension)) ||
            !!q.absolute !== !!now.absolute)
        )
          fail(`"${v.value}" has other units than "${name(v.region)}".`);
      }
  }
  for (const x of answer.assumptions) input(x.region, "the assumption");
  for (const c of answer.checks)
    if (p.kinds[c.region] !== "constraint")
      fail(`"${name(c.region)}" is not a check such as x >= 5 W.`);
}
const trim = (d: readonly number[]) => {
  const out = d.map((n) => n || 0);
  while (out.at(-1) === 0) out.pop();
  return out;
};

const kindOf = (q: Quantity) =>
  q.dimension
    .map((n) => n || 0)
    .join()
    .replace(/(,0)+$/, "") + (q.absolute ? "°" : "");
/** The unit in which a person on this page thinks of a quantity: one the author wrote
 * for the same kind, or Wh for energy where the page is about electricity. */
export function readingUnits(
  p: Projection,
): (q: Quantity) => string | undefined {
  const written = new Map<string, string>();
  for (const [id, s] of p.statements) {
    const q = responseQuantity(p, id);
    if (!q || s.relation !== "=" || !quantityLiteral(s.expression)) continue;
    const { label } = worksheetInputUnit(s, q);
    if (label && !written.has(kindOf(q))) written.set(kindOf(q), label);
  }
  const electrical = [...written.values()].some((label) =>
    /^[munkMGµ]?(V|A|W|Ah|Wh)$/.test(label),
  );
  return (q) => {
    const kind = kindOf(q);
    const label =
      written.get(kind) ?? (kind === "1,2,-2" && electrical ? "Wh" : undefined);
    return label === "Wh" && Math.abs(q.value) >= 1e4 * 3600 ? "kWh" : label;
  };
}
/** Calculated rows that would otherwise read in a unit nobody on the page used. */
export function answerDisplayUnits(page: Page): Record<string, string> {
  const p = project(page);
  const unitOf = readingUnits(p);
  return Object.fromEntries(
    page.regions.flatMap((r) => {
      const q = responseQuantity(p, r.id);
      const unit =
        p.kinds[r.id] === "equation" && !r.displayUnit && q && !q.absolute
          ? unitOf(q)
          : undefined;
      return unit ? [[r.id, unit]] : [];
    }),
  );
}

/** Trial values by row ID, in SI. */
export type AnswerTrial = Readonly<Record<string, number>>;
export type AnswerCheck = {
  region: string;
  label: string;
  state: "pass" | "fail" | "unknown";
  /** Operating corner of the worst case, when there are several. */
  corner?: string;
  actual?: Quantity;
  bound?: Quantity;
  relation?: string;
  /** Distance to the limit as a share of the limit; negative when it fails. */
  margin?: number;
  approximate?: boolean;
  reason?: string;
};

/** Which design rows and checks the page names, and how to test a trial. */
export function answerModel(page: Page, answer: AnswerPage) {
  const p = project(page);
  const labels = new Map(answer.checks.map((c) => [c.region, c.label]));
  // Every check counts, also one the author forgot to name.
  const order = [
    ...answer.checks.map((c) => c.region),
    ...page.regions
      .filter((r) => p.kinds[r.id] === "constraint" && !labels.has(r.id))
      .map((r) => r.id),
  ];
  let evaluator: UnifiedSystemEvaluator | undefined;
  const evaluate = (trial: AnswerTrial) =>
    (evaluator ??= createUnifiedEvaluator(page, {
      allScenarios: true,
    })).evaluate(trial);
  const passes = (trial: AnswerTrial) => {
    const { gates, pass } = evaluate(trial);
    return gates.length > 0 && pass;
  };
  return {
    projection: p,
    passes,
    checks(trial: AnswerTrial): AnswerCheck[] {
      const { gates } = evaluate(trial);
      const bySource = new Map<string, UnifiedGate[]>();
      for (const g of gates)
        bySource.set(g.sourceId, [...(bySource.get(g.sourceId) ?? []), g]);
      const from = (id: string, group: readonly UnifiedGate[]): AnswerCheck => {
        const worst = group.reduce((a, b) =>
          b.relMargin < a.relMargin ? b : a,
        );
        const s = p.statements.get(id);
        const template = s && p.solved.constraints.get(id)?.bound;
        return {
          region: id,
          label: labels.get(id) ?? worst.label,
          state: worst.unresolved ? "unknown" : worst.pass ? "pass" : "fail",
          ...(page.contexts.length > 1 ? { corner: worst.scenarioLabel } : {}),
          ...(template && Number.isFinite(worst.value)
            ? {
                actual: { ...template, value: worst.value },
                bound: { ...template, value: worst.limit },
                relation: s.relation,
              }
            : {}),
          ...(Number.isFinite(worst.relMargin) && !worst.unresolved
            ? { margin: worst.relMargin }
            : {}),
          ...(worst.approximate ? { approximate: true } : {}),
          ...(worst.unresolved || worst.outOfRegime
            ? { reason: worst.message }
            : {}),
        };
      };
      return [
        ...order.map((id) => {
          const group = bySource.get(id);
          bySource.delete(id);
          return group
            ? from(id, group)
            : {
                region: id,
                label: labels.get(id) ?? p.texts[id] ?? id,
                state: "unknown" as const,
                reason: p.errors.get(id) ?? EXTERNAL_RESULT_MISSING,
              };
        }),
        // Clearances and duty cycles have no row of their own.
        ...[...bySource].flatMap(([, group]) =>
          [...new Set(group.map((g) => g.baseId))].map((base) => ({
            ...from(
              base,
              group.filter((g) => g.baseId === base),
            ),
          })),
        ),
      ];
    },
  };
}
export type AnswerModel = ReturnType<typeof answerModel>;

export type AnswerSpan = {
  region: string;
  low: number;
  high: number;
  /** Values of this row alone for which every check passes, in SI. */
  works: readonly { from: number; to: number }[];
};
/** Slider ends in SI: stated ends, else the row's own range, else around its value. */
export function answerRange(
  page: Page,
  p: Projection,
  row: AnswerRange,
): { low: number; high: number } | undefined {
  const q = responseQuantity(p, row.region);
  if (!q || !Number.isFinite(q.value)) return undefined;
  const unit = worksheetInputUnit(p.statements.get(row.region), q);
  const spec = page.regions.find((r) => r.id === row.region)?.quantity;
  const offset = q.absolute ? 273.15 : 0;
  const shown = q.value - offset;
  let low =
    row.low !== undefined
      ? unit.toBase(row.low)
      : (spec?.low ?? offset + (shown ? Math.min(shown / 2, shown * 1.5) : -1));
  let high =
    row.high !== undefined
      ? unit.toBase(row.high)
      : (spec?.high ?? offset + (shown ? Math.max(shown / 2, shown * 1.5) : 1));
  // The present value is always on its own slider.
  low = Math.min(low, q.value);
  high = Math.max(high, q.value);
  return high > low ? { low, high } : undefined;
}

const SAMPLES = 32;
const REFINEMENTS = 7;
/** Where each row alone keeps every check passing, with the rest of the trial held. */
export function answerSpans(
  page: Page,
  model: AnswerModel,
  rows: readonly AnswerRange[],
  trial: AnswerTrial,
): AnswerSpan[] {
  const spans = rows.flatMap((row) => {
    const range = answerRange(page, model.projection, row);
    return range ? [{ region: row.region, ...range }] : [];
  });
  const at = (s: { region: string }, value: number) =>
    model.passes({ ...trial, [s.region]: value });
  const grids = batched(() =>
    spans.map((s) =>
      Array.from({ length: SAMPLES + 1 }, (_, i) => {
        const value = s.low + ((s.high - s.low) * i) / SAMPLES;
        return { value, pass: at(s, value) };
      }),
    ),
  );
  // Refine every edge together, so a Python model gets few requests.
  let edges = grids.flatMap((grid, k) =>
    grid.slice(1).flatMap((b, i) => {
      const a = grid[i];
      return a.pass === b.pass
        ? []
        : [{ k, i, a: a.value, b: b.value, first: a.pass }];
    }),
  );
  for (let n = 0; n < REFINEMENTS && edges.length; n++)
    edges = batched(() =>
      edges.map((e) => {
        const middle = (e.a + e.b) / 2;
        return at(spans[e.k], middle) === e.first
          ? { ...e, a: middle }
          : { ...e, b: middle };
      }),
    );
  return spans.map((s, k) => {
    const works: { from: number; to: number }[] = [];
    let open = grids[k][0].pass ? s.low : undefined;
    for (const e of edges.filter((e) => e.k === k)) {
      const edge = (e.a + e.b) / 2;
      if (e.first) {
        works.push({ from: open ?? s.low, to: edge });
        open = undefined;
      } else open = edge;
    }
    if (open !== undefined) works.push({ from: open, to: s.high });
    return { ...s, works };
  });
}

/** SI inputs that an option sets. */
export const optionTrial = (option: AnswerOption): Record<string, number> =>
  Object.fromEntries(
    option.values.map((v) => [v.region, assignedValue(v.value).value]),
  );

/** The page as an agent reads it: the same verdicts and ranges a person sees. */
export function inspectAnswer(page: Page) {
  const { answer } = page;
  if (!answer) return { present: false as const };
  const model = answerModel(page, answer);
  const { projection: p } = model;
  const shown = (id: string, value: number) => {
    const q = responseQuantity(p, id);
    if (!q) return null;
    const unit = worksheetInputUnit(p.statements.get(id), q);
    return `${Number(unit.fromBase(value).toPrecision(4))} ${unit.label}`.trim();
  };
  const spans = new Map(
    answerSpans(
      page,
      model,
      [...answer.decisions, ...answer.assumptions],
      {},
    ).map((s) => [s.region, s]),
  );
  const range = (row: AnswerRange) => {
    const span = spans.get(row.region);
    return {
      name: p.statements.get(row.region)?.name,
      value: shown(row.region, responseQuantity(p, row.region)?.value ?? NaN),
      ...(span
        ? {
            range: [span.low, span.high].map((v) => shown(row.region, v)),
            works: span.works.map((w) =>
              [w.from, w.to].map((v) => shown(row.region, v)),
            ),
          }
        : {}),
    };
  };
  return {
    present: true as const,
    ...answer,
    decisions: answer.decisions.map((d) => ({
      ...d,
      ...range(d),
      ...(d.options
        ? {
            options: d.options.map((o) => ({
              ...o,
              passes: model.passes(optionTrial(o)),
            })),
          }
        : {}),
    })),
    assumptions: answer.assumptions.map((a) => ({ ...a, ...range(a) })),
    checks: model.checks({}).map(({ actual, bound, ...c }) => ({
      ...c,
      ...(actual && bound ? { actual: actual.value, bound: bound.value } : {}),
    })),
  };
}
