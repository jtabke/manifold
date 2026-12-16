import { useCandidateLink } from "./CandidateLink";
import { CandidateMarks } from "./CandidateMarks";
import { OutcomeHandle } from "./OutcomeGrip";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { unitLabel } from "../../notebook/math";
import type { Page, Projection } from "../document";
import {
  previewPage,
  proposeValue,
  type Exploration,
  type VariationRange,
} from "../exploration";
import { useValueGesture } from "../interaction/useValueGesture";
import { responseQuantity } from "../responsePlot";
import {
  preferredWorksheetUnit,
  displayWorksheetValue,
} from "../worksheetDisplayUnit";
import { worksheetInputUnit } from "../worksheetInputUnit";
import {
  affectedRows,
  ancestors,
  project,
  sweep,
} from "../worksheetProjection";
import { autoScale, linkedScale } from "./linkedScale";
import "../styles/trialViews.css";

type Props = {
  addOutcome?: React.ReactNode;
  renderTarget: (output: string) => React.ReactNode;
  page: Page;
  working: Page;
  slicePage?: Page;
  referencePage?: Page;
  inputIds?: string[];
  view?: string;
  onView?: (view: string) => void;
  accepted: Projection;
  current: Projection;
  proposal: Exploration;
  range: VariationRange;
  output?: string;
  onOutput: (id: string) => void;
  reference?: number;
  change: (value: number) => void;
};
const number = (v: number, digits = 6) => String(Number(v.toPrecision(digits)));
const name = (p: Projection, id: string) => {
  const s = p.statements.get(id);
  return s?.anonymous ? p.texts[id] : (s?.name ?? p.texts[id]);
};
type Sample = { x: number; y?: number };
type Axes = {
  samples: Sample[];
  input: ReturnType<typeof worksheetInputUnit>;
  inputName: string;
  outputName: string;
  unit: string;
  before: Sample;
  designLabel?: string;
  trial: Sample;
  change: Props["change"];
  range: VariationRange;
};
const heading = (name: string, unit: string) =>
  unit ? name + " (" + unit + ")" : name;

