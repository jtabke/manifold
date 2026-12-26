import { useMemo, useState } from "react";
import type { Page } from "../document";
import { panelFor, type LivePanel, type LiveView } from "../liveView";
import { describeLiveQuery, liveTable, type LiveQuery } from "../liveTable";
import {
  defaultCustomVisual,
  validateCustomVisual,
  type CustomVisualSpec,
} from "../customVisual";
import { CustomVisual, CustomVisualEditor } from "./CustomVisual";
import { project } from "../worksheetProjection";
import { worksheetReadout } from "../worksheetReadout";
import { sourceOf, studyTitle } from "../investigations";
import { Column, columnLabels, LiveQueryEditor } from "./LiveQueryEditor";

export const viewKinds = {
  value: "Value or note",
  plot: "Response",
  map: "Design map",
  space: "Design space",
  search: "Live search",
  crossover: "Crossover",
  matrix: "Decision matrix",
  mission: "Duty cycle",
  blueprint: "2D Blueprint",
  synthesizer: "BOM Synthesizer",
  external: "External compute",
  instruments: "Components",
  goal: "Goal seek",
  custom: "Custom visual",
  table: "Table",
  scatter: "Scatter",
  line: "Line",
  bar: "Bar",
};
function VisualPreview({
  page,
  query,
  spec,
}: {
  page: Page;
  query: LiveQuery;
  spec: CustomVisualSpec;
}) {
  const result = useMemo(() => {
    try {
      const data = liveTable(page, query);
      validateCustomVisual(spec, data.headers.length);
      return data;
    } catch (error) {
      return (error as Error).message;
    }
  }, [page, query, spec]);
  const [selected, select] = useState<LiveView["selection"]>();
  if (typeof result === "string") return <small>{result}</small>;
  return (
    <div className="lv-panel lv-preview">
      <CustomVisual
        table={result}
        spec={spec}
        selection={selected}
        select={select}
      />
    </div>
  );
}
export const binding = (panel: LivePanel) =>
  "query" in panel
    ? panel.query.source
    : panel.kind === "crossover"
      ? panel.crossover.metricId
      : panel.kind === "matrix"
        ? panel.matrix.problemId
        : panel.kind === "mission"
          ? (panel.mission.massId ??
            panel.mission.problemId ??
            panel.mission.segments[0]?.id ??
            "mission")
          : panel.kind === "blueprint"
            ? (panel.blueprint.diskAreaId ??
              panel.blueprint.widthId ??
              panel.blueprint.preset)
            : panel.kind === "synthesizer"
              ? panel.synthesizer.objectiveId
              : panel.kind === "external"
                ? (Object.values(panel.external.outputBindings)[0] ??
                  Object.values(panel.external.inputBindings)[0] ??
                  panel.external.adapterId)
                : panel.source;
export function sourceLabel(page: Page, id: string) {
  const problem = page.problems?.find((p) => p.id === id);
  if (problem) return problem.name;
  const region = page.regions.find((r) => r.id === id);
  if (!region && !page.plots.some((p) => p.id === id)) return "Study removed";
  if (!region || region.data) return studyTitle(page, sourceOf(page, id));
  const p = project(page);
  return (
    worksheetReadout(p, id)?.label ||
    region.label ||
    p.texts[id]?.slice(0, 65) ||
    "Untitled note"
  );
}

type Props = {
  page: Page;
  view: LiveView;
  edit: string | null;
  save: (v: LiveView) => void;
  cancel: () => void;
  error: string;
};
function specPanelSummary(page: Page, panel: LivePanel): string | undefined {
  switch (panel.kind) {
    case "external":
      return `Adapter ${panel.external.adapterId}@${panel.external.adapterVersion} · ${Object.keys(panel.external.inputBindings).length} inputs · ${Object.keys(panel.external.outputBindings).length} outputs`;
    case "crossover":
      return `${viewKinds.crossover} · ${panel.crossover.series.length} series`;
    case "matrix":
      return `${viewKinds.matrix} · ${sourceLabel(page, panel.matrix.problemId)}`;
    case "mission":
      return `${viewKinds.mission} · ${
        panel.mission.mode === "state-space"
          ? `${panel.mission.states?.length ?? 0} states · ${panel.mission.phases?.length ?? 0} phases`
          : `${panel.mission.segments.length} segments`
      }`;
    case "blueprint":
      return `${viewKinds.blueprint} · ${panel.blueprint.preset}`;
    case "synthesizer":
      return `${viewKinds.synthesizer} · ${panel.synthesizer.catalogs.length} catalogs`;
    default:
      return undefined;
  }
}

