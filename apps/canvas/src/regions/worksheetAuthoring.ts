import {
  readingUnit,
  same,
  unitExpression,
  type Quantity,
} from "../notebook/math.ts";
import { authoredUnitSuffixes } from "../notebook/scientificParser.ts";
import { scientificUnit, scientificUnits } from "../notebook/scientific.ts";
import type { CanvasGroup } from "./canvasScene.ts";
import type { Page } from "./document.ts";
import { quantityDescription } from "./linking.ts";
import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";
import {
  mathematical,
  project,
  type Projection,
} from "./worksheetProjection.ts";

export function rowDescription(
  groups: readonly CanvasGroup[],
  id: string,
  name: string,
) {
  const description =
    groups.find((g) => g.members.includes(id))?.calculation?.descriptions[id] ||
    quantityDescription(name);
  return typeof description === "string" ? description : name;
}

const unitDescriptions: Record<string, string> = {
  m: "metre",
  mm: "millimetre",
  cm: "centimetre",
  kg: "kilogram",
  g: "gram",
  s: "second",
  ms: "millisecond",
  min: "minute",
  h: "hour",
  N: "newton",
  W: "watt",
  kW: "kilowatt",
  J: "joule",
  Wh: "watt hour",
  Pa: "pascal",
  MPa: "megapascal",
  GPa: "gigapascal",
  K: "kelvin",
  degC: "degree Celsius",
  rad: "radian",
  deg: "degree",
  ft: "foot",
  in: "inch",
  lb: "pound",
  lbf: "pound-force",
  nmi: "nautical mile",
  Hz: "hertz",
  A: "ampere",
  V: "volt",
  ohm: "ohm",
  mol: "mole",
  cd: "candela",
};

type Completion = {
  kind: "unit" | "variable";
  name: string;
  insert: string;
  description: string;
  value?: string;
  id?: string;
};
const number = String.raw`(?<![\w.])(?:\d*\.\d+|\d+)(?:[eE][+-]?\d+)?`;
const suffix = new RegExp(`(${number})(\\s*)([A-Za-z]*)$`);

// Only a whole bound or a simple second term has a known dimension here.
// Do not infer expectations from a name, another scenario, or a partial product.
function expected(p: Projection, id: string, before: string) {
  const name =
    /^\s*([A-Za-z_]\w*)\s*(?:<=|>=|<|>|≤|≥)\s*$/.exec(before)?.[1] ??
    /^\s*[A-Za-z_]\w*\s*(?::=|=)\s*([A-Za-z_]\w*)\s*[+−-]\s*$/.exec(
      before,
    )?.[1];
  if (!name || p.sources[name]?.length !== 1 || p.sources[name][0] === id)
    return;
  const q = p.solved.values.get(name);
  if (q && !q.absolute && readingUnit(q)) return q;
}