function TrialPlot({
  page,
  working,
  inputId,
  outputId,
  displayed,
  samples,
  inputName,
  input,
  outputName,
  unit,
  before,
  designLabel,
  trial,
  range,
  change,
}: Axes & {
  page: Page;
  working: Page;
  inputId: string;
  outputId: string;
  displayed: (n: number) => number;
}) {
  const candidates = useCandidateLink();
  const box = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(360);
  const horizontal = linkedScale(range.low, range.high, false)!;
  const vertical = autoScale(
    [
      ...samples,
      trial,
      ...(horizontal.contains(before.x) ? [before] : []),
    ].flatMap((p) => (p.y === undefined ? [] : [p.y])),
    false,
  );
  const available = !!vertical;
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) resize(entry.contentRect.width);
    });
    if (box.current) observer.observe(box.current);
    return () => observer.disconnect();
  }, [available, !!candidates]);
  const restore = useRef(trial.x);
  const drag = useValueGesture<undefined, number>({
    preview: (_, value) => change(value),
    finish: () => {},
    revert: () => change(restore.current),
  });
  if (!vertical)
    return <p className="tv-empty">No resolved samples in this range.</p>;
  const ticks = vertical.ticks(4);
  const left = Math.min(
    width * 0.33,
    Math.max(...ticks.map((t) => number(t, 4).length)) * 6.5 + 14,
  );
  const right = width - 38;
  const x = (v: number) => left + horizontal.fraction(v) * (right - left);
  const y = (v: number) => 112 - 97 * vertical.fraction(v);
  const pick = (clientX: number) =>
    horizontal.value(
      (clientX - box.current!.getBoundingClientRect().left - left) /
        (right - left),
    );
  const path = samples
    .map((p, i) =>
      p.y === undefined
        ? ""
        : (samples[i - 1]?.y === undefined ? "M" : "L") + x(p.x) + "," + y(p.y),
    )
    .join(" ");
  const slider = (
    <div
      ref={box}
      className="tv-plot"
      role="slider"
      tabIndex={0}
      aria-label={"Trial plot for " + inputName}
      aria-valuemin={input.fromBase(range.low)}
      aria-valuemax={input.fromBase(range.high)}
      aria-valuenow={input.fromBase(trial.x)}
      aria-valuetext={input.format(trial.x)}
      title="Drag to try an input · Arrow keys to step · Shift for fine steps"
      onPointerDown={(e) => {
        if (e.isPrimary && drag.startPointer(e, undefined)) {
          restore.current = trial.x;
          drag.movePointer(e, pick(e.clientX));
        }
      }}
      onPointerMove={(e) => {
        if (drag.pointer(e)) drag.movePointer(e, pick(e.clientX));
      }}
      onPointerUp={(e) => drag.finishPointer(e, pick(e.clientX), true)}
      onPointerCancel={drag.cancel}
      onLostPointerCapture={drag.cancel}
      onKeyDown={(e) => {
        const step = range.step * (e.shiftKey ? 0.1 : 1);
        let next;
        switch (e.key) {
          case "ArrowRight":
          case "ArrowUp":
            next = trial.x + step;
            break;
          case "ArrowLeft":
          case "ArrowDown":
            next = trial.x - step;
            break;
          case "Home":
            next = range.low;
            break;
          case "End":
            next = range.high;
            break;
          default:
            return;
        }
        e.stopPropagation();
        e.preventDefault();
        if (!drag.pointer())
          change(Math.max(range.low, Math.min(range.high, next)));
      }}
    >
      <svg width="100%" height={154} aria-hidden="true">
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={left}
              y1={y(t)}
              x2={right}
              y2={y(t)}
              stroke="var(--canvas-border)"
              opacity={t === 0 ? 1 : 0.55}
            />
            <text x={left - 8} y={y(t) + 3} textAnchor="end">
              {number(t, 4)}
            </text>
          </g>
        ))}
        {linkedScale(
          input.fromBase(range.low),
          input.fromBase(range.high),
          false,
        )
          ?.ticks(width < 320 ? 4 : 6)
          .map((t) => (
            <text
              key={t}
              x={x(input.toBase(t))}
              y={130}
              textAnchor={
                x(input.toBase(t)) > width - number(t, 4).length * 3.5
                  ? "end"
                  : "middle"
              }
            >
              {number(t, 4)}
            </text>
          ))}
        <text x={(left + right) / 2} y={149} textAnchor="middle">
          {heading(inputName, input.label)}
        </text>
        <path
          d={path}
          stroke="var(--canvas-accent)"
          strokeWidth={2.4}
          fill="none"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <path
          d={`M${x(trial.x)} 8V114`}
          stroke="var(--canvas-warning)"
          strokeWidth={1.5}
        />
        {horizontal.contains(before.x) && before.y !== undefined && (
          <g stroke="var(--canvas-accent)" fill="var(--canvas-surface)">
            {designLabel ? (
              <path
                transform={`translate(${x(before.x)}, ${y(before.y)})`}
                d="M0 -7 L7 0 0 7 -7 0 Z"
                strokeWidth={2}
              >
                <title>
                  {designLabel} · {input.format(before.x)} · {number(before.y)}{" "}
                  {unit}
                </title>
              </path>
            ) : (
              <>
                <path d={`M${x(before.x)} 8V114`} strokeDasharray="3 4" />
                <circle
                  cx={x(before.x)}
                  cy={y(before.y)}
                  r={4.5}
                  strokeWidth={2}
                />
              </>
            )}
          </g>
        )}
        {trial.y !== undefined && (
          <circle
            cx={x(trial.x)}
            cy={y(trial.y)}
            r={5}
            stroke="var(--canvas-surface)"
            strokeWidth={1.5}
            fill="var(--canvas-warning)"
          />
        )}
        <title>
          {heading(outputName, unit)} vs {heading(inputName, input.label)}
        </title>
      </svg>
    </div>
  );
  return (
    <div className="tv-linked">
      {slider}
      {trial.y !== undefined && (
        <OutcomeHandle
          hint={"Drag ↕ to adjust " + outputName + " through " + inputName}
          key={JSON.stringify([outputId, range.low, range.high])}
          page={working}
          output={outputId}
          near={trial.x}
          domain={{
            input: inputId,
            output: outputId,
            low: range.low,
            high: range.high,
          }}
          scale={vertical}
          left={left}
          right={width - 18}
          top={15}
          bottom={112}
          trial={{
            version: page,
            active: true,
            preview: (_, value) => change(value),
            restore: () => change(trial.x),
          }}
        />
      )}
      {candidates && (
        <svg width="100%" height="154" className="tv-candidates">
          <CandidateMarks
            link={candidates}
            page={page}
            input={inputId}
            outputs={[outputId]}
            x={x}
            y={(v) => y(displayed(v))}
            operating={{
              x: x(trial.x),
              y: trial.y !== undefined ? y(trial.y) : undefined,
            }}
            bounds={[left, 15, right, 112]}
          />
        </svg>
      )}
    </div>
  );
}

