import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  Focus,
  Sparkles,
  X,
} from "lucide-react";
import type { AssistantProposal } from "../assistant";
import type { AssistantFocusObject } from "../assistantFocus";
import {
  assistantReviewChanges,
  type AssistantReviewChange,
} from "../assistantReview";
import type { RegionSession } from "../document";
import { canvasZoom, scrollCanvasTo } from "../interaction/canvasViewport";
import { modelParent, modelPath } from "../models";
import { plotMath } from "../plotMath";
import "../styles/canvasAgentReview.css";

type Props = {
  proposals: AssistantProposal[];
  session: RegionSession;
  scope?: string;
  objects: readonly AssistantFocusObject[];
  busy: boolean;
  preview: (id: string) => RegionSession["state"] | undefined;
  setPreview: (page: RegionSession["state"] | null | undefined) => void;
  showDesign: (id: string) => void;
  exploring: boolean;
  resolve: (
    proposal: AssistantProposal,
    apply: boolean,
    scenarioName?: string,
  ) => string | undefined;
  reveal: (id: string, input?: string) => Promise<boolean>;
};

function Summary({ change: c }: { change: AssistantReviewChange }) {
  return (
    <span className="ar-summary">
      <strong>{c.label}</strong>
      <span className="ar-diff">
        {c.before === null ? <span>New {c.kind}</span> : <del>{c.before}</del>}
        <ArrowRight size={13} aria-label="to" />
        {c.after === null ? (
          <span className="ar-remove">Remove {c.kind}</span>
        ) : (
          <ins className={c.failedCheck ? "ar-failed" : undefined}>
            {c.after}
          </ins>
        )}
      </span>
    </span>
  );
}

