import { useCandidateInvestigation } from "./CandidateLink";
import { useState, useMemo } from "react";

import type { Page } from "../document";
import {
  designSpaceOptions,
  evaluateDesignSpace,
  projectDesignCase,
  type DesignSpace,
  type DesignSpaceResult,
} from "../designSpace";
import { DesignSetup } from "./DesignSetup";
import { fmt, display } from "./designFormatting";
import { TradeoffChart } from "./DesignTradeoffs";
import { UncertaintyResults } from "./DesignUncertainty";
import { refinement } from "../designRefinement";
import "../styles/designSpace.css";

import { PointDetails, RankedDesigns } from "./DesignDetails";
import { DesignLens } from "./DesignLens";
import { useDesignPreview } from "./useDesignPreview";
import { MapGrid } from "./DesignMap";
import {
  DesignPointComparison,
  DesignSelectionSummary,
} from "./DesignPointComparison";
import { DesignDiagnosis } from "./DesignDiagnosis";
import { DesignProbe, probeCase } from "./DesignProbe";
import {
  SlidersHorizontal,
  MousePointer2,
  BoxSelect,
  Sliders,
  Grid2X2,
  ChartScatter,
  PanelsTopLeft,
  ChartNoAxesColumn,
} from "lucide-react";
import "../styles/designExplorer.css";
type Options = ReturnType<typeof designSpaceOptions>;
type Props = {
  page: Page;
  space: DesignSpace;
  studyPlot?: string;
  change: (space: DesignSpace) => void;
  readOnly?: boolean;
  editing?: boolean;
  hold?: (active: boolean) => void;
  setup?: (value: boolean) => void;
};
export function DesignSpaceView({
  studyPlot,
  page,
  space,
  change,
  readOnly,
  editing,
  hold,
  setup,
}: Props) {
  const [preview, stage] = useState<DesignSpace>();
  const active = preview ?? space;
  const options = useMemo(() => designSpaceOptions(page), [page]);
  if (editing)
    return (
      <div className="ds">
        <DesignSetup
          page={page}
          options={options}
          initial={space}
          run={change}
          cancel={() => setup?.(false)}
        />
      </div>
    );
  let result: DesignSpaceResult;
  try {
    result = evaluateDesignSpace(page, active);
  } catch (e) {
    return (
      <div role="alert">
        {(e as Error).message}{" "}
        {preview ? (
          <button
            onClick={() => {
              stage(undefined);
              hold?.(false);
            }}
          >
            Discard trial
          </button>
        ) : (
          !readOnly && (
            <button onClick={() => setup?.(true)}>Edit search</button>
          )
        )}
      </div>
    );
  }
  return (
    <div className="ds">
      <Results
        key={JSON.stringify([
          space.variables.map((v) => v.id),
          space.cases,
          space.objective,
          space.objectives,
          space.uncertainty,
          space.requirements,
        ])}
        {...{ page, options, result, readOnly, setup, studyPlot }}
        space={active}
        change={preview ? stage : change}
        preview={!!preview}
        stage={(next) => {
          stage(next);
          hold?.(!!next);
        }}
        accept={() => {
          if (preview) {
            change(preview);
            stage(undefined);
            hold?.(false);
          }
        }}
      />
    </div>
  );
}
type Panel =
  | "Point"
  | "Why"
  | "Ranked"
  | "Compare"
  | "Selection"
  | "Uncertainty";
