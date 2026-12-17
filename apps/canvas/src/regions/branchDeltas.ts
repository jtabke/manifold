import { unscaleUnitValue } from "../notebook/scientific.ts";
import { designSpaceOptions } from "./designSpaceInputs.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";

type InputMeta = ReturnType<typeof designSpaceOptions>["inputs"][number];

export type BranchDelta = {
  kind:
    | "range"
    | "added_variable"
    | "removed_variable"
    | "case"
    | "added_case"
    | "removed_case"
    | "renamed_case";
  inputId?: string;
  name: string;
  unit?: string;
  caseIndex?: number;
  caseName?: string;
  before?: number;
  after?: number;
  beforeRange?: { low: number; high: number };
  afterRange?: { low: number; high: number };
  deltaText?: string;
  pill: string;
  detail: string;
};

export type BranchDeltaPill = {
  key: string;
  inputId?: string;
  label: string;
  detail: string;
  kind: BranchDelta["kind"];
};

const shortNum = (n: number) => String(Number(n.toPrecision(4)));
const fullNum = (n: number) => String(Number(n.toPrecision(7)));
const shown = (v: number, a: InputMeta) =>
  unscaleUnitValue(v - a.offset, a.scale);
const formatFull = (v: number, a: InputMeta) =>
  (fullNum(shown(v, a)) + (a.unit ? " " + a.unit : "")).trim();
const formatShort = (v: number, a: InputMeta) =>
  (shortNum(shown(v, a)) + (a.unit ? " " + a.unit : "")).trim();
const formatSignedDelta = (before: number, after: number, a: InputMeta) => {
  const diff = unscaleUnitValue(after - before, a.scale);
  if (!Number.isFinite(diff) || diff === 0) return undefined;
  return (
    (diff > 0 ? "+" : "") +
    shortNum(diff) +
    (a.unit ? " " + a.unit : "")
  ).trim();
};

