import { useEffect, useMemo, useRef } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  MousePointer2,
  Pencil,
  Pin,
  Route,
  X,
  ChartSpline,
  Network,
} from "lucide-react";
import type { Page, Projection } from "../document";
import { inspectResult, type InspectionLink } from "../canvasInspector";
import { worksheetTrace } from "../worksheetTrace";
import { display } from "../../notebook/math";
import { MathLine } from "./MathLine";
import "../styles/canvasInspector.css";

const groups: [InspectionLink | "driver", string][] = [
  ["driver", "Governing inputs"],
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
type ResultProps = {
  page: Page;
  projection: Projection;
  id: string;
  preview: boolean;
  edit: Action;
  trace: Action;
  pin: Action;
  plot: Action;
  openLens: Action;
  explore: (input: string, output: string) => void;
};

/** Temporary counterpart of the docked inspector. No selection/history state. */
export function ResultInspector({
  close,
  ...props
}: ResultProps & { close: () => void }) {
  const dismiss = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const trigger = document.activeElement;
    dismiss.current?.focus({ preventScroll: true });
    return () => {
      if (
        trigger instanceof HTMLElement &&
        document.activeElement === document.body
      )
        trigger.focus({ preventScroll: true });
    };
  }, []);
  const leave = (action: Action) => (id: string) => {
    close();
    action(id);
  };
  return (
    <aside
      className="ci-floating"
      aria-label="Result inspector"
      data-canvas-controls=""
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
    >
      <div className="ci-bar">
        <b>Result inspector</b>
        <button
          ref={dismiss}
          onClick={close}
          aria-label="Close result inspector"
        >
          <X size={16} />
        </button>
      </div>
      <CanvasInspector
        {...props}
        edit={leave(props.edit)}
        trace={leave(props.trace)}
        plot={leave(props.plot)}
        openLens={leave(props.openLens)}
        explore={(input, output) => {
          close();
          props.explore(input, output);
        }}
      />
    </aside>
  );
}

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
  explore,
  openLens,
  plot,
}: Omit<ResultProps, "id"> & {
  id?: string;
  enter?: Action;
  openTab?: Action;
  foldModel?: Action;
  foldPlot?: Action;
}) {
  const info = useMemo(
    () => (id ? inspectResult(page, projection, id) : undefined),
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
  const equation = kind === "equation" && projection.statements.get(info.id);
  const substitution =
    equation &&
    !source?.error &&
    worksheetTrace(page, projection, {
      root: info.id,
      context: page.active,
      values: true,
    });
  const terms =
    substitution && substitution.inputs.length && !substitution.missing.length
      ? Object.fromEntries(
          substitution.inputs.map((term) => [
            term.name,
            {
              ...term,
              substitution: `(${term.substitution ?? display(term.value)})`,
            },
          ]),
        )
      : undefined;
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
        {item.explorable && (
          <button
            className="ci-explore"
            disabled={preview}
            aria-label={`Explore ${item.label}`}
            onClick={() => explore(item.id, info.id)}
          >
            Explore
          </button>
        )}
        {item.pass !== undefined && (
          <small data-pass={item.pass}>
            {item.provisional && "Provisional · "}
            {item.direct === false && "Downstream · "}
            {item.margin?.text ?? "Margin unavailable"}
          </small>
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
          {equation ? (
            <>
              <div className="ci-math">
                <MathLine
                  statement={equation}
                  text={projection.texts[source.id]}
                  edit={() => {}}
                  choose={() => {}}
                />
                {terms && (
                  <MathLine
                    statement={equation}
                    text={projection.texts[source.id]}
                    trace={{ terms, substitutionLine: true }}
                    traceValues
                    choose={(name) => {
                      if (!preview && terms[name]) trace(terms[name].id);
                    }}
                    edit={() => {}}
                  />
                )}
              </div>
              <details>
                <summary>Source equation</summary>
                <code>{projection.texts[source.id]}</code>
              </details>
            </>
          ) : (
            projection.texts[source.id] !== info.label && (
              <code>{projection.texts[source.id]}</code>
            )
          )}
          {source.pass !== undefined && (
            <small data-pass={source.pass}>
              {source.provisional && "Provisional · "}
              {source.margin?.text ?? "Margin unavailable"}
            </small>
          )}
          {source.error && <p className="ci-error">{source.error}</p>}
        </>
      )}
      <div className="ci-actions">
        {kind === "model" && enter && foldModel && (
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
        {kind === "plot" && foldPlot && (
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
            {equation && (
              <>
                <button disabled={preview} onClick={() => openLens(source.id)}>
                  <Network size={13} />
                  Relationship lens
                </button>
                {related.some((item) => item.explorable) && (
                  <button disabled={preview} onClick={() => plot(source.id)}>
                    <ChartSpline size={13} />
                    Plot
                  </button>
                )}
              </>
            )}
            <button disabled={preview} onClick={() => pin(source.id)}>
              <Pin size={13} />
              Pin
            </button>
          </>
        )}
      </div>
      {groups.map(([relation, name]) => {
        const values = related.filter(
          (v) => (v.governing ? "driver" : v.relation) === relation,
        );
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
