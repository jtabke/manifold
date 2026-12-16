import { useId, useState, type ReactNode } from "react";
import {
  DEFAULT_NUMBER_FORMAT,
  type NumberFormat,
} from "../../notebook/numberFormat";
import { sameJson } from "../immutableJson";
import type { Quantity } from "../../notebook/math";
import type { Region } from "../document";
import {
  DISPLAY_LABELS,
  EQUATION_DISPLAY_MODES,
  formatSummary,
  MIN_EQUATION_WIDTH,
  MAX_EQUATION_WIDTH,
  type EquationDisplayEdit,
  type EquationDisplayMode,
} from "../equationDisplay";
import { DisplaySettings, ResultUnitFields } from "./DisplaySettings";

type EquationDisplayProps = {
  region: Region;
  trigger?: ReactNode;
  worksheetFormat?: NumberFormat;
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
        className={
          props.trigger != null ? "er-inline-unit" : "er-equation-display"
        }
        aria-haspopup="dialog"
        aria-label={`${props.trigger != null ? "Change units" : "Display options"} for ${props.name ?? "expression"}`}
        onClick={(event) => {
          event.stopPropagation();
          setOpened(props);
        }}
      >
        {props.trigger ?? "Display"}
      </button>
      {opened && (
        <EquationDisplayDialog {...opened} close={() => setOpened(undefined)} />
      )}
    </>
  );
}

function EquationDisplayDialog({
  region,
  worksheetFormat,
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
  const [override, setOverride] = useState(region.numberFormat);
  const [defaults, setDefaults] = useState(worksheetFormat);
  const inherited = defaults ?? DEFAULT_NUMBER_FORMAT;
  const format = override ?? inherited;
  const fixed = format.mode === "fixed";
  return (
    <DisplaySettings
      title="Equation display"
      subject={name}
      close={close}
      save={() => {
        const changes: EquationDisplayEdit = {};
        if (!sameJson(override, region.numberFormat))
          changes.numberFormat = override ?? null;
        if (!sameJson(defaults, worksheetFormat))
          changes.worksheetFormat = defaults ?? null;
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
        {EQUATION_DISPLAY_MODES.map((key) =>
          key === "name-value" && !name ? null : (
            <option key={key} value={key}>
              {DISPLAY_LABELS[key]}
            </option>
          ),
        )}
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
      <div className="er-settings-format">
        <label>
          Number format
          <select
            value={override?.mode ?? ""}
            onChange={(e) => {
              const mode = e.target.value as NumberFormat["mode"] | "";
              setOverride(
                mode
                  ? {
                      mode,
                      digits: Math.max(mode === "fixed" ? 0 : 1, format.digits),
                    }
                  : undefined,
              );
            }}
          >
            <option value="">Worksheet default</option>
            <option value="significant">Significant</option>
            <option value="fixed">Fixed</option>
            <option value="engineering">Engineering</option>
            <option value="scientific">Scientific</option>
          </select>
        </label>
        <label>
          {fixed ? "Decimals" : "Digits"}
          <select
            value={format.digits}
            onChange={(e) =>
              setOverride({ ...format, digits: Number(e.target.value) })
            }
          >
            {Array.from({ length: 16 }, (_, n) =>
              n || fixed ? <option key={n}>{n}</option> : null,
            )}
          </select>
        </label>
      </div>
      <p className="er-settings-hint">
        Worksheet default: {formatSummary(inherited)}. Applies to equations
        without an override.
      </p>
      <div className="er-settings-input-row">
        <button
          type="button"
          disabled={!override}
          onClick={() => {
            setDefaults(format);
            setOverride(undefined);
          }}
        >
          Set as worksheet default
        </button>
        <button
          type="button"
          disabled={!defaults}
          onClick={() => setDefaults(undefined)}
        >
          Reset default
        </button>
      </div>
      {value && (
        <ResultUnitFields
          value={value}
          draft={unit}
          setDraft={setUnit}
          format={format}
        />
      )}
    </DisplaySettings>
  );
}