function TrialTable({
  samples,
  input,
  inputName,
  unit,
  outputName,
  before,
  designLabel,
  trial,
  change,
}: Axes) {
  const host = useRef<HTMLDivElement>(null);
  // Keep exact points between samples in the table as well as the plot.
  // Stable sample keys preserve keyboard focus when a trial-only row moves.
  const rows = samples.map((p, key) => ({ ...p, key }));
  // The full design may have a different result at the very same x. Keep it
  // separate from selectable samples, which move the active axis only.
  const exact = designLabel ? [trial] : [trial, before];
  for (const [key, p] of exact.entries()) {
    if (
      p.x >= samples[0]?.x &&
      p.x <= samples.at(-1)!.x &&
      !rows.some((s) => s.x === p.x)
    )
      rows.push({ ...p, key: -1 - key });
  }
  rows.sort((a, b) => a.x - b.x);

  useLayoutEffect(() => {
    const el = host.current;
    const row = el?.querySelector('tr[aria-current="true"]');
    if (el && row?.clientHeight) {
      const offset =
        row.getBoundingClientRect().top - el.getBoundingClientRect().top;
      const header = el.querySelector("thead")!.clientHeight;
      if (offset < header || offset + row.clientHeight > el.clientHeight) {
        const count = Math.floor((el.clientHeight - header) / row.clientHeight);
        el.scrollTop +=
          offset - header - Math.floor(count / 2) * row.clientHeight;
      }
    }
  }, [samples, trial.x, before.x]);
  return (
    <div className="tv-scroll" ref={host}>
      <table aria-label="Trial samples">
        <thead>
          <tr>
            <th>{heading(inputName, input.label)}</th>
            <th>{heading(outputName, unit)}</th>
          </tr>
          {designLabel && (
            <tr data-reference="true">
              <td>
                <span>{designLabel}</span>
                {number(input.fromBase(before.x))}
              </td>
              <td>{before.y === undefined ? "Undefined" : number(before.y)}</td>
            </tr>
          )}
        </thead>
        <tbody>
          {rows.map(({ x, y, key }) => (
            <tr
              key={key}
              data-reference={!designLabel && x === before.x}
              aria-current={x === trial.x}
              onClick={() => change(x)}
            >
              <td>
                <button type="button" aria-label={"Try " + input.format(x)}>
                  {number(input.fromBase(x))}
                </button>
              </td>
              <td>{y === undefined ? "Undefined" : number(y)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TrialMath({
  page,
  current,
  output,
  inputIds,
  axis,
}: {
  page: Page;
  current: Projection;
  output: string;
  inputIds?: string[];
  axis: string;
}) {
  const ids = [
    ...new Set([
      output,
      ...Object.values(current.bindings[output] ?? {}),
      ...ancestors(current, output),
    ]),
  ];
  const units = new Map(page.regions.map((r) => [r.id, r.displayUnit]));
  return (
    <section className="tv-scroll tv-math" aria-label="Trial math">
      {ids.map((id) => {
        const q = responseQuantity(current, id);
        const value =
          q && current.kinds[id] === "quantity" && !units.get(id)
            ? worksheetInputUnit(current.statements.get(id), q).format(q.value)
            : displayWorksheetValue(q, units.get(id));
        return (
          <div key={id} data-source={id}>
            <code>
              {inputIds?.includes(id) && (
                <small>{axis === id ? "Axis" : "Held"}</small>
              )}
              {current.texts[id]}
            </code>
            <b>{current.errors.get(id) ?? value}</b>
          </div>
        );
      })}
    </section>
  );
}

export function TrialViews({
  renderTarget,
  addOutcome,
  page,
  working,
  slicePage = page,
  referencePage,
  inputIds,
  view: controlledView,
  onView,
  accepted,
  current,
  proposal,
  range,
  output,
  onOutput,
  reference,
  change,
}: Props) {
  const [localView, setLocalView] = useState("Plot");
  const view = controlledView ?? localView;
  const inputId = proposal.input;
  const outputs = useMemo(() => {
    const affected = affectedRows(accepted, [inputId]);
    return page.regions
      .map((r) => r.id)
      .filter(
        (id) =>
          affected.has(id) &&
          accepted.kinds[id] === "equation" &&
          responseQuantity(accepted, id),
      );
  }, [page, accepted, inputId]);
  const selected =
    output && outputs.includes(output)
      ? output
      : (page.plots.find(
          (plot) => plot.input === inputId && outputs.includes(plot.output),
        )?.output ?? outputs[0]);
  useEffect(() => {
    if (selected && selected !== output) onOutput(selected);
  }, [selected, output, onOutput]);
  const baseline = useMemo(
    () =>
      referencePage
        ? project(referencePage)
        : reference === undefined
          ? accepted
          : project(previewPage(page, proposeValue(page, inputId, reference))),
    [accepted, page, inputId, reference, referencePage],
  );
  const input = worksheetInputUnit(
    accepted.statements.get(inputId),
    responseQuantity(accepted, inputId)!,
  );
  const target = responseQuantity(accepted, selected);
  const preferred =
    target &&
    preferredWorksheetUnit(
      target,
      page.regions.find((r) => r.id === selected)?.displayUnit,
    );
  const unit = preferred?.label ?? (target ? unitLabel(target) : "");
  const value = (p: Projection) => {
    const q = responseQuantity(p, selected);
    return q
      ? (preferred?.fromBase(q.value) ??
          (q.absolute ? q.value - 273.15 : q.value))
      : undefined;
  };
  // Hold every other input at the trial value. If that combination is
  // singular at the saved x, seed the solver from the resolved trial.
  const seed =
    selected &&
    project(slicePage).errors.has(selected) &&
    responseQuantity(current, selected)
      ? proposal.value
      : undefined;
  const samples = useMemo(() => {
    if (!selected) return [];
    const source =
      seed === undefined
        ? slicePage
        : previewPage(slicePage, proposeValue(slicePage, inputId, seed));
    const [line] = sweep(source, {
      input: inputId,
      outputs: [selected],
      low: range.low,
      high: range.high,
    });
    return line.points.map(({ x, y }) => ({
      x,
      y:
        y === undefined
          ? undefined
          : (preferred?.fromBase(line.unit?.absolute ? y + 273.15 : y) ?? y),
    }));
  }, [
    slicePage,
    inputId,
    selected,
    range.low,
    range.high,
    preferred?.label,
    seed,
  ]);
  if (!selected)
    return <p className="tv-empty">No downstream equations for this input.</p>;
  const before = {
    x: reference ?? responseQuantity(baseline, inputId)!.value,
    y: value(baseline),
  };
  const trial = { x: proposal.value, y: value(current) };
  const held = inputIds
    ?.filter((id) => id !== inputId)
    .map((id) => {
      const q = responseQuantity(current, id);
      const text = q
        ? worksheetInputUnit(accepted.statements.get(id), q).format(q.value)
        : "Undefined";
      return name(accepted, id) + " = " + text;
    })
    .join(" · ");
  const label =
    referencePage || reference !== undefined ? "Reference" : "Baseline";
  const axes = {
    input,
    inputName: name(accepted, inputId),
    outputName: name(accepted, selected),
    samples,
    unit,
    before,
    designLabel: held ? label : undefined,
    trial,
    range,
    change,
  };
  const show = (v?: number) =>
    v === undefined ? "Undefined" : (number(v) + " " + unit).trim();
  return (
    <section
      className="trial-views"
      data-output={selected}
      data-view={view.toLowerCase()}
    >
      <div className="tv-tools">
        <select
          aria-label="Trial output"
          value={selected}
          onChange={(e) => onOutput(e.target.value)}
        >
          {outputs.map((id) => (
            <option value={id} key={id}>
              {name(accepted, id)}
            </option>
          ))}
        </select>
        <div role="group" aria-label="Trial view">
          {["Plot", "Target", "Table", "Math"].map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={view === mode}
              onClick={() => {
                setLocalView(mode);
                onView?.(mode);
              }}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>
      <div className="tv-readings">
        <span className={held ? "tv-design" : undefined}>
          {label} <b>{show(before.y)}</b>
        </span>
        <span>
          Trial <b>{show(trial.y)}</b>
        </span>
        {addOutcome}
      </div>
      {held && view !== "Math" && view !== "Target" && (
        <div className="tv-held" title={held}>
          Held · {held}
        </div>
      )}
      {view === "Target" ? (
        renderTarget(selected)
      ) : view !== "Math" && !samples.length ? (
        <p className="tv-empty">
          {current.errors.get(selected) ?? "No resolved samples in this range."}
        </p>
      ) : view === "Plot" ? (
        <TrialPlot
          {...axes}
          working={working}
          page={page}
          inputId={inputId}
          outputId={selected}
          displayed={(n) =>
            preferred?.fromBase(target?.absolute ? n + 273.15 : n) ?? n
          }
        />
      ) : view === "Table" ? (
        <TrialTable {...axes} />
      ) : (
        <TrialMath
          key={selected}
          page={page}
          current={current}
          output={selected}
          inputIds={held ? inputIds : undefined}
          axis={inputId}
        />
      )}
    </section>
  );
}
