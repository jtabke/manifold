/** View-local proposals: existing arithmetic, no writes or evaluation receipts. */
import type { Quantity, Statement } from "../notebook/math.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  project,
  semanticKey,
  ancestors,
  affectedRows,
  type Projection,
} from "./worksheetProjection.ts";
import type { Page, Plot, RegionSession } from "./document.ts";
export type Exploration = {
  input: string;
  context: string;
  key: string;
  text: string;
  value: number;
};
export type VariationRange = { low: number; high: number; step: number };
function shortestDecimal(
  shown: number,
  value: number,
  toBase: (shown: number) => number,
): number {
  if (shown === value || !Number.isFinite(shown)) return shown;
  for (let digits = 1; digits <= 15; digits++) {
    const rounded = Number(shown.toPrecision(digits));
    if (toBase(rounded) === value) return rounded;
  }
  return shown;
}

function decimalParts(value: number) {
  const [mantissa, exponent = "0"] = String(value).split("e");
  const [integer, fraction = ""] = mantissa.split(".");
  return {
    coefficient: BigInt(integer + fraction),
    power: Number(exponent) - fraction.length,
  };
}

function niceWorksheetStep(shown: number): number {
  if (shown === 0) return 0.01;
  const target = Math.abs(shown) / 100 || Number.MIN_VALUE;
  const exponent = Math.floor(Math.log10(target));
  const decade = 10 ** exponent;
  if (!decade || !Number.isFinite(decade)) return target;
  const normalized = target / decade;
  const nice =
    normalized < 1.5 ? 1 : normalized < 3.5 ? 2 : normalized < 7.5 ? 5 : 10;
  return Number(`${nice}e${exponent}`);
}

export function worksheetScrub(statement: Statement, q: Quantity) {
  const unit = worksheetInputUnit(statement, q);
  const defaultStep = niceWorksheetStep(
    shortestDecimal(unit.fromBase(q.value), q.value, unit.toBase),
  );
  return {
    step: defaultStep * unit.scale || Number.MIN_VALUE,
    nudge(start: number, step: number, ticks: number, fine: boolean) {
      if (ticks === 0) return start;
      const shown = shortestDecimal(unit.fromBase(start), start, unit.toBase);
      const increment = shortestDecimal(
        step / unit.scale,
        step,
        (value) => value * unit.scale,
      );
      if (
        !Number.isFinite(shown) ||
        !Number.isFinite(increment) ||
        !Number.isSafeInteger(ticks)
      )
        return NaN;
      const a = decimalParts(shown);
      const b = decimalParts(increment);
      const stepPower = b.power - (fine ? 1 : 0);
      const power = Math.min(a.power, stepPower);
      // Add decimal coefficients before converting back to the worksheet's base units.
      // Binary addition alone would write artifacts such as 0.5900000000000001.
      const sum =
        a.coefficient * 10n ** BigInt(a.power - power) +
        BigInt(ticks) * b.coefficient * 10n ** BigInt(stepPower - power);
      return unit.toBase(Number(`${sum}e${power}`));
    },
  };
}
export function variationRange(
  statement: Statement,
  q: Quantity,
): VariationRange {
  const unit = worksheetInputUnit(statement, q);
  const span = (Math.abs(unit.fromBase(q.value)) * 0.65 || 1) * unit.scale;
  return {
    low: q.value - span,
    high: q.value + span,
    step: worksheetScrub(statement, q).step,
  };
}
/** Bounds constrain exploration only; they are not physical requirements. */
export function boundedValue(value: number, range: VariationRange): number {
  if (
    ![value, range.low, range.high, range.step].every(Number.isFinite) ||
    range.low >= range.high ||
    range.step <= 0
  )
    throw Error("Use a finite minimum below the maximum and a positive step.");
  return Math.max(range.low, Math.min(range.high, value));
}
export function proposeValue(
  page: Page,
  input: string,
  value: number,
): Exploration {
  const p = project(page),
    s = p.statements.get(input),
    q = s && p.solved.values.get(s.name);
  if (
    !s ||
    !q ||
    p.kinds[input] !== "quantity" ||
    p.errors.has(input) ||
    !Number.isFinite(value)
  )
    throw Error("Choose a resolved assigned quantity to explore.");
  const unit = worksheetInputUnit(s, q),
    shown = unit.fromBase(value);
  const scientific = (s.mathVersion ?? 1) >= 2;
  // Shorten converted values (especially °C) only if they round-trip exactly.
  const literal = scientific
    ? shortestDecimal(shown, value, unit.toBase)
    : Number(shown.toPrecision(7));
  const text =
    value === q.value
      ? p.texts[input]
      : `${s.name} := ${literal} ${unit.suffix}`.trim();
  return { input, context: page.active, key: semanticKey(page), text, value };
}
/** Layout changes preserve proposals; scenario or semantic changes make them stale. */
export function isCurrentExploration(
  page: Page,
  proposal?: Exploration,
): proposal is Exploration {
  return (
    !!proposal &&
    proposal.context === page.active &&
    proposal.key === semanticKey(page)
  );
}
export function previewPage(page: Page, proposal?: Exploration): Page {
  if (!isCurrentExploration(page, proposal)) return page;
  return withOverrides(page, [proposal]);
}
function withOverrides(page: Page, proposals: readonly Exploration[]): Page {
  if (!proposals.length) return page;
  const changes = Object.fromEntries(
    proposals.map(({ input, text }) => [input, text]),
  );
  return {
    ...page,
    contexts: page.contexts.map((c) =>
      c.id === page.active
        ? { ...c, overrides: { ...c.overrides, ...changes } }
        : c,
    ),
  };
}