export function completions(
  page: Page,
  p: Projection,
  groups: readonly CanvasGroup[],
  id: string,
  text: string,
  caret: number,
) {
  const version = page.regions.find((r) => r.id === id)?.mathVersion ?? 1;
  const left = text.slice(0, caret),
    right = text.slice(caret);
  if (/^\w/.test(right) || text.length > 1200) return;
  const unit = suffix.exec(left);
  const word = /\b([A-Za-z_]\w*)$/.exec(left);
  const prefix = unit?.[3] ?? word?.[1];
  if (prefix === undefined || (!prefix && !unit?.[2])) return;
  const start = caret - prefix.length;
  if (
    !mathematical(text, version) &&
    !(unit && /^\s*[+−-]?\s*$/.test(left.slice(0, unit.index)))
  )
    return;
  if (!unit && !/[=:<>≤≥+−*/^(,×·-]/.test(left.slice(0, start))) return;
  const dimension = !right.trim()
    ? expected(p, id, left.slice(0, unit?.index ?? start))
    : undefined;
  const expectedUnit = dimension && readingUnit(dimension);
  const compatible = (q: Quantity) =>
    !dimension || (!q.absolute && same(q.dimension, dimension.dimension));
  const items: Completion[] = [];
  const query = prefix.toLowerCase();
  if (unit) {
    for (const [name, description] of Object.entries(unitDescriptions)) {
      const explicit = name === "lb" || name === "nmi";
      if (explicit && version !== 3) continue;
      if (version === 1 && !unitExpression({ kind: "name", name })) continue;
      if (!name.toLowerCase().startsWith(query)) continue;
      if (
        dimension &&
        (!scientificUnits.has(name) || !compatible(scientificUnit(name)))
      )
        continue;
      if (name === prefix && !(explicit && p.sources[name])) return;
      items.push({
        kind: "unit",
        name,
        description,
        insert: (unit[2] ? "" : " ") + (explicit ? `[${name}]` : name),
      });
    }
  } else {
    for (const r of page.regions) {
      const s = p.statements.get(r.id);
      if (
        r.id === id ||
        !s ||
        s.anonymous ||
        s.relation !== "=" ||
        p.sources[s.name]?.length !== 1 ||
        p.errors.has(r.id)
      )
        continue;
      const q = p.solved.values.get(s.name);
      if (!q || !compatible(q)) continue;
      if (s.name === prefix) return;
      const description = r.label || rowDescription(groups, r.id, s.name);
      if (
        !s.name.toLowerCase().startsWith(query) &&
        !(query.length >= 2 && description.toLowerCase().includes(query))
      )
        continue;
      items.push({
        kind: "variable",
        id: r.id,
        name: s.name,
        description:
          description === s.name
            ? p.kinds[r.id] === "quantity"
              ? "Assigned value"
              : "Calculated value"
            : description,
        insert: s.name,
        value: displayWorksheetValue(
          q,
          r.displayUnit,
          r.numberFormat ?? page.numberFormat,
        ),
      });
    }
  }
  const score = (item: Completion) =>
    item.name.startsWith(prefix)
      ? 0
      : item.name.toLowerCase().startsWith(query)
        ? 1
        : 2;
  items.sort((a, b) => score(a) - score(b));
  return {
    start,
    end: caret,
    items: items.slice(0, 6),
    expectedUnit,
  };
}

function errorLocation(text: string, error: string) {
  const unknown = /^(?:Define|Linked) ([A-Za-z_]\w*)\b/.exec(error)?.[1];
  const notation = /near “([^”]+)”/.exec(error)?.[1];
  const start = unknown
    ? text.search(new RegExp(`\\b${unknown}\\b`))
    : notation
      ? text.indexOf(notation)
      : -1;
  if (start >= 0) return { start, end: start + (unknown?.length ?? 1) };
  if (/Expected a number/.test(error)) {
    const invalid = /(?:[=<>≤≥+−*/^(,×·-]\s*)([*/^,×·)])/.exec(text);
    if (invalid) {
      const end = invalid.index + invalid[0].length;
      return { start: end - 1, end };
    }
  }
  if (
    /closing parenthesis|Expected a number|Write a named equation/.test(error)
  ) {
    const end = text.trimEnd().length;
    return { start: end, end };
  }
}

/** Disposable active-context projection. Never publish draft text to the session,
 * history, persisted links, or the rest of the canvas. */
export function previewEquation(
  page: Page,
  accepted: Projection,
  id: string,
  draft: string,
  links: Record<string, string> = {},
) {
  const row = page.regions.find((r) => r.id === id);
  if (
    !row ||
    row.data ||
    row.liveView ||
    row.indexedBinding ||
    row.indexedCsv ||
    row.external
  )
    throw Error("Choose an editable worksheet region.");
  const text =
    row.mathVersion === 3 && draft !== accepted.texts[id]
      ? authoredUnitSuffixes(
          draft,
          (name) =>
            !!(
              accepted.sources[name]?.length ||
              links[name] ||
              page.links?.[id]?.[name]
            ),
        )
      : draft;
  if (!mathematical(text, row.mathVersion ?? 1)) return;
  const p = project({
    ...page,
    contexts: page.contexts.map((c) =>
      c.id === page.active
        ? { ...c, overrides: { ...c.overrides, [id]: text } }
        : c,
    ),
    links: { ...page.links, [id]: { ...page.links?.[id], ...links } },
  });
  const statement = p.statements.get(id),
    error = p.errors.get(id);
  const quantity =
    !error && statement?.relation === "="
      ? p.solved.values.get(statement.name)
      : undefined;
  return {
    statement,
    text,
    error,
    location: error && text === draft ? errorLocation(text, error) : undefined,
    quantity,
    result:
      quantity &&
      displayWorksheetValue(
        quantity,
        row.displayUnit,
        row.numberFormat ?? page.numberFormat,
      ),
    pass: p.solved.constraints.get(id)?.pass,
  };
}
