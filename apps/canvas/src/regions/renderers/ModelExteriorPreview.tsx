import { type ReactNode } from "react";
import { project, type Page } from "../document";
import { engineeringValue, quantityTitle } from "../systemExploration";
import { modelParameterControls } from "../modelParameterControls";
import { ParameterSlider } from "./ParameterSlider";
import { ComparisonPlot } from "./ComparisonPlot";
import { ModelDependencyDiagram } from "./ModelDependencyDiagram";
import { ScrubNumber, type Scrub } from "./Interactions";
import "../styles/modelExteriors.css";
import { readCsv } from "../dataSources";
import type { NestedModel } from "../models";
import { exteriorSource, exteriorPortOrder } from "../modelExteriorView";
import { ExternalReferenceView } from "./ExternalReferenceView";

/** Each exterior uses the current worksheet projection and original source IDs. */
export function ModelExteriorPreview({
  page,
  model,
  follow,
  math,
  distant = false,
  scrub,
  inspect = follow,
  label = (id: string) => quantityTitle(id, page),
  value = (id: string) => engineeringValue(page, id),
}: {
  page: Page;
  model: NestedModel;
  follow: (id: string) => void;
  math?: (id: string) => ReactNode;
  distant?: boolean;
  scrub?: (id: string) => Scrub | undefined;
  inspect?: (id: string) => void;
  label?: (id: string) => string;
  value?: (id: string) => string;
}) {
  const view = model.presentation?.exterior;
  if (!view || view.kind === "interface") return null;
  const { inputs, outputs } = exteriorPortOrder(model);
  const p = project(page);
  const controls = new Map(
    modelParameterControls(page, model).map((c) => [c.input, c]),
  );
  const inputControl = (id: string) => {
    const control = scrub?.(id);
    const slider = controls.get(id);
    const statement = p.statements.get(id);
    return (
      <div key={id} data-quantity-id={id} className="mx-input">
        <button
          aria-label={`Inspect model input ${label(id)}`}
          onClick={() => inspect(id)}
        >
          {label(id)}
        </button>
        <ScrubNumber
          name={`${control ? "Vary" : "Inspect"} ${label(id)}`}
          scrub={control}
          title={
            control ? "Drag or use arrow keys to vary" : "Inspect definition"
          }
          edit={() => inspect(id)}
        >
          {slider
            ? `${Number(slider.value.toPrecision(6))} ${slider.unit}`.trim()
            : value(id)}
        </ScrubNumber>
        {control && slider && statement && (
          <ParameterSlider
            control={slider}
            statement={statement}
            scrub={control}
            label={label(id)}
          />
        )}
      </div>
    );
  };
  const inputControls = (ids: string[], visible: number) => (
    <>
      {ids.slice(0, visible).map(inputControl)}
      {ids.length > visible && (
        <details
          className="mx-more-inputs"
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <summary>
            {ids.length - visible} more{" "}
            {ids.length - visible === 1 ? "input" : "inputs"}
          </summary>
          {ids.slice(visible).map(inputControl)}
        </details>
      )}
    </>
  );
  const outputControl = (id: string) => (
    <button
      type="button"
      key={id}
      className="mx-output"
      data-quantity-id={id}
      aria-label={`Inspect model output ${label(id)}`}
      onClick={() => inspect(id)}
    >
      <span>{label(id)}</span>
      <b>{value(id)}</b>
    </button>
  );
  if (view.kind === "diagram")
    return (
      <ModelDependencyDiagram
        page={page}
        inputs={inputs}
        outputs={outputs}
        inspect={inspect}
        value={value}
        label={label}
      />
    );
  if (view.kind === "parameters" || view.kind === "results") {
    const params = view.kind === "parameters";
    const ids = params ? inputs : outputs;
    const shown = distant ? ids.slice(0, 3) : ids;
    return (
      <div
        className={`mx-ports mx-${view.kind}`}
        role="group"
        aria-label={params ? "Model parameters" : "Model results"}
      >
        {shown.length ? (
          <div className="mx-port-list">
            {params
              ? inputControls(inputs, shown.length)
              : shown.map(outputControl)}
          </div>
        ) : (
          <p className="mx-unavailable">
            Choose {params ? "inputs" : "outputs"} in Edit ports.
          </p>
        )}
        {!params && shown.length < ids.length && (
          <small>+{ids.length - shown.length} more outputs</small>
        )}
        {params && outputs[0] && outputControl(outputs[0])}
      </div>
    );
  }
  const source = exteriorSource(page, model);
  if (!source)
    return (
      <div className="mx-preview mx-unavailable" role="status">
        {view.source
          ? "Preview source unavailable"
          : "Choose a preview source in Model options"}
      </div>
    );
  const region = page.regions.find((r) => r.id === source.id),
    plot = page.plots.find((p) => p.id === source.id);
  const statement = p.statements.get(source.id);
  const resolved =
    statement?.relation === "=" && !p.errors.has(source.id)
      ? p.solved.values.get(statement.name)
      : undefined;
  const sourceButton = (
    <button
      className="mx-source"
      aria-label={`Open preview source ${source.label}`}
      onClick={(e) => {
        e.stopPropagation();
        follow(source.id);
      }}
    >
      {view.kind === "response" ? "Open plot" : `Open source · ${source.label}`}
    </button>
  );
  const data = region?.data ? readCsv(region.data) : undefined;
  return (
    <div
      className={`mx-preview mx-${view.kind}`}
      data-exterior-source={source.id}
    >
      {plot ? (
        <>
          <div role="group" aria-label="Model response preview">
            <ComparisonPlot
              page={page}
              plot={plot}
              action={view.kind === "response" ? sourceButton : undefined}
              inspect={view.kind === "response" ? inspect : undefined}
              primary={model.presentation?.primaryOutput}
            />
          </div>
          {view.kind === "response" &&
            inputControls(
              [
                plot.input,
                ...inputs.filter((id) => id !== plot.input && controls.has(id)),
              ],
              distant ? 2 : 3,
            )}
        </>
      ) : region?.external ? (
        <ExternalReferenceView
          name={region.label || region.text}
          reference={region.external}
          edit={() => follow(region.id)}
        />
      ) : data ? (
        <div className="mx-data">
          <strong>{region!.data!.name}</strong>
          <small>
            {data.rows.length} records · {data.headers.length} columns
          </small>
          {!distant && (
            <table>
              <thead>
                <tr>
                  {data.headers.slice(0, 3).map((c, i) => (
                    <th key={i}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.slice(0, 3).map((row, i) => (
                  <tr key={i}>
                    {row.slice(0, 3).map((cell, j) => (
                      <td key={j}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : view.kind === "equation" && math && p.statements.has(source.id) ? (
        <div className="mx-math" inert>
          {math(source.id)}
        </div>
      ) : (
        <p
          className={view.kind === "equation" ? "mx-equation-text" : "mx-note"}
        >
          {p.texts[source.id]}
        </p>
      )}
      {view.kind === "equation" && resolved && (
        <output
          className="mx-evaluated"
          aria-label={`Evaluated equation ${statement!.name}`}
        >
          = {value(source.id)}
        </output>
      )}
      {p.errors.has(source.id) && (
        <small className="mx-unavailable">
          Unresolved · {p.errors.get(source.id)}
        </small>
      )}
      {view.kind !== "response" && sourceButton}
    </div>
  );
}
