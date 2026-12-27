import { formatSummary } from "./equationDisplay.ts";
import { DEFAULT_NUMBER_FORMAT } from "../notebook/numberFormat.ts";
import { META, ownedRenderer } from "./canvasSchemas.ts";
import type { AssistantProposal } from "./assistant.ts";
import type { Point } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import type { SavedInvestigation } from "./savedInvestigations.ts";
import { sameJson } from "./immutableJson.ts";
import { VISUALIZATIONS, responseMark } from "./visualization.ts";
import { plotOutputs } from "./responsePlot.ts";
import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";

export type AssistantReviewChange = {
  id: string;
  kind: string;
  label: string;
  before: string | null;
  after: string | null;
  input?: string;
  effect?: boolean;
  failedCheck?: string;
  at?: Point;
  previousAt?: Point;
};

type Diff = AssistantProposal["diff"];
type Region = NonNullable<Diff["regions"][number]["before"]>;
type Input = NonNullable<Diff["models"][number]["before"]>["inputs"][number];

const short = (text: string) => {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > 100 ? line.slice(0, 99) + "…" : line;
};
const position = ({ x, y }: Point) => `(${Math.round(x)}, ${Math.round(y)})`;
const inputValue = (input: Input) => {
  if (input.binding?.kind === "reference")
    return "Linked to " + input.binding.reference.item;
  const value =
    input.binding?.kind === "value" ? input.binding.value : input.defaultValue;
  return value == null ? "Not set" : `${value} ${input.unit || ""}`.trim();
};
function worksheetValue(row: Region, other: Region | null) {
  if (row.text !== other?.text) return row.text;
  if (
    row.equationDisplay !== other.equationDisplay ||
    row.equationWidth !== other.equationWidth ||
    !sameJson(row.numberFormat, other.numberFormat)
  )
    return `${row.equationDisplay || "full"} · ${row.equationWidth ? row.equationWidth + " px" : "auto width"} · ${formatSummary(row.numberFormat)}`;
  if (row.diagnostic) return row.diagnostic;
  if (row.constraint) {
    const outcome = row.constraint.pass ? "Passes" : "Fails";
    return row.constraint.pass === other.constraint?.pass && row.quantity
      ? outcome + " · " + displayWorksheetValue(row.quantity, row.displayUnit)
      : outcome;
  }
  if (row.quantity) return displayWorksheetValue(row.quantity, row.displayUnit);
  return row.text;
}

// Put changed settings first so a bound edit is visible in the short review.
function investigationSummary(
  item: SavedInvestigation,
  old: SavedInvestigation | undefined,
  symbol: (id: string) => string | undefined,
) {
  const { name, note, ids, request: r } = item;
  const prior = old && !("pair" in old.request) ? old.request : undefined;
  const parts = [name];
  if (item.caseName !== old?.caseName || r.caseIndex !== prior?.caseIndex)
    parts.push(item.caseName ?? (r.caseIndex === 0 ? "Nominal" : "All cases"));
  if (!sameJson(ids, old?.ids))
    parts.push(ids.length + (ids.length === 1 ? " design" : " designs"));
  if ("pair" in r) {
    parts.push(
      "Crossover",
      r.pair.join(" vs "),
      r.mode + " " + (symbol(r.output) || r.output),
      (symbol(r.input) || r.input) + " " + r.low + "–" + r.high + " " + r.unit,
      ...(r.second
        ? [
            (symbol(r.second.input) || r.second.input) +
              " " +
              r.second.low +
              "–" +
              r.second.high +
              " " +
              r.second.unit,
            r.samples + " × " + r.second.samples + " samples",
            ...(r.held ?? []).map(
              (h) =>
                "Hold " +
                (symbol(h.input) || h.input) +
                " at " +
                h.value +
                " " +
                h.unit,
            ),
          ]
        : [r.samples + " initial samples"]),
    );
    if (r.target !== undefined)
      parts.push("target " + r.target + " " + (r.outputUnit ?? ""));
    if (note) parts.push(note);
    return parts.join(" · ");
  }
  if (r.samples !== prior?.samples) parts.push(r.samples + " draws");
  if (r.seed !== prior?.seed) parts.push("seed " + r.seed);
  if (r.corners !== prior?.corners)
    parts.push(r.corners ? "with extremes" : "no extremes");
  if (r.target && !sameJson(r.target, prior?.target))
    parts.push(
      (r.target.mode === "atLeast" ? "≥" : "≤") +
        r.target.value +
        (r.target.unit ?? ""),
    );
  if (
    "expansion" in r &&
    (!prior || !("expansion" in prior) || r.expansion !== prior.expansion)
  )
    parts.push(r.expansion * 100 + "% extra range");
  type Ranges = typeof r.ranges;
  function ranges(label: string, list: Ranges, previous?: Ranges) {
    for (const [i, axis] of list.entries()) {
      if (sameJson(axis, previous?.[i])) continue;
      const input = symbol(axis.input) || "input";
      parts.push(
        `${label} ${input} ${axis.low}–${axis.high} ${axis.unit ?? ""}`.trim(),
      );
    }
  }
  ranges("Deviation", r.ranges, prior?.ranges);
  if ("inputs" in r)
    ranges(
      "Bound",
      r.inputs,
      prior && "inputs" in prior && Array.isArray(prior.inputs)
        ? prior.inputs
        : undefined,
    );
  if (note) parts.push(note);
  return parts.join(" · ");
}

