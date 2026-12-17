import { useMemo } from "react";
import { X } from "lucide-react";
import { designCheckAt, type DesignPoint } from "../designSpace";
import type { Field, Cell } from "../liveDesign.worker";
import type { LiveRequest } from "../liveDesign";
import type { initializeLiveStudy } from "./LiveDesign";
import { fmt } from "./designFormatting";
import "../styles/searchAdjustment.css";

type Study = Exclude<ReturnType<typeof initializeLiveStudy>, string>;
type Props = {
  goals: Study["goals"];
  requirements: string[];
  texts: Readonly<Record<string, string>>;
  point?: DesignPoint;
  request: LiveRequest;
  field?: Field;
  cells: (Cell | undefined)[];
  metric: string;
  choose: (id?: string) => void;
  move: (inputs: LiveRequest["inputs"]) => void;
  target: (value: number | undefined, id: string) => void;
};

// Sort by the sampled response. In particular, never infer an input by
// interpolating between points on disconnected or non-monotonic surfaces.
export function SearchAdjustment({
  goals,
  requirements,
  texts,
  point,
  request,
  field,
  cells,
  metric,
  choose,
  move,
  target,
}: Props) {
  const j = goals.findIndex((g) => g.id === metric);
  const goal = goals[j];
  const checkIndex = requirements.indexOf(metric);
  const check = point && !goal ? designCheckAt(point, -1, metric) : undefined;
  const limiting =
    check && point?.cases.find((c) => c.checks[checkIndex] === check);
  const unit = goal?.unit ?? check?.unit ?? "";
  const value = goal ? point?.scores[j] : check?.margin;
  const ready =
    field && cells.filter(Boolean).length === field.size ** field.axes.length;
  const samples = useMemo(() => {
    if (!field || !ready) return [];
    const { size, axes } = field;
    return cells
      .flatMap((cell, index) => {
        if (!cell) return [];
        const result = j >= 0 ? cell.scores[j] : cell.margins[checkIndex];
        if (result == null) return [];
        // Restore the worker's requested coordinates including exact focused
        // endpoints. Do not replace Auto seeds with the map's solved values.
        const coordinates: LiveRequest["inputs"] = {};
        axes.forEach(({ id, low, high }, i) => {
          const k = i ? Math.floor(index / size) : index % size;
          coordinates[id] =
            k === size - 1 ? high : low + (high - low) * (k / (size - 1));
        });
        return [{ result, coordinates }];
      })
      .sort((a, b) => a.result - b.result);
  }, [field, ready, cells, j, checkIndex]);
  let selected = 0,
    distance = Infinity;
  if (field)
    samples.forEach(({ coordinates }, i) => {
      const d = field.axes.reduce(
        (sum, a) =>
          sum +
          ((coordinates[a.id] - request.inputs[a.id]) / (a.high - a.low)) ** 2,
        0,
      );
      if (d < distance) {
        distance = d;
        selected = i;
      }
    });
  const sampled = samples[selected]?.result;
  const label = goal ? "score" : "margin";
  const limit = request.limits[metric];
  return (
    <div className="cs-adjust" role="group" aria-label="Goals and checks">
      <select
        aria-label="Seek sample by"
        value={metric}
        title={goal?.name ?? texts[metric]}
        onChange={(e) => choose(e.target.value)}
      >
        {!!requirements.length && (
          <optgroup label="Worst check margin">
            {requirements.map((id) => (
              <option key={id} value={id}>
                {texts[id]}
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label="Objective score">
          {goals.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
              {g.mode === "target" ? " error" : ""}
            </option>
          ))}
        </optgroup>
      </select>
      <span
        className="cs-measured"
        title={limiting ? "Worst margin · " + limiting.name : "Current probe"}
      >
        {value == null ? (
          point ? (
            "Unresolved"
          ) : (
            "Solving…"
          )
        ) : (
          <>
            <b data-match={check?.pass ?? undefined}>
              {fmt(value)} {unit}
            </b>{" "}
            {goal ? "score" : check?.pass ? "margin" : "failed"}
          </>
        )}
      </span>
      {ready && samples.length > 1 ? (
        <>
          <span>Sample</span>
          <input
            type="range"
            min={0}
            max={samples.length - 1}
            step={1}
            value={selected}
            aria-label={"Seek by sampled " + label}
            aria-valuetext={fmt(sampled) + " " + unit}
            title={
              "Move to a tested point by " +
              label +
              " · Auto inputs are re-solved at the probe"
            }
            onChange={(e) =>
              move({
                ...request.inputs,
                ...samples[e.currentTarget.valueAsNumber].coordinates,
              })
            }
          />
          <span className="cs-sampled">
            {fmt(sampled)} {unit}
          </span>
        </>
      ) : (
        <span>
          {!field
            ? "Hold an input to sample"
            : !ready
              ? "Sampling…"
              : "Too few resolved samples"}
        </span>
      )}
      {goal && (
        <button
          type="button"
          disabled={limit == null && value == null}
          title={
            limit == null
              ? "Use this probe’s score as a limit"
              : "Remove this goal’s limit"
          }
          onClick={() =>
            target(limit == null ? (value ?? undefined) : undefined, metric)
          }
        >
          {limit == null ? "Set limit" : "Clear " + fmt(limit)}
        </button>
      )}
      <button
        type="button"
        aria-label="Close goals and checks"
        onClick={() => choose()}
      >
        <X size={13} />
      </button>
    </div>
  );
}
