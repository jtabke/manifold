import { useEffect, useMemo, useRef, useState } from "react";
import { Workflow, X, Plus, Trash2, ArrowRight } from "lucide-react";
import type { Page } from "../document";
import type { EngineeringProblem } from "../engineeringProblems";
import { systemGraph, type SystemGraph, type SystemSpec } from "../systemGraph";
import { designSpaceOptions } from "../designSpace";
import { project } from "../worksheetProjection";
import { shown, display } from "./designFormatting";
import type { ArchitectureRequest } from "../designArchitecture";
import { CombinationFinder } from "./CombinationFinder";
import { WorksheetSystem } from "./WorksheetSystem";
import { SystemMap, verbs } from "./SystemMap";
import "../styles/systemGraph.css";

type Props = {
  page: Page;
  problem: EngineeringProblem;
  stale: boolean;
  unsaved: boolean;
  save: (spec: SystemSpec) => void;
  saveDesign: (request: ArchitectureRequest) => void;
  close: () => void;
};
type Relation = SystemSpec["relations"][number];
type Axis = ReturnType<typeof designSpaceOptions>["inputs"][number];

function Range({
  axis,
  range,
  onChange,
}: {
  axis: Axis;
  range?: SystemSpec["variables"][number];
  onChange: (value?: { low: number; high: number }) => void;
}) {
  return (
    <>
      <label className="sg-check">
        <input
          type="checkbox"
          aria-label={"Optimize " + axis.name}
          checked={!!range}
          onChange={(e) =>
            onChange(
              e.currentTarget.checked ? { low: NaN, high: NaN } : undefined,
            )
          }
        />
        Optimize when active · {display(axis.value, axis)}
      </label>
      {range && (
        <div className="sg-range">
          {(["low", "high"] as const).map((key) => (
            <label key={key}>
              {key === "low" ? "Minimum" : "Maximum"} {axis.unit}
              <input
                type="number"
                step="any"
                aria-label={
                  axis.name + (key === "low" ? " minimum" : " maximum")
                }
                defaultValue={
                  Number.isFinite(range[key]) ? shown(range[key], axis) : ""
                }
                onChange={(e) =>
                  onChange({
                    ...range,
                    [key]:
                      e.currentTarget.valueAsNumber * axis.scale + axis.offset,
                  })
                }
              />
            </label>
          ))}
        </div>
      )}
    </>
  );
}

