import { useId, useState } from "react";
import type { Quantity } from "../../notebook/math";
import type { Region } from "../document";
import {
  MIN_EQUATION_WIDTH,
  MAX_EQUATION_WIDTH,
  type EquationDisplayEdit,
  type EquationDisplayMode,
} from "../equationDisplay";
import { DisplaySettings, ResultUnitFields } from "./DisplaySettings";

type EquationDisplayProps = {
  region: Region;
  name?: string;
  value?: Quantity;
  save: (changes: EquationDisplayEdit) => void;
};

export function EquationDisplay(props: EquationDisplayProps) {
  // Keep the accepted source and save intent from when this dialog opened.
  const [opened, setOpened] = useState<EquationDisplayProps>();
  return (
    <>
      <button
        type="button"
        className="er-equation-display"
        aria-haspopup="dialog"
        aria-label={`Display options for ${props.name ?? "expression"}`}
        onClick={(event) => {
          event.stopPropagation();
          setOpened(props);
        }}
      >
        Display
      </button>
      {opened && (
        <EquationDisplayDialog {...opened} close={() => setOpened(undefined)} />
      )}
    </>
  );
}

function EquationDisplayDialog({
  region,
  name,
  value,
  close,
  save,
}: EquationDisplayProps & { close: () => void }) {
  const id = useId();
  const storedMode = region.equationDisplay ?? "full";
  const initialMode =
    !name && storedMode === "name-value" ? "value" : storedMode;
  const [mode, setMode] = useState<EquationDisplayMode>(initialMode);
  const [width, setWidth] = useState(region.equationWidth?.toString() ?? "");
  const [unit, setUnit] = useState(region.displayUnit ?? "");
  return (
    <DisplaySettings
      title="Equation display"
      subject={name}
      close={close}
      save={() => {
        const changes: EquationDisplayEdit = {};
        if (mode !== initialMode) changes.mode = mode;
        if (width !== (region.equationWidth?.toString() ?? ""))
          changes.width = width === "" ? null : Number(width);
        if (value && unit !== (region.displayUnit ?? "")) changes.unit = unit;
        if (Object.keys(changes).length) save(changes);
      }}
    >
      <label htmlFor={`${id}-mode`}>Show</label>
      <select
        id={`${id}-mode`}
        value={mode}
        onChange={(event) => setMode(event.target.value as EquationDisplayMode)}
      >
        <option value="full">Full equation</option>
        {name && <option value="name-value">Name + value</option>}
        <option value="value">Value only</option>
      </select>
      <label htmlFor={`${id}-width`}>Width (canvas px)</label>
      <div className="er-settings-input-row">
        <input
          id={`${id}-width`}
          type="number"
          min={MIN_EQUATION_WIDTH}
          max={MAX_EQUATION_WIDTH}
          step={1}
          value={width}
          placeholder="Auto"
          onChange={(event) => setWidth(event.target.value)}
        />
        <button type="button" disabled={!width} onClick={() => setWidth("")}>
          Reset to auto
        </button>
      </div>
      {value && (
        <ResultUnitFields value={value} draft={unit} setDraft={setUnit} />
      )}
    </DisplaySettings>
  );
}