export function LiveViewEditor({
  page,
  view,
  edit,
  save,
  cancel,
  error,
}: Props) {
  const sources = [
    ...page.regions.filter((r) => !r.liveView),
    ...page.plots,
    ...(page.problems ?? []),
  ];
  const [layout, setLayout] = useState(view);
  const [panel, setPanel] = useState<LivePanel | undefined>(() =>
    edit === null
      ? undefined
      : (view.panels.find((p) => p.id === edit) ??
        (sources.length ? panelFor(page, sources[0].id) : undefined)),
  );
  const [span, setSpan] = useState(panel?.span?.toString() ?? "");
  const id = panel && binding(panel);
  const specSummary = panel && specPanelSummary(page, panel);
  const plot = page.plots.find((p) => p.id === id);
  const problem = page.problems?.find((p) => p.id === id);
  const kinds: LivePanel["kind"][] =
    panel && "query" in panel
      ? ["table", "scatter", "line", "bar", "custom"]
      : specSummary
        ? [panel.kind]
        : panel?.kind === "search"
          ? ["search"]
          : plot
            ? ["plot", "goal", "map", "space", "instruments"]
            : ["value"];
  const available = (kind: LivePanel["kind"]) =>
    kind === "space"
      ? !!plot?.study?.space
      : kind === "map"
        ? !!plot?.study?.surface
        : kind === "instruments"
          ? !!plot?.study?.instruments
          : true;
  const chart =
    panel &&
    "query" in panel &&
    panel.kind !== "table" &&
    panel.kind !== "custom"
      ? panel
      : undefined;
  let columns: string[] = [];
  if (panel && "query" in panel)
    try {
      columns = columnLabels(describeLiveQuery(page, panel.query));
    } catch {
      /* Pending formula. Recover the axes on save. */
    }
  const submit = () => {
    if (edit === null) {
      save(layout);
      return;
    }
    if (!panel) return;
    const next = { ...panel };
    if (!next.title?.trim()) delete next.title;
    if (span) next.span = Number(span);
    else delete next.span;
    save({
      ...view,
      panels: edit
        ? view.panels.map((p) => (p.id === edit ? next : p))
        : [...view.panels, next],
    });
  };
  return (
    <form
      className="lv-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="lv-scroll">
        {edit === null ? (
          <div className="lv-fields">
            <label className="lv-wide">
              View title
              <input
                autoFocus
                required
                maxLength={160}
                value={layout.title}
                onChange={(e) =>
                  setLayout({ ...layout, title: e.target.value })
                }
              />
            </label>
            {(["width", "height", "columns"] as const).map((key) => (
              <label key={key}>
                {key[0].toUpperCase() + key.slice(1)}
                <input
                  type="number"
                  required
                  min={key === "width" ? 320 : key === "height" ? 220 : 1}
                  value={layout[key] || ""}
                  onChange={(e) =>
                    setLayout({ ...layout, [key]: Number(e.target.value) })
                  }
                />
              </label>
            ))}
            <small className="lv-wide">
              Panels wrap to fit the view. Use the corner grip to resize on the
              canvas.
            </small>
          </div>
        ) : panel ? (
          <>
            <div className="lv-fields">
              <label className="lv-wide">
                Panel title
                <input
                  maxLength={160}
                  placeholder={sourceLabel(page, id!)}
                  value={panel.title ?? ""}
                  onChange={(e) =>
                    setPanel({ ...panel, title: e.target.value })
                  }
                />
              </label>
              {specSummary ? (
                <small className="lv-wide">{specSummary}</small>
              ) : (
                <>
                  <label>
                    Source
                    <select
                      value={id}
                      onChange={(e) => {
                        const replacement = panelFor(page, e.target.value);
                        if (panel.kind === "custom" && "query" in replacement) {
                          setPanel({
                            ...panel,
                            query: { ...panel.query, source: e.target.value },
                          });
                          return;
                        }
                        if (
                          panel.kind === "goal" &&
                          replacement.kind === "plot"
                        ) {
                          setPanel({ ...panel, source: e.target.value });
                          return;
                        }
                        setPanel({
                          ...replacement,
                          id: panel.id,
                          title: panel.title,
                        });
                      }}
                    >
                      {panel.kind === "search" && !problem && (
                        <option value={id} disabled>
                          Study removed
                        </option>
                      )}
                      {sources.map((s) => (
                        <option key={s.id} value={s.id}>
                          {"space" in s ? "Study · " : ""}
                          {sourceLabel(page, s.id)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {panel.kind === "search" ? (
                    <label>
                      Start from
                      <select
                        value={panel.entry ?? ""}
                        disabled={!problem}
                        onChange={(e) => {
                          const { entry: _entry, ...base } = panel;
                          setPanel(
                            e.target.value
                              ? { ...base, entry: e.target.value }
                              : base,
                          );
                        }}
                      >
                        <option value="">Worksheet</option>
                        {panel.entry &&
                          !problem?.discoveries?.some(
                            (entry) => entry.id === panel.entry,
                          ) && (
                            <option value={panel.entry} disabled>
                              Discovery removed
                            </option>
                          )}
                        {problem?.discoveries?.map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <label>
                      Display
                      <select
                        value={panel.kind}
                        onChange={(e) => {
                          const kind = e.target.value;
                          if ("query" in panel) {
                            const base = {
                              query: panel.query,
                              id: panel.id,
                              title: panel.title,
                            };
                            if (kind === "custom") {
                              const visual = defaultCustomVisual(
                                columns.length,
                              );
                              if (chart && visual.layers[0]) {
                                const first = visual.layers[0];
                                first.x = chart.x ?? 0;
                                first.y = chart.y ?? 1;
                                first.mark =
                                  chart.kind === "bar" || chart.kind === "line"
                                    ? chart.kind
                                    : "point";
                              }
                              setPanel({ ...base, kind, visual });
                            }
                            if (kind === "table") setPanel({ ...base, kind });
                            if (
                              kind === "line" ||
                              kind === "bar" ||
                              kind === "scatter"
                            )
                              setPanel({ ...(chart ?? base), kind });
                          } else if (
                            "source" in panel &&
                            (kind === "plot" ||
                              kind === "goal" ||
                              kind === "map" ||
                              kind === "space" ||
                              kind === "instruments")
                          )
                            setPanel({ ...panel, kind });
                        }}
                      >
                        {kinds.map((k) => (
                          <option disabled={!available(k)} value={k} key={k}>
                            {viewKinds[k]}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </>
              )}
              <label>
                Panel span
                <input
                  title="Number of columns to fill, limited by the view width"
                  placeholder="Automatic"
                  type="number"
                  min="1"
                  value={span}
                  onChange={(e) => setSpan(e.target.value)}
                />
              </label>
              {panel.kind === "goal" ? (
                <small className="lv-wide">
                  Drag a target on the primary response to find an input in the
                  plot range. Preview the change before applying it.
                </small>
              ) : (
                !specSummary &&
                plot &&
                (!plot.study?.surface || !plot.study?.instruments) && (
                  <small className="lv-wide">
                    Save a map or components in the plot’s investigation to use
                    them here.
                  </small>
                )
              )}
              {chart && (
                <>
                  <Column
                    label="X axis"
                    columns={columns}
                    value={chart.x ?? 0}
                    change={(x) => setPanel({ ...chart, x })}
                  />
                  <Column
                    label="Y axis"
                    columns={columns}
                    value={chart.y ?? 1}
                    change={(y) => setPanel({ ...chart, y })}
                  />
                </>
              )}
            </div>
            {panel.kind === "custom" && (
              <div className="lv-compose">
                <VisualPreview
                  page={page}
                  query={panel.query}
                  spec={panel.visual}
                />
                <CustomVisualEditor
                  columns={columns}
                  spec={panel.visual}
                  change={(visual) => setPanel({ ...panel, visual })}
                />
              </div>
            )}
            {"query" in panel && (
              <LiveQueryEditor
                page={page}
                query={panel.query}
                change={(query) => setPanel({ ...panel, query })}
              />
            )}
          </>
        ) : (
          <small>Add a worksheet value, note, plot or CSV first.</small>
        )}
      </div>
      {error && <div role="alert">{error}</div>}
      <div className="lv-submit">
        <button type="button" onClick={cancel}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={edit !== null && (!panel || !available(panel.kind))}
        >
          {edit === null ? "Save layout" : "Save panel"}
        </button>
      </div>
    </form>
  );
}
