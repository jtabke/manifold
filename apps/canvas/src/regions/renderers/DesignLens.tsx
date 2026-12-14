import { RotateCcw } from "lucide-react";
import {
  designCheckAt,
  type DesignPoint,
  type DesignSpace,
  type DesignSpaceResult,
  type designSpaceOptions,
} from "../designSpace";
import { fmt } from "./designFormatting";
import "../styles/designLens.css";

type Props = {
  space: DesignSpace;
  result: DesignSpaceResult;
  options: ReturnType<typeof designSpaceOptions>;
  point: DesignPoint;
  previewIndex?: number;
  trial: number;
  check?: string;
  showCase?: (index: number) => void;
  restore?: () => void;
};

function signed(n: number) {
  return (n > 0 ? "+" : "") + fmt(n);
}

// A pinned requirement compares the same scoped statistic at each point.
// Otherwise explain the first failure in its own case. Never sort unrelated
// physical quantities by the size of their margins.
function reading(
  { space, point, trial, options, check }: Props,
  sample: DesignPoint,
) {
  const focused = sample.cases[trial];
  const problem = focused ?? sample.cases.find((c) => c.pass === sample.pass);
  const constraint = check
    ? designCheckAt(sample, trial, check)
    : problem?.checks.find((c) => c.pass === problem.pass && !c.pass);
  if (constraint) {
    const source = sample.cases.findIndex((c) => c.checks.includes(constraint));
    const baseline = designCheckAt(
      point,
      check ? trial : source,
      constraint.id,
    );
    return {
      label: options.requirements.find((r) => r.id === constraint.id)!.text,
      source: sample.cases[source].name,
      unit: constraint.unit,
      pass: constraint.pass,
      value: constraint.margin,
      before: baseline?.margin ?? null,
      margin: true,
    };
  }
  const output = options.outputs.find((o) => o.id === space.objective.id)!;
  const worst = !focused && sample.cases.length > 1;
  return {
    label:
      output.name +
      (worst && space.objective.mode === "target" ? " error" : ""),
    source:
      worst && sample.worstCase !== null
        ? sample.cases[sample.worstCase].name
        : undefined,
    unit: output.unit,
    pass: undefined,
    value: worst ? sample.score : sample.cases[Math.max(0, trial)].value,
    before: worst ? point.score : point.cases[Math.max(0, trial)].value,
    margin: false,
  };
}

export function DesignLens(props: Props) {
  const { space, result, point, previewIndex, trial, showCase, restore } =
    props;
  const sample =
    previewIndex === undefined ? point : result.points[previewIndex];
  const preview = sample.index !== point.index;
  const { cases } = sample;
  const focused = cases[trial];
  const checked = space.requirements.length > 0;
  const status = (pass: boolean | null) =>
    pass === null
      ? "Unresolved"
      : !pass
        ? "Fail"
        : checked
          ? "Pass"
          : "Resolved";
  const pass = focused ? focused.pass : sample.pass;
  const scope =
    focused?.name ?? (cases.length === 1 ? cases[0].name : "All cases");
  const metric = reading(props, sample);
  const { value, before, unit } = metric;
  const delta =
    preview && value !== null && before !== null ? value - before : NaN;
  const name =
    (!focused && cases.length > 1 && metric.source
      ? metric.source + " · "
      : "") + metric.label;
  const amount =
    metric.pass === null
      ? "Unresolved"
      : value === null
        ? "Unavailable"
        : (metric.margin ? signed(value) : fmt(value)) + " " + unit;
  const total = cases.filter((c) => c.pass).length;
  return (
    <div className="ds-lens" role="group" aria-label="Design readout">
      <div className="ds-lens-line">
        <b
          data-preview={preview}
          title={preview ? "Held #" + point.index : undefined}
        >
          {preview ? "Preview" : "Held"} #{sample.index}
        </b>
        <span className="ds-lens-name" title={scope}>
          {scope}
        </span>
        <b data-pass={pass ?? undefined}>{status(pass)}</b>
        {cases.length > 1 && (
          <button
            className="ds-lens-all"
            aria-pressed={!focused}
            aria-label={"Show all cases · " + status(sample.pass)}
            title={
              "All cases · " +
              total +
              "/" +
              cases.length +
              (checked ? " pass" : " resolved")
            }
            disabled={!showCase}
            onClick={() => showCase?.(-1)}
          >
            All · {total}/{cases.length}
          </button>
        )}
        {restore && (
          <button onClick={restore}>
            <RotateCcw size={13} /> Restore
          </button>
        )}
      </div>
      <div className="ds-lens-line">
        <span className="ds-lens-name" title={name}>
          {name}
        </span>
        <b
          data-pass={metric.pass ?? undefined}
          title={
            value === null
              ? undefined
              : (metric.margin ? "Margin " : "") + String(value) + " " + unit
          }
        >
          {amount}
        </b>
        {Number.isFinite(delta) && (
          <span title={"Change from held #" + point.index}>
            Δ {signed(delta)}
          </span>
        )}
      </div>
      {cases.length > 1 && (
        <div
          className="ds-lens-cases"
          data-many={cases.length > 3}
          role="group"
          aria-label="Case outcomes"
        >
          {cases.map((c, i) => {
            const label = c.name + " · " + status(c.pass);
            return (
              <button
                key={c.name}
                title={label}
                aria-label={"Show " + label}
                aria-pressed={trial === i}
                disabled={!showCase}
                onClick={() => showCase?.(i)}
              >
                <b data-pass={c.pass ?? undefined}>
                  {c.pass === null ? "?" : c.pass ? "✓" : "×"}
                </b>
                <span className="ds-lens-name">{c.name}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
