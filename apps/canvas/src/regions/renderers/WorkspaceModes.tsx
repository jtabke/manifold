import { useState } from "react";
import "../styles/worksheetHierarchy.css";

const densities = {
  compact: "Compact",
  comfortable: "Comfortable",
  presentation: "Presentation",
} as const;
export type WorksheetDensity = keyof typeof densities;
const key = "manifold.worksheetDensity.v1";
export function useWorksheetDensity() {
  const [density, setDensity] = useState<WorksheetDensity>(() => {
    try {
      const stored = localStorage.getItem(key);
      if (stored && Object.hasOwn(densities, stored))
        return stored as WorksheetDensity;
    } catch {
      /* Personal preferences need no storage permission. */
    }
    return "comfortable";
  });
  return {
    density,
    step: { compact: 54, comfortable: 72, presentation: 94 }[density],
    choose(next: WorksheetDensity) {
      setDensity(next);
      try {
        localStorage.setItem(key, next);
      } catch {
        /* Session only. */
      }
    },
  };
}
export function WorkspaceModes({
  layout,
  explore,
  toggle,
  present,
  disabled,
}: {
  layout: ReturnType<typeof useWorksheetDensity>;
  explore: boolean;
  toggle: () => void;
  present: () => void;
  disabled: boolean;
}) {
  return (
    <>
      <span className="er-command-heading">Workspace</span>
      <div className="er-mode-choices" role="group" aria-label="Workspace mode">
        <button
          aria-pressed={!explore}
          onClick={() => {
            if (explore) toggle();
          }}
        >
          Worksheet
        </button>
        <button
          aria-pressed={explore}
          title="Explore with the Focus workspace"
          onClick={() => {
            if (!explore) toggle();
          }}
        >
          Explore
        </button>
        <button
          disabled={disabled}
          title={
            disabled
              ? "Finish your current edit or trial first"
              : "Read and print the worksheet"
          }
          onClick={present}
        >
          Present
        </button>
      </div>
      <label className="er-zoom-preference">
        Density
        <select
          aria-label="Worksheet density"
          value={layout.density}
          onChange={(e) => layout.choose(e.target.value as WorksheetDensity)}
        >
          {Object.entries(densities).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
