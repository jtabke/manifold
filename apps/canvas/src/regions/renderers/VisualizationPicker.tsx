import { VISUALIZATIONS } from "../visualization";
import "../styles/visualizationPicker.css";

type Kind = keyof typeof VISUALIZATIONS;
const icons = {
  line: <path d="M2 16 L10 6 L17 10 L28 2" />,
  scatter: (
    <path strokeWidth={3.5} d="M3 14h0 M11 6h0 M15 13h0 M21 8h0 M27 3h0" />
  ),
  area: (
    <>
      <path
        stroke="none"
        fill="currentColor"
        opacity=".32"
        d="M2 13 L9 4 L18 11 L28 2 V18 H2Z"
      />
      <path d="M2 13 L9 4 L18 11 L28 2" />
    </>
  ),
  step: <path d="M2 16 H8 V6 H15 V11 H22 V2 H28" />,
  bar: (
    <path
      d="M5 16 V10 M15 16 V4 M25 16 V8"
      strokeWidth="5"
      strokeLinecap="butt"
    />
  ),
  histogram: (
    <path
      d="M3 17 V13 M9 17 V7 M15 17 V2 M21 17 V8 M27 17 V14"
      strokeWidth="5"
      strokeLinecap="butt"
    />
  ),
  designs: (
    <>
      <path d="M3 4 H19 M3 11 H26" strokeWidth="3" />
      <path d="M3 7 H12 M3 14 H19" strokeWidth="3" opacity=".48" />
    </>
  ),
} satisfies Record<Kind, React.ReactNode>;

export function VisualizationPicker<T extends Kind>({
  kinds,
  selected,
  onSelect,
  label = "Visualization",
}: {
  kinds: readonly T[];
  selected: T;
  onSelect: (kind: T) => void;
  label?: string;
}) {
  return (
    <div className="visualization-picker" role="group" aria-label={label}>
      {kinds.map((kind) => (
        <button
          key={kind}
          type="button"
          aria-pressed={selected === kind}
          title={VISUALIZATIONS[kind].description}
          onClick={() => onSelect(kind)}
        >
          <svg
            width="30"
            height="20"
            viewBox="0 0 30 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            {icons[kind]}
          </svg>
          {VISUALIZATIONS[kind].label}
        </button>
      ))}
    </div>
  );
}
