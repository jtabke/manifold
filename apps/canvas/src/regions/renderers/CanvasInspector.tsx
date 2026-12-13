import { useMemo } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  MousePointer2,
  Pencil,
  Pin,
  Route,
} from "lucide-react";
import type { Page, Projection } from "../document";
import { inspectSelection, type InspectionLink } from "../canvasInspector";
import "../styles/canvasInspector.css";

const groups: [InspectionLink, string][] = [
  ["input", "Inputs"],
  ["output", "Outputs"],
  ["check", "Checks"],
  ["consumer", "Used by"],
];
const kinds: Record<string, string> = {
  plot: "Response plot",
  model: "Worksheet model",
  quantity: "Input",
  equation: "Equation",
  constraint: "Check",
  draft: "Draft",
};

type Action = (id: string) => void;
export function CanvasInspector({
  page,
  projection,
  id,
  preview,
  edit,
  trace,
  pin,
  enter,
  openTab,
  foldModel,
  foldPlot,
}: {
  page: Page;
  projection: Projection;
  id?: string;
  preview: boolean;
  edit: Action;
  trace: Action;
  pin: Action;
  enter: Action;
  openTab?: Action;
  foldModel: Action;
  foldPlot: Action;
}) {
  const info = useMemo(
    () => (id ? inspectSelection(page, projection, id) : undefined),
    [page, projection, id],
  );
  if (!info)
    return (
      <div className="ci-empty">
        <MousePointer2 size={20} aria-hidden="true" />
        <p>
          Select an input, equation, check, plot or worksheet model to inspect
          it.
        </p>
      </div>
    );
  const { source, related, kind } = info;
  const context = page.contexts.find((c) => c.id === info.context)?.label;
  const row = (item: (typeof related)[number]) => {
    const data = (
      <>
        <span>{item.label}</span>
        <strong data-pass={item.pass}>{item.value}</strong>
        {item.traceable && <ChevronRight size={13} aria-hidden="true" />}
      </>
    );
    return (
      <li key={item.id}>
        {item.traceable ? (
          <button
            title={item.error || projection.texts[item.id]}
            aria-label={`Trace ${item.label} from inspector`}
            disabled={preview}
            onClick={() => trace(item.id)}
          >
            {data}
          </button>
        ) : (
          <div>{data}</div>
        )}
        {item.error && <p className="ci-error">{item.error}</p>}
      </li>
    );
  };
  return (
    <section
      key={info.id}
      aria-label="Selection details"
      data-inspecting={info.id}
      className="canvas-inspector"
      data-canvas-controls=""
    >
      <header>
        <small>
          {kinds[kind]}
          {info.folded && " · Folded"}
        </small>
        <small>{context}</small>
      </header>
      <div className="ci-title">
        <h2>{info.label}</h2>
        {source && kind !== "plot" && (
          <strong data-pass={source.pass}>{source.value}</strong>
        )}
      </div>
      {preview && (
        <p className="ci-preview">Preview · Finish the preview to edit.</p>
      )}
      {source && kind !== "plot" && (
        <>
          {projection.texts[source.id] !== info.label && (
            <code>{projection.texts[source.id]}</code>
          )}
          {source.error && <p className="ci-error">{source.error}</p>}
        </>
      )}
      <div className="ci-actions">
        {kind === "model" && (
          <>
            <button disabled={preview} onClick={() => enter(info.id)}>
              <ArrowUpRight size={14} />
              Enter model
            </button>
            {openTab && (
              <button disabled={preview} onClick={() => openTab(info.id)}>
                Open in tab
              </button>
            )}
            <button disabled={preview} onClick={() => foldModel(info.id)}>
              {info.folded ? "Expand model" : "Fold model"}
            </button>
          </>
        )}
        {source?.editable && (
          <button disabled={preview} onClick={() => edit(source.id)}>
            <Pencil size={13} />
            Edit source
          </button>
        )}
        {kind === "plot" && (
          <button disabled={preview} onClick={() => foldPlot(info.id)}>
            {info.folded ? "Show math" : "Fold math"}
          </button>
        )}
        {source?.traceable && kind !== "plot" && (
          <>
            <button disabled={preview} onClick={() => trace(source.id)}>
              <Route size={13} />
              Trace
            </button>
            <button disabled={preview} onClick={() => pin(source.id)}>
              <Pin size={13} />
              Pin
            </button>
          </>
        )}
      </div>
      {groups.map(([relation, name]) => {
        const values = related.filter((v) => v.relation === relation);
        if (!values.length) return null;
        return (
          <section aria-label={name} key={relation}>
            <h3>
              {name}
              <span>{values.length}</span>
            </h3>
            <ul>{values.slice(0, 8).map(row)}</ul>
            {values.length > 8 && (
              <details>
                <summary>Show {values.length - 8} more</summary>
                <ul>{values.slice(8).map(row)}</ul>
              </details>
            )}
          </section>
        );
      })}
    </section>
  );
}
