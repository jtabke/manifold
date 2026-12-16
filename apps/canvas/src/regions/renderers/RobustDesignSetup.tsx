import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Page } from "../document";
import type { DesignSpace, designSpaceOptions } from "../designSpace";
import { validateDesignStress, type DesignStress } from "../designStress";
import { savedInvestigations } from "../savedInvestigations";
import { adaptiveCapacity } from "../adaptiveDesign";

type Props = {
  page: Page;
  space: DesignSpace;
  inputs: ReturnType<typeof designSpaceOptions>["inputs"];
  initial?: DesignStress;
  stale: boolean;
  run: (stress: DesignStress, budget: number) => void;
  clear: () => void;
  cancel: () => void;
};

function draft({ ranges, samples, seed, corners }: DesignStress) {
  return {
    ranges: ranges.map((r) => ({
      ...r,
      low: String(r.low),
      high: String(r.high),
    })),
    samples: String(samples),
    seed: String(seed),
    corners: !!corners,
  };
}

function preview(page: Page, space: DesignSpace, stress: DesignStress) {
  if (!stress.ranges.length) return { budget: 0 };
  try {
    const settings = validateDesignStress(page, space, stress);
    return {
      settings,
      budget: Math.min(128, adaptiveCapacity(space, settings)),
    };
  } catch (error) {
    return { budget: 0, error: (error as Error).message };
  }
}

const number = (value: string) => (value.trim() ? Number(value) : NaN);

