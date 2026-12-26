import { useEffect, useState } from "react";
import type {
  CrossoverRequest,
  CrossoverPoint,
  crossoverOptions,
} from "../candidateCrossover";
import type { CombinationFinding } from "../candidateCombinations";
import type {
  InteractionMap,
  InteractionFinding,
} from "../candidateInteractions";
import type { CrossoverReply } from "../crossover.worker";
import "../styles/interactionFindings.css";

export type Inputs = ReturnType<typeof crossoverOptions>["inputs"];
export type Finding = InteractionFinding | CombinationFinding;
export function discoveries(reply?: CrossoverReply): Finding[] {
  const all = [
    ...(reply?.pairs?.findings ?? []),
    ...(reply?.groups?.findings ?? []),
  ];
  return all.sort(
    (a, b) => Number(b.kind === "lead") - Number(a.kind === "lead"),
  );
}
export const inputName = (inputs: Inputs, id: string) =>
  inputs.find((i) => i.input === id)?.label ?? id;
export function findingName(f: Finding, inputs: Inputs) {
  const names = [
    f.request.input,
    f.request.second.input,
    ...(f.request.held ?? []).map((h) => h.input),
  ];
  return names.map((id) => inputName(inputs, id)).join(" × ");
}
const show = (v: number) => String(Number(v.toPrecision(6)));
function sameAxis(
  a: NonNullable<CrossoverRequest["second"]>,
  b: NonNullable<CrossoverRequest["second"]>,
) {
  return (
    a.input === b.input &&
    a.low === b.low &&
    a.high === b.high &&
    a.unit === b.unit
  );
}
export function matches(r: CrossoverRequest, f: Finding) {
  const t = f.request;
  return (
    !!r.second &&
    sameAxis(r, t) &&
    sameAxis(r.second, t.second) &&
    (r.held?.length ?? 0) === (t.held?.length ?? 0) &&
    (r.held ?? []).every((h) =>
      t.held?.some(
        (k) => k.input === h.input && k.value === h.value && k.unit === h.unit,
      ),
    )
  );
}
export function cell(map: InteractionMap, x: number, y: number) {
  const i = map.xs.indexOf(x),
    j = map.ys.indexOf(y);
  return i < 0 || j < 0 ? undefined : j * map.xs.length + i;
}
export function metric(f: Finding, p: CrossoverPoint) {
  if (f.kind === "lead")
    return p.leader === 0
      ? "A leads"
      : p.leader === 1
        ? "B leads"
        : "No leader";
  const name = f.design === 0 ? "A" : "B";
  const { value, pass } = p.readings[f.design!];
  if (f.kind === "check") return name + (pass ? " passes" : " fails");
  const met =
    f.request.mode === "max"
      ? value! >= f.request.target!
      : value! <= f.request.target!;
  return name + (met ? " meets target" : " misses target");
}

export function InteractionFindings({
  map,
  reply,
  inputs,
  open,
  match,
  jump,
  index,
  restoreHeld,
}: {
  map: InteractionMap;
  reply?: CrossoverReply;
  inputs: Inputs;
  open?: (f: Finding) => void;
  match?: Finding;
  jump: (index: number) => void;
  index: number;
  restoreHeld?: (input: string, value: number, match: Finding) => void;
}) {
  const { pairs, groups } = reply ?? {};
  const findings = discoveries(reply);
  const at = match && cell(map, match.x, match.y);
  const ref = map.reference.y * map.xs.length + map.reference.x;
  const group = match && "changes" in match ? match : undefined;
  const [onlyGroups, filter] = useState(!!group);
  const activeOnlyGroups = onlyGroups && !!groups?.findings.length;
  useEffect(() => {
    if (onlyGroups && !groups?.findings.length) {
      filter(false);
    }
  }, [onlyGroups, groups?.findings.length]);
  const start = group?.baseline ?? map.points[ref];
  return (
    <>
      {match && at !== undefined && (
        <div className="ix-proof">
          <button aria-pressed={index === at} onClick={() => jump(at)}>
            {metric(match, start)} → {metric(match, map.points[at])}
          </button>
          <small>
            {group
              ? "All " +
                group.verifiedSubsets +
                " smaller combinations, including the baseline, preserved the original outcome."
              : "Neither change alone produced this switch."}
          </small>
          {group && (
            <div className="ix-without">
              <small>Undo one change</small>
              {group.changes.map((c, i) => (
                <button
                  key={c.input}
                  title={c.label + " " + c.from + " → " + c.to + " " + c.unit}
                  disabled={i >= 2 && !restoreHeld}
                  onClick={() => {
                    if (i >= 2) restoreHeld?.(c.input, c.from, group);
                    else
                      jump(
                        cell(
                          map,
                          i === 0 ? c.from : match.x,
                          i === 1 ? c.from : match.y,
                        )!,
                      );
                  }}
                >
                  <span>
                    {c.label} → {show(c.from)} {c.unit}
                  </span>
                  <span>{metric(group, group.without[i])}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {open && (
        <>
          {!!groups?.findings.length && !!pairs?.findings.length && (
            <div className="ix-filter">
              <button aria-pressed={!onlyGroups} onClick={() => filter(false)}>
                All · {findings.length}
              </button>
              <button aria-pressed={onlyGroups} onClick={() => filter(true)}>
                3+ inputs · {groups.findings.length}
              </button>
            </div>
          )}
          <div className="ix-list" aria-label="Discovered interactions">
            {findings
              .filter((f) => !activeOnlyGroups || "changes" in f)
              .map((f, i) => (
                <button
                  key={i}
                  aria-pressed={f === match}
                  onClick={() => {
                    if (f === match && at !== undefined) jump(at);
                    else open(f);
                  }}
                >
                  <span>{findingName(f, inputs)}</span>
                  <small>
                    {f.kind === "lead"
                      ? "Lead changes"
                      : (f.design === 0 ? "A" : "B") +
                        (f.kind === "target"
                          ? " · Target crossed"
                          : " · Check changes")}
                  </small>
                </button>
              ))}
          </div>
        </>
      )}
      {pairs && groups ? (
        <small>
          {!findings.length && "No joint switch observed. "}
          {pairs.tested}/{pairs.total} pairs · {groups.tested} probes of 3+
          inputs
          {pairs.truncated || groups.truncated ? " · Budget reached" : ""}.
          Samples can miss changes.
        </small>
      ) : reply?.error ? (
        <small role="alert">{reply.error}</small>
      ) : null}
    </>
  );
}