// An extracted CSV quantity is a worksheet assumption with source provenance.
// It can be explicitly previewed alone but isn't a free design variable.
export function canVaryInput(
  page: Page,
  p: Projection,
  id: string,
  mode: "design" | "standalone" = "design",
): boolean {
  const s = p.statements.get(id);
  const region = page.regions.find((r) => r.id === id);
  return !!(
    s &&
    region &&
    (mode === "standalone" || !region.source) &&
    !region.indexedBinding &&
    !region.external &&
    !page.dataRelations?.some((r) => r.output === id) &&
    p.kinds[id] === "quantity" &&
    !p.errors.has(id) &&
    p.sources[s.name]?.length === 1 &&
    p.solved.values.has(s.name)
  );
}

type TrialValue = Pick<Exploration, "input" | "value">;
function trialProposals(page: Page, values: readonly TrialValue[]) {
  const accepted = project(page);
  const inputs = new Set<string>();
  return values.map(({ input, value }) => {
    if (inputs.has(input)) throw Error("Choose distinct trial inputs.");
    if (!canVaryInput(page, accepted, input))
      throw Error("Choose a resolved, editable assigned input.");
    inputs.add(input);
    return proposeValue(page, input, value);
  });
}

/** All values are in base units. Evaluate a single combined point, even if an
 * intermediate change on its own would make a downstream result undefined. */
export function previewValues(page: Page, values: readonly TrialValue[]): Page {
  return withOverrides(page, trialProposals(page, values));
}

/** Rebuild the assignments from their values before publishing. A trial owns
 * neither free-form edits nor the right to overwrite a newer worksheet. */
export function applyTrial(
  session: RegionSession,
  proposals: readonly Exploration[],
  keep: boolean,
): string | undefined {
  const page = session.state;
  if (!proposals.length) throw Error("Choose at least one trial input.");
  if (proposals.some((p) => !isCurrentExploration(page, p)))
    throw Error("The worksheet changed. Review this trial again.");
  const updates = trialProposals(page, proposals);
  if (updates.some((p, i) => p.text !== proposals[i].text))
    throw Error("The trial assignments do not match their values.");
  const before = project(page);
  const changes = updates.filter((p) => p.text !== before.texts[p.input]);
  if (!keep && !changes.length) return;
  const affected = affectedRows(
    before,
    updates.map((p) => p.input),
  );
  return session.atomic((staged) => {
    const context = keep ? staged.branch() : undefined;
    for (const { input, text } of changes) {
      const written = staged.write(input, text);
      if (!written.ok)
        throw Error(written.error || "Could not apply this trial.");
    }
    const after = project(staged.state);
    if (
      updates.some((p) => !canVaryInput(staged.state, after, p.input)) ||
      [...after.errors.keys()].some((id) => affected.has(id))
    )
      throw Error(
        "Resolve the affected calculations before applying this trial.",
      );
    if (keep)
      staged.setArtifacts((items) =>
        items.map((a) =>
          affected.has(a.output) || affected.has(a.input)
            ? { ...a, compareContext: page.active, comparing: true }
            : a,
        ),
      );
    return context;
  });
}
export function responseFor(
  page: Page,
  focus: string,
  symbol?: string,
): Plot | undefined {
  const p = project(page),
    source =
      symbol && p.sources[symbol]?.length === 1 ? p.sources[symbol][0] : focus;
  const input =
    p.kinds[source] === "quantity"
      ? source
      : ancestors(p, focus)
          .filter((id) => p.kinds[id] === "quantity")
          .sort((a, b) =>
            (p.statements.get(a)?.name || "").localeCompare(
              p.statements.get(b)?.name || "",
            ),
          )[0];
  const output =
    p.kinds[focus] === "equation" && ancestors(p, focus).includes(input)
      ? focus
      : page.regions.find(
          (r) =>
            p.kinds[r.id] === "equation" && ancestors(p, r.id).includes(input),
        )?.id;
  const s = p.statements.get(input),
    q = s && p.solved.values.get(s.name);
  if (!output || !input || !q || p.errors.has(input) || p.errors.has(output))
    return;
  const delta = Math.abs(q.absolute ? q.value - 273.15 : q.value) * 0.65 || 1;
  return {
    id: "contextual-response",
    input,
    output,
    low: q.value - delta,
    high: q.value + delta,
    width: 440,
    height: 120,
  };
}