// Position a separate, non-interactive layer over the accepted canvas. Never
// insert preview rows in the document, selection surface or capture target.
function Highlights({
  session,
  changes,
  selected,
  scope,
  proposal,
}: {
  session: RegionSession;
  changes: AssistantReviewChange[];
  selected: number;
  scope?: string;
  proposal: AssistantProposal;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const page = session.state;
  useLayoutEffect(() => {
    const overlay = layer.current!;
    const panes = overlay.closest(".canvas-panes")!;
    const panel =
      overlay.parentElement!.querySelector<HTMLElement>(".ar-panel")!;
    const math = plotMath(page, session.scene);
    const modelChanges = proposal.diff.canvas.worksheetModels;
    const updates = changes.map((c, i) => ({ c, i })).slice(0, 8);
    if (selected >= updates.length && changes[selected])
      updates.unshift({ c: changes[selected], i: selected });
    else if (selected > 0) updates.unshift(...updates.splice(selected, 1));
    const items = updates.map(({ c, i }) => {
      const marker = document.createElement("div");
      marker.className = "ar-marker";
      marker.dataset.agentHighlight = c.id;
      marker.dataset.active = String(i === selected);
      marker.dataset.change =
        c.before === null ? "add" : c.after === null ? "remove" : "edit";
      const badge = document.createElement("span");
      badge.textContent =
        c.before === null ? "+ " + (c.after || c.label) : String(i + 1);
      marker.append(badge);
      overlay.append(marker);
      const parent = modelParent(page, c.id);
      const owners = modelPath(page, parent)
        .reverse()
        .map((m) => m.id);
      if (math.folded.has(c.id)) {
        for (const [id, ids] of math.equations)
          if (ids.includes(c.id)) owners.unshift(id);
      }
      const newOwner = modelChanges.find((m) =>
        m.after?.members.includes(c.id),
      )?.id;
      return { c, marker, owners, newOwner };
    });
    let frame = 0;
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(position);
    };
    const resize = new ResizeObserver(schedule);
    const tracked = new Set<Element>();
    function position() {
      frame = 0;
      const dashboard = panes.querySelector(".canvas-dashboard-pane");
      const root =
        dashboard ?? panes.querySelector(".canvas-primary .er-canvas");
      if (!root) return;
      const bounds = root.getBoundingClientRect(),
        base = panes.getBoundingClientRect();
      Object.assign(overlay.style, {
        left: bounds.left - base.left + "px",
        top: bounds.top - base.top + "px",
        width: bounds.width + "px",
        height: bounds.height + "px",
      });
      const paper = dashboard
        ? null
        : root.querySelector<HTMLElement>(".er-paper");
      const origin = paper?.getBoundingClientRect();
      const scale = canvasZoom(paper?.closest(".er-canvas") ?? null, 1);
      const seen = new Set<Element>();
      const next = new Set<Element>([root, panel]);
      let anchor: DOMRect | undefined;
      let added = false;
      for (const { c, marker, owners, newOwner } of items) {
        marker.hidden = true;
        let rect:
          | Pick<DOMRect, "left" | "top" | "width" | "height">
          | undefined;
        if (c.before === null) {
          if (!c.at || !origin || scope !== newOwner) continue;
          added = true;
          rect = {
            left: origin.left + c.at.x * scale,
            top: origin.top + c.at.y * scale,
            width: 0,
            height: 0,
          };
        } else {
          let target: Element | null = null;
          for (const id of [c.id, ...owners]) {
            const key = CSS.escape(id);
            target = root.querySelector(
              `[data-region-id="${key}"],[data-plot-id="${key}"],[data-model-id="${key}"],[data-independent-model="${key}"]:not([data-comparison="true"]),[data-drawing-id="${key}"],[data-view-id="${key}"],[data-group-id="${key}"],[data-model-analysis="${key}"],[data-artifact-id="${key}"],[data-tool-id="${key}"]`,
            );
            if (target?.getClientRects().length) break;
          }
          if (!target) continue;
          if (c.input)
            target =
              target.querySelector(
                `[data-model-input="${CSS.escape(c.input)}"]`,
              ) ?? target;
          if (seen.has(target)) continue;
          seen.add(target);
          next.add(target);
          const box = target.getBoundingClientRect();
          if (!anchor) anchor = box;
          rect = box;
          if (!rect.width && !rect.height) continue;
        }
        const left = rect.left - bounds.left,
          top = rect.top - bounds.top;
        Object.assign(marker.style, {
          left: left - 4 + "px",
          top: top - 4 + "px",
          width: rect.width + 8 + "px",
          height: rect.height + 8 + "px",
        });
        marker.hidden = false;
      }
      // Keep a single affected card visible alongside its details when space
      // permits. With multiple targets, leave the review at the canvas edge.
      const width = panel.offsetWidth;
      const beside =
        anchor &&
        !added &&
        seen.size === 1 &&
        anchor.bottom > bounds.top &&
        anchor.top < bounds.bottom &&
        anchor.right > bounds.left &&
        anchor.left < bounds.right;
      const x =
        beside && anchor
          ? anchor.right + width + 44 <= bounds.right
            ? anchor.right + 22
            : anchor.left - width - 44 >= bounds.left
              ? anchor.left - width - 22
              : undefined
          : undefined;
      if (x !== undefined && anchor) {
        panel.style.position = "absolute";
        panel.style.margin = "0";
        panel.style.left = x - base.left + "px";
        panel.style.top =
          Math.max(
            12,
            Math.min(
              anchor.top - base.top,
              base.height - panel.offsetHeight - 14,
            ),
          ) + "px";
      } else {
        panel.style.position =
          panel.style.margin =
          panel.style.left =
          panel.style.top =
            "";
      }
      for (const el of tracked)
        if (!next.has(el)) {
          resize.unobserve(el);
          tracked.delete(el);
        }
      for (const el of next)
        if (!tracked.has(el)) {
          resize.observe(el);
          tracked.add(el);
        }
    }
    const observer = new MutationObserver((records) => {
      if (records.some((r) => !overlay.parentElement?.contains(r.target)))
        schedule();
    });
    observer.observe(panes, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "class", "hidden"],
    });
    panes.addEventListener("scroll", schedule, true);
    panes.addEventListener("canvaszoom", schedule, true);
    position();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      observer.disconnect();
      panes.removeEventListener("scroll", schedule, true);
      panes.removeEventListener("canvaszoom", schedule, true);
      overlay.replaceChildren();
      panel.style.position =
        panel.style.margin =
        panel.style.left =
        panel.style.top =
          "";
    };
  }, [changes, selected, session, page, scope, proposal.diff]);
  return <div ref={layer} aria-hidden="true" className="ar-highlights" />;
}

export function CanvasAgentReview(props: Props) {
  const [chosen, setChosen] = useState<string>();
  const open = props.proposals.filter(
    (p) => p.status === "pending" || p.status === "stale",
  );
  const proposal =
    open.find((p) => p.id === chosen) ??
    open.find((p) => p.status === "pending") ??
    open[0];
  if (!proposal) return null;
  const index = open.indexOf(proposal);
  return (
    <Review
      key={proposal.id}
      {...props}
      proposal={proposal}
      navigation={
        open.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous proposal"
              disabled={!index}
              onClick={() => setChosen(open[index - 1].id)}
            >
              <ChevronLeft size={15} />
            </button>
            {index + 1} / {open.length}
            <button
              type="button"
              aria-label="Next proposal"
              disabled={index === open.length - 1}
              onClick={() => setChosen(open[index + 1].id)}
            >
              <ChevronRight size={15} />
            </button>
          </>
        )
      }
    />
  );
}

