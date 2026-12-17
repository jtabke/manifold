import { useMemo, useState } from "react";
import {
  ChevronRight,
  GitBranch,
  LockKeyhole,
  Sparkles,
  X,
} from "lucide-react";
import { scaleUnitValue } from "../../notebook/scientific";
import {
  branchInputs,
  branchValue,
  type BranchInput,
} from "../branchAssumptions";
import type { Page } from "../document";
import type {
  EngineeringProblem,
  EngineeringProblemSettings,
} from "../engineeringProblems";
import type { LiveRequest } from "../liveDesign";
import { BranchAssumptions } from "./BranchAssumptions";
import { display, fmt } from "./designFormatting";
import "../styles/liveDesign.css";
import "../styles/canvasDrivers.css";

type Props = {
  page: Page;
  problem: EngineeringProblem;
  request: LiveRequest;
  pin?: LiveRequest["inputs"];
  solved?: LiveRequest["inputs"];
  change: (live: LiveRequest) => void;
  branch?: (settings: EngineeringProblemSettings, live: LiveRequest) => void;
  initial?: string;
  close: () => void;
};

function role(a: BranchInput) {
  if (a.cases.length)
    return a.cases.length === 1 ? "1 override" : a.cases.length + " overrides";
  if (a.grid) return "Grid";
  if (a.proposal) return "Fixed";
  return a.fixed ? "Constant" : "System";
}

export function CanvasDrivers({
  page,
  problem,
  request,
  solved,
  pin,
  change,
  branch,
  initial,
  close,
}: Props) {
  const inputs = useMemo(() => branchInputs(page, problem), [page, problem]);
  const selected =
    inputs.find((a) => a.id === initial) ??
    inputs.find((a) => a.name === initial);
  const [filter, find] = useState("");
  const [review, open] = useState<string | undefined>(
    branch && selected && !selected.axis ? selected.name : undefined,
  );
  const query = filter.trim().toLowerCase();
  const rows = inputs.filter(
    (a) =>
      !query ||
      [
        a.name,
        a.unit,
        ...a.goals,
        ...a.checks,
        ...a.cases.map((i) => problem.space.cases[i].name),
      ].some((label) => label.toLowerCase().includes(query)),
  );
  const axes = rows
    .filter((a) => a.axis)
    .sort((a, b) => Number(b === selected) - Number(a === selected));
  const others = rows
    .filter((a) => !a.axis)
    .sort((a, b) => Number(!!b.cases.length) - Number(!!a.cases.length));
  const { free, inputs: values } = request;
  return (
    <div className="ld canvas-drivers">
      <div className="ld-row cd-title">
        <strong>{review === undefined ? "Drivers" : "Branch study"}</strong>
        {review === undefined && (
          <small>
            {problem.space.variables.length - free.length} held · {free.length}{" "}
            auto
          </small>
        )}
        <button aria-label="Close drivers" onClick={close}>
          <X size={15} />
        </button>
      </div>
      {branch && review !== undefined ? (
        <BranchAssumptions
          page={page}
          problem={problem}
          request={request}
          solved={solved}
          pin={pin}
          initialFilter={review}
          branch={branch}
          close={() => open(undefined)}
        />
      ) : (
        <>
          <div className="ld-row cd-find">
            <input
              type="search"
              aria-label="Find driver"
              placeholder="Input, goal, check or case"
              value={filter}
              onChange={(e) => find(e.target.value)}
            />
            {branch && (
              <button
                onClick={() => open("")}
                title="Review ranges and case overrides in a new branch"
              >
                <GitBranch size={13} /> Assumptions
              </button>
            )}
          </div>
          {!rows.length && <small>No matching drivers.</small>}
          {axes.map((a) => {
            const { id, name, unit } = a;
            const { low, high } = a.axis!;
            const auto = free.includes(id);
            const value = auto ? solved?.[id] : values[id];
            const reading = value === undefined ? "" : branchValue(a, value);
            const min = branchValue(a, low),
              max = branchValue(a, high);
            const hold = (n: number) =>
              change({
                ...request,
                inputs: { ...values, [id]: n },
                free: free.filter((k) => k !== id),
              });
            return (
              <div className="cd-axis" key={id}>
                <div className="cd-line">
                  <strong title={name}>{name}</strong>
                  <input
                    key={String(auto) + reading}
                    type="number"
                    aria-label={"Value of " + name}
                    step="any"
                    min={min}
                    max={max}
                    disabled={auto}
                    placeholder="Solving…"
                    defaultValue={
                      auto && reading ? fmt(Number(reading)) : reading
                    }
                    onKeyDown={(e) => {
                      const el = e.currentTarget;
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        el.value = reading;
                        el.blur();
                      }
                      if (e.key === "Enter" && el.reportValidity()) el.blur();
                    }}
                    onBlur={(e) => {
                      const el = e.currentTarget;
                      if (
                        !el.value ||
                        !el.validity.valid ||
                        el.valueAsNumber === Number(reading)
                      ) {
                        el.value = reading;
                        return;
                      }
                      // Preserve exact endpoints through offset and unit round trips.
                      const n = el.valueAsNumber;
                      hold(
                        n === Number(min)
                          ? low
                          : n === Number(max)
                            ? high
                            : scaleUnitValue(n, a.scale) + a.offset,
                      );
                    }}
                  />
                  {unit && <small title={unit}>{unit}</small>}
                  <button
                    aria-label={"Auto-size " + name}
                    aria-pressed={auto}
                    title={
                      auto
                        ? "Hold the solved value"
                        : "Let the solver change " + name
                    }
                    disabled={auto && value === undefined}
                    onClick={() =>
                      auto
                        ? hold(value!)
                        : change({ ...request, free: [...free, id] })
                    }
                  >
                    {auto ? <Sparkles size={13} /> : <LockKeyhole size={13} />}
                    {auto ? "Auto" : "Held"}
                  </button>
                </div>
                <div className="cd-line cd-bounds">
                  <small data-edge={value === low || undefined} title={min}>
                    {fmt(Number(min))}
                  </small>
                  <input
                    type="range"
                    aria-label={"Adjust " + name}
                    aria-valuetext={
                      value === undefined ? "Solving" : display(value, a)
                    }
                    min={low}
                    max={high}
                    step="any"
                    value={value ?? values[id]}
                    disabled={auto}
                    onChange={(e) => hold(e.target.valueAsNumber)}
                  />
                  <small data-edge={value === high || undefined} title={max}>
                    {fmt(Number(max))}
                  </small>
                  {branch && (
                    <button
                      aria-label={"Edit range for " + name}
                      title="Change the search range in a new branch"
                      onClick={() => open(name)}
                    >
                      Range <ChevronRight size={12} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {!!others.length && (
            <small className="cd-other">Other inputs · {others.length}</small>
          )}
          {others.map((a) => {
            const overrides = new Set(
              a.cases.map((i) => problem.space.cases[i].inputs[a.id]),
            );
            const label =
              overrides.size > 1
                ? "Mixed"
                : display(overrides.values().next().value ?? a.value, a);
            return (
              <button
                key={a.id}
                className="cd-line cd-review"
                disabled={!branch}
                aria-label={"Review " + a.name}
                onClick={() => open(a.name)}
              >
                <strong title={a.name}>{a.name}</strong>
                <small>{role(a)}</small>
                <span title={"Worksheet " + display(a.value, a)}>{label}</span>
                <ChevronRight size={13} />
              </button>
            );
          })}
        </>
      )}
    </div>
  );
}