/** Compute structured, inspectable differences between a source study and a branch. */
export function branchDeltas(
  page: Page,
  original: EngineeringProblem,
  problem: EngineeringProblem,
): BranchDelta[] {
  const available = designSpaceOptions(page);
  const labels = new Map(available.inputs.map((a) => [a.id, a]));
  const deltas: BranchDelta[] = [];
  const before = original.space;
  const after = problem.space;

  for (const v of after.variables) {
    const a = labels.get(v.id);
    if (!a) continue;
    const old = before.variables.find((b) => b.id === v.id);
    if (old && old.low === v.low && old.high === v.high) continue;
    const rangeFull = (r: { low: number; high: number }) =>
      formatFull(r.low, a) + " – " + formatFull(r.high, a);
    const rangeShort = (r: { low: number; high: number }) =>
      shortNum(shown(r.low, a)) +
      "–" +
      shortNum(shown(r.high, a)) +
      (a.unit ? " " + a.unit : "");
    if (!old) {
      const detail = `${a.name} · Fixed → ${rangeFull(v)}`;
      deltas.push({
        kind: "added_variable",
        inputId: v.id,
        name: a.name,
        ...(a.unit && { unit: a.unit }),
        afterRange: { low: v.low, high: v.high },
        deltaText: rangeShort(v),
        pill: `+${a.name} ${rangeShort(v)}`,
        detail,
      });
    } else {
      const detail = `${a.name} · ${rangeFull(old)} → ${rangeFull(v)}`;
      deltas.push({
        kind: "range",
        inputId: v.id,
        name: a.name,
        ...(a.unit && { unit: a.unit }),
        beforeRange: { low: old.low, high: old.high },
        afterRange: { low: v.low, high: v.high },
        deltaText: rangeShort(v),
        pill: `${a.name} ${rangeShort(v)}`,
        detail,
      });
    }
  }

  for (const old of before.variables) {
    if (after.variables.some((v) => v.id === old.id)) continue;
    const a = labels.get(old.id);
    if (!a) continue;
    deltas.push({
      kind: "removed_variable",
      inputId: old.id,
      name: a.name,
      ...(a.unit && { unit: a.unit }),
      beforeRange: { low: old.low, high: old.high },
      pill: `Fixed ${a.name}`,
      detail: `${a.name} · Variable → Fixed`,
    });
  }

  const matched = new Set<(typeof before.cases)[number]>();
  for (const [i, c] of after.cases.entries()) {
    const old =
      before.cases.find((o) => o.name === c.name) ??
      (before.cases.length === after.cases.length &&
      !after.cases.some((o) => o.name === before.cases[i].name)
        ? before.cases[i]
        : undefined);
    if (!old) {
      deltas.push({
        kind: "added_case",
        name: c.name,
        caseIndex: i,
        caseName: c.name,
        pill: `+${c.name}`,
        detail: `${c.name} · Added case`,
      });
      continue;
    }
    matched.add(old);
    if (old.name !== c.name) {
      deltas.push({
        kind: "renamed_case",
        name: c.name,
        caseIndex: i,
        caseName: c.name,
        pill: `${old.name} → ${c.name}`,
        detail: `${old.name} → ${c.name}`,
      });
    }
    for (const id of new Set([
      ...Object.keys(c.inputs),
      ...Object.keys(old.inputs),
    ])) {
      if (c.inputs[id] === old.inputs[id]) continue;
      const a = labels.get(id);
      if (!a) continue;
      const prev = old.inputs[id];
      const next = c.inputs[id];
      const value = (v?: number) =>
        v === undefined ? "Worksheet" : formatFull(v, a);
      const fromBase = prev ?? a.value;
      const toBase = next ?? a.value;
      const signed = formatSignedDelta(fromBase, toBase, a);
      const detail = `${c.name} · ${a.name} ${value(prev)} → ${value(next)}`;
      deltas.push({
        kind: "case",
        inputId: id,
        name: a.name,
        ...(a.unit && { unit: a.unit }),
        caseIndex: i,
        caseName: c.name,
        ...(prev !== undefined && { before: prev }),
        ...(next !== undefined && { after: next }),
        ...(signed && { deltaText: signed }),
        pill: signed
          ? `${a.name} ${signed}`
          : `${a.name} → ${next === undefined ? "Worksheet" : formatShort(next, a)}`,
        detail,
      });
    }
  }
  for (const c of before.cases) {
    if (!matched.has(c)) {
      deltas.push({
        kind: "removed_case",
        name: c.name,
        caseName: c.name,
        pill: `−${c.name}`,
        detail: `${c.name} · Removed case`,
      });
    }
  }
  return deltas;
}

/** Group identical input deltas across multiple cases into concise visual pills. */
export function branchDeltaPills(
  deltas: readonly BranchDelta[],
): BranchDeltaPill[] {
  const pills: BranchDeltaPill[] = [];
  const grouped = new Map<
    string,
    {
      inputId?: string;
      label: string;
      details: string[];
      kind: BranchDelta["kind"];
    }
  >();
  for (const d of deltas) {
    const key =
      d.kind === "case" && d.inputId
        ? `case:${d.inputId}:${d.deltaText ?? d.pill}`
        : `${d.kind}:${d.inputId ?? d.name}:${d.pill}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.details.push(d.detail);
    } else {
      const entry = {
        inputId: d.inputId,
        label: d.pill,
        details: [d.detail],
        kind: d.kind,
      };
      grouped.set(key, entry);
      pills.push({
        key,
        inputId: entry.inputId,
        label: entry.label,
        detail: entry.details[0],
        kind: entry.kind,
      });
    }
  }
  return pills.map((pill) => {
    const entry = grouped.get(pill.key)!;
    return {
      ...pill,
      detail: entry.details.join("\n"),
    };
  });
}

export function branchDeltaSummary(
  page: Page,
  original: EngineeringProblem,
  problem: EngineeringProblem,
): string[] {
  return branchDeltas(page, original, problem).map((d) => d.detail);
}