function Results({
  studyPlot,
  preview,
  stage,
  accept,
  page,
  space,
  options,
  change,
  result,
  readOnly,
  setup,
}: Props & {
  options: Options;
  result: DesignSpaceResult;
  preview: boolean;
  stage: (s?: DesignSpace) => void;
  accept: () => void;
}) {
  // A read-only panel can explore its own view without changing linked
  // value cards until a point is actually picked.
  const investigate = useCandidateInvestigation();
  const [localFocus, focusLocally] = useState<DesignSpace["focus"]>();
  const focus = readOnly ? (localFocus ?? space.focus) : space.focus;
  const trial = preview ? space.cases.length : (focus?.caseIndex ?? -1);
  const multi = !!space.objectives?.length;
  const chart = useMemo(
    () =>
      multi && trial >= 0 ? projectDesignCase(space, result, trial) : result,
    [multi, trial, result],
  );
  const [issue, report] = useState("");
  function refine(local: boolean) {
    try {
      const proposal = refinement(space, result, local);
      if (!proposal)
        throw Error(
          "No more midpoints fit. Reduce samples or cases in Edit search.",
        );
      const { total, ...settings } = proposal;
      const next = { ...space, ...settings };
      evaluateDesignSpace(page, next);
      report("");
      change(next);
    } catch (e) {
      report((e as Error).message);
    }
  }
  const { points, ranked, cases, sensitivity, failures } = result;
  const { variables, objective, requirements } = space;
  const point = points[space.selected ?? ranked[0] ?? 0];
  const axes = variables.map((v) => options.inputs.find((a) => a.id === v.id)!);
  const output = options.outputs.find((o) => o.id === objective.id)!;
  const names = new Map(options.requirements.map((r) => [r.id, r.text]));
  const units = (value: number | null) =>
    fmt(value) + (value === null ? "" : " " + output.unit);
  const pick = (selected: number) => change({ ...space, selected });
  const { previewIndex, peek, restore, onKeyDown } = useDesignPreview(
    points,
    point,
    pick,
  );
  const unknown = useMemo(
    () => points.filter((p) => p.pass === null).length,
    [points],
  );
  const [panel, inspect] = useState<Panel>(
    space.reference !== undefined
      ? "Compare"
      : space.selection?.length
        ? "Selection"
        : !ranked.length
          ? "Why"
          : "Point",
  );
  const view = focus?.view ?? (multi ? "linked" : "map");
  const mapVisible = view === "map" || view === "linked";
  const check = focus?.check;
  function show(
    view: NonNullable<DesignSpace["focus"]>["view"],
    caseIndex = trial,
    overlay = check,
  ) {
    peek(undefined);
    const next = {
      view,
      ...(caseIndex >= 0 ? { caseIndex } : {}),
      ...(overlay && (view === "map" || view === "linked")
        ? { check: overlay }
        : {}),
    };
    if (readOnly) focusLocally(next);
    else change({ ...space, focus: next });
  }
  const [brushMode, mode] = useState(false);
  const fixed = options.inputs.filter(
    (i) =>
      !space.constants?.includes(i.id) && !variables.some((v) => v.id === i.id),
  );
  const editingAllowed = !readOnly && !preview;
  const choose = (index: number) => {
    pick(index);
    inspect("Point");
  };
  function brush(indices: number[]) {
    const next = { ...space, selected: point.index };
    if (indices.length) next.selection = indices;
    else delete next.selection;
    change(next);
    inspect(indices.length ? "Selection" : "Point");
    mode(false);
  }
  function reference() {
    const next = { ...space, selected: point.index };
    if (space.reference === undefined) {
      next.reference = point.index;
      inspect("Compare");
    } else {
      delete next.reference;
      inspect("Point");
    }
    change(next);
  }
  const linked = { space, options, result, point, change, pick: choose };
  const gestures = { pick, brush, brushMode, peek, previewIndex };
  const panels: Panel[] = ["Point", "Why", "Ranked"];
  if (space.reference !== undefined) panels.push("Compare");
  if (space.selection?.length) panels.push("Selection");
  if (space.uncertainty) panels.push("Uncertainty");
  const tab = panels.includes(panel) ? panel : "Point";
  function startTrial() {
    try {
      const next = probeCase(
        page,
        { ...space, selected: point.index },
        fixed[0],
      );
      next.focus = {
        view: view === "overview" ? "map" : view,
        caseIndex: next.cases.length,
        ...(check ? { check } : {}),
      };
      evaluateDesignSpace(page, next);
      report("");
      stage(next);
    } catch (e) {
      report((e as Error).message);
    }
  }
  const stats = cases[trial];
  return (
    <div className="ds-explorer" data-view={view} onKeyDown={onKeyDown}>
      <div className="ds-toolbar">
        <div
          className="ds-actions ds-switch"
          role="group"
          aria-label="Chart view"
        >
          {multi && (
            <button
              aria-pressed={view === "linked"}
              onClick={() => show("linked")}
              title="Explore the same designs on both charts"
            >
              <PanelsTopLeft size={15} />
              Linked
            </button>
          )}
          {multi && (
            <button
              aria-pressed={view === "tradeoffs"}
              onClick={() => show("tradeoffs")}
            >
              <ChartScatter size={15} />
              Trade-offs
            </button>
          )}
          <button aria-pressed={view === "map"} onClick={() => show("map")}>
            <Grid2X2 size={15} />
            Input map
          </button>
          <button
            aria-pressed={view === "overview"}
            onClick={() => show("overview")}
          >
            <ChartNoAxesColumn size={15} />
            Overview
          </button>
        </div>
        <div className="ds-actions">
          {cases.length > 1 && (
            <select
              aria-label="Map case"
              value={trial}
              disabled={preview}
              onChange={(e) => show(view, Number(e.target.value))}
            >
              <option value={-1}>All cases · {ranked.length} pass</option>
              {cases.map((c, i) => (
                <option key={i} value={i}>
                  {c.name} · {c.passed} pass
                </option>
              ))}
            </select>
          )}
          {studyPlot && investigate && !preview && (
            <>
              <button
                title="Evaluate the visible candidates under these study conditions"
                onClick={() =>
                  investigate(
                    { plot: studyPlot, caseIndex: trial < 0 ? "all" : trial },
                    check,
                  )
                }
              >
                Test candidates
              </button>
              <button
                title="Start a reversible trial with the held design’s inputs"
                onClick={() => {
                  try {
                    investigate(
                      { plot: studyPlot, caseIndex: trial < 0 ? "all" : trial },
                      check,
                      "trial",
                      point.inputs,
                    );
                    report("");
                  } catch (e) {
                    report((e as Error).message);
                  }
                }}
              >
                Try point
              </button>
            </>
          )}
          {editingAllowed && (
            <>
              {fixed.length > 0 && (
                <button onClick={startTrial}>
                  <Sliders size={15} />
                  What if
                </button>
              )}
              <button onClick={() => setup?.(true)}>
                <SlidersHorizontal size={15} />
                Edit search
              </button>
            </>
          )}
        </div>
      </div>
      {preview && (
        <DesignProbe
          key={Object.keys(space.cases.at(-1)!.inputs)[0]}
          inputs={fixed}
          page={page}
          space={space}
          update={stage}
          finish={(keep) => {
            if (keep) accept();
            else stage(undefined);
          }}
        />
      )}
      {issue && <p role="alert">{issue}</p>}
      <div className="ds-work">
        <div className="ds-stage">
          <div className="ds-top ds-chart-head">
            <div>
              <h3>
                {stats ? stats.passed : ranked.length} / {points.length}{" "}
                {requirements.length
                  ? "meet all selected checks"
                  : "resolved without checks"}
              </h3>
              <small>
                {requirements.length} of {options.requirements.length} checks ·{" "}
                {stats?.name ??
                  (cases.length === 1
                    ? "Nominal"
                    : cases.length + " cases")}{" "}
                ·{" "}
                {objective.mode === "max"
                  ? "Maximize"
                  : objective.mode === "min"
                    ? "Minimize"
                    : "Target " + units(objective.target!)}{" "}
                {output.name}
                {stats && cases.length > 1 && (
                  <strong className="ds-all-total">
                    {" · "}
                    {ranked.length}{" "}
                    {requirements.length ? "pass" : "resolved in"} all{" "}
                    {cases.length} cases
                  </strong>
                )}
                {!!(stats?.unresolved ?? unknown) &&
                  " · " + (stats?.unresolved ?? unknown) + " unresolved"}
              </small>
            </div>
            {trial === -1 && !ranked.length && cases[0].passed > 0 && (
              <button onClick={() => show(view, 0)}>
                Explore nominal · {cases[0].passed} pass
              </button>
            )}
            {view !== "overview" && (
              <div
                className="ds-actions ds-switch"
                role="group"
                aria-label="Chart interaction"
              >
                <button
                  aria-pressed={!brushMode}
                  title="Hover to preview, click to hold, Esc to return"
                  onClick={() => mode(false)}
                >
                  <MousePointer2 size={14} />
                  Probe
                </button>
                <button
                  aria-pressed={brushMode}
                  title="Drag a rectangle or hold Shift while dragging"
                  onClick={() => mode(true)}
                >
                  <BoxSelect size={14} />
                  Brush
                </button>
              </div>
            )}
          </div>

          <div className="ds-charts" hidden={view === "overview"}>
            {mapVisible && (
              <section className="ds-map-frame" aria-label="Input map">
                {view === "linked" && (
                  <h3>
                    Input map
                    <small>
                      {brushMode
                        ? "Drag to select a region"
                        : "Hover to preview · Click to hold · Esc to return"}
                    </small>
                  </h3>
                )}
                {requirements.length > 0 && (
                  <label className="ds-overlay">
                    <span>Map color</span>
                    <select
                      aria-label="Map color"
                      value={check ?? ""}
                      onChange={(e) => show(view, trial, e.target.value)}
                    >
                      <option value="">Overall result</option>
                      {requirements.map((id) => (
                        <option key={id} value={id}>
                          Margin · {names.get(id)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <MapGrid
                  {...{ point, space, result, axes, trial, check, ...gestures }}
                />
              </section>
            )}
            {multi && (
              <div
                key="tradeoffs"
                hidden={view !== "tradeoffs" && view !== "linked"}
              >
                <TradeoffChart
                  caseName={stats?.name}
                  {...{ space, options, ...gestures }}
                  point={chart.points[point.index]}
                  result={chart}
                />
              </div>
            )}
          </div>
          {view === "overview" && (
            <div className="ds-stack">
              {cases.length > 1 && (
                <section>
                  <h3>
                    Passing points by case{" "}
                    <small>All {points.length} combinations</small>
                  </h3>
                  {cases.map((c, i) => (
                    <button
                      className="ds-trial"
                      key={i}
                      aria-pressed={trial === i}
                      disabled={preview}
                      onClick={() => {
                        show("map", trial === i ? -1 : i);
                      }}
                    >
                      <span>{c.name}</span>
                      <span className="ds-track">
                        <i
                          style={{
                            width: (100 * c.passed) / points.length + "%",
                          }}
                        />
                      </span>
                      <b>{c.passed}</b>
                    </button>
                  ))}
                  <small>
                    Choose a case to inspect it. The ranking still requires
                    every case.
                  </small>
                </section>
              )}
              <section>
                <h3>
                  Sensitivity <small>Other inputs held fixed</small>
                </h3>
                {sensitivity.map((s) => (
                  <div className="ds-row" key={s.id}>
                    <b>{axes.find((a) => a.id === s.id)!.name}</b>
                    <span>Span {units(s.span)}</span>
                    <span>
                      {s.switches}/{s.pairs} pass changes
                    </span>
                  </div>
                ))}
                <small>
                  Largest primary objective range in a single slice and changes
                  of verdict between resolved neighbors.
                </small>
              </section>
              {failures.length > 0 && (
                <section>
                  <h3>What ruled points out?</h3>
                  {failures.map((f) => (
                    <div key={f.id} className="ds-row">
                      <span>{names.get(f.id)}</span>
                      <b>
                        {f.failed} failed
                        {f.unresolved
                          ? " · " + f.unresolved + " unresolved"
                          : ""}
                      </b>
                    </div>
                  ))}
                  <small>
                    Counts can overlap. A sampled search can miss solutions
                    between points.
                  </small>
                </section>
              )}
            </div>
          )}
          <div className="ds-controls">
            <div className="ds-sliders">
              {variables.map((v, j) => {
                const stride = variables
                  .slice(0, j)
                  .reduce((n, a) => n * a.steps, 1);
                const at = Math.floor(point.index / stride) % v.steps;
                const a = axes[j];
                const value = points[previewIndex ?? point.index].inputs[v.id];
                return (
                  <label key={v.id}>
                    <span>{a.name}</span>
                    <input
                      type="range"
                      aria-label={(j < 2 ? "Probe " : "Slice ") + a.name}
                      min={0}
                      max={v.steps - 1}
                      value={at}
                      aria-valuetext={display(point.inputs[v.id], a)}
                      onChange={(e) =>
                        pick(
                          point.index + (e.target.valueAsNumber - at) * stride,
                        )
                      }
                    />
                    <b data-preview={previewIndex !== undefined}>
                      {display(value, a)}
                    </b>
                  </label>
                );
              })}
            </div>
            {editingAllowed && (
              <div className="ds-actions ds-refine">
                <button
                  onClick={() => refine(false)}
                  title="Sample near trade-offs and pass boundaries or the smallest relative violations"
                >
                  Refine search
                </button>
                <button
                  onClick={() => refine(true)}
                  title="Add samples either side of this point"
                >
                  Refine near point
                </button>
              </div>
            )}
          </div>
        </div>
        <aside className="ds-inspector">
          <DesignLens
            {...{
              space,
              result,
              options,
              point,
              previewIndex,
              trial,
              restore,
              check,
            }}
            showCase={preview ? undefined : (index) => show(view, index)}
          />
          <div className="ds-inspector-head">
            <div className="ds-actions">
              <button onClick={reference}>
                {space.reference === undefined
                  ? "Set reference"
                  : "Clear reference"}
              </button>
              {space.reference !== undefined && tab !== "Compare" && (
                <small>
                  A #{space.reference} · B #{point.index}
                </small>
              )}
              {!!space.selection?.length && (
                <button aria-label="Clear selection" onClick={() => brush([])}>
                  Clear {space.selection.length} selected
                </button>
              )}
            </div>
            <div
              className="ds-actions ds-switch"
              role="group"
              aria-label="Inspect design"
            >
              {panels.map((p) => (
                <button
                  key={p}
                  aria-pressed={tab === p}
                  onClick={() => inspect(p)}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div className="ds-inspector-content" key={tab}>
            {tab === "Why" && <DesignDiagnosis {...linked} />}
            {tab === "Compare" && <DesignPointComparison {...linked} />}
            {tab === "Selection" && (
              <DesignSelectionSummary {...linked} trial={trial} />
            )}
            {tab === "Point" && <PointDetails {...linked} trial={trial} />}
            {tab === "Uncertainty" && space.uncertainty && (
              <UncertaintyResults {...{ page, space, options, point }} />
            )}
            {tab === "Ranked" && (
              <RankedDesigns {...linked} pick={pick} peek={peek} />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
