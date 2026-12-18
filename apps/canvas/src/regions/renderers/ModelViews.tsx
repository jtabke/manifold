import { ProposedPage } from "./ProposedPage";
import { ProposedOutputs } from "./ProposedResponse";
import { AskAgentButton } from "./AskAgentButton";
import { isDialogEvent } from "../interaction/modalInput";
import {
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent,
} from "react";
import {
  Activity,
  ArrowLeft,
  CircleCheck,
  Copy,
  TriangleAlert,
  SquareFunction,
  ArrowUpRight,
  PanelTopOpen,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Zap,
} from "lucide-react";
import {
  ModelAppearance,
  ModelGlyph,
  type AppearanceChange,
} from "./ModelAppearance";
import { display } from "../../notebook/math";
import { exteriorPortOrder } from "../modelExteriorView";
import { ModelExteriorPreview } from "./ModelExteriorPreview";
import {
  project,
  semanticKey,
  type Page,
  type Point,
  type ConnectionEdit,
} from "../document";
import {
  defaultFoldedOutputs,
  modelBoundary,
  modelChecks,
  modelContents,
  modelPath,
  type NestedModel,
  type ModelRepresentation,
} from "../models";
import type { DatasetStates } from "../datasetModel";
import { readCsv } from "../dataSources";
import { planConnection } from "../linking";
import "../styles/models.css";
import {
  engineeringValue,
  exteriorPorts,
  modelExterior,
  quantityTitle,
} from "../systemExploration";
import { ScrubNumber, type Scrub } from "./Interactions";
function useReviewKeyboard(close: () => void) {
  const dismiss = useRef(close);
  dismiss.current = close;
  const [previous] = useState(
    () => document.activeElement as HTMLElement | null,
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isDialogEvent(e)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dismiss.current();
      }
      if (e.key === "Tab") {
        const items = [
          ...document.querySelectorAll<HTMLElement>(
            ".nm-review button:not([disabled]),.nm-review input:not([disabled]),.nm-review select,.nm-review summary",
          ),
        ];
        const first = items[0],
          last = items.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      previous?.focus({ preventScroll: true });
    };
  }, [previous]);
}
export function modelLabel(page: Page, id: string) {
  const p = project(page),
    s = p.statements.get(id),
    r = page.regions.find((r) => r.id === id);
  return (
    (s?.anonymous ? p.texts[id] : s?.name) ||
    r?.data?.name ||
    page.models?.find((m) => m.id === id)?.name ||
    (page.dataRelations?.some((r) => r.id === id)
      ? "Derived dataset"
      : r?.text || id)
  );
}
function modelValue(page: Page, id: string, datasets: DatasetStates) {
  const p = project(page),
    s = p.statements.get(id),
    r = page.regions.find((r) => r.id === id);
  if (p.errors.has(id)) return "Unresolved";
  if (r?.data) return `${readCsv(r.data).rows.length} records`;
  if (Object.hasOwn(datasets, id)) {
    const { result, pending } = datasets[id];
    return pending
      ? "Calculating measurements…"
      : result
        ? `${result.records.length} calculated records`
        : "Blocked";
  }
  const q = s && p.solved.values.get(s.name);
  return q ? display(q) : "Unresolved";
}
export function ModelReview({
  page,
  datasets,
  members,
  representations,
  existing,
  folded = false,
  close,
  save,
}: {
  page: Page;
  datasets: DatasetStates;
  members: string[];
  representations: ModelRepresentation[];
  existing?: NestedModel;
  folded?: boolean;
  close: () => void;
  save: (m: NestedModel) => void;
}) {
  useReviewKeyboard(close);
  const boundary = modelBoundary(page, members, representations),
    [name, setName] = useState(existing?.name || "New model"),
    [startFolded, setStartFolded] = useState(!existing && folded),
    // Crossings added since the prior review are locked on in the form.
    // Keep existing order so accepting them preserves the primary output.
    [inputs, setInputs] = useState(() =>
      existing
        ? [...new Set([...existing.inputs, ...boundary.requiredInputs])]
        : boundary.inputs,
    ),
    [chosenOutputs, setOutputs] = useState(() =>
      existing
        ? [...new Set([...existing.outputs, ...boundary.requiredOutputs])]
        : undefined,
    ),
    outputs =
      chosenOutputs ??
      (startFolded
        ? defaultFoldedOutputs(page, members, representations)
        : boundary.requiredOutputs.length
          ? boundary.requiredOutputs
          : boundary.outputs),
    [error, setError] = useState("");
  const initial = useState(
    () => semanticKey(page) + JSON.stringify(page.models),
  )[0];
  return (
    <div
      className="er-modal-shade"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <form
        className="nm-review"
        role="dialog"
        aria-modal="true"
        aria-label="Review model interface"
        onSubmit={(e) => {
          e.preventDefault();
          if (initial !== semanticKey(page) + JSON.stringify(page.models)) {
            setError("The work changed. Reopen the interface review.");
            return;
          }
          if (!name.trim()) {
            setError("Name this model.");
            return;
          }
          if (
            boundary.requiredInputs.some((id) => !inputs.includes(id)) ||
            boundary.requiredOutputs.some((id) => !outputs.includes(id))
          ) {
            setError("Keep existing crossing references exposed.");
            return;
          }
          try {
            save({
              id: existing?.id || `model-${crypto.randomUUID()}`,
              name: name.trim().slice(0, 80),
              members,
              inputs,
              outputs,
              ...(startFolded && { presentation: { folded: true } }),
            });
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        <header>
          <div>
            <small>
              {existing ? "MODEL INTERFACE" : "SELECTED WORK → MODEL"}
            </small>
            <h2>
              {existing
                ? "Review exposed quantities"
                : "Give this work a boundary"}
            </h2>
          </div>
          <button type="button" aria-label="Close model review" onClick={close}>
            ×
          </button>
        </header>
        <label className="nm-name">
          Model name
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
          />
        </label>
        <p>
          {members.length} objects · Definitions, references and internal
          positions stay intact.
        </p>
        {!existing && (
          <label className="nm-start-folded">
            <input
              type="checkbox"
              aria-label="Start folded"
              checked={startFolded}
              onChange={(e) => setStartFolded(e.target.checked)}
            />
            <span>
              Start folded
              <small>
                Show key inputs, the main result and checks. Enter the model to
                edit its equations.
              </small>
            </span>
          </label>
        )}
        <div className="nm-interface-review">
          {(["inputs", "outputs"] as const).map((kind) => (
            <fieldset key={kind}>
              <legend>{kind === "inputs" ? "Inputs" : "Outputs"}</legend>
              {boundary[kind].map((id) => {
                const required = (
                    kind === "inputs"
                      ? boundary.requiredInputs
                      : boundary.requiredOutputs
                  ).includes(id),
                  selected = kind === "inputs" ? inputs : outputs,
                  set = kind === "inputs" ? setInputs : setOutputs;
                return (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={selected.includes(id) || required}
                      disabled={required}
                      onChange={(e) =>
                        set(
                          e.target.checked
                            ? [...selected, id]
                            : selected.filter((v) => v !== id),
                        )
                      }
                    />
                    <span>
                      {modelLabel(page, id)}
                      <small>
                        {modelValue(page, id, datasets)}
                        {required ? " · crosses boundary" : ""}
                      </small>
                    </span>
                  </label>
                );
              })}
              {!boundary[kind].length && <small>No {kind} to expose.</small>}
            </fieldset>
          ))}
        </div>
        {!!boundary.crossing.length && (
          <details className="nm-crossings">
            <summary>
              {boundary.crossing.length} existing references cross this boundary
            </summary>
            {boundary.crossing.map((e, i) => (
              <div key={i}>
                {modelLabel(page, e.source)} → {modelLabel(page, e.target)}
                <small>{e.kind}</small>
              </div>
            ))}
          </details>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit">
            {existing ? "Save interface" : "Create model"}
          </button>
        </footer>
      </form>
    </div>
  );
}
export function ModelObject({
  changeAppearance,
  page,
  datasets,
  model,
  at,
  level: preferredLevel,
  toggleFold,
  override,
  selected,
  select,
  enter,
  openTab,
  askAgent,
  liveDesign,
  inspect,
  openSource,
  connect,
  review,
  setLevel,
  move,
  math,
  highlight,
  system = false,
  distant = false,
  dashboard = false,
  related,
  scrub,
  followModel,
  switchVariant,
  addVariant,
  duplicate,
  onStartWire,
  wireSource,
  wireCompat,
  tone,
  onCausalLevers,
}: {
  changeAppearance: AppearanceChange;
  page: Page;
  datasets: DatasetStates;
  model: NestedModel;
  at: Point;
  level: string;
  toggleFold?: () => void;
  override: string;
  selected: boolean;
  select: () => void;
  enter: () => void;
  openTab?: () => void;
  liveDesign?: () => void;
  askAgent?: (at: Point) => void;
  inspect: (id: string) => void;
  openSource: (id: string) => void;
  connect: (id: string) => void;
  review: () => void;
  setLevel: (level: "auto" | "compact" | "interface" | "detail") => void;
  move: (e: PointerEvent) => void;
  math: (id: string) => ReactNode;
  highlight?: string;
  system?: boolean;
  distant?: boolean;
  dashboard?: boolean;
  related?: boolean;
  scrub?: (id: string) => Scrub | undefined;
  followModel?: (id: string) => void;
  switchVariant?: (variantId: string) => void;
  addVariant?: (name: string) => void;
  duplicate?: () => void;
  onStartWire?: (sourceId: string, origin: { x: number; y: number }) => void;
  wireSource?: string;
  wireCompat?: (targetId: string) => "ok" | "bad" | undefined;
  tone?: "available" | "required" | "both" | "condition";
  onCausalLevers?: () => void;
}) {
  const [addingVariant, setAddingVariant] = useState(false);
  const [newVariantName, setNewVariantName] = useState("");
  const folded = !system && model.presentation?.folded === true,
    far = distant && !folded && !dashboard,
    level = folded || far ? "compact" : preferredLevel,
    kind = model.presentation?.exterior?.kind || "interface",
    custom = kind !== "interface",
    instrument =
      !system && !far && (kind === "response" || kind === "parameters"),
    p = project(page),
    boundary = modelBoundary(page, model.members),
    inside = boundary.inside,
    needsReview =
      boundary.requiredInputs.some((id) => !model.inputs.includes(id)) ||
      boundary.requiredOutputs.some(
        (id) => !model.outputs.includes(id) && !model.inputs.includes(id),
      ),
    exterior = modelExterior(page, model, datasets),
    blocked = exterior.computation === "incomplete",
    checks = modelChecks(page, model),
    issues = checks.filter((c) => !c.pass),
    failed = issues.length > 0,
    ports = exteriorPortOrder(model),
    result = ports.outputs[0],
    status = needsReview
      ? "Interface changed"
      : blocked
        ? "Blocked"
        : exterior.computation === "calculating"
          ? "Calculating measurements…"
          : exterior.computation === "current"
            ? "Evaluated"
            : "Defined · not evaluated";
  const briefInputs = exteriorPorts(
    page,
    model,
    highlight ?? model.presentation?.exploreInput,
  ).slice(0, system ? 3 : 2);
  const portTitle = (id: string) =>
    p.statements.has(id) ? quantityTitle(id, page) : modelLabel(page, id);
  const portValue = (id: string) =>
    p.statements.has(id)
      ? engineeringValue(page, id)
      : modelValue(page, id, datasets);
  const moreInputs = model.inputs.length - briefInputs.length;
  const moreOutputs = model.outputs.length - 1;
  const destinations = [...new Set(exterior.feeds.map((f) => f.model))];
  const shortName = (name: string) => name.replace(/^\d+\s*·\s*/, "");
  const keyResult = (
    <>
      <small className="nm-result-label">
        {result ? portTitle(result) : "Model"}
      </small>
      <div className="nm-result-row">
        <button
          className="nm-key-result"
          data-quantity-id={result}
          aria-label={
            result
              ? `Inspect model output ${modelLabel(page, result)}`
              : "Enter model"
          }
          aria-pressed={!!result && result === highlight}
          onClick={() => (result ? inspect(result) : enter())}
        >
          {result ? portValue(result) : `${model.members.length} objects`}
        </button>
        {result && onStartWire && !dashboard && (
          <button
            type="button"
            className="nm-wire-socket nm-wire-out"
            data-wire-source={result}
            aria-label={`Drag wire from ${modelLabel(page, result)}`}
            title={`Drag to wire ${modelLabel(page, result)} into another block's input`}
            onPointerDown={(e) => {
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              onStartWire(result, {
                x: rect.left + rect.width / 2,
                y: rect.top + rect.height / 2,
              });
            }}
          />
        )}
      </div>
    </>
  );
  const inputRows = (ids: string[]) =>
    ids.length > 0 && (
      <div className="nm-brief-inputs" aria-label="Model inputs">
        {ids.map((id) => {
          const control = scrub?.(id);
          const compat = wireSource ? wireCompat?.(id) : undefined;
          return (
            <div
              key={id}
              data-quantity-id={id}
              data-wire-target={id}
              className={id === highlight ? "is-highlighted" : ""}
            >
              {!dashboard && (
                <span
                  className="nm-wire-socket nm-wire-in"
                  data-wire-target={id}
                  data-wire-compat={compat}
                  title={`Input port: ${modelLabel(page, id)} (drop a wire here to connect)`}
                />
              )}
              <button
                aria-label={`Inspect model input ${modelLabel(page, id)}`}
                onClick={() => inspect(id)}
              >
                {portTitle(id)}
              </button>
              <ScrubNumber
                name={`${control ? "Vary" : "Inspect"} ${modelLabel(page, id)}`}
                title={
                  control
                    ? "Drag to vary · click for definition"
                    : "Inspect definition"
                }
                scrub={control}
                edit={() => inspect(id)}
              >
                {portValue(id)}
              </ScrubNumber>
            </div>
          );
        })}
      </div>
    );
  const outputRows = model.outputs.length > 0 && (
    <div className="nm-ports nm-outputs">
      <small>OUTPUTS</small>
      {ports.outputs.map((id) => (
        <div key={id}>
          <button
            aria-label={`Inspect model output ${modelLabel(page, id)}`}
            data-quantity-id={id}
            aria-pressed={id === highlight}
            onClick={() => inspect(id)}
          >
            <span>{modelLabel(page, id)}</span>
            <b>{modelValue(page, id, datasets)}</b>
          </button>
          <button
            aria-label={`Connect model output ${modelLabel(page, id)}`}
            title="Connect to an exposed input"
            onClick={() => connect(id)}
          >
            ↗
          </button>
        </div>
      ))}
    </div>
  );
  const checkPrefix = useContext(ProposedPage) ? "Current · " : "";
  const checkSummary = checks.length > 0 && (
    <div
      className={`nm-check ${failed ? "is-fail" : ""}`}
      aria-label="Model checks"
    >
      {instrument &&
        (failed ? (
          <TriangleAlert size={14} aria-hidden="true" />
        ) : (
          <CircleCheck size={14} aria-hidden="true" />
        ))}
      {failed ? (
        far ? (
          <button onClick={() => openSource(issues[0].id)}>
            {checkPrefix}
            {issues.length}{" "}
            {issues.length === 1 ? "check needs" : "checks need"} attention
          </button>
        ) : (
          issues.map(({ id, pass }) => (
            <button type="button" key={id} onClick={() => openSource(id)}>
              {checkPrefix}
              {pass === null ? "Unresolved" : "Failed"} · {p.texts[id]}
            </button>
          ))
        )
      ) : (
        `${checkPrefix}${checks.length} check${checks.length === 1 ? "" : "s"} passed`
      )}
    </div>
  );
  return (
    <section
      className={`nm-object sx-shape-${model.presentation?.shape || "plain"} is-${level} ${system ? "is-system-exterior" : ""} ${tone ? `tone-${tone}` : ""} ${related === true ? "is-related" : related === false ? "is-unrelated" : ""} ${selected ? "is-selected" : ""}`}
      data-instrument={instrument || undefined}
      data-model-id={model.id}
      data-folded={folded || undefined}
      data-detail={level}
      data-exterior={kind}
      data-distant={far || undefined}
      data-dashboard={dashboard || undefined}
      data-causal-role={tone}
      aria-label={`Model ${model.name}`}
      tabIndex={dashboard || system ? undefined : 0}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          enter();
        }
      }}
      style={dashboard ? undefined : { left: at.x, top: at.y }}
      onClick={(e) => {
        e.stopPropagation();
        select();
      }}
      onDoubleClick={(e) => {
        if (!(e.target as Element).closest("button,select")) enter();
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <header>
        {!dashboard && (
          <button aria-label={`Move model ${model.name}`} onPointerDown={move}>
            <GripVertical size={15} />
          </button>
        )}
        <ModelGlyph model={model} />
        <h2 title={model.name}>
          {system ? shortName(model.name) : model.name}
        </h2>
        <div className="nm-header-actions">
          {onCausalLevers && model.outputs.length > 0 && (
            <button
              aria-label={`Causal levers for ${model.name}`}
              title="Inspect top physical drivers (auto-diff sensitivity & Solve to Pass)"
              onClick={onCausalLevers}
            >
              <Zap size={15} />
            </button>
          )}
          {liveDesign && (
            <button
              aria-label={`Live design for ${model.name}`}
              title="Live design from model outputs"
              onClick={liveDesign}
            >
              <Activity size={15} />
            </button>
          )}
          {askAgent && <AskAgentButton name={model.name} ask={askAgent} />}
          <ModelAppearance
            page={page}
            model={model}
            change={changeAppearance}
          />
          {openTab && (
            <button
              aria-label={`Open ${model.name} in new tab`}
              title="Open model in new tab"
              onClick={openTab}
            >
              <PanelTopOpen size={15} />
            </button>
          )}
          {duplicate && !dashboard && (
            <button
              type="button"
              aria-label={`Duplicate scoped block ${model.name}`}
              title="Duplicate as an independent scoped subsystem instance (no variable collisions)"
              onClick={duplicate}
            >
              <Copy size={14} />
            </button>
          )}
          <button
            aria-label={`Enter model ${model.name}`}
            onClick={enter}
            title="Enter model"
          >
            <ArrowUpRight size={17} />
          </button>
        </div>
      </header>
      <div className="nm-state" hidden={far && !blocked && !needsReview}>
        <span className={blocked || needsReview ? "is-blocked" : ""}>
          {status}
        </span>
        {!far && page.contexts.length > 1 && (
          <small>
            {page.contexts.find((c) => c.id === page.active)?.label}
          </small>
        )}
        {toggleFold && !far && (
          <button
            type="button"
            className="nm-fold-toggle"
            aria-label={`${folded ? "Expand" : "Fold"} model ${model.name}`}
            aria-expanded={!folded}
            title={
              folded
                ? "Restore the model exterior"
                : "Keep key inputs, the main result and checks visible"
            }
            onClick={toggleFold}
          >
            {folded ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            {folded ? "Expand" : "Fold"}
          </button>
        )}
      </div>
      {!far && (!!model.variants?.length || !!addVariant) && (
        <div
          className="nm-variants"
          role="group"
          aria-label={`${model.name} physics variants`}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {(model.variants ?? []).map((v) => {
            const active = model.activeVariant === v.id;
            return (
              <button
                key={v.id}
                type="button"
                className="nm-variant-pill"
                aria-pressed={active}
                title={v.description || `Switch ${model.name} to ${v.name}`}
                onClick={() => switchVariant?.(v.id)}
              >
                {v.name}
              </button>
            );
          })}
          {addVariant &&
            (addingVariant ? (
              <form
                className="nm-variant-add-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const label = newVariantName.trim();
                  if (!label) return;
                  addVariant(label);
                  setNewVariantName("");
                  setAddingVariant(false);
                }}
              >
                <input
                  type="text"
                  autoFocus
                  aria-label={`New variant name for ${model.name}`}
                  placeholder="Variant name…"
                  value={newVariantName}
                  onChange={(e) => setNewVariantName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setAddingVariant(false);
                    }
                  }}
                />
                <button type="submit" className="nm-variant-pill">
                  Save
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="nm-variant-pill nm-variant-plus"
                aria-label={`Add physics variant to ${model.name}`}
                title="Clone current equations as a new swappable physics variant"
                onClick={() => {
                  setNewVariantName(
                    `Variant ${(model.variants?.length ?? 0) + 1}`,
                  );
                  setAddingVariant(true);
                }}
              >
                + Variant
              </button>
            ))}
        </div>
      )}
      {!far && boundary.routes.length > 0 && (
        <details
          className="nm-feeds"
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <summary>
            {boundary.routes.length} scenario{" "}
            {boundary.routes.length === 1 ? "connection" : "connections"}
          </summary>
          {boundary.routes.map(({ target, source }) => (
            <div key={target}>
              {portTitle(target)} ← {portTitle(source)}
            </div>
          ))}
        </details>
      )}
      {far ? (
        <div className="nm-silhouette">{keyResult}</div>
      ) : custom ? (
        <>
          <ModelExteriorPreview
            page={page}
            model={model}
            math={math}
            distant={level === "compact"}
            follow={openSource}
            inspect={inspect}
            scrub={scrub}
            label={(id) => modelLabel(page, id)}
            value={portValue}
          />
          {selected && !dashboard && !folded && (
            <details
              className="mx-interface"
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <summary>Model ports</summary>
              {inputRows(ports.inputs)}
              {outputRows}
            </details>
          )}
        </>
      ) : level === "compact" ? (
        <div className="nm-behavior">
          {inputRows(briefInputs)}
          {keyResult}
          {folded && (moreInputs > 0 || moreOutputs > 0) && (
            <small className="nm-extra-ports">
              {[
                moreInputs > 0 &&
                  `${moreInputs} more input${moreInputs === 1 ? "" : "s"}`,
                moreOutputs > 0 &&
                  `${moreOutputs} more output${moreOutputs === 1 ? "" : "s"}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          )}
          {destinations.length > 0 && (
            <div className="nm-feeds">
              <span>Feeds </span>
              {destinations.slice(0, 3).map((id, i) => (
                <span key={id}>
                  {i > 0 ? " · " : ""}
                  <button
                    onClick={() => {
                      if (followModel) followModel(id);
                      else
                        inspect(
                          exterior.feeds.find((f) => f.model === id)!.source,
                        );
                    }}
                  >
                    {shortName(page.models!.find((m) => m.id === id)!.name)}
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {model.inputs.length > 0 && (
            <div className="nm-ports">
              <small>INPUTS</small>
              {inputRows(ports.inputs)}
            </div>
          )}
          {outputRows}
        </>
      )}
      {level === "detail" && (
        <div className="nm-math-preview" aria-label="Model calculation preview">
          {[...inside]
            .filter((id) => p.statements.has(id))
            .slice(0, 5)
            .map((id) => (
              <div inert key={id}>
                {math(id)}
              </div>
            ))}
        </div>
      )}
      <ProposedOutputs page={page} model={model.id} outputs={model.outputs} />
      {checkSummary}
      {!dashboard && (
        <footer>
          {!system && !folded && (
            <select
              aria-label={`Detail for ${model.name}`}
              value={override}
              onChange={(e) => setLevel(e.target.value as "auto")}
            >
              <option value="auto">Auto detail</option>
              <option value="compact">Compact</option>
              <option value="interface">Interface</option>
              <option value="detail">Calculation detail</option>
            </select>
          )}
          {instrument && folded && (
            <button
              className="mx-calculations"
              onClick={() => {
                // Reveal the equation even if the plot has its own saved math fold.
                const plot = page.plots.find(
                  (p) => p.id === model.presentation?.exterior?.source,
                );
                if (plot?.mathFolded) openSource(plot.output);
                else enter();
              }}
              aria-label={`Open calculations for ${model.name}`}
            >
              <SquareFunction size={15} /> Calculations
            </button>
          )}
          <button onClick={review}>Edit ports</button>
        </footer>
      )}
    </section>
  );
}
export function ModelBreadcrumb({
  name,
  path,
  back,
  canBack,
  go,
}: {
  name: string;
  path: NestedModel[];
  back: () => void;
  canBack: boolean;
  go: (id?: string) => void;
}) {
  return (
    <nav
      className="nm-breadcrumb"
      aria-label="Model hierarchy"
      data-root={!path.length && !canBack ? "true" : undefined}
    >
      <button
        aria-label="Back through models"
        disabled={!canBack}
        onClick={back}
      >
        <ArrowLeft size={14} />
      </button>
      <button onClick={() => go()}>{name || "Canvas"}</button>
      {path.map((m) => (
        <span key={m.id}>
          <ChevronRight size={13} />
          <button
            aria-current={m.id === path.at(-1)?.id ? "location" : undefined}
            onClick={() => go(m.id)}
          >
            {m.name}
          </button>
        </span>
      ))}
    </nav>
  );
}
export function ModelTrace({
  page,
  datasets,
  object,
  follow,
  close,
}: {
  page: Page;
  datasets: DatasetStates;
  object: string;
  follow: (id: string) => void;
  close: () => void;
}) {
  const p = project(page),
    sources = [...new Set(Object.values(p.bindings[object] || {}))],
    uses = Object.entries(p.bindings)
      .filter(([, b]) => Object.values(b).includes(object))
      .map(([id]) => id);
  const item = (id: string) => (
    <button key={id} onClick={() => follow(id)}>
      {modelLabel(page, id)}
      <small>
        {modelPath(page, modelParentFor(page, id))
          .map((m) => m.name)
          .join(" / ") || "Canvas"}
      </small>
      <span>↗</span>
    </button>
  );
  return (
    <aside className="nm-trace" aria-label="Model quantity trace">
      <header>
        <b>
          {modelLabel(page, object)} · {modelValue(page, object, datasets)}
        </b>
        <button aria-label="Close model trace" onClick={close}>
          ×
        </button>
      </header>
      <button className="nm-definition" onClick={() => follow(object)}>
        Go to definition ↗
      </button>
      {!!sources.length && (
        <>
          <small>SOURCES</small>
          {sources.map(item)}
        </>
      )}
      {!!uses.length && (
        <>
          <small>USES & CONDITIONS</small>
          {uses.map(item)}
        </>
      )}
    </aside>
  );
}
const modelParentFor = (page: Page, id: string) =>
  page.models?.find((m) => m.members.includes(id))?.id;
export function ModelConnection({
  page,
  datasets,
  source,
  initialTarget,
  close,
  accept,
}: {
  page: Page;
  datasets: DatasetStates;
  source: string;
  initialTarget?: string;
  close: () => void;
  accept: (edit: ConnectionEdit) => { ok: boolean; error?: string };
}) {
  useReviewKeyboard(close);
  const [target, setTarget] = useState(initialTarget || ""),
    [error, setError] = useState("");
  const candidates = (page.models || [])
    .filter((m) => m.id !== modelParentFor(page, source))
    .flatMap((m) =>
      m.inputs
        .filter((id) => modelContents(page, m.members).has(id) && id !== source)
        .map((id) => ({ id, model: m.name })),
    );
  let edit: ConnectionEdit | undefined,
    problem = "";
  try {
    if (target) edit = planConnection(page, source, target);
  } catch (e) {
    problem = (e as Error).message;
  }
  return (
    <div className="er-modal-shade">
      <form
        className="nm-review nm-connect"
        role="dialog"
        aria-modal="true"
        aria-label="Review model connection"
        onSubmit={(e) => {
          e.preventDefault();
          if (!edit) return;
          const result = accept(edit);
          if (result.ok) close();
          else setError(result.error || "Review the connection again.");
        }}
      >
        <header>
          <h2>Connect {modelLabel(page, source)}</h2>
          <button
            type="button"
            onClick={close}
            aria-label="Close model connection"
          >
            ×
          </button>
        </header>
        <label>
          Exposed input
          <select
            autoFocus
            aria-label="Destination model input"
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              setError("");
            }}
          >
            <option value="">Choose an input…</option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.model} / {modelLabel(page, c.id)} ·{" "}
                {modelValue(page, c.id, datasets)}
              </option>
            ))}
          </select>
        </label>
        {edit && (
          <>
            <p>{edit.label}</p>
            <div className="nm-binding-preview">
              {modelValue(page, source, datasets)} → {modelLabel(page, target)}
              <small>
                Computational binding · shared identity · unit checked
              </small>
            </div>
          </>
        )}
        {(error || problem) && <p role="alert">{error || problem}</p>}
        {!candidates.length && (
          <p>
            No other model exposes an internal input. Expose an assigned
            quantity through its Interface.
          </p>
        )}
        <footer>
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" disabled={!edit}>
            Connect & recalculate
          </button>
        </footer>
      </form>
    </div>
  );
}
