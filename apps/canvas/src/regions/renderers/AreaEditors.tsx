import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { display, type Statement } from "../../notebook/math";
import { ancestors, project, type Page, type RegionSession } from "../document";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { names, prepare, type Artifact } from "../artifacts";
import { plotChoices, plotChoiceLabel } from "../linking";
import { useComputations } from "../app/artifactRuntime";
import type { ArtifactRuntime } from "../artifactComputations";
import type { Area } from "../areaLayout";
import type { EditBuffers } from "../app/workspaceFiles";
import { pointerValue, useValueGesture } from "../interaction/useValueGesture";
import { useEditBuffer } from "../app/useEditBuffer";
import {
  displayWorksheetValue,
  preferredWorksheetUnit,
} from "../worksheetDisplayUnit";
import { includeResponseInputs } from "../responsePlot";
import {
  nearestPlotSample,
  PlotProbeGuide,
  PlotProbeReadout,
  plotPointer,
  usePlotProbe,
} from "./PlotProbe";
import { ResultUnitControl } from "./DisplaySettings";
import { ReferencedNote } from "./ReferencedNote";
export type MathRenderer = (
  statement: Statement,
  text: string,
  choose: (name: string) => void,
  edit: (span?: { start: number; end: number }) => void,
  highlight?: string,
) => ReactNode;
export type EditorProps = {
  area: Area;
  page: Page;
  current: Page;
  previewInput?: string;
  traceValues?: (id: string) => void;
  artifacts: Artifact[];
  selection?: string;
  session: RegionSession;
  editBuffers: EditBuffers;
  select: (id: string) => void;
  math: MathRenderer;
  changeArtifact: (a: Artifact) => void;
  runCheckedPlot: (output: string, input: string) => void;
  explore: (id: string, value: number, anchor: Element) => void;
  finish: () => void;
  revert: () => void;
};
export function artifactFor(
  props: Pick<EditorProps, "area" | "page" | "artifacts" | "selection">,
) {
  const { area, page, artifacts } = props,
    selection = area.object || props.selection;
  if (area.artifact) return artifacts.find((a) => a.id === area.artifact);
  const p = project(page);
  return artifacts.find(
    (a) =>
      !selection ||
      a.input === selection ||
      a.output === selection ||
      a.requirement === selection ||
      ancestors(p, a.output).includes(selection),
  );
}
export function AreaEditor(props: EditorProps) {
  const bound = {
    ...props.page,
    active: props.area.context || props.page.active,
  };
  if (!props.page.contexts.some((c) => c.id === bound.active))
    return (
      <p className="mw-empty">
        This scenario is unavailable. Choose another scenario in the view
        header.
      </p>
    );
  const selection = props.area.object || props.selection,
    artifact = artifactFor({ ...props, page: bound });
  if (
    props.area.object &&
    !bound.regions.some((r) => r.id === props.area.object)
  )
    return <p className="mw-empty">Pinned object unavailable.</p>;
  if (props.area.editor === "equations" || props.area.editor === "notes")
    return (
      <EquationEditor
        {...props}
        bound={bound}
        notes={props.area.editor === "notes"}
      />
    );
  if (props.area.editor === "dependencies")
    return (
      <Relationships
        page={bound.active === props.page.active ? props.current : bound}
        selected={selection}
        select={props.select}
      />
    );
  if (!artifact) {
    const active = bound.active === props.page.active;
    const choices = active && selection ? plotChoices(bound, selection) : [];
    const projection = project(bound);
    return (
      <div className="mw-empty">
        <b>No checked response selected</b>
        <p>
          {active
            ? "Choose a calculated relationship to use its checked response here."
            : "Make this scenario active to start a checked calculation."}
        </p>
        {choices.map((choice) => (
          <button
            key={`${choice.output}:${choice.input}`}
            onClick={() => props.runCheckedPlot(choice.output, choice.input)}
          >
            Run checked calculation
            {choices.length > 1
              ? `: ${plotChoiceLabel(projection, choice)}`
              : ""}
          </button>
        ))}
      </div>
    );
  }
  return <ComputedEditor {...props} bound={bound} artifact={artifact} />;
}
function EquationEditor(props: EditorProps & { bound: Page; notes: boolean }) {
  const { bound, page, session, select, math, notes } = props,
    p = project(bound.active === page.active ? props.current : bound),
    readonly = bound.active !== page.active;
  const [editing, setEditing] = useState<string>(),
    [draft, setDraft] = useState(""),
    [error, setError] = useState("");
  const editor = useRef<HTMLTextAreaElement>(null),
    span = useRef<{ start: number; end: number } | undefined>(undefined);
  const source = bound.regions.filter(
    (r) => !!p.texts[r.id].trim() && (!notes || p.kinds[r.id] === "note"),
  );
  const focus = props.area.object || props.selection,
    highlight = focus && p.statements.get(focus)?.name;
  useEffect(() => {
    if (editing) {
      editor.current?.focus();
      if (span.current)
        editor.current?.setSelectionRange(span.current.start, span.current.end);
    }
  }, [editing]);
  useEffect(() => {
    setEditing(undefined);
    setError("");
  }, [bound.active]);
  const start = (id: string, at?: { start: number; end: number }) => {
    if (readonly) return;
    span.current = at;
    setEditing(id);
    setDraft(p.texts[id] || "");
    setError("");
  };
  const commit = (next = false) => {
    if (!editing) return true;
    const result = session.write(editing, draft, next);
    if (!result.ok) {
      setError(result.error || "Could not use this edit.");
      return false;
    }
    setError("");
    if (result.next) {
      span.current = undefined;
      setEditing(result.next);
      setDraft("");
    } else setEditing(undefined);
    return true;
  };
  useEditBuffer(props.editBuffers, "area-text:" + props.area.id, {
    read: () =>
      editing ? JSON.stringify([editing, bound.active, draft]) : undefined,
    finish: () => commit(),
  });
  const all =
    editing && !source.some((r) => r.id === editing)
      ? [...source, { id: editing, text: draft }]
      : source;
  return (
    <div
      className="mw-equations"
      aria-label={notes ? "Notes editor" : "Equation editor"}
    >
      {readonly && (
        <p className="mw-readonly">
          Viewing {page.contexts.find((c) => c.id === bound.active)?.label} ·{" "}
          <button onClick={() => session.switchContext(bound.active)}>
            Activate to edit
          </button>
        </p>
      )}
      {all.map((r) => {
        const s = p.statements.get(r.id),
          q = s && p.solved.values.get(s.name),
          condition = p.solved.constraints.get(r.id);
        const unit = bound.regions.find(
          (region) => region.id === r.id,
        )?.displayUnit;
        return (
          <section
            key={r.id}
            data-object-id={r.id}
            className={focus === r.id ? "is-linked" : ""}
            onClickCapture={(e) => {
              const name = (e.target as Element)
                .closest("[data-symbol]")
                ?.getAttribute("data-symbol");
              if (name && p.sources[name]?.length === 1)
                select(p.sources[name][0]);
              else if (!editing) select(r.id);
            }}
          >
            {editing === r.id ? (
              <textarea
                aria-label="Edit equation in workspace"
                ref={editor}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => commit()}
                rows={Math.max(1, draft.split("\n").length)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    commit(true);
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    commit();
                  }
                }}
              />
            ) : s ? (
              <div className="mw-equation-line">
                {math(
                  s,
                  p.texts[r.id],
                  (name) => {
                    const id = p.sources[name]?.[0];
                    if (id) select(id);
                  },
                  (at) => start(r.id, at),
                  highlight,
                )}
                {p.kinds[r.id] === "equation" && q && !p.errors.has(r.id) && (
                  <span className="er-result-controls">
                    <button className="mw-result" onClick={() => select(r.id)}>
                      ={" "}
                      {displayWorksheetValue(
                        q,
                        unit,
                        r.numberFormat ?? bound.numberFormat,
                      )}
                    </button>
                    {!readonly && (
                      <ResultUnitControl
                        name={s.anonymous ? "expression" : s.name}
                        value={q}
                        unit={unit}
                        save={(unit) =>
                          session.setResultDisplayUnit(r.id, unit)
                        }
                      />
                    )}
                  </span>
                )}
                {condition && (
                  <span className={condition.pass ? "mw-pass" : "mw-fail"}>
                    {condition.pass ? "Satisfied" : "Outside limit"}
                  </span>
                )}
              </div>
            ) : (
              <p className="mw-note" onClick={() => start(r.id)}>
                {p.texts[r.id] ? (
                  <ReferencedNote
                    page={bound}
                    text={p.texts[r.id]}
                    links={bound.links?.[r.id] ?? {}}
                    projection={p}
                    labelFor={(id) =>
                      p.statements.get(id)?.name ??
                      bound.regions.find((r) => r.id === id)?.data?.name ??
                      "Unavailable reference"
                    }
                    previewInput={readonly ? undefined : props.previewInput}
                    open={select}
                    trace={readonly ? undefined : props.traceValues}
                  />
                ) : (
                  "Write a thought or equation…"
                )}
              </p>
            )}
            {p.errors.has(r.id) && (
              <small className="mw-error">{p.errors.get(r.id)}</small>
            )}
          </section>
        );
      })}
      {error && (
        <p className="mw-error" role="status">
          {error}
        </p>
      )}
      {!readonly && !editing && (
        <button
          className="mw-insert"
          onClick={() => {
            const id = session.create();
            start(id);
          }}
        >
          + {notes ? "Write a note" : "Write an equation"}
        </button>
      )}
    </div>
  );
}
function Relationships({
  page,
  selected,
  select,
}: {
  page: Page;
  selected?: string;
  select: (id: string) => void;
}) {
  const p = project(page),
    id = selected || page.regions.find((r) => p.kinds[r.id] === "equation")?.id;
  if (!id)
    return (
      <p className="mw-empty">
        Select an equation or quantity to follow its relationships.
      </p>
    );
  const inputs = [...new Set(Object.values(p.bindings[id] || {}))],
    consumers = page.regions.filter((r) =>
      Object.values(p.bindings[r.id] || {}).includes(id),
    );
  const item = (source: string) => {
    const s = p.statements.get(source),
      q = s && p.solved.values.get(s.name);
    return (
      <button key={source} onClick={() => select(source)}>
        <b>{s?.name || "Note"}</b>
        <span>{p.texts[source]}</span>
        {q && !p.errors.has(source) && (
          <strong>
            {p.kinds[source] === "quantity"
              ? worksheetInputUnit(s, q).format(q.value)
              : display(q)}
          </strong>
        )}
      </button>
    );
  };
  return (
    <div className="mw-relationships" aria-label="Relationship editor">
      {inputs.length > 0 && (
        <>
          <small>INPUTS</small>
          {inputs.map(item)}
          <div className="mw-flow-arrow">↓</div>
        </>
      )}
      <div className="mw-relationship-focus">{item(id)}</div>
      {consumers.length > 0 && (
        <>
          <div className="mw-flow-arrow">↓</div>
          <small>USED BY</small>
          {consumers.map((r) => item(r.id))}
        </>
      )}
      {!inputs.length && !consumers.length && (
        <p>No resolved connections yet.</p>
      )}
    </div>
  );
}
function tryRead<T>(fn: () => T): [T | undefined, string] {
  try {
    return [fn(), ""];
  } catch (error) {
    return [undefined, error instanceof Error ? error.message : String(error)];
  }
}
function ComputedEditor(
  props: EditorProps & { bound: Page; artifact: Artifact },
) {
  const { bound, artifact: a, area, select } = props,
    computations = useComputations(),
    runtime = computations.read(a.id, bound.active);
  const [editing, setEditing] = useState(false),
    [code, setCode] = useState(""),
    [codeError, setCodeError] = useState("");
  const [generated, prepareError] = tryRead(() =>
    prepare(bound, a, props.session.document),
  );
  const [resolved, resolvedError] = tryRead(() => names(bound, a));
  const [live, liveError] =
    bound.active === props.page.active
      ? tryRead(() => names(props.current, a))
      : [resolved, resolvedError];
  const codeText = a.code || generated?.code || "",
    selected = area.object || props.selection;
  useEditBuffer(props.editBuffers, "area-code:" + area.id, {
    read: () =>
      editing && code !== codeText
        ? JSON.stringify([a.id, bound.active, code])
        : undefined,
    finish: () => {
      if (!editing || code === codeText) return true;
      setCodeError(
        "Run or cancel this Python draft before opening or exporting work.",
      );
      return false;
    },
  });
  const ready =
    !!generated && !!runtime?.current && runtime.job?.key === generated.key;
  const context = props.page.contexts.find((c) => c.id === bound.active)?.label;
  useEffect(() => {
    setEditing(false);
    setCodeError("");
  }, [a.id, bound.active, area.editor]);
  if (area.editor === "python") {
    const bindingEntries = Object.entries(
      generated?.bindings ?? a.receipt?.bindings ?? {},
    );
    const bindings =
      generated || resolved
        ? [
            [
              a.input,
              resolved
                ? `${resolved.x.name} · ${resolved.inputUnit.format(resolved.xq.value)}`
                : "Input",
            ],
            ...bindingEntries.map(([, id]) => {
              const name = resolved?.p.statements.get(id)?.name;
              const value = name
                ? resolved?.p.solved.values.get(name)
                : undefined;
              return [
                id,
                `${name ?? id} · ${value ? display(value) : "unresolved"}`,
              ];
            }),
          ]
        : [];
    const alias =
      selected === a.input
        ? "a"
        : bindingEntries.find(([, id]) => id === selected)?.[0];
    const sourceError = runtime?.error || prepareError || resolvedError;
    return (
      <div className="mw-python" aria-label="Python editor">
        <div className="mw-source-label">
          <span>Implementation · {context}</span>
          {!editing && (
            <button
              onClick={() => {
                setCode(codeText);
                setCodeError("");
                setEditing(true);
              }}
            >
              Edit code
            </button>
          )}
        </div>
        <div className="mw-bindings">
          {bindings.map(([id, label]) => (
            <button
              key={id}
              data-link-source={id}
              className={id === selected ? "is-linked" : ""}
              onClick={() => select(id!)}
            >
              {label}
            </button>
          ))}
        </div>
        {editing ? (
          <>
            <textarea
              aria-label="Workspace Python source"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setCodeError("");
              }}
              spellCheck={false}
            />
            <div>
              <button
                onClick={() => {
                  setCodeError("");
                  setEditing(false);
                }}
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  try {
                    props.changeArtifact({ ...a, code });
                    setCodeError("");
                    setEditing(false);
                    runtime.run();
                  } catch (error) {
                    setCodeError((error as Error).message);
                  }
                }}
              >
                Run Python
              </button>
            </div>
            {codeError && (
              <p className="mw-error" role="alert">
                {codeError}
              </p>
            )}
          </>
        ) : (
          <pre>
            {codeText
              .split(/(\b[a-zA-Z_][a-zA-Z_0-9]*\b)/)
              .map((text, i) =>
                text === alias ? <mark key={i}>{text}</mark> : text,
              )}
          </pre>
        )}
        <details className="cs-execution">
          <summary>Execution & bindings</summary>
          <p>
            Restricted sampler; mathematical definitions remain authoritative.
          </p>
          <pre>
            {JSON.stringify(
              {
                bindings: generated?.bindings,
                inputs: generated?.inputs,
                runtime: runtime?.receipt?.runtime,
              },
              null,
              2,
            )}
          </pre>
        </details>
        {sourceError && <p className="mw-error">{sourceError}</p>}
      </div>
    );
  }
  if (!ready || !resolved || !live)
    return (
      <div className="mw-empty" role="status">
        {a.receipt?.points.length && !runtime.current
          ? "Retained samples are stale here. "
          : null}
        {runtime.error ||
          prepareError ||
          (!resolved
            ? resolvedError || "Resolve the source calculation."
            : !live
              ? liveError || "Resolve the source calculation."
              : runtime.status === "ready"
                ? "Run Python to refresh the checked response."
                : "Calculating…")}
      </div>
    );
  if (area.editor === "table")
    return (
      <div className="mw-data-table" aria-label="Table editor">
        <div className="mw-source-label">
          {resolved.y.name} vs {resolved.x.name} · {context} ·{" "}
          {runtime.receipt!.points.length} checked samples
        </div>
        <table>
          <thead>
            <tr>
              <th>
                <button onClick={() => select(a.input)}>
                  {resolved.x.name} ({resolved.xUnit})
                </button>
              </th>
              <th>
                <button onClick={() => select(a.output)}>
                  {resolved.y.name} ({resolved.yUnit})
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {runtime.receipt!.points.map(([x, y], i) => (
              <tr key={i} onClick={() => select(a.input)}>
                <td>{fmt(resolved.inputUnit.fromBase(x))}</td>
                <td>{fmt(y)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  return (
    <Response {...props} runtime={runtime} resolved={resolved} live={live} />
  );
}
const fmt = (v: number) => Number(v.toPrecision(5)).toString();
function Response({
  bound,
  artifact: a,
  runtime,
  resolved,
  live,
  ...props
}: EditorProps & {
  bound: Page;
  artifact: Artifact;
  runtime: ArtifactRuntime;
  resolved: ReturnType<typeof names>;
  live: ReturnType<typeof names>;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const points = runtime.receipt!.points;
  const y = live.yq.absolute ? live.yq.value - 273.15 : live.yq.value,
    x = live.xq.value;
  const { low: xLow, high: xHigh } = includeResponseInputs(a, [
    resolved.xq.value,
    x,
  ]);
  const unit = bound.regions.find((r) => r.id === a.output)?.displayUnit;
  const preferred = preferredWorksheetUnit(resolved.yq, unit);
  const yDisplay = (value: number) =>
    preferred?.fromBase(resolved.yq.absolute ? value + 273.15 : value) ?? value;
  const yUnit = preferred?.label ?? resolved.yUnit;
  const ys = [...points.map((v) => v[1]), y];
  const limit = [...resolved.p.solved.constraints].find(
    ([id]) =>
      (!a.requirement || a.requirement === id) &&
      resolved.p.statements.get(id)?.name === resolved.y.name,
  );
  const threshold =
    limit &&
    (resolved.yq.absolute
      ? limit[1].bound.value - 273.15
      : limit[1].bound.value);
  const minimum = Math.min(
      ...ys,
      ...(threshold === undefined ? [] : [threshold]),
    ),
    maximum = Math.max(...ys, ...(threshold === undefined ? [] : [threshold])),
    padding = Math.max((maximum - minimum) * 0.1, 1),
    low = minimum - padding,
    high = maximum + padding;
  const px = (x: number) => 60 + ((x - xLow) / (xHigh - xLow)) * 480,
    py = (y: number) => 280 - ((y - low) / (high - low)) * 240;
  const probe = usePlotProbe(points.length);
  const sample = probe.index === undefined ? undefined : points[probe.index];
  const sampledOutput = sample
    ? [
        {
          label: resolved.y.name,
          axisValue: fmt(yDisplay(sample[1])),
          value: `${fmt(yDisplay(sample[1]))} ${yUnit}`.trim(),
          y: py(sample[1]),
        },
      ]
    : [];
  const selected = props.area.object || props.selection,
    editable = bound.active === props.page.active;
  const gesture = useValueGesture<{
    start: number;
    value: number;
    low: number;
    high: number;
    unitsPerPixel: number;
  }>({
    preview: (data, sample) => {
      if (!editable || !svg.current) return;
      props.explore(
        a.input,
        Math.max(
          data.low,
          Math.min(
            data.high,
            data.value + (sample.clientX - data.start) * data.unitsPerPixel,
          ),
        ),
        svg.current,
      );
    },
    finish: props.finish,
    revert: props.revert,
  });
  const sourceDocument = props.session.document;
  useLayoutEffect(
    () => gesture.cancel(),
    [sourceDocument, a.id, bound.active, editable],
  );
  return (
    <div
      className="mw-response"
      aria-label="Response editor"
      data-status="current"
    >
      <div className="mw-source-label">
        <b>
          {resolved.y.name} vs {resolved.x.name}
        </b>
        <span>
          {bound.active === props.page.active && props.current !== props.page
            ? "Preview · retained checked samples"
            : `${props.page.contexts.find((c) => c.id === bound.active)?.label} · Checked samples`}
        </span>
        <strong>{displayWorksheetValue(live.yq, unit)}</strong>
      </div>
      {(x < a.low || x > a.high) && (
        <p className="er-artifact-notice">
          The design point is outside the sampled range. The curve shows sampled
          values only.
        </p>
      )}
      <svg
        ref={svg}
        viewBox="0 0 600 330"
        role="group"
        aria-label={`${resolved.y.name} response to ${resolved.x.name}`}
        onPointerLeave={() => probe.setHover(undefined)}
        onPointerMove={(e) => {
          const pos = plotPointer(e);
          probe.setHover(
            !gesture.pointer() &&
              pos &&
              pos.x >= 60 &&
              pos.x <= 540 &&
              pos.y >= 40 &&
              pos.y <= 280
              ? nearestPlotSample(
                  points,
                  xLow + ((pos.x - 60) / 480) * (xHigh - xLow),
                  (point) => point[0],
                )
              : undefined,
          );
        }}
      >
        <path d="M60,40V280H540" fill="none" stroke="#d9d9d3" />
        <text x="48" y="47" textAnchor="end">
          {fmt(yDisplay(high))}
        </text>
        <text x="48" y="283" textAnchor="end">
          {fmt(yDisplay(low))}
        </text>
        <path
          className={selected === a.output ? "mw-curve is-linked" : "mw-curve"}
          d={points
            .map(([x, y], i) => `${i ? "L" : "M"}${px(x)},${py(y)}`)
            .join(" ")}
          fill="none"
          stroke={bound.active === "original" ? "#555c64" : "#ad713d"}
          strokeWidth="2.5"
          role="button"
          tabIndex={0}
          aria-label="Select response relationship"
          onClick={() => props.select(a.output)}
          onKeyDown={(e) => {
            if (e.key === "Enter") props.select(a.output);
          }}
        />
        {threshold !== undefined && (
          <g
            role="button"
            tabIndex={0}
            aria-label="Select response requirement"
            onClick={() => props.select(limit![0])}
            onKeyDown={(e) => {
              if (e.key === "Enter") props.select(limit![0]);
            }}
          >
            <path
              d={`M60,${py(threshold)}H540`}
              stroke="#889087"
              strokeDasharray="4 5"
            />
            <text x="540" y={py(threshold) - 8} textAnchor="end">
              {fmt(yDisplay(threshold))} {yUnit} limit
            </text>
          </g>
        )}
        <text x="60" y="300">
          {fmt(resolved.inputUnit.fromBase(xLow))}
        </text>
        <text x="540" y="300" textAnchor="end">
          {fmt(resolved.inputUnit.fromBase(xHigh))}
        </text>
        <g
          className={selected === a.input ? "mw-axis is-linked" : "mw-axis"}
          role="button"
          tabIndex={0}
          aria-label="Select response input"
          onClick={() => props.select(a.input)}
          onKeyDown={(e) => {
            if (e.key === "Enter") props.select(a.input);
          }}
        >
          <rect x="180" y="303" width="240" height="27" fill="transparent" />
          <text x="300" y="322" textAnchor="middle">
            {resolved.x.name} ({resolved.xUnit})
          </text>
        </g>
        <text x="63" y="23">
          {resolved.y.name} ({yUnit})
        </text>
        <g
          role="slider"
          tabIndex={0}
          aria-label="Vary workspace input"
          aria-valuemin={resolved.inputUnit.fromBase(xLow)}
          aria-valuemax={resolved.inputUnit.fromBase(xHigh)}
          aria-valuenow={resolved.inputUnit.fromBase(x)}
          aria-valuetext={resolved.inputUnit.format(x)}
          aria-disabled={!editable}
          transform={`translate(${px(x)},${py(y)})`}
          className="mw-point"
          onPointerDown={(e) => {
            props.select(a.input);
            if (!editable) return;
            if (
              gesture.startPointer(e, {
                start: e.clientX,
                value: x,
                low: xLow,
                high: xHigh,
                unitsPerPixel:
                  (600 * (xHigh - xLow)) /
                  (480 * svg.current!.getBoundingClientRect().width),
              })
            )
              e.preventDefault();
          }}
          onPointerMove={(e) => {
            const g = gesture.pointer(e);
            if (g && (g.moved || Math.abs(e.clientX - g.data.start) >= 4))
              gesture.movePointer(e, pointerValue(e));
          }}
          onPointerUp={(e) => {
            const g = gesture.pointer(e);
            if (g)
              gesture.finishPointer(
                e,
                pointerValue(e),
                Math.abs(e.clientX - g.data.start) >= 4,
              );
          }}
          onPointerCancel={gesture.cancel}
          onLostPointerCapture={gesture.cancel}
          onBlur={() => gesture.cancel()}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              gesture.cancel();
              props.revert();
            } else if (
              editable &&
              (e.key === "ArrowLeft" || e.key === "ArrowRight")
            ) {
              e.preventDefault();
              if (!gesture.startKey(e.key)) return;
              props.explore(
                a.input,
                Math.max(
                  xLow,
                  Math.min(
                    xHigh,
                    x +
                      ((e.key === "ArrowRight" ? 1 : -1) * (xHigh - xLow)) /
                        100,
                  ),
                ),
                svg.current!,
              );
            }
          }}
          onKeyUp={(e) => {
            gesture.finishKey(e.key);
          }}
        >
          <circle r="17" fill="#8766ac16" />
          <circle
            r="7"
            fill={bound.active === "original" ? "#8062a2" : "#ad713d"}
            stroke="white"
            strokeWidth="2"
          />
        </g>
        {sample && (
          <PlotProbeGuide
            x={px(sample[0])}
            xValue={fmt(resolved.inputUnit.fromBase(sample[0]))}
            left={60}
            right={540}
            top={40}
            bottom={280}
            outputs={sampledOutput}
          />
        )}
      </svg>
      {!!points.length && (
        <PlotProbeReadout
          probe={probe}
          input={
            sample && {
              label: resolved.x.name,
              value: resolved.inputUnit.format(sample[0]),
            }
          }
          outputs={sampledOutput}
        />
      )}
      <div className="mw-response-value">
        <button onClick={() => props.select(a.input)}>
          {resolved.x.name} = {resolved.inputUnit.format(live.xq.value)}
        </button>
        {!editable && (
          <button onClick={() => props.session.switchContext(bound.active)}>
            Activate scenario to edit
          </button>
        )}
      </div>
    </div>
  );
}
