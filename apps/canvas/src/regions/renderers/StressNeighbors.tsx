import type { DesignSpaceResult } from "../designSpace";
import {
  stressNeighbors,
  type DesignProblem,
  type DesignExploration,
} from "../designExplorer";
import { display } from "./designFormatting";

export function StressNeighbors({
  problem,
  result,
  matches,
  selected,
  pick,
}: {
  problem: DesignProblem;
  result: DesignSpaceResult;
  matches: DesignExploration;
  selected: number;
  pick: (index: number) => void;
}) {
  const rows = stressNeighbors(result, matches, selected);
  if (!rows.length) return null;
  return (
    <section>
      <h3>
        {rows[0].matches
          ? "Changes that meet the target"
          : "Changes that lose the match"}
      </h3>
      <small>
        Closest sampled shifts in this view. Each changes one input, with all
        others held fixed.
      </small>
      {rows.map(({ id, from, to, index, pass, matches }) => {
        const axis = problem.variables.find((v) => v.id === id)!;
        const delta = (to - from) / axis.scale;
        return (
          <div className="dw-row" key={index}>
            <span title={display(from, axis) + " → " + display(to, axis)}>
              {axis.name} {delta > 0 ? "+" : ""}
              {Number(delta.toPrecision(4))} {axis.unit}
            </span>
            <button onClick={() => pick(index)}>
              #{index} ·{" "}
              {matches ? "Matches" : pass ? "Outside filters" : "Fails checks"}
            </button>
          </div>
        );
      })}
    </section>
  );
}