export function RobustDesignSetup({
  page,
  space,
  inputs,
  initial,
  stale,
  run,
  clear,
  cancel,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const [settings, set] = useState(() =>
    draft(initial ?? { ranges: [], samples: 32, seed: 1 }),
  );
  const [sourceName, setSourceName] = useState("");
  const change = (patch: Partial<typeof settings>) => {
    set({ ...settings, ...patch });
  };
  const { ranges, samples, seed, corners } = settings;
  const stress: DesignStress = {
    ranges: ranges.map((r) => ({
      ...r,
      low: number(r.low),
      high: number(r.high),
    })),
    samples: number(samples),
    seed: number(seed),
    ...(corners ? { corners: true } : {}),
  };
  const { budget, settings: validated, error } = preview(page, space, stress);
  const extremes = corners ? 2 ** ranges.length : 0;
  const evaluations =
    budget * (1 + space.cases.length) * (1 + stress.samples + extremes);
  const investigations = savedInvestigations(page).filter(
    (item) => !("pair" in item.request),
  );
  const available = inputs.filter(
    (a) =>
      !space.constants?.includes(a.id) && !ranges.some((r) => r.input === a.id),
  );
  const axis = (id: string) => inputs.find((a) => a.id === id);
  const variable = (id: string) => space.variables.some((v) => v.id === id);
  return (
    <dialog
      ref={dialog}
      className="iv-dialog ds dw-stress"
      aria-label="Robust search"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (validated && !stale) run(validated, budget);
        }}
      >
        <header className="dw-header">
          <strong>Robust search</strong>
          <button
            type="button"
            aria-label="Close robust search"
            onClick={cancel}
          >
            <X size={16} />
          </button>
        </header>
        <div className="dw-stress-fields">
          <div>
            Rank designs by their worst scores. Test each design against the
            same deviations after applying each case, including nominal.
          </div>
          {investigations.length > 0 && (
            <label>
              Import deviations
              <select
                value=""
                aria-label="Import deviations"
                onChange={(e) => {
                  const source = investigations.find(
                    (item) => item.id === e.target.value,
                  );
                  if (source && !("pair" in source.request)) {
                    change(draft(source.request));
                    setSourceName(source.name);
                  }
                }}
              >
                <option value="">
                  {sourceName
                    ? "Copied from " + sourceName
                    : "Copy settings from a saved investigation…"}
                </option>
                {investigations.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <section>
            <h3>Input deviations</h3>
            <small>
              Enter offsets in the units shown. Each interval must include zero.{" "}
              {space.uncertainty &&
                "The separate uncertainty ranges are excluded from this search."}
            </small>
            {ranges.map((r) => {
              const a = axis(r.input);
              const label = a?.name ?? "Unavailable";
              const invalid =
                !a ||
                space.constants?.includes(r.input) ||
                (r.unit !== undefined && r.unit !== a.unit);
              return (
                <div className="dw-stress-range" key={r.input}>
                  <div>
                    <b>
                      {label} {r.unit ?? a?.unit}
                    </b>
                    {invalid ? (
                      <small className="dw-warn">
                        Input changed. Remove and reselect.
                      </small>
                    ) : (
                      <small>
                        {variable(r.input) ? "Design variable" : "Assumption"}
                      </small>
                    )}
                  </div>
                  {(["low", "high"] as const).map((k) => (
                    <label key={k}>
                      {k === "low" ? "Lower" : "Upper"}
                      <input
                        required
                        type="number"
                        step="any"
                        aria-label={
                          label +
                          (k === "low" ? " lower" : " upper") +
                          " deviation"
                        }
                        value={r[k]}
                        onChange={(e) =>
                          change({
                            ranges: ranges.map((item) =>
                              r === item ? { ...r, [k]: e.target.value } : item,
                            ),
                          })
                        }
                      />
                    </label>
                  ))}
                  <button
                    type="button"
                    aria-label={"Remove deviation for " + label}
                    onClick={() =>
                      change({ ranges: ranges.filter((item) => item !== r) })
                    }
                  >
                    <X size={14} />
                  </button>
                </div>
              );
            })}
            <select
              aria-label="Add uncertain input"
              value=""
              disabled={!available.length}
              onChange={(e) => {
                const a = axis(e.target.value);
                if (a)
                  change({
                    ranges: [
                      ...ranges,
                      { input: a.id, unit: a.unit, low: "", high: "" },
                    ],
                  });
              }}
            >
              <option value="">+ Add uncertain input</option>
              {available.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} {a.unit}
                  {variable(a.id) ? " · Design variable" : ""}
                </option>
              ))}
            </select>
          </section>
          <div className="ds-line">
            <label>
              Draws
              <input
                required
                type="number"
                min={2}
                value={samples}
                onChange={(e) => change({ samples: e.target.value })}
              />
            </label>
            <label>
              Seed
              <input
                required
                type="number"
                min={0}
                max={4294967295}
                value={seed}
                onChange={(e) => change({ seed: e.target.value })}
              />
            </label>
            <label className="ds-check">
              <input
                type="checkbox"
                checked={corners}
                onChange={(e) => change({ corners: e.target.checked })}
              />
              Test extremes
            </label>
          </div>
          <small>
            Draws are independent and uniform. Testing extremes adds every
            combination of lower and upper offsets.
          </small>
          {budget > 0 ? (
            <div role="status">
              <b>
                {budget} {budget === 1 ? "design" : "designs"}
              </b>{" "}
              ·{" "}
              {space.cases.length
                ? 1 + space.cases.length + " cases"
                : "Nominal only"}{" "}
              · {stress.samples} draws
              {corners ? " + " + extremes + " corners" : ""} ·{" "}
              {evaluations.toLocaleString()} evaluations
            </div>
          ) : (
            error &&
            ranges.every((r) => r.low && r.high) && (
              <div role="alert" className="dw-warn">
                {error}
              </div>
            )
          )}
          {stale && (
            <div role="alert">
              The worksheet changed. Reopen Design Explorer.
            </div>
          )}
        </div>
        <footer className="dw-row">
          {initial && (
            <button type="button" onClick={clear}>
              Clear deviations
            </button>
          )}
          <div className="dw-actions">
            <button type="button" onClick={cancel}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={stale || !budget}
              className="ds-primary"
            >
              Run robust search
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
