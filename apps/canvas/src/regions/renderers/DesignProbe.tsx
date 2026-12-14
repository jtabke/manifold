import { useState } from "react";
import { scaleUnitValue } from "../../notebook/scientific";
import { display, shown } from "./designFormatting";
import {
  designSpaceDimensions,
  type DesignSpace,
  type designSpaceOptions,
} from "../designSpace";
import type { Page } from "../document";

type Input = ReturnType<typeof designSpaceOptions>["inputs"][number];
export function probeCase(
  page: Page,
  space: DesignSpace,
  a: Input,
  value = a.value,
) {
  const prefix = "Try " + a.name;
  const names = new Set(space.cases.map((c) => c.name.trim().toLowerCase()));
  let name = prefix;
  for (let n = 2; names.has(name.toLowerCase()); n++) name = prefix + " " + n;
  const next = {
    ...space,
    cases: [...space.cases, { name, inputs: { [a.id]: value } }],
  };
  return { ...next, dimensions: designSpaceDimensions(page, next) };
}

export function DesignProbe({
  page,
  inputs,
  space,
  update,
  finish,
}: {
  page: Page;
  inputs: Input[];
  space: DesignSpace;
  update: (s: DesignSpace) => void;
  finish: (keep: boolean) => void;
}) {
  const [id, value] = Object.entries(space.cases.at(-1)!.inputs)[0];
  const a = inputs.find((i) => i.id === id)!;
  const [invalid, warn] = useState(false);
  const center = shown(a.value, a);
  const radius = Math.abs(center) * 0.5 || 1;
  const n = shown(value, a);
  const [text, setText] = useState(String(Number(n.toPrecision(12))));
  function replace(input: Input, v: number) {
    if (!Number.isFinite(v)) {
      warn(true);
      return;
    }
    warn(false);
    update(
      probeCase(page, { ...space, cases: space.cases.slice(0, -1) }, input, v),
    );
  }
  return (
    <div className="ds-probe">
      <div className="ds-actions">
        <b>What if</b>
        <select
          aria-label="Vary fixed input"
          value={id}
          onChange={(e) => {
            const input = inputs.find((i) => i.id === e.target.value)!;
            replace(input, input.value);
          }}
        >
          {inputs.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name} {i.unit}
            </option>
          ))}
        </select>
        <input
          aria-label={"Vary " + a.name}
          type="range"
          min={Math.min(center - radius, n)}
          max={Math.max(center + radius, n)}
          step="any"
          value={n}
          onChange={(e) => {
            const v = Number(e.currentTarget.valueAsNumber.toPrecision(8));
            setText(String(v));
            replace(a, scaleUnitValue(v, a.scale) + a.offset);
          }}
        />
        <input
          type="number"
          step="any"
          aria-label="Trial value"
          value={text}
          aria-invalid={invalid}
          onChange={(e) => {
            setText(e.target.value);
            replace(
              a,
              scaleUnitValue(e.currentTarget.valueAsNumber, a.scale) + a.offset,
            );
          }}
        />
        <span>{a.unit}</span>
        <button disabled={invalid} onClick={() => finish(true)}>
          Add as case
        </button>
        <button onClick={() => finish(false)}>Discard trial</button>
      </div>
      <small>
        {invalid ? "Enter a finite value. Showing the last valid trial. " : ""}
        Temporary case · nominal {display(a.value, a)} · worksheet unchanged
      </small>
    </div>
  );
}