function problemSummary(
  item: EngineeringProblem,
  old: EngineeringProblem | null,
  symbol: (id: string) => string | undefined,
) {
  const { space, limits, stress, investigations } = item;
  const prior = old?.space;
  const label = (id: string) => symbol(id) ?? id;
  const values = (entries: Record<string, number>) =>
    Object.entries(entries)
      .map(([id, n]) => label(id) + " " + n)
      .join(", ");
  const parts: string[] = [];
  // Review text is short. Describe changed fields before unchanged context.
  if (!sameJson(item.discoveries, old?.discoveries)) {
    for (const d of item.discoveries ?? []) {
      const before = old?.discoveries?.find((e) => e.id === d.id);
      if (!sameJson(d, before)) {
        const v = d.view;
        const changes: string[] = [];
        if (!sameJson(v, before?.view)) {
          if (v) {
            changes.push("Axes " + v.order.map(label).join(", "));
            if (v.paused) changes.push("Scan paused");
            if (v.parent)
              changes.push(
                "From " +
                  v.parent.problem +
                  (v.parent.entry ? " / " + v.parent.entry : ""),
              );
            if (v.pin) changes.push("Pin " + values(v.pin));
            for (const [id, r] of Object.entries(v.focus))
              changes.push("Zoom " + label(id) + " " + r.low + " to " + r.high);
          } else changes.push("Remove saved view");
        }
        parts.push(
          "Discovery " + d.name,
          ...changes,
          label(d.live.objective),
          d.live.stress ? "Stress on" : "Stress off",
          "Inputs " + values(d.live.inputs),
          d.live.free.length
            ? "Auto " + d.live.free.map(label).join(", ")
            : "All held",
          "Limits " + (values(d.live.limits) || "none"),
          "Budget " + d.live.budget,
        );
      }
    }
    for (const d of old?.discoveries ?? [])
      if (!item.discoveries?.some((e) => e.id === d.id))
        parts.push("Remove discovery " + d.name);
  }
  if (!sameJson(item.system, old?.system)) {
    if (item.system) {
      const { relations, portTypes, variables } = item.system;
      parts.push(
        "System graph",
        ...relations
          .filter((r, i) => !sameJson(r, old?.system?.relations[i]))
          .map((r) =>
            [
              label(r.model),
              r.kind === "alternative" ? "can be replaced by" : r.kind,
              label(r.other),
            ].join(" "),
          ),
        ...portTypes
          .filter((t, i) => !sameJson(t, old?.system?.portTypes[i]))
          .map((t) => label(t.port) + " type " + t.type),
        ...variables
          .filter((v, i) => !sameJson(v, old?.system?.variables[i]))
          .map((v) => label(v.input) + " " + v.low + "–" + v.high),
        relations.length +
          " relations, " +
          portTypes.length +
          " types, " +
          variables.length +
          " conditional variables",
      );
    } else parts.push("No system rules");
  }
  if (!sameJson(investigations, old?.investigations)) {
    const entries = investigations ?? [];
    for (const entry of entries) {
      const previous = old?.investigations?.find((e) => e.id === entry.id);
      if (!sameJson(entry, previous))
        parts.push(investigationSummary(entry, previous, symbol));
    }
    parts.push(entries.length + " investigations");
  }
  if (item.name !== old?.name) parts.push(item.name);
  if (!sameJson(limits, old?.limits))
    parts.push(limits ? "Limits " + values(limits) : "No filters");
  if (!sameJson(stress, old?.stress))
    parts.push(
      stress
        ? [
            "Stress " + stress.samples + " draws",
            "seed " + stress.seed,
            stress.corners ? "with corners" : "without corners",
            stress.ranges.length +
              (stress.ranges.length === 1 ? " input" : " inputs"),
            ...stress.ranges
              .filter((r, i) => !sameJson(r, old?.stress?.ranges[i]))
              .map(({ input, low, high, unit }) =>
                `${label(input)} Δ ${low} to ${high} ${unit ?? ""}`.trim(),
              ),
          ].join(", ")
        : "No stress plan",
    );
  const goals = [space.objective, ...(space.objectives ?? [])];
  if (
    !sameJson(space.objective, prior?.objective) ||
    !sameJson(space.objectives, prior?.objectives)
  )
    parts.push(
      goals
        .map(
          (g) =>
            g.mode +
            " " +
            label(g.id) +
            (g.target !== undefined ? " at " + g.target : ""),
        )
        .join(", "),
    );
  if (!sameJson(space.variables, prior?.variables))
    parts.push(
      space.variables
        .filter((v, i) => !sameJson(v, prior?.variables[i]))
        .map((v) => label(v.id) + " " + v.low + "–" + v.high + " × " + v.steps)
        .join(", ") || space.variables.length + " variables",
    );
  if (!sameJson(space.requirements, prior?.requirements))
    parts.push(
      space.requirements.length
        ? "Checks " + space.requirements.map(label).join(", ")
        : "No checks",
    );
  if (!sameJson(space.cases, prior?.cases))
    parts.push(
      space.cases
        .filter((c, i) => !sameJson(c, prior?.cases[i]))
        .map((c) => c.name + " · " + values(c.inputs))
        .join(", ") ||
        (space.cases.length
          ? space.cases.length + " extra cases"
          : "Nominal only"),
    );
  if (!sameJson(space.constants, prior?.constants))
    parts.push(
      space.constants?.length
        ? "Fixed " + space.constants.map(label).join(", ")
        : "No constants",
    );
  if (!sameJson(space.uncertainty, prior?.uncertainty))
    parts.push(
      space.uncertainty
        ? space.uncertainty.samples + " draws, seed " + space.uncertainty.seed
        : "No draws",
    );
  if (!sameJson(space.focus, prior?.focus)) {
    const index = space.focus?.caseIndex;
    if (space.focus) parts.push(space.focus.view);
    if (space.focus?.check) parts.push("Overlay " + label(space.focus.check));
    parts.push(
      index === undefined
        ? "All cases"
        : index === 0
          ? "Nominal"
          : space.cases[index - 1].name,
    );
  }
  if (space.selected !== prior?.selected)
    parts.push(
      space.selected === undefined
        ? "Default point"
        : "Point #" + space.selected,
    );
  if (space.reference !== prior?.reference)
    parts.push(
      space.reference === undefined
        ? "No reference"
        : "Reference #" + space.reference,
    );
  if (!sameJson(space.selection, prior?.selection))
    parts.push(
      space.selection?.length
        ? "Selected " + space.selection.join(", ")
        : "No selected points",
    );
  return parts.join(" · ") || item.name;
}

