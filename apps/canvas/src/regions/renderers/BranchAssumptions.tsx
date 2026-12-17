import { useMemo, useState } from "react";
import { ChevronRight, RotateCcw } from "lucide-react";
import {
  branchInputs,
  branchName,
  branchStudy,
  branchValue,
  type AssumptionEdit,
  type BranchInput,
} from "../branchAssumptions";
import type { Page } from "../document";
import type {
  EngineeringProblem,
  EngineeringProblemSettings,
} from "../engineeringProblems";
import type { LiveRequest } from "../liveDesign";
import { display } from "./designFormatting";
import "../styles/branchAssumptions.css";

type Props = {
  page: Page;
  problem: EngineeringProblem;
  request: LiveRequest;
  initialFilter?: string;
  expansion?: { id: string; value: number };
  solved?: LiveRequest["inputs"];
  pin?: LiveRequest["inputs"];
  branch: (settings: EngineeringProblemSettings, live: LiveRequest) => void;
  close: () => void;
};

export function BranchAssumptions({
  page,
  problem,
  request,
  initialFilter = "",
  expansion,
  solved,
  pin,
  branch,
  close,
}: Props) {
  const inputs = useMemo(() => branchInputs(page, problem), [page, problem]);
  const [edits, change] = useState<Record<string, AssumptionEdit>>(() => {
    const edits: Record<string, AssumptionEdit> = {};
    const a = inputs.find((i) => i.id === expansion?.id);
    if (expansion && a?.axis)
      edits[a.id] = {
        [expansion.value < a.axis.low ? "low" : "high"]: branchValue(
          a,
          expansion.value,
        ),
      };
    return edits;
  });
  const [names, rename] = useState<Record<number, string>>({});
  const [name, setName] = useState(() => branchName(page, problem));
  const [filter, find] = useState(initialFilter);
  const [error, report] = useState("");
  const cases = problem.space.cases;
  const query = filter.trim().toLowerCase();
  const rows =
    initialFilter &&
    initialFilter === filter &&
    inputs.some((a) => a.name === initialFilter)
      ? inputs.filter((a) => a.name === initialFilter)
      : inputs.filter((a) =>
          [
            a.name,
            a.unit,
            ...a.goals,
            ...a.checks,
            ...a.cases.map((i) => names[i] ?? cases[i].name),
          ].some((label) => label.toLowerCase().includes(query)),
        );
  const position = (a: BranchInput) =>
    a.axis
      ? request.free.includes(a.id)
        ? solved?.[a.id]
        : request.inputs[a.id]
      : undefined;
  function edge(a: BranchInput) {
    if (!a.axis) return;
    const v = position(a);
    return v === a.axis.low
      ? "At min"
      : v === a.axis.high
        ? "At max"
        : undefined;
  }
  function role(a: BranchInput, edit: AssumptionEdit) {
    if (edit.release) return "New variable";
    if (a.cases.length)
      return a.cases.length === 1
        ? "1 override"
        : a.cases.length + " overrides";
    if (a.axis) return request.free.includes(a.id) ? "Auto" : "Held";
    if (a.proposal) return edit.include ? "Added" : "Fixed";
    if (a.fixed) return "Constant";
    return a.grid ? "Grid range" : "System";
  }
  function rank(a: BranchInput) {
    return a.cases.length ? 0 : edge(a) ? 1 : a.proposal ? 2 : a.axis ? 3 : 4;
  }
  function update(id: string, edit?: AssumptionEdit) {
    const next = { ...edits };
    if (edit) next[id] = edit;
    else delete next[id];
    change(next);
    report("");
  }
  return (
    <form
      className="ld-branch-assumptions"
      aria-label="Branch assumptions"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        try {
          const next = branchStudy(
            page,
            problem,
            request,
            name,
            edits,
            names,
            pin,
          );
          if (expansion) {
            const a = next.settings.space.variables.find(
              (v) => v.id === expansion.id,
            );
            if (a && expansion.value >= a.low && expansion.value <= a.high)
              next.live.inputs[a.id] = expansion.value;
          }
          branch(next.settings, next.live);
        } catch (e) {
          report((e as Error).message);
        }
      }}
    >
      <div className="ld-row">
        <strong>Change assumptions</strong>
        <input
          aria-label="Find assumption"
          type="search"
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
          placeholder="Input, case, goal or check"
          value={filter}
          onChange={(e) => find(e.target.value)}
        />
      </div>
      <small>
        Review case values or change search ranges. The new study keeps the
        original checks and deviation plan.
      </small>
      {expansion && (
        <small>
          Dragged beyond the search range. The branch starts at the dragged
          value if it fits the new bounds.
        </small>
      )}
      <div className="ld-range-list">
        {!rows.length && <small>No matching assumptions.</small>}
        {rows
          .sort((a, b) => rank(a) - rank(b))
          .map((a) => {
            const { id, axis, proposal } = a;
            const edit = edits[id] ?? {};
            const range =
              axis ??
              (edit.release ? a.release : edit.include ? proposal : undefined);
            const current = position(a) ?? a.value;
            const show = (v: number) => branchValue(a, v);
            const override = (i: number) =>
              edit.overrides?.[i] ?? show(cases[i].inputs[id]);
            const overrides = [...new Set(a.cases.map(override))];
            return (
              <details
                key={id}
                open={initialFilter === a.name || undefined}
                data-edited={!!edits[id] || undefined}
              >
                <summary>
                  <ChevronRight size={13} />
                  <b>{a.name}</b>
                  {edge(a) && <span className="ld-at-edge">{edge(a)}</span>}
                  <small>{role(a, edit)}</small>
                  <span>
                    {a.cases.length
                      ? overrides.length > 1
                        ? "Mixed"
                        : overrides[0] + " " + a.unit
                      : axis && position(a) === undefined
                        ? "Solving…"
                        : display(current, a)}
                  </span>
                </summary>
                <div className="ld-branch-fields">
                  <div className="ld-row">
                    <small>
                      Worksheet {display(a.value, a)}
                      {a.goals.length > 0 && " · " + a.goals.join(", ")}
                      {a.checks.length > 0 && " · " + a.checks.join(", ")}
                    </small>
                    {edits[id] && (
                      <button
                        type="button"
                        aria-label={"Reset " + a.name + " edits"}
                        onClick={() => update(id)}
                      >
                        <RotateCcw size={13} /> Reset
                      </button>
                    )}
                  </div>
                  {a.release && (
                    <label>
                      <input
                        type="checkbox"
                        checked={!!edit.release}
                        onChange={(e) =>
                          update(
                            id,
                            e.target.checked ? { release: true } : undefined,
                          )
                        }
                      />
                      Vary {a.name} instead
                    </label>
                  )}
                  {edit.release && (
                    <small>
                      Starts held at the worksheet value. Removes {a.name} from{" "}
                      {a.cases.length} case overrides
                      {a.grid ? " and grid uncertainty" : ""} in this branch.
                      The source stays unchanged.
                    </small>
                  )}
                  {!edit.release && a.cases.length > 0 && (
                    <>
                      <small>
                        Only these cases override the worksheet. Their values
                        stay fixed during search.
                      </small>
                      {a.cases.length > 1 && (
                        <label>
                          All overrides
                          <input
                            type="number"
                            step="any"
                            aria-label={a.name + " · All overrides"}
                            placeholder="Mixed"
                            value={overrides.length === 1 ? overrides[0] : ""}
                            onChange={(e) =>
                              update(id, {
                                overrides: Object.fromEntries(
                                  a.cases.map((i) => [i, e.target.value]),
                                ),
                              })
                            }
                          />
                          {a.unit}
                        </label>
                      )}
                      {a.cases.map((i) => (
                        <label key={i}>
                          <span>{names[i] ?? cases[i].name}</span>
                          <input
                            type="number"
                            step="any"
                            aria-label={a.name + " · " + cases[i].name}
                            value={override(i)}
                            onChange={(e) =>
                              update(id, {
                                overrides: {
                                  ...edit.overrides,
                                  [i]: e.target.value,
                                },
                              })
                            }
                          />
                          {a.unit}
                        </label>
                      ))}
                    </>
                  )}
                  {proposal && (
                    <label>
                      <input
                        type="checkbox"
                        checked={!!edit.include}
                        onChange={(e) =>
                          update(
                            id,
                            e.target.checked ? { include: true } : undefined,
                          )
                        }
                      />
                      Include {a.name} in search
                    </label>
                  )}
                  {range && (
                    <>
                      <div className="ld-row">
                        {(["low", "high"] as const).map((key) => {
                          const caption = key === "low" ? "Min" : "Max";
                          return (
                            <label key={key}>
                              {caption}
                              <input
                                type="number"
                                step="any"
                                aria-label={caption + " " + a.name}
                                value={edit[key] ?? show(range[key])}
                                onChange={(e) =>
                                  update(id, { ...edit, [key]: e.target.value })
                                }
                              />
                              {a.unit}
                            </label>
                          );
                        })}
                      </div>
                      {axis?.samples && (
                        <small>
                          Editing the range replaces explicit grid samples with
                          equally spaced values.
                        </small>
                      )}
                    </>
                  )}
                  {proposal && (
                    <small>
                      {proposal.likelyConstant && "Likely a constant. "}Review
                      the suggested ±10% bounds. New inputs start held at the
                      worksheet value.
                    </small>
                  )}
                  {a.grid && !edit.release && (
                    <small>
                      Grid uncertainty uses {display(a.grid.low, a)} to{" "}
                      {display(a.grid.high, a)}. Live design ignores grid draws
                      and keeps this input outside search.
                    </small>
                  )}
                  {a.fixed && (
                    <small>
                      Fixed by the study as a constant. Review constants in
                      Design Explorer.
                    </small>
                  )}
                  {!a.fixed &&
                    !a.grid &&
                    !a.cases.length &&
                    !proposal &&
                    !axis && (
                      <small>
                        The system graph controls this input. Edit its range
                        there.
                      </small>
                    )}
                </div>
              </details>
            );
          })}
        {!!cases.length && !query && (
          <details>
            <summary>
              <ChevronRight size={13} />
              <b>Rename cases</b>
            </summary>
            <div className="ld-branch-fields">
              {cases.map((c, i) => (
                <label key={i}>
                  {c.name}
                  <input
                    type="text"
                    aria-label={"Rename case " + c.name}
                    value={names[i] ?? c.name}
                    onChange={(e) => {
                      rename({ ...names, [i]: e.target.value });
                      report("");
                    }}
                  />
                </label>
              ))}
            </div>
          </details>
        )}
      </div>
      {query &&
        Object.keys(edits).some((id) => !rows.some((a) => a.id === id)) && (
          <button type="button" onClick={() => find("")}>
            Review edits outside this filter
          </button>
        )}
      {error && <div role="alert">{error}</div>}
      {cases.some((c) =>
        Object.keys(c.inputs).every((id) => edits[id]?.release),
      ) && (
        <small role="status">
          Cases that become identical to nominal will be removed from this
          branch ·{" "}
          {cases
            .filter((c) =>
              Object.keys(c.inputs).every((id) => edits[id]?.release),
            )
            .map((c) => c.name)
            .join(", ")}
        </small>
      )}
      <div className="ld-row">
        <input
          type="text"
          aria-label="New study name"
          maxLength={160}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            report("");
          }}
        />
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button className="ld-save" disabled={!name.trim()}>
          Create branch
        </button>
      </div>
    </form>
  );
}
