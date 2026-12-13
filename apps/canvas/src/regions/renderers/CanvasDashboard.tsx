import { useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  LayoutDashboard,
  ListOrdered,
  Plus,
  Unlink,
  Waypoints,
  X,
} from "lucide-react";
import { dashboardLimit } from "../canvasTabs";
import { dashboardConnections } from "../dashboardConnections";
import { project, type Page } from "../document";
import { modelPath, type NestedModel } from "../models";
import { engineeringValue } from "../systemExploration";
import "../styles/canvasDashboard.css";

type Props = {
  historyButtons: ReactNode;
  page: Page;
  ids: string[];
  change: (ids: string[]) => void;
  renderModel: (model: NestedModel) => ReactNode;
};

function DashboardConnections({
  page,
  cards,
  jump,
}: {
  page: Page;
  cards: NestedModel[];
  jump: (id: string) => void;
}) {
  const [limit, setLimit] = useState(20);
  const names = new Map(cards.map((model) => [model.id, model.name]));
  const links = dashboardConnections(page, [...names.keys()]);
  const projection = project(page);
  return (
    <section className="cd-links" aria-label="Dashboard connections">
      {!links.length && (
        <p>
          <Unlink size={14} /> No direct worksheet connections between these
          models.
        </p>
      )}
      {links.slice(0, limit).map(({ from, to, source, target }) => (
        <div key={source + "/" + target} className="cd-link">
          <button onClick={() => jump(from)}>{names.get(from)}</button>
          <span>
            {projection.statements.get(source)?.name} ={" "}
            {engineeringValue(page, source)}
          </span>
          <ArrowRight size={14} aria-label="feeds" />
          <button onClick={() => jump(to)}>{names.get(to)}</button>
          <span>{projection.texts[target]}</span>
        </div>
      ))}
      {links.length > limit && (
        <button onClick={() => setLimit(limit + 20)}>
          Show more connections
        </button>
      )}
    </section>
  );
}

/** The dashboard arranges IDs in a personal tab. Model controls continue to
 * use the shared worksheet owner for editing, Undo and navigation. */
export function CanvasDashboard({
  historyButtons,
  page,
  ids,
  change,
  renderModel,
}: Props) {
  const [arranging, setArranging] = useState(false);
  const [links, setLinks] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLSelectElement>(null);
  const models = page.models ?? [];
  const byId = new Map(models.map((m) => [m.id, m]));
  const cards = ids.flatMap((id) => byId.get(id) ?? []);
  const shown = cards.map((m) => m.id);
  const available = models.filter((m) => !shown.includes(m.id));
  const full = shown.length >= dashboardLimit;
  const jump = (id: string) => {
    const card = grid.current?.querySelector<HTMLElement>(
      `[data-dashboard-model="${CSS.escape(id)}"]`,
    );
    card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: "nearest" });
  };
  const move = (index: number, step: number) => {
    const order = [...shown];
    const [id] = order.splice(index, 1);
    order.splice(index + step, 0, id);
    change(order);
    requestAnimationFrame(() => jump(id));
  };
  const remove = (index: number) => {
    const order = shown.filter((_, i) => i !== index);
    change(order);
    if (!order.length) setArranging(false);
    requestAnimationFrame(() => {
      if (order.length) jump(order[Math.min(index, order.length - 1)]);
      else controls.current?.focus();
    });
  };
  return (
    <section
      className="canvas-dashboard"
      aria-label="Model dashboard"
      data-canvas-controls
    >
      <header className="cd-toolbar">
        <div className="cd-heading">
          <LayoutDashboard size={17} aria-hidden="true" />
          <h2>Dashboard</h2>
          <span>
            {cards.length} model{cards.length === 1 ? "" : "s"}
          </span>
        </div>
        {historyButtons}
        {cards.length > 1 && (
          <button aria-pressed={links} onClick={() => setLinks(!links)}>
            <Waypoints size={14} />
            Connections
          </button>
        )}
        {!!cards.length && (
          <button
            aria-pressed={arranging}
            onClick={() => setArranging(!arranging)}
          >
            {arranging ? (
              <>
                <Check size={14} />
                Done
              </>
            ) : (
              <>
                <ListOrdered size={14} />
                Arrange
              </>
            )}
          </button>
        )}
        {!!available.length && (
          <label
            className="cd-add"
            title={
              full
                ? `Remove a model to add another. This dashboard holds ${dashboardLimit}.`
                : undefined
            }
          >
            <Plus size={14} />
            {full ? "Dashboard full" : "Add model"}
            <ChevronDown size={13} />
            <select
              ref={controls}
              aria-label="Add model to dashboard"
              disabled={full}
              value=""
              onChange={(e) => {
                const id = e.currentTarget.value;
                if (!full && available.some((model) => model.id === id)) {
                  change([...shown, id]);
                  requestAnimationFrame(() => jump(id));
                }
              }}
            >
              <option value="" disabled>
                Add model
              </option>
              {available.map((model) => (
                <option key={model.id} value={model.id}>
                  {modelPath(page, model.id)
                    .map((m) => m.name)
                    .join(" / ")}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>
      {links && cards.length > 1 && (
        <DashboardConnections page={page} cards={cards} jump={jump} />
      )}
      {!cards.length && (
        <div className="cd-empty">
          <LayoutDashboard size={30} aria-hidden="true" />
          <h3>
            {models.length
              ? "Choose models to watch together"
              : "Start with a worksheet model"}
          </h3>
          <p>
            {models.length
              ? "Use Add model to show a live view here. You can include models from different levels of the worksheet."
              : "On the canvas, select related inputs and equations, then choose Fold model. Return here to add it to this dashboard."}
          </p>
        </div>
      )}
      <div className="cd-grid" ref={grid}>
        {cards.map((model, i) => (
          <div
            key={model.id}
            className="cd-tile"
            data-dashboard-model={model.id}
            tabIndex={-1}
          >
            {arranging && (
              <div
                className="cd-order"
                role="group"
                aria-label={`Arrange ${model.name}`}
              >
                <span>
                  {i + 1} / {cards.length}
                </span>
                <button
                  aria-label={`Move ${model.name} earlier`}
                  title="Move earlier"
                  disabled={!i}
                  onClick={() => move(i, -1)}
                >
                  <ArrowLeft size={14} />
                </button>
                <button
                  aria-label={`Move ${model.name} later`}
                  title="Move later"
                  disabled={i === cards.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowRight size={14} />
                </button>
                <button
                  aria-label={`Remove ${model.name} from dashboard`}
                  title="Remove from this dashboard"
                  onClick={() => remove(i)}
                >
                  <X size={14} />
                  Remove
                </button>
              </div>
            )}
            {renderModel(model)}
          </div>
        ))}
      </div>
    </section>
  );
}
