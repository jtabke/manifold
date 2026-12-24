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
import {
  canvasZoom,
  scrollCanvasTo,
  revealCanvasElement,
} from "../interaction/canvasViewport";
import { ProposalHighlights } from "./ProposalHighlights";
import "../styles/canvasAgentReview.css";

export type AgentReviewProps = {
  proposals: AssistantProposal[];
  session: RegionSession;
  scope?: string;
  objects?: readonly AssistantFocusObject[];
  busy: boolean;
  preview: (id: string) => RegionSession["state"] | undefined;
  setPreview: (page: RegionSession["state"] | null | undefined) => void;
  showDesign?: (id: string) => void;
  closeExternal?: () => void;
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
      <strong>
        {c.label}
        {c.effect && <small>{c.kind} effect</small>}
      </strong>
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

export function CanvasAgentReview(props: AgentReviewProps) {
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
  closeExternal,
}: AgentReviewProps & {
  proposal: AssistantProposal;
  navigation: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const [selected, select] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const anchors = useRef(new Map<string, Element>());
  const changes = useMemo(() => {
    const names = new Map(objects?.map((item) => [item.id, item.label]));
    return [
      ...assistantReviewChanges(proposal, (id) => names.get(id)),
      ...proposal.impact,
    ];
  }, [proposal.diff, proposal.impact, objects]);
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
    else showDesign?.(session.state.contexts.at(-1)!.id);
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
    const canvas = panes?.querySelector<HTMLElement>(
      ".canvas-primary .er-canvas",
    );
    const dashboard = panes?.querySelector(".canvas-dashboard-pane");
    let found = false;
    // Follow a visible folded owner without entering it or changing selection.
    const anchor = anchors.current.get(c.id);
    if (anchor?.isConnected) {
      revealCanvasElement(anchor, { block: "nearest", inline: "nearest" });
      found = true;
    } else if (c.before === null) {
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
    } else if (!dashboard) found = await reveal(c.id, c.input);
    setFeedback(
      found
        ? ""
        : c.before === null
          ? "New content appears after approval."
          : "This object is outside the current view.",
    );
    if (found) setExpanded(false);
  };
  const step = (offset: number) => {
    const next = (selected + changes.length + offset) % changes.length;
    void locate(changes[next], next);
  };
  const edits = changes.length - effects;
  const count = effects
    ? `${edits} ${edits === 1 ? "edit" : "edits"} · ${effects} ${effects === 1 ? "effect" : "effects"}`
    : changes.length + " " + (changes.length === 1 ? "change" : "changes");
  // The proposed answer is on screen in full, so this bar only asks for the decision.
  if (visible?.answer && !expanded && name === undefined)
    return (
      <div className="ar-layer">
        <section
          className="ar-answer"
          aria-label="Agent edit preview"
          data-canvas-controls=""
        >
          <p>
            <b>Not added yet.</b> Try things first if you like.
            {feedback && <span role="alert"> {feedback}</span>}
          </p>
          <button type="button" onClick={() => resolve(proposal, false)}>
            Dismiss
          </button>
          <button
            type="button"
            className="ar-apply"
            disabled={busy || exploring}
            onClick={() => setFeedback(resolve(proposal, true) ?? "")}
          >
            <Check size={15} /> Use this answer
          </button>
        </section>
      </div>
    );
  return (
    <div className="ar-layer">
      {!stale && !exploring && !collapsed && (
        <ProposalHighlights
          {...{
            changes,
            session,
            scope,
            proposal,
            selected,
            anchors,
            showProposed,
          }}
          onSelect={(index) => {
            select(index);
            setExpanded(false);
            setFeedback("");
          }}
        />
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
            {stale
              ? "Canvas changed"
              : closeExternal
                ? "External proposal"
                : "Proposed edit"}{" "}
            · {count}
            {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {navigation}
          {closeExternal && (
            <button
              type="button"
              onClick={closeExternal}
              title="Close preview and keep proposal pending"
              aria-label="Close external preview"
            >
              <X size={14} />
            </button>
          )}
          {!stale && !exploring && changes.length > 0 && !collapsed && (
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
                    <li
                      key={c.id}
                      data-effect={c.effect}
                      data-selected={i === selected}
                    >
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
                        impact: proposal.impact,
                        validation: proposal.validation,
                      },
                      null,
                      2,
                    )}
                  </pre>
                </details>
              </div>
            ) : active ? (
              <div className="ar-current" data-effect={active.effect}>
                {!stale && changes.length > 1 && (
                  <button
                    type="button"
                    aria-label="Previous change"
                    title="Previous change"
                    onClick={() => step(-1)}
                  >
                    <ChevronLeft size={15} />
                  </button>
                )}
                <span className="ar-number">{selected + 1}</span>
                <Summary change={active} />
                {!stale && changes.length > 1 && (
                  <button
                    type="button"
                    aria-label="Next change"
                    title="Next change"
                    onClick={() => step(1)}
                  >
                    <ChevronRight size={15} />
                  </button>
                )}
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
                {showDesign && proposal.canSaveScenario && !stale && (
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
                  {closeExternal ? "Apply agent proposal" : "Apply edit"}
                </button>
              </footer>
            )}
          </>
        )}
      </section>
    </div>
  );
}
