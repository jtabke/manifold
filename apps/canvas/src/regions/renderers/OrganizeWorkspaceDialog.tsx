import { useEffect, useRef, useState } from "react";
import { LayoutGrid, LockKeyhole, X } from "lucide-react";
import type { RegionSession } from "../document";
import { frameBounds } from "../selection";
import type { WorkspacePlan } from "../workspaceLayout";
import "../styles/organizeWorkspace.css";

const labels = {
  input: "Input",
  response: "Plot or model",
  result: "Result",
  check: "Check",
  detail: "Detail",
  obstacle: "Fixed",
};

function LayoutMap({
  plan,
  proposed,
}: {
  plan: WorkspacePlan;
  proposed: boolean;
}) {
  const frames = plan.items
    .filter((i) => !i.folded)
    .map((item) => ({
      ...item,
      ...(proposed ? plan.placements[item.id] : {}),
    }));
  const bounds = frameBounds(frames);
  if (!bounds) return null;
  const scale = Math.min(670 / bounds.width, 310 / bounds.height);
  const textHeight = 13 / scale;
  return (
    <svg
      className="organize-map"
      role="img"
      aria-label={proposed ? "Proposed layout" : "Current layout"}
      viewBox={`${bounds.x - 18 / scale} ${bounds.y - 18 / scale} ${bounds.width + 36 / scale} ${bounds.height + 36 / scale}`}
    >
      {frames.map((item) => {
        const { x, y, width, height, label, role, id, fixed } = item;
        const room = Math.floor((width / textHeight - 1.6) * 1.65);
        const line =
          label.length > room
            ? label.slice(0, Math.max(0, room - 1)) + "…"
            : label;
        return (
          <g
            key={id}
            transform={`translate(${x} ${y})`}
            data-layout-role={fixed ? "obstacle" : role}
          >
            <title>
              {fixed ? "Fixed" : labels[role]} · {label}
            </title>
            <rect
              width={width}
              height={height}
              rx={Math.min(height / 5, 6 / scale)}
              vectorEffect="non-scaling-stroke"
            />
            {room >= 2 && height > 1.25 * textHeight && (
              <text
                x={width / 2}
                y={height / 2}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={textHeight}
              >
                {line}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function OrganizeWorkspaceDialog({
  session,
  review,
  close,
  apply,
}: {
  session: RegionSession;
  review: { plan: WorkspacePlan; document: RegionSession["document"] };
  close: () => void;
  apply: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [proposed, setProposed] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current!;
    node.showModal();
    return () => {
      node.close();
      previous?.focus({ preventScroll: true });
    };
  }, []);
  const { plan } = review;
  const stale = session.document !== review.document;
  const moves = plan.items.filter((i) => plan.placements[i.id]);
  const visible = plan.items.filter((i) => !i.folded);
  const fixed = visible.filter((i) => i.fixed).length;
  const folded = moves.filter((i) => i.folded).length;
  const scope = session.state.models?.find((m) => m.id === plan.scope)?.name;
  return (
    <dialog
      ref={ref}
      className="organize-workspace"
      aria-labelledby="organize-workspace-title"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <LayoutGrid size={19} aria-hidden="true" />
        <h2 id="organize-workspace-title">Organize workspace</h2>
        <button aria-label="Close layout preview" onClick={close}>
          <X size={16} />
        </button>
      </header>
      <p>
        {scope ? `Inside ${scope} · ` : ""}
        {moves.length
          ? `${moves.length} object${moves.length === 1 ? "" : "s"} will move. Equations and connections stay intact.`
          : !plan.items.length
            ? "Add some worksheet content to organize."
            : fixed === visible.length
              ? "All objects are fixed. Use Organize on a selection to move them explicitly."
              : "This workspace is already organized."}
      </p>
      {!!visible.length && (
        <>
          <div
            className="organize-switch"
            role="group"
            aria-label="Compare layouts"
          >
            <button aria-pressed={!proposed} onClick={() => setProposed(false)}>
              Current
            </button>
            <button aria-pressed={proposed} onClick={() => setProposed(true)}>
              Proposed
            </button>
          </div>
          <LayoutMap plan={plan} proposed={proposed} />
          <div className="organize-key">
            {Object.entries(labels).map(
              ([role, label]) =>
                role !== "obstacle" &&
                visible.some((item) => !item.fixed && item.role === role) && (
                  <span key={role} data-layout-role={role}>
                    {label}
                  </span>
                ),
            )}
            {!!fixed && (
              <span>
                <LockKeyhole size={12} /> {fixed} fixed
              </span>
            )}
          </div>
        </>
      )}
      {!!moves.length && (
        <details>
          <summary>
            Review moves
            {folded > 0 &&
              ` · includes ${folded} folded equation${folded === 1 ? "" : "s"}`}
          </summary>
          <ul>
            {moves.map(({ id, label, x, y, role, folded }) => {
              const to = plan.placements[id];
              return (
                <li key={id}>
                  <span>
                    {folded ? "Folded equation" : labels[role]} · {label}
                  </span>
                  <span>
                    ({Math.round(x)}, {Math.round(y)}) → ({Math.round(to.x)},{" "}
                    {Math.round(to.y)})
                  </span>
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {(stale || error) && (
        <p role="alert">
          {stale
            ? "The workspace changed. Reopen the preview to review a new layout."
            : error}
        </p>
      )}
      <footer>
        <button onClick={close}>Cancel</button>
        <button
          className="organize-apply"
          disabled={stale || !moves.length}
          onClick={() => {
            try {
              if (session.document !== review.document)
                throw Error(
                  "Reopen the preview to review the latest workspace.",
                );
              session.applyWorkspaceLayout(plan.placements);
              apply();
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Apply layout
        </button>
      </footer>
    </dialog>
  );
}