/** Project the frozen proposal only. Captions can use known names, but never
 * infer identity from a name or rerun a computation on the current document. */
export function assistantReviewChanges(
  { diff }: Pick<AssistantProposal, "diff">,
  name?: (id: string) => string | undefined,
): AssistantReviewChange[] {
  const { canvas } = diff;
  const changes = new Map<string, AssistantReviewChange>();
  function add<T>(
    id: string,
    kind: string,
    label: string,
    before: T | null,
    after: T | null,
    describe: (value: T, other: T | null) => string,
  ) {
    const existing = changes.get(id);
    const change: AssistantReviewChange = {
      id,
      kind,
      label: short(label) || kind,
      before: before ? short(describe(before, after)) : null,
      after: after ? short(describe(after, before)) : null,
      ...(existing?.at && { at: existing.at }),
      ...(existing?.previousAt && { previousAt: existing.previousAt }),
    };
    changes.set(id, change);
    return change;
  }

  if (diff.worksheetFormat)
    add(
      META,
      "display",
      "Worksheet number format",
      diff.worksheetFormat.before ?? DEFAULT_NUMBER_FORMAT,
      diff.worksheetFormat.after ?? DEFAULT_NUMBER_FORMAT,
      formatSummary,
    );
  const symbols = new Map(
    diff.regions.map(({ id, before, after }) => [
      id,
      after?.name ?? before?.name,
    ]),
  );
  const symbol = (id: string) => symbols.get(id) || name?.(id);
  for (const { id, before, after } of diff.regions) {
    const row = after ?? before!;
    const kind =
      row.kind === "quantity"
        ? "input"
        : row.kind === "constraint"
          ? "check"
          : row.kind;
    const change = add(
      id,
      kind,
      kind === "check" ? row.text : row.name || row.text,
      before,
      after,
      worksheetValue,
    );
    if (
      before &&
      after &&
      before.text === after.text &&
      before.displayUnit === after.displayUnit &&
      (!sameJson(before.quantity, after.quantity) ||
        !sameJson(before.constraint, after.constraint) ||
        before.diagnostic !== after.diagnostic)
    )
      change.effect = true;
    if (after?.constraint?.pass === false)
      change.failedCheck = after.quantity
        ? displayWorksheetValue(after.quantity, after.displayUnit)
        : "Fails";
    if (before) change.previousAt = before.position;
    if (after) change.at = after.position;
  }
  for (const { id, before, after } of diff.models) {
    const prior = new Map(before?.inputs.map((input) => [input.id, input]));
    const inputs = (after ?? before!).inputs.filter(
      (item) => !after || !sameJson(item, prior.get(item.id)),
    );
    const label = (after ?? before!).label;
    const selected = new Set(inputs.map((input) => input.id));
    const change = add(
      id,
      "scalar model",
      label,
      before,
      after,
      (model, other) => {
        if (model.source && !sameJson(model.source, other?.source)) {
          const { rows, outputs } = model.source;
          const results = rows.filter((row) => outputs.includes(row.id));
          return [
            rows.length + (rows.length === 1 ? " equation" : " equations"),
            ...results.map((row) => row.text),
          ].join(" · ");
        }
        if (!inputs.length)
          return (
            model.requests.map((r) => r.result.status).join(" · ") ||
            model.label
          );
        return model.inputs
          .filter((input) => selected.has(input.id))
          .map((input) => input.label + " " + inputValue(input))
          .join(" · ");
      },
    );
    if (inputs.length === 1) change.input = inputs[0].id;
  }
  for (const {
    id,
    before,
    after,
    assignments,
    routes,
    replacements,
  } of canvas.scenarios) {
    // Keep optimized variables visible in the short review even when the
    // scenario also routes many ports. Full assignments stay in the diff.
    const targets = new Set(routes?.map((r) => r.target));
    const inputs = Object.entries(assignments ?? {})
      .filter(([id]) => !targets.has(id))
      .map(([, value]) => value);
    const summary = [
      ...inputs,
      ...(routes?.map(({ target }) => assignments?.[target]) ?? []),
    ].join(" · ");
    add(id, "scenario", (after ?? before!).label, before, after, (s) => {
      if (!s.active) return summary || "Saved alternative";
      if (replacements) return "Replace inputs · " + replacements.join(" · ");
      if (!summary) return "Working design";
      return (
        (targets.size
          ? targets.size + (targets.size === 1 ? " route" : " routes")
          : "Inputs") +
        " · " +
        summary
      );
    });
  }
  for (const { id, before, after } of canvas.liveViews ?? []) {
    add(
      id,
      "live view",
      (after ?? before!).view.title,
      before,
      after,
      ({ view, selectionBySource }, other) => {
        const prior = other?.view;
        const selection = selectionBySource.length
          ? selectionBySource
              .map(({ id, rows }) => {
                const label = symbol(id);
                return (
                  (label ? label + " · " : "") +
                  (rows.length === 1 ? "Row " : "Rows ") +
                  rows.slice(0, 4).join(", ") +
                  (rows.length > 4 ? "… (" + rows.length + " total)" : "")
                );
              })
              .join(" · ")
          : "Selection cleared";
        const panels = view.panels.map((p, index) => {
          if (p.kind === "search") {
            const change = canvas.problems?.find((c) => c.id === p.source);
            const problem = change?.after ?? change?.before;
            const entry = problem?.discoveries?.find((e) => e.id === p.entry);
            return [
              "Search",
              problem?.name ?? symbol(p.source) ?? p.source,
              entry?.name ?? p.entry ?? "worksheet",
            ].join(" · ");
          }
          if (
            (!prior && p.kind !== "custom") ||
            sameJson(p, prior?.panels[index])
          )
            return p.kind;
          if ("source" in p)
            return [p.kind, symbol(p.source) || p.title]
              .filter(Boolean)
              .join(" ");
          if (p.kind === "crossover")
            return [
              "crossover",
              symbol(p.crossover.metricId),
              "vs",
              symbol(p.crossover.sweepId),
              `(${p.crossover.series.length} series)`,
            ]
              .filter(Boolean)
              .join(" ");
          if (p.kind === "matrix")
            return ["matrix", symbol(p.matrix.problemId) || p.matrix.problemId]
              .filter(Boolean)
              .join(" ");
          if (p.kind === "mission")
            return [
              "mission",
              p.mission.mode === "state-space"
                ? `state-space (${p.mission.phases?.length ?? 0} phases)`
                : `${p.mission.energyStore} (${p.mission.segments.length} segments)`,
            ].join(" ");
          if (p.kind === "blueprint")
            return ["blueprint", p.blueprint.preset].join(" ");
          if (p.kind === "synthesizer")
            return [
              "synthesizer",
              symbol(p.synthesizer.objectiveId) || p.synthesizer.objectiveId,
              `(${p.synthesizer.catalogs.length} catalog${p.synthesizer.catalogs.length === 1 ? "" : "s"})`,
            ].join(" ");
          if (p.kind === "external") {
            const inCount = Object.keys(p.external.inputBindings).length;
            const outCount = Object.keys(p.external.outputBindings).length;
            return [
              "external",
              `${p.external.adapterId}@${p.external.adapterVersion}`,
              `(${inCount} in, ${outCount} out${p.external.cachedReceipt ? ", cached" : ""})`,
            ].join(" ");
          }
          const q = p.query;
          return [
            p.kind,
            p.title,
            p.kind === "custom"
              ? p.visual.layers
                  .map((layer) =>
                    [layer.mark, "c" + layer.y + " vs c" + layer.x, layer.color]
                      .filter(Boolean)
                      .join(" "),
                  )
                  .join(", ")
              : p.kind === "table"
                ? ""
                : "c" + (p.y ?? 1) + " vs c" + (p.x ?? 0),
            symbol(q.source),
            q.join?.method,
            q.model ? symbol(q.model.output) || "model" : "",
            q.derive?.map((d) => d.name + " = " + d.formula).join(", "),
            q.normalize?.method,
            q.filter
              ? "c" + q.filter.column + " " + q.filter.op + " " + q.filter.value
              : "",
            q.group?.op,
            q.sort ? "sorted" : "",
          ]
            .filter(Boolean)
            .join(" ");
        });
        return [
          prior && view.title !== prior.title ? view.title : "",
          prior && !sameJson(selectionBySource, other?.selectionBySource)
            ? selection
            : "",
          view.width + " × " + view.height,
          view.columns + (view.columns === 1 ? " column" : " columns"),
          ...panels,
          !prior && selectionBySource.length ? selection : "",
        ]
          .filter(Boolean)
          .join(" · ");
      },
    );
  }
  for (const { id, before, after } of canvas.problems ?? []) {
    add(
      id,
      "engineering problem",
      (after ?? before!).name,
      before,
      after,
      (item, old) => problemSummary(item, old, symbol),
    );
  }
  for (const { id, before, after } of canvas.investigations ?? []) {
    add(
      id,
      "investigation",
      (after ?? before!).name,
      before,
      after,
      ({ study }) =>
        [
          study.views.map((v) => v.title || v.kind).join(", ") || "Table",
          study.selectedRows?.length
            ? "Rows " +
              study.selectedRows.slice(0, 5).join(", ") +
              (study.selectedRows.length > 5
                ? "… (" + study.selectedRows.length + " total)"
                : "")
            : "All rows",
          (study.annotations?.length ?? 0) + " notes",
        ].join(" · "),
    );
  }
  for (const { id, before, after } of canvas.indexedBindings ?? []) {
    add(
      id,
      "Live CSV quantity",
      (after ?? before!).name,
      before,
      after,
      ({ metric, source, dataset }) => {
        const inputs = ["c" + metric.column];
        if ("x" in metric) inputs.push("x=c" + metric.x);
        if ("at" in metric) inputs.push("at=" + metric.at);
        return (
          metric.op + "(" + inputs.join(", ") + ") · " + (source || dataset)
        );
      },
    );
  }
  for (const { id, before, after } of canvas.indexedViews ?? []) {
    const analysisChanged = !sameJson(before?.analysis, after?.analysis);
    const viewChanged = !sameJson(before?.view ?? null, after?.view ?? null);
    const linksChanged = !sameJson(before?.links, after?.links);
    add(
      id,
      linksChanged
        ? "Linked CSV analysis"
        : analysisChanged
          ? "Indexed CSV analysis"
          : "Indexed CSV view",
      (after ?? before!).name,
      before,
      after,
      ({ view, xHeader, yHeader, analysis, links }) => {
        const parts: string[] = [];
        if (linksChanged) {
          if (!links) parts.push("Independent");
          else {
            if (links.ids.length > 1)
              parts.push(links.ids.length + " linked views");
            const choice = links.selection;
            if (choice) {
              if ("row" in choice) parts.push("Source row " + choice.row);
              else if ("keys" in choice)
                parts.push(
                  choice.keys.length
                    ? "Group " + JSON.stringify(choice.keys)
                    : "All matching rows",
                );
              else
                parts.push(
                  "c" + choice.x + " " + choice.xRange.join("–"),
                  "c" + choice.y + " " + choice.yRange.join("–"),
                );
            } else if (links.driver) parts.push("Filtered by linked selection");
            else parts.push("No selection");
          }
        }
        if (viewChanged)
          parts.push(
            view
              ? `${yHeader} vs ${xHeader} · Rows ${view.start}–${view.end}`
              : "Table",
          );
        if (analysisChanged) {
          if (!analysis) parts.push("No analysis");
          else {
            const { columns, join, model, derive, filters, group, visual } =
              analysis;
            if (join)
              parts.push(
                join.method +
                  " join on c" +
                  join.left +
                  " with " +
                  join.source +
                  " column " +
                  join.right +
                  ", returning " +
                  join.columns.join(", "),
              );
            if (model)
              parts.push(
                "Predict " +
                  model.output +
                  " using c" +
                  model.column +
                  (model.unit ? " " + model.unit : "") +
                  " for " +
                  model.input,
              );
            parts.push(
              visual
                ? visual.layers.map((l) => l.mark).join(" + ")
                : "Results table",
            );
            if (group)
              parts.push(
                group.op +
                  "(c" +
                  group.column +
                  ")" +
                  (group.by.length
                    ? " by " + group.by.map((i) => "c" + i).join(", ")
                    : ""),
              );
            for (const f of filters ?? [])
              parts.push(
                "c" + f.column + " " + f.op + " " + JSON.stringify(f.value),
              );
            for (const d of derive ?? [])
              parts.push(d.name + " = " + d.formula);
            parts.push("Columns " + columns.map((c) => c + 1).join(", "));
          }
        }
        return parts.join(" · ");
      },
    );
  }
  for (const { id, before, after } of canvas.csvViews ?? []) {
    add(
      id,
      "CSV view",
      (after ?? before!).name,
      before,
      after,
      ({ view, headers }) => {
        if (!view) return "Table";
        const kind = VISUALIZATIONS[view.kind].label;
        const x = headers[view.xColumn];
        if (view.kind === "histogram") {
          const count =
            view.bins === undefined
              ? "Auto bins"
              : view.bins + (view.bins === 1 ? " bin" : " bins");
          return `${kind} · ${count} · Column ${view.xColumn + 1} · ${x}`;
        }
        const y = view.yColumn!;
        return `${kind} · Columns ${y + 1} vs ${view.xColumn + 1} · ${headers[y]} vs ${x}`;
      },
    );
  }
  for (const {
    id,
    before,
    after,
    previousSettings,
    nextSettings,
  } of canvas.plots) {
    const plot = after ?? before!;
    const x = symbol(plot.input),
      y = symbol(plot.output);
    add(
      id,
      "plot",
      x && y ? `${y} vs ${x}` : name?.(id) || "Response plot",
      before,
      after,
      (p) => {
        const lines = plotOutputs(p).map((key, i) =>
          [symbol(key) || "Line " + (i + 1), p.lineColors?.[key]]
            .filter(Boolean)
            .join(" "),
        );
        const configuration = p === after ? nextSettings : previousSettings;
        const summary: string[] = [];
        const other = p === after ? before : after;
        const saved = p.study?.investigations ?? [];
        const previousInvestigations = other?.study?.investigations ?? [];
        if (!sameJson(saved, previousInvestigations)) {
          const prior = new Map(
            previousInvestigations.map((entry) => [entry.id, entry]),
          );
          const changed = saved.flatMap((item) => {
            const old = prior.get(item.id);
            return sameJson(item, old)
              ? []
              : [investigationSummary(item, old, symbol)];
          });
          summary.push(
            [
              saved.length +
                (saved.length === 1 ? " investigation" : " investigations"),
              ...changed,
            ].join(" · "),
          );
        }
        if (p.study?.space) {
          const s = p.study.space;
          const previous = before?.study?.space;
          const next = after?.study?.space;
          // Keep a view-only proposal visible in the short review, even
          // when a long list of goals or cases would fill the entire line.
          const changedView =
            previous &&
            next &&
            !sameJson(previous.focus ?? null, next.focus ?? null);
          const focus = s.focus
            ? [
                s.focus.view,
                s.focus.caseIndex === undefined
                  ? "all cases"
                  : s.focus.caseIndex === 0
                    ? "nominal"
                    : s.cases[s.focus.caseIndex - 1].name,
                s.focus.check &&
                  "margin " + (symbol(s.focus.check) || s.focus.check),
              ]
                .filter(Boolean)
                .join(" · ")
            : "";
          summary.push(
            [
              "Design space",
              changedView ? focus || "default view" : "",
              ...[s.objective, ...(s.objectives ?? [])].map(
                (goal) =>
                  goal.mode +
                  " " +
                  symbol(goal.id) +
                  (goal.target !== undefined ? " at " + goal.target : ""),
              ),
              ...(s.uncertainty
                ? [
                    "Uniform uncertainty " +
                      s.uncertainty.ranges
                        .map((r) => symbol(r.id) + " " + r.low + "–" + r.high)
                        .join(", ") +
                      " × " +
                      s.uncertainty.samples +
                      " draws, seed " +
                      s.uncertainty.seed,
                  ]
                : []),
              s.variables
                .map(
                  (v) =>
                    symbol(v.id) +
                    " " +
                    v.low +
                    "–" +
                    v.high +
                    " × " +
                    v.steps +
                    (v.samples ? " (custom spacing)" : ""),
                )
                .join(", ") + " (base units)",
              s.requirements.length + " checks",
              ...(s.constants?.length
                ? [
                    "Constants " +
                      s.constants.map((id) => symbol(id) ?? id).join(", "),
                  ]
                : []),
              ...s.cases.map(
                (c) =>
                  c.name +
                  " · " +
                  Object.entries(c.inputs)
                    .map(([id, value]) => (symbol(id) ?? id) + " " + value)
                    .join(", "),
              ),
              changedView ? "" : focus,
              s.selected !== undefined ? "point #" + s.selected : "",
              s.reference !== undefined ? "reference #" + s.reference : "",
              s.selection?.length
                ? s.selection.length +
                  " selected points · " +
                  s.selection
                    .slice(0, 8)
                    .map((i) => "#" + i)
                    .join(", ") +
                  (s.selection.length > 8 ? "…" : "")
                : "",
            ]
              .filter(Boolean)
              .join(" · "),
          );
        }
        if (p.study?.surface) {
          const s = p.study.surface;
          summary.push(
            "Design map · " +
              (symbol(s.input) || "second input") +
              " · " +
              s.resolution +
              " × " +
              s.resolution +
              (s.requirements
                ? " · " + s.requirements.length + " selected checks"
                : "") +
              (s.contours
                ? " · contours " + (s.levels?.join(", ") ?? "auto")
                : " · no contours") +
              (s.point
                ? " · point " + s.point.join(", ") + " (base units)"
                : ""),
          );
        }
        if (p.study?.instruments)
          summary.push(
            "Components · " +
              p.study.instruments.marks.length +
              " marks · " +
              p.study.instruments.sliders.length +
              " sliders",
          );

        if (configuration) {
          const {
            settings: { low, high, view },
            inputUnit,
          } = configuration;
          const range = (a: number, b: number, unit: string | null) =>
            `${a}–${b} ${unit || ""}`.trim();
          if (view?.designs) summary.push("Designs · Scenario bars");
          if (view?.mark || view?.marks) {
            summary.push(VISUALIZATIONS[view.mark ?? "line"].label);
            for (const [index, key] of plotOutputs(p).entries()) {
              if (view.marks?.[key])
                summary.push(
                  (symbol(key) || "Series " + (index + 1)) +
                    " " +
                    VISUALIZATIONS[responseMark(p, key)].label,
                );
            }
          }
          summary.push(
            view?.layout === "stacked" || view?.designs
              ? "Stacked"
              : view
                ? "Shared"
                : "Auto-fit",
          );
          summary.push("x " + range(low, high, inputUnit));
          if (view?.xScale) summary.push("Log x");
          if (view?.yScale) summary.push("Log y");
          if (view?.yRange)
            summary.push(
              "y " + range(...view.yRange, configuration.outputUnit),
            );
          if (view?.measurements) {
            const { dataset, xColumn, yColumn } = view.measurements;
            summary.push(
              `${configuration.datasetName || symbol(dataset) || "CSV"} columns ${xColumn + 1}, ${yColumn + 1}`,
            );
          }
        }
        return [
          ...summary,
          lines.join(", "),
          p.mathFolded ? "Math folded" : "Math shown",
        ].join(" · ");
      },
    );
  }
  for (const { id, before, after } of canvas.worksheetModels) {
    // A changed check on a folded card is already listed against the original
    // requirement. It does not mean the model interface itself was edited.
    if (
      before &&
      after &&
      sameJson({ ...before, checks: after.checks }, after) &&
      after.checks.some((check) => changes.has(check.id))
    )
      continue;
    add(id, "model", (after ?? before!).name, before, after, (m) => {
      const passing = m.checks.filter((c) => c.pass).length;
      return [
        m.folded ? "Folded" : "Expanded",
        m.appearance.exterior.kind,
        m.appearance.icon,
        m.appearance.shape,
        m.checks.length ? `${passing}/${m.checks.length} checks passed` : "",
      ]
        .filter(Boolean)
        .join(" · ");
    });
  }
  for (const { id, before, after } of canvas.drawings) {
    const mark = (after ?? before!).mark;
    add(id, "drawing", mark.text || mark.kind, before, after, ({ mark }) =>
      [mark.kind, mark.color, mark.width + " px", mark.text]
        .filter(Boolean)
        .join(" · "),
    );
  }
  for (const { id, before, after } of canvas.referenceImages) {
    const item = after ?? before!;
    add(id, "reference image", item.name, before, after, (img) =>
      [
        `${Math.round(img.width)}×${Math.round(img.height)} px`,
        img.locked ? "locked" : "",
        img.opacity < 1 ? `${Math.round(img.opacity * 100)}% opacity` : "",
        img.attachedStrokeCount ? `${img.attachedStrokeCount} markup` : "",
        img.note || "",
      ]
        .filter(Boolean)
        .join(" · "),
    );
  }
  for (const { id, before, after } of canvas.derivations) {
    const item = after ?? before!;
    add(id, "derivation", item.intent.slice(0, 60), before, after, (drv) =>
      [
        `${drv.sources.length} source(s) → ${drv.targets.length} target(s)`,
        drv.isStale ? "stale" : "current",
      ].join(" · "),
    );
  }
  for (const { before, after } of canvas.analyses) {
    const item = after ?? before!;
    add(
      item.object,
      "analysis",
      item.label || "Analysis",
      before,
      after,
      (m) => m.label || "Analysis",
    );
  }
  if (canvas.scene) {
    const left = new Map(canvas.scene.before.groups.map((g) => [g.id, g]));
    const right = new Map(canvas.scene.after.groups.map((g) => [g.id, g]));
    for (const id of new Set([...left.keys(), ...right.keys()])) {
      const a = left.get(id) ?? null,
        b = right.get(id) ?? null;
      if (!sameJson(a, b))
        add(id, "group", (b ?? a!).name, a, b, (g, other) => {
          const { calculation } = g;
          if (!calculation) return `${g.members.length} members · ${g.layout}`;
          const previous = other?.calculation;
          const labels = g.members
            .filter(
              (member) =>
                calculation.descriptions[member] !==
                previous?.descriptions[member],
            )
            .map(
              (member) =>
                `${symbol(member) || `Row ${g.members.indexOf(member) + 1}`}: ${calculation.descriptions[member] ?? "no description"}`,
            );
          const sections = calculation.sections
            .filter((section, i) => !sameJson(section, previous?.sections[i]))
            .map(
              ({ name, collapsed, members }) =>
                `${collapsed ? "Collapsed" : "Expanded"} ${name} (${members.length})`,
            );
          return [
            ...(other && g.name !== other.name ? [g.name] : []),
            ...(!!other?.collapsed !== !!g.collapsed
              ? [g.collapsed ? "Summary" : "Show work"]
              : []),
            ...(!sameJson(
              calculation.important ?? [],
              previous?.important ?? [],
            )
              ? [
                  `Important: ${calculation.important?.map((id) => symbol(id) || id).join(", ") || "automatic"}`,
                ]
              : []),
            ...sections,
            ...labels,
            ...(!sameJson(calculation.narrative, previous?.narrative)
              ? calculation.narrative?.length
                ? calculation.narrative.map(
                    (b) =>
                      `${b.kind} after ${symbol(b.row) || b.row}: ${b.text}${b.values?.length ? " · " + b.values.join(", ") : ""}${b.target ? " → " + b.target : ""}`,
                  )
                : ["No narrative"]
              : []),
            `${g.members.length} members · ${g.layout}`,
          ].join(" · ");
        });
    }
  }
  // Placement entries use representation IDs, including for a newly added
  // drawing or independent model. Merge them into the semantic object once.
  for (const { before, after } of canvas.objects) {
    const item = after ?? before!;
    // Worksheet positions are already included under their semantic IDs.
    if (
      "renderer" in item &&
      typeof item.renderer === "string" &&
      ownedRenderer(item.renderer)
    )
      continue;
    const id =
      "object" in item && typeof item.object === "string"
        ? item.object
        : item.id;
    const change =
      changes.get(id) ??
      add(id, "placement", name?.(id) || "Canvas object", before, after, (m) =>
        position(m.at),
      );
    if (before) change.previousAt = before.at;
    if (after) change.at = after.at;
  }
  for (const change of changes.values()) {
    if (change.before !== change.after) continue;
    const moved =
      change.at && change.previousAt && !sameJson(change.at, change.previousAt);
    change.before = moved
      ? position(change.previousAt!)
      : "Current " + change.kind;
    change.after = moved ? position(change.at!) : "Updated " + change.kind;
  }
  // Show the editable source first, then additions and downstream effects.
  const priority = (change: AssistantReviewChange) =>
    change.effect ? 2 : change.before === null ? 1 : 0;
  return [...changes.values()].sort((a, b) => priority(a) - priority(b));
}