function Review({
  objects,
  proposal,
  session,
  scope,
  busy,
  resolve,
  reveal,
  navigation,
  preview,
  setPreview,
  exploring,
  showDesign,
}: Props & { proposal: AssistantProposal; navigation: React.ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const [selected, select] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const changes = useMemo(() => {
    const names = new Map(objects.map((item) => [item.id, item.label]));
    return assistantReviewChanges(proposal, (id) => names.get(id));
  }, [proposal.diff, objects]);
  const stale = proposal.status === "stale";
  const [showProposed, toggleProposed] = useState(true);
  const [name, setName] = useState<string>();
  const candidate =
    !stale && !exploring && proposal.diff.regions.length
      ? preview(proposal.id)
      : undefined;
  // A review in Current mode also hides the saved design comparison.
  const visible = collapsed
    ? undefined
    : showProposed && candidate
      ? candidate
      : null;
  useLayoutEffect(() => {
    setPreview(visible);
    return () => setPreview(undefined);
  }, [visible, setPreview]);
  const save = () => {
    if (name === undefined || !name.trim() || busy || exploring || stale)
      return;
    const error = resolve(proposal, true, name);
    if (error) setFeedback(error);
    else showDesign(session.state.contexts.at(-1)!.id);
  };
  const issues = proposal.validation.issues;
  const active = changes[selected];
  const effects = changes.filter((c) => c.effect).length;
  const failures = changes.filter((c) => c.failedCheck);
  const otherIssues = issues.filter(
    (issue) =>
      issue.kind !== "constraint-failed" ||
      !failures.some((c) => c.id === issue.target),
  );
  const locate = async (c: AssistantReviewChange, i: number) => {
    select(i);
    const panes = panel.current?.closest(".canvas-panes");
    const canvas = panes?.querySelector<HTMLElement>(".er-canvas");
    const dashboard = panes?.querySelector(".canvas-dashboard-pane");
    let found = false;
    if (c.before === null) {
      const owner = proposal.diff.canvas.worksheetModels.find((m) =>
        m.after?.members.includes(c.id),
      )?.id;
      if (c.at && canvas && !dashboard && scope === owner) {
        const scale = canvasZoom(canvas, 1);
        scrollCanvasTo(canvas, {
          left: c.at.x * scale - canvas.clientWidth * 0.4,
          top: c.at.y * scale - canvas.clientHeight * 0.4,
        });
        found = true;
      }
    } else if (dashboard) {
      const ids = [
        c.id,
        ...modelPath(session.state, modelParent(session.state, c.id))
          .reverse()
          .map((m) => m.id),
      ];
      for (const id of ids) {
        const card = dashboard.querySelector(
          `[data-model-id="${CSS.escape(id)}"]`,
        );
        if (card) {
          card.scrollIntoView({ block: "center" });
          found = true;
          break;
        }
      }
    } else found = await reveal(c.id, c.input);
    setFeedback(
      found
        ? ""
        : c.before === null
          ? "New content appears after approval."
          : "This object is outside the current view.",
    );
    if (found) setExpanded(false);
  };
  const edits = changes.length - effects;
  const count = effects
    ? `${edits} ${edits === 1 ? "edit" : "edits"} · ${effects} ${effects === 1 ? "effect" : "effects"}`
    : changes.length + " " + (changes.length === 1 ? "change" : "changes");
  return (
    <div className="ar-layer">
      {!stale && !collapsed && (!candidate || showProposed) && (
        <Highlights {...{ changes, session, scope, proposal, selected }} />
      )}
      <section
        className="ar-panel"
        ref={panel}
        aria-label="Agent edit preview"
        data-canvas-controls=""
        data-collapsed={collapsed}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            if (name !== undefined) setName(undefined);
            else if (expanded) setExpanded(false);
            else setCollapsed(!collapsed);
          }
        }}
      >
        <header>
          <Sparkles size={15} aria-hidden="true" />
          <button
            type="button"
            className="ar-heading"
            aria-expanded={!collapsed}
            aria-label={
              collapsed
                ? "Show agent edit preview"
                : "Minimize agent edit preview"
            }
            onClick={() => setCollapsed(!collapsed)}
          >
            {stale ? "Canvas changed" : "Proposed edit"} · {count}
            {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {navigation}
          {candidate && !collapsed && (
            <div
              className="ar-preview-toggle"
              role="group"
              aria-label="Canvas preview"
            >
              <button
                type="button"
                aria-pressed={!showProposed}
                onClick={() => toggleProposed(false)}
              >
                Current
              </button>
              <button
                type="button"
                aria-pressed={showProposed}
                onClick={() => toggleProposed(true)}
              >
                Proposed
              </button>
            </div>
          )}
          {!collapsed && otherIssues.length > 0 && (
            <span className="ar-issues">
              <CircleAlert size={13} />
              {otherIssues.length}{" "}
              {otherIssues.length === 1 ? "finding" : "findings"}
            </span>
          )}
        </header>
        {!collapsed && (
          <>
            {stale && (
              <p role="status">
                Ask for a refreshed proposal before applying changes.
              </p>
            )}
            {!stale && failures.length > 0 && (
              <div className="ar-limit" role="status">
                <CircleAlert size={15} aria-hidden="true" />
                <span>
                  <strong>
                    {failures.length === 1
                      ? "Check would fail"
                      : failures.length + " checks would fail"}
                  </strong>
                  {" · "}
                  {failures[0].label}
                  {" · "}
                  {failures[0].failedCheck}
                </span>
              </div>
            )}
            {!stale && proposal.diff.margins.length > 0 && (
              <div className="ar-margins">
                {proposal.diff.margins
                  .slice(0, expanded ? undefined : 1)
                  .map((m) => (
                    <div key={m.id}>
                      <span>
                        {proposal.diff.margins.length > 1
                          ? changes.find((c) => c.id === m.id)?.label
                          : "Check margin"}
                      </span>
                      <span>
                        {m.before ?? "—"} → {m.after ?? "—"}
                      </span>
                    </div>
                  ))}
                {!expanded && proposal.diff.margins.length > 1 && (
                  <small>+{proposal.diff.margins.length - 1} more checks</small>
                )}
              </div>
            )}
            {expanded ? (
              <div className="ar-details">
                <p>{proposal.explanation}</p>
                <ol>
                  {changes.map((c, i) => (
                    <li key={c.id} data-effect={c.effect}>
                      <span className="ar-number">{i + 1}</span>
                      <Summary change={c} />
                      {!stale && (
                        <button
                          type="button"
                          title="Locate on canvas"
                          aria-label={"Locate " + c.label + " on canvas"}
                          onClick={() => void locate(c, i)}
                        >
                          <Focus size={15} />
                        </button>
                      )}
                    </li>
                  ))}
                </ol>
                {otherIssues.map((issue, i) => (
                  <p key={i} className="ar-issues">
                    {issue.message}
                  </p>
                ))}
                <small>
                  No computation run. Physical validity not assessed.
                </small>
                <details>
                  <summary>Full changes and diagnostics</summary>
                  <pre>
                    {JSON.stringify(
                      {
                        changes: proposal.diff,
                        validation: proposal.validation,
                      },
                      null,
                      2,
                    )}
                  </pre>
                </details>
              </div>
            ) : active ? (
              <div className="ar-current">
                <span className="ar-number">{selected + 1}</span>
                <Summary change={active} />
                {!stale && (
                  <button
                    type="button"
                    title="Locate on canvas"
                    aria-label={"Locate " + active.label + " on canvas"}
                    onClick={() => void locate(active, selected)}
                  >
                    <Focus size={15} />
                  </button>
                )}
              </div>
            ) : (
              <p>{proposal.explanation}</p>
            )}
            {feedback && !stale && <p role="alert">{feedback}</p>}
            {exploring && (
              <p role="status">
                Finish the current exploration to review this edit.
              </p>
            )}
            {name !== undefined && !stale ? (
              <form
                className="ar-save"
                onSubmit={(e) => {
                  e.preventDefault();
                  save();
                }}
              >
                <label>
                  Alternative name
                  <input
                    autoFocus
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={80}
                    placeholder="e.g. Lower power"
                  />
                </label>
                <small>
                  Keep these inputs and leave the working design unchanged.
                </small>
                <button
                  type="button"
                  onClick={() => {
                    setName(undefined);
                    setFeedback("");
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="ar-apply"
                  disabled={!name.trim() || busy || exploring}
                >
                  Save alternative
                </button>
              </form>
            ) : (
              <footer>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => {
                    setExpanded(!expanded);
                    setFeedback("");
                  }}
                >
                  {expanded ? "Hide changes" : "Review changes"}
                  {expanded ? (
                    <ChevronDown size={14} />
                  ) : (
                    <ChevronUp size={14} />
                  )}
                </button>
                {proposal.canSaveScenario && !stale && (
                  <button
                    type="button"
                    className="ar-keep"
                    disabled={busy || exploring}
                    onClick={() => setName("")}
                  >
                    Keep as alternative
                  </button>
                )}
                <button type="button" onClick={() => resolve(proposal, false)}>
                  <X size={14} />
                  Dismiss
                </button>
                <button
                  type="button"
                  className="ar-apply"
                  disabled={stale || busy || exploring}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setFeedback(resolve(proposal, true) ?? "")}
                >
                  <Check size={15} />
                  Apply edit
                </button>
              </footer>
            )}
          </>
        )}
      </section>
    </div>
  );
}
