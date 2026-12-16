import { inspectSelection } from "./canvasInspector.ts";
import type { Page, Projection } from "./document.ts";
import { plotOutputs } from "./responsePlot.ts";
import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";
import { affectedRows } from "./worksheetProjection.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { worksheetReadout } from "./worksheetReadout.ts";

export type XrayRow = {
  id: string;
  role: "input" | "equation" | "output" | "consumer" | "check" | "plot";
  label: string;
  value: string;
  pass?: boolean | null;
  error?: string;
  direct: boolean;
};

export function xrayPlotSources(plot: Page["plots"][number]) {
  return [
    plot.input,
    ...plotOutputs(plot),
    ...(plot.study?.space?.requirements ?? []),
    ...(plot.study?.surface?.requirements ?? []),
  ];
}

const clipped = (s: string) => (s.length > 240 ? s.slice(0, 239) + "…" : s);

/** One active worksheet projection, independent of what is folded or visible.
 * A plot's checks report the current worksheet, not a sampled study point. */
export function canvasXray(page: Page, p: Projection, id: string) {
  const root = inspectSelection(page, p, id);
  if (!root) return;
  const plot = page.plots.find((item) => item.id === id);
  const model = page.models?.find((item) => item.id === id);
  const regions = new Map(page.regions.map((r) => [r.id, r]));
  const rows = new Map<string, XrayRow>();
  const related = new Map(root.related.map((r) => [r.id, r]));

  function inputValue(key: string) {
    if (
      p.kinds[key] !== "quantity" ||
      regions.get(key)?.displayUnit ||
      p.errors.has(key)
    )
      return;
    const statement = p.statements.get(key);
    if (!statement || p.sources[statement.name]?.length !== 1) return;
    const quantity = p.solved.values.get(statement.name);
    if (quantity)
      return worksheetInputUnit(statement, quantity).format(quantity.value);
  }

  // Reuse the inspector's labels and quantities on the first hop. Resolve
  // further hops from the same projection without re-inspecting the page.
  function read(key: string) {
    const known = related.get(key);
    if (known) {
      const { label, value, pass, error } = known;
      return {
        label,
        value: inputValue(key) ?? value,
        ...(pass !== undefined ? { pass } : {}),
        ...(error ? { error } : {}),
      };
    }
    const row = worksheetReadout(p, key);
    const error = p.errors.get(key);
    const quantity =
      row?.kind === "value" && row.available
        ? p.solved.values.get(p.statements.get(key)!.name)
        : undefined;
    return {
      label: clipped(row?.label || p.texts[key] || "Unavailable"),
      value: quantity
        ? (inputValue(key) ??
          displayWorksheetValue(quantity, regions.get(key)?.displayUnit))
        : (row?.text ?? "Unavailable"),
      ...(row?.kind === "status" ? { pass: row.pass ?? null } : {}),
      ...(error ? { error: clipped(error) } : {}),
    };
  }
  function add(key: string, role: XrayRow["role"], direct: boolean) {
    if (key === id || rows.has(key)) return;
    rows.set(key, { id: key, role, direct, ...read(key) });
  }
  const upstream = new Set<string>();
  for (const link of root.related) {
    const role =
      link.relation === "input" && !model && p.kinds[link.id] === "equation"
        ? "equation"
        : link.relation;
    add(link.id, role, !plot || role !== "input" || plot.input === link.id);
    if (plot || model || link.relation === "input") upstream.add(link.id);
  }
  // Study requirements can constrain an intermediate value rather than the
  // plotted output. Include their sources, without changing the study.
  for (const key of [
    ...(plot?.study?.space?.requirements ?? []),
    ...(plot?.study?.surface?.requirements ?? []),
  ]) {
    add(key, "check", true);
    upstream.add(key);
  }
  // Sets form work queues and visited sets, so diamonds and cycles are safe.
  for (const key of upstream) {
    for (const source of Object.values(p.bindings[key] ?? {})) {
      if (source === id || upstream.has(source)) continue;
      upstream.add(source);
      add(source, p.kinds[source] === "quantity" ? "input" : "equation", false);
    }
  }

  // A plot displays values, it does not produce them. For models, follow
  // only the exposed outputs, never another branch of a shared input.
  if (!plot) {
    const roots = model?.outputs ?? [id];
    const affected = affectedRows(p, roots);
    for (const key of affected)
      add(key, p.kinds[key] === "constraint" ? "check" : "consumer", false);
    const direct = new Set(roots);
    for (const target of page.plots) {
      const sources = xrayPlotSources(target);
      if (!sources.some((key) => affected.has(key))) continue;
      const output = read(target.output);
      rows.set(target.id, {
        ...output,
        id: target.id,
        role: "plot",
        direct: sources.some((key) => direct.has(key)),
        label: clipped(output.label + " vs " + read(target.input).label),
      });
    }
  }
  const { context, kind, label, source } = root;
  return {
    id,
    context,
    kind,
    label,
    ...(source ? { value: inputValue(source.id) ?? source.value } : {}),
    ...(source?.error ? { error: source.error } : {}),
    ...(source?.pass !== undefined ? { pass: source.pass } : {}),
    rows: [...rows.values()],
  };
}
export type CanvasXray = NonNullable<ReturnType<typeof canvasXray>>;
