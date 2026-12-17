import { useState } from "react";
import { expandLever } from "../designLevers";
import { adaptiveCapacity } from "../adaptiveSampling";
import type { EngineeringProblem } from "../engineeringProblems";
import type { LiveRequest } from "../liveDesign";
import type { liveAssumptions } from "../liveAssumptions";
import type { DiscoveryEditPort } from "./LiveFindings";
import { scaleUnitValue, unscaleUnitValue } from "../../notebook/scientific";
import { fmt } from "./designFormatting";

export function LiveAssumptions({
  choices,
  problem,
  request,
  edit,
}: {
  choices: ReturnType<typeof liveAssumptions>;
  problem: EngineeringProblem;
  request: LiveRequest;
  edit: DiscoveryEditPort;
}) {
  const [chosen, choose] = useState<string[]>([]);
  const [error, report] = useState("");
  return (
    <form
      className="lf-memory"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const inputs = { ...request.inputs };
        let space = problem.space;
        try {
          for (const a of choices) {
            if (!chosen.includes(a.id)) continue;
            const read = (edge: string) =>
              scaleUnitValue(Number(form.get(edge + a.id)), a.scale) + a.offset;
            const low = read("low"),
              high = read("high");
            if (!(low < high && a.value >= low && a.value <= high))
              throw Error(
                "Use increasing bounds that include the worksheet value for " +
                  a.name +
                  ".",
              );
            space = expandLever(space, { input: a.id, low, high });
            inputs[a.id] = a.value;
          }
          const name = String(form.get("name")).trim();
          edit(
            { name, space, limits: request.limits, stress: problem.stress },
            {
              ...request,
              inputs,
              budget: Math.min(
                request.budget,
                adaptiveCapacity(
                  space,
                  request.stress ? problem.stress : undefined,
                ),
              ),
            },
            { name },
            problem.system ? problem.id : undefined,
          );
        } catch (e) {
          report((e as Error).message);
        }
      }}
    >
      <small>
        These inputs affect the study but stay fixed during search. Select any
        combination to explore in a new study. Review the suggested ±10% ranges.
        The original cases and deviation plan carry over.
      </small>
      <div className="ld-range-list">
        {choices.map((a) => {
          const active = chosen.includes(a.id);
          const shown = (v: number) => unscaleUnitValue(v - a.offset, a.scale);
          return (
            <div key={a.id} className="lf-assumption">
              <label>
                <input
                  type="checkbox"
                  aria-label={"Explore " + a.name}
                  checked={active}
                  onChange={() =>
                    choose(
                      active
                        ? chosen.filter((id) => id !== a.id)
                        : [...chosen, a.id],
                    )
                  }
                />
                {a.name}
              </label>
              <span>
                {fmt(shown(a.value))} {a.unit}
              </span>
              {active ? (
                <div className="ld-row">
                  {(["low", "high"] as const).map((edge) => (
                    <label key={edge}>
                      {edge === "low" ? "Min" : "Max"}
                      <input
                        required
                        type="number"
                        step="any"
                        name={edge + a.id}
                        aria-label={edge + " " + a.name}
                        defaultValue={shown(a[edge])}
                      />
                    </label>
                  ))}
                </div>
              ) : (
                <small>
                  {a.likelyConstant
                    ? "Likely constant"
                    : a.goals.length +
                      " goals · " +
                      a.checks.length +
                      " checks"}
                </small>
              )}
            </div>
          );
        })}
      </div>
      <div className="ld-row">
        <input
          name="name"
          required
          maxLength={160}
          aria-label="Branch study name"
          defaultValue={problem.name.slice(0, 142) + " · Expanded"}
        />
        <button className="ld-save" disabled={!chosen.length}>
          Branch and search
        </button>
      </div>
      {error && <div role="alert">{error}</div>}
    </form>
  );
}