function Editor({
  page,
  problem,
  unsaved,
  save,
  graph,
  markEdited,
}: { graph: SystemGraph; markEdited: () => void } & Props) {
  const [spec, update] = useState(graph.spec);
  const [selected, focus] = useState(
    graph.models.find((m) => m.active)?.id ?? graph.models[0]?.id,
  );
  const [kind, choose] = useState<Relation["kind"]>("requires");
  const [target, pick] = useState("");
  const [error, report] = useState("");
  const model = graph.models.find((m) => m.id === selected);
  const inspector = useRef<HTMLElement>(null);
  const inputs = useMemo(
    () => new Map(designSpaceOptions(page).inputs.map((a) => [a.id, a])),
    [page],
  );
  const projection = project(page);
  const preview = useMemo(() => {
    try {
      return {
        graph:
          spec === graph.spec ? graph : systemGraph(page, problem.id, spec),
      };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [page, problem, spec, graph]);
  const modelName = (id: string) =>
    graph.models.find((m) => m.id === id)?.name ?? "Missing model";
  const name = (id: string) => projection.statements.get(id)?.name ?? id;
  const edit = (patch: Partial<SystemSpec>) => {
    report("");
    update({ ...spec, ...patch });
    markEdited();
  };
  const select = (id: string) => {
    focus(id);
    pick("");
    if (inspector.current) {
      inspector.current.scrollTop = 0;
      inspector.current.scrollIntoView({ block: "nearest" });
    }
  };
  const dirty = spec !== graph.spec;
  const alerts = preview.graph?.issues ?? [];
  const current = graph.edges.filter(
    (e) => e.from === selected || e.to === selected,
  );
  const relation: Relation = { model: selected, kind, other: target };
  const repeated = spec.relations.some(
    (r) => r.kind === kind && r.model === selected && r.other === target,
  );
  const empty =
    !spec.relations.length && !spec.variables.length && !spec.portTypes.length;
  const options = [...new Set(spec.portTypes.map((p) => p.type))];
  return (
    <>
      <div className="sg-work">
        <div className="sg-view">
          <div className="dw-row">
            <div>
              <h3>{problem.name}</h3>
              <small>
                {page.contexts.find((c) => c.id === page.active)?.label} ·{" "}
                {graph.models.filter((m) => m.active).length} of{" "}
                {graph.models.length} models driving goals or requirements
              </small>
            </div>
            <div className="sg-legend">
              <span /> Flow <span /> Rule
            </div>
          </div>
          {model ? (
            <SystemMap
              graph={graph}
              spec={spec}
              focus={selected}
              select={select}
            />
          ) : (
            <p>Place a worksheet model to configure a system.</p>
          )}
          <div className="sg-policy">
            <h3>System rules · {spec.relations.length}</h3>
            {!spec.relations.length && (
              <small>
                Select a model to define dependencies, exclusions and allowed
                substitutions.
              </small>
            )}
            {spec.relations.map((r, i) => (
              <div key={i} className="dw-row">
                <button onClick={() => select(r.model)}>
                  {modelName(r.model)} <b>{verbs[r.kind]}</b>{" "}
                  {modelName(r.other)}
                </button>
                <button
                  aria-label={"Remove rule " + (i + 1)}
                  onClick={() =>
                    edit({
                      relations: spec.relations.filter((item) => item !== r),
                    })
                  }
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {!!alerts.length && (
              <div className="sg-alerts" role="status">
                <strong>Review the current system</strong>
                {alerts.map((t, i) => (
                  <div key={i}>{t}</div>
                ))}
              </div>
            )}
            {unsaved && (
              <p className="sg-warning">
                Saving rules applies to the saved study and closes your unsaved
                preview.
              </p>
            )}
          </div>
        </div>
        {model && (
          <aside ref={inspector}>
            <select
              aria-label="Inspect component"
              value={selected}
              onChange={(e) => select(e.currentTarget.value)}
            >
              {graph.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            {!!current.length && (
              <details>
                <summary>Worksheet connections · {current.length}</summary>
                {current.map((edge, i) => (
                  <button
                    key={i}
                    onClick={() =>
                      select(edge.to === selected ? edge.from : edge.to)
                    }
                  >
                    {name(edge.source)} <ArrowRight size={13} />{" "}
                    {name(edge.target)}
                  </button>
                ))}
              </details>
            )}
            {graph.models.length > 1 && (
              <>
                <h3>Add a rule</h3>
                <div className="sg-rule">
                  <select
                    aria-label="Relationship"
                    value={kind}
                    onChange={(e) => choose(e.target.value as Relation["kind"])}
                  >
                    <option value="requires">Requires</option>
                    <option value="excludes">Excludes</option>
                    <option value="alternative">Allow replacement</option>
                  </select>
                  <select
                    aria-label="Related model"
                    value={target}
                    onChange={(e) => pick(e.currentTarget.value)}
                  >
                    <option value="">Choose model</option>
                    {graph.models
                      .filter((m) => m.id !== selected)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                  </select>
                  <button
                    aria-label="Add rule"
                    disabled={!target || repeated}
                    onClick={() => {
                      edit({ relations: [...spec.relations, relation] });
                      pick("");
                    }}
                  >
                    <Plus size={15} />
                  </button>
                </div>
                <small>
                  {kind === "requires"
                    ? "Both models must contribute when this model is active."
                    : kind === "excludes"
                      ? "These models cannot both contribute to a design."
                      : "Only listed replacements may substitute for this model."}
                </small>
              </>
            )}
            <h3>Ports and variables</h3>
            <small>
              Label ports with the same type to allow a match. Blank types use
              units alone. Ranges apply in architecture search.
            </small>
            <datalist id="sg-types">
              {options.map((t) => (
                <option value={t} key={t} />
              ))}
            </datalist>
            {model.ports.map((port) => {
              const axis = inputs.get(port.id),
                range = spec.variables.find(
                  (r) => r.input === port.id && r.model === model.id,
                );
              const type =
                spec.portTypes.find((p) => p.port === port.id)?.type ?? "";
              return (
                <div key={port.id} className="sg-port">
                  <label>
                    <span>
                      {port.name}
                      <small>
                        {port.role}{" "}
                        {(axis?.unit || port.unit) &&
                          " · " + (axis?.unit || port.unit)}
                      </small>
                    </span>
                    <input
                      type="text"
                      list="sg-types"
                      aria-label={"Port type " + port.name}
                      placeholder="Port type"
                      value={type}
                      onChange={(e) => {
                        const next = spec.portTypes.filter(
                          (p) => p.port !== port.id,
                        );
                        if (e.target.value)
                          next.push({ port: port.id, type: e.target.value });
                        edit({ portTypes: next });
                      }}
                    />
                  </label>
                  {axis && (port.adjustable || range) ? (
                    <Range
                      axis={axis}
                      range={range}
                      onChange={(value) => {
                        const variables = spec.variables.filter(
                          (v) => v !== range,
                        );
                        if (value)
                          variables.push({
                            model: model.id,
                            input: port.id,
                            ...value,
                          });
                        edit({ variables });
                      }}
                    />
                  ) : (
                    range && (
                      <button
                        onClick={() =>
                          edit({
                            variables: spec.variables.filter(
                              (v) => v !== range,
                            ),
                          })
                        }
                      >
                        Remove unavailable range
                      </button>
                    )
                  )}
                </div>
              );
            })}
          </aside>
        )}
      </div>
      <footer className="dw-row">
        <button
          disabled={empty}
          onClick={() => edit({ relations: [], variables: [], portTypes: [] })}
        >
          Clear all
        </button>
        {error || preview.error ? (
          <span role="alert">{error || preview.error}</span>
        ) : (
          <small>
            {spec.portTypes.length} typed{" "}
            {spec.portTypes.length === 1 ? "port" : "ports"} ·{" "}
            {spec.variables.length} system{" "}
            {spec.variables.length === 1 ? "variable" : "variables"}
          </small>
        )}
        <button
          className="ds-primary"
          disabled={!dirty || !!preview.error}
          onClick={() => {
            try {
              save(spec);
            } catch (e) {
              report((e as Error).message);
            }
          }}
        >
          Save system
        </button>
      </footer>
    </>
  );
}

export function SystemGraphDialog(props: Props) {
  const hasModels = !!props.page.models?.length || !!props.problem.system;
  const [view, show] = useState<"models" | "worksheet" | "combinations">(
    hasModels ? "models" : "worksheet",
  );
  const [edited, markEdited] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const initial = useMemo(() => {
    try {
      return { graph: systemGraph(props.page, props.problem.id) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [props.page, props.problem]);
  return (
    <dialog
      className="iv-dialog ds sg"
      aria-label="System graph"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        props.close();
      }}
    >
      <header className="dw-header">
        <Workflow size={18} />
        <strong>System graph</strong>
        <div
          className="ds-switch dw-actions sg-tabs"
          role="group"
          aria-label="System view"
        >
          {hasModels && (
            <button
              aria-pressed={view === "models"}
              onClick={() => show("models")}
            >
              Models
            </button>
          )}
          <button
            aria-pressed={view === "worksheet"}
            onClick={() => show("worksheet")}
          >
            Worksheet
          </button>
          <button
            aria-pressed={view === "combinations"}
            onClick={() => show("combinations")}
          >
            Find combinations
          </button>
        </div>
        <button aria-label="Close system graph" onClick={props.close}>
          <X size={16} />
        </button>
      </header>
      {props.stale ? (
        <p role="alert" className="dw-notice">
          The worksheet changed. Reopen Design Explorer.
        </p>
      ) : (
        <>
          {view === "worksheet" && <WorksheetSystem {...props} />}
          {view === "combinations" && (
            <CombinationFinder
              page={props.page}
              problem={props.problem}
              unsaved={props.unsaved || edited}
              save={props.saveDesign}
            />
          )}
          {hasModels && (
            <div style={{ display: view === "models" ? "contents" : "none" }}>
              {initial.graph ? (
                <Editor
                  {...props}
                  graph={initial.graph}
                  markEdited={() => markEdited(true)}
                />
              ) : (
                <p role="alert" className="dw-notice">
                  {initial.error}
                </p>
              )}
            </div>
          )}
        </>
      )}
    </dialog>
  );
}
