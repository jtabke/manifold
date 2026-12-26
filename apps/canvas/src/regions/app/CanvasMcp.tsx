import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Plug, X } from "lucide-react";
import { createMcpCanvas } from "../mcp";
import { mcpErrorData, McpError, type McpScope } from "../mcpProtocol";
import "../styles/mcp.css";
import type { RegionSession } from "../document";
import type { AssistantCanvasPort } from "../assistantCanvas";
import {
  CanvasAgentReview,
  type AgentReviewProps,
} from "../renderers/CanvasAgentReview";
import { ExternalAgentSetup } from "../renderers/ExternalAgentSetup";
import type { WorkspaceEdits } from "./workspaceFiles";

type Owner = ReturnType<typeof createMcpCanvas>;
const scopes: { id: McpScope; label: string; description: string }[] = [
  {
    id: "read-only",
    label: "Read-only access",
    description:
      "Read canvas content, images and portable exports. No proposals, edits or computations.",
  },
  {
    id: "proposal-only",
    label: "Proposals only",
    description:
      "Read and prepare edits. Only you can Apply a proposal here; the agent cannot edit or compute.",
  },
  {
    id: "edit",
    label: "Edit without compute",
    description:
      "Read, apply edits, export and use shared Undo/Redo. No computations.",
  },
  {
    id: "full-control",
    label: "Full control",
    description:
      "Read, apply edits, export, use shared Undo/Redo and run registered computations.",
  },
];

function clearMcpFragment() {
  const url = new URL(window.location.href);
  const params = new URLSearchParams(url.hash.slice(1));
  params.delete("mcp");
  url.hash = params.toString();
  window.history.replaceState(null, "", url);
}

function requestedEndpoint(fragment = window.location.hash) {
  const value = new URLSearchParams(fragment.slice(1)).get("mcp");
  if (!value) return;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "ws:" ||
      url.hostname !== "127.0.0.1" ||
      url.pathname !== "/" ||
      url.username ||
      url.password ||
      url.hash ||
      !/^[a-f0-9]{64}$/.test(url.searchParams.get("token") ?? "")
    )
      return;
    return url.href;
  } catch {
    return;
  }
}

const invalidLink = "Paste the full private link returned by connect_canvas.";
const connectionFailed =
  "Keep your client running, call connect_canvas again, and paste its new link under Ask assistant → Assistant settings → Connect an external agent.";

function readSetupLink(
  value: string,
): { endpoint: string } | { error: string } {
  if (value.length > 4096) return { error: invalidLink };
  try {
    const page = new URL(value);
    const endpoint = requestedEndpoint(page.hash);
    if (!endpoint || page.username || page.password)
      return { error: invalidLink };
    if (page.origin !== window.location.origin)
      return {
        error: `This link is for a different Manifold address. Set MANIFOLD_CANVAS_URL in your client’s server entry to ${window.location.origin}/, reconnect the client, and call connect_canvas again.`,
      };
    return { endpoint };
  } catch {
    return { error: invalidLink };
  }
}

/** A private fragment requests a connection. Only a human's selected scope grants authority. */
export function CanvasMcp({
  statusHost,
  review,
  setupOpen,
  closeSetup,
  session,
  edits,
  canvas,
}: {
  statusHost: HTMLElement | null;
  review: Pick<
    AgentReviewProps,
    "scope" | "setPreview" | "exploring" | "reveal"
  > & {
    host: React.RefObject<HTMLDivElement | null>;
    selected?: string;
    select: (id?: string) => void;
  };
  setupOpen: boolean;
  closeSetup: () => void;
  session: RegionSession;
  edits: WorkspaceEdits;
  canvas: AssistantCanvasPort;
}) {
  const [endpoint, setEndpoint] = useState(requestedEndpoint);
  const ports = useRef({ edits, canvas });
  ports.current = { edits, canvas };
  const [scope, setScope] = useState<McpScope>("read-only");
  const [expanded, setExpanded] = useState(true);
  const [wasConnected, setWasConnected] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const indicator = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const closePanel = () => {
    setExpanded(false);
    if (panel.current?.contains(document.activeElement))
      indicator.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (expanded && endpoint && !setupOpen)
      panel.current?.focus({ preventScroll: true });
  }, [expanded, endpoint, setupOpen]);
  useEffect(() => {
    if (!expanded || !endpoint || setupOpen) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !panel.current?.contains(target) &&
        !indicator.current?.contains(target)
      )
        setExpanded(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [expanded, endpoint, setupOpen]);
  const [status, setStatus] = useState("disconnected");
  const [agent, setAgent] = useState("External agent");
  const [view, setView] = useState<ReturnType<Owner["state"]>>();
  const [error, setError] = useState("");
  const bridge = useRef<
    | {
        socket: WebSocket;
        owner?: Owner;
        unsubscribe?: () => void;
        ready?: boolean;
      }
    | undefined
  >(undefined);
  const disconnect = useCallback(() => {
    const current = bridge.current;
    bridge.current = undefined;
    current?.unsubscribe?.();
    current?.owner?.close();
    current?.socket.close();
  }, []);
  useEffect(() => {
    if (endpoint && requestedEndpoint()) clearMcpFragment();
    return () => {
      disconnect();
      setStatus("disconnected");
      setView(undefined);
      setAgent("External agent");
    };
  }, [endpoint, session, disconnect]);
  const receiveRequest = useCallback(
    (candidate: string) => {
      disconnect();
      setEndpoint(candidate);
      setExpanded(true);
      setWasConnected(false);
      setAgent("External agent");
      setScope("read-only");
      setStatus("disconnected");
      setView(undefined);
      setError("");
      if (setupOpen) closeSetup();
    },
    [closeSetup, disconnect, setupOpen],
  );
  useEffect(() => {
    const requested = () => {
      const candidate = requestedEndpoint();
      if (!candidate) return;
      clearMcpFragment();
      receiveRequest(candidate);
    };
    window.addEventListener("hashchange", requested);
    return () => window.removeEventListener("hashchange", requested);
  }, [receiveRequest]);
  const setup = setupOpen ? (
    <ExternalAgentSetup
      close={closeSetup}
      requestConnection={(value) => {
        const result = readSetupLink(value);
        if ("error" in result) return result.error;
        // Keep the current canvas URL; never write a pasted token to history.
        receiveRequest(result.endpoint);
        return "";
      }}
    />
  ) : null;
  const reviewing =
    status === "connected" && endpoint
      ? view?.proposals.find(
          (p) =>
            p.id === review.selected &&
            (p.status === "pending" || p.status === "stale"),
        )
      : undefined;
  useLayoutEffect(() => {
    if (review.selected && !reviewing) review.select();
  }, [review.selected, review.select, reviewing]);
  if (!endpoint) return setup;
  const connect = () => {
    disconnect();
    setView(undefined);
    setError("");
    setAgent("External agent");
    setStatus("connecting");
    let socket: WebSocket;
    try {
      socket = new WebSocket(endpoint);
    } catch {
      setStatus("connection failed");
      setError(connectionFailed);
      return;
    }
    const current: NonNullable<typeof bridge.current> = { socket };
    bridge.current = current;
    const fail = () => {
      disconnect();
      setStatus("connection failed");
      setError(connectionFailed);
    };
    socket.onclose = () => {
      if (bridge.current !== current) return;
      if (!current.ready) fail();
      else {
        disconnect();
        setStatus("disconnected");
      }
    };
    socket.onerror = () => {
      if (bridge.current === current) fail();
    };
    socket.onmessage = async (event) => {
      if (bridge.current !== current) return;
      let id: string | undefined;
      try {
        const message = JSON.parse(event.data);
        if (message.type === "hello") {
          if (current.owner || typeof message.agent?.name !== "string")
            throw new McpError("INVALID_REQUEST", "Invalid agent handshake");
          const name =
            message.agent.name.replace(/[\x00-\x1f\x7f]/g, "").slice(0, 80) ||
            "External agent";
          setAgent(name);
          const owner = createMcpCanvas(
            session,
            {
              read: () => ports.current.edits.read(),
              finish: () => ports.current.edits.finish(),
              settle: () => ports.current.edits.settle(),
            },
            {
              inspect: () => ports.current.canvas.inspect(),
              capture: (args) => ports.current.canvas.capture(args),
            },
            { scope, agent: name },
          );
          current.owner = owner;
          current.unsubscribe = owner.subscribe(() => {
            if (bridge.current === current) setView(owner.state());
          });
          setView(owner.state());
          socket.send(
            JSON.stringify({
              type: "grant",
              scope,
              sessionId: owner.state().sessionId,
            }),
          );
          return;
        }
        if (message.type === "ready" && current.owner) {
          current.ready = true;
          setStatus("connected");
          setWasConnected(true);
          closePanel();
          return;
        }
        const owner = current.owner;
        if (!owner)
          throw new McpError(
            "INVALID_REQUEST",
            "Agent handshake is incomplete",
          );
        id = message.id;
        if (typeof id !== "string")
          throw new McpError("INVALID_REQUEST", "Invalid MCP call ID");
        if (message.type === "cancel") {
          owner.cancel(id);
          return;
        }
        if (message.type !== "tool")
          throw new McpError("INVALID_REQUEST", "Invalid MCP request");
        const result = await owner.call(id, message.name, message.args);
        if (bridge.current !== current || socket.readyState !== WebSocket.OPEN)
          return;
        const response = JSON.stringify({ id, result });
        if (new TextEncoder().encode(response).byteLength > 1_800_000)
          throw new McpError(
            "RESULT_TOO_LARGE",
            "Canvas tool result is too large",
            "Use focused inspection, smaller pages or export chunks. For mutations, query operation_status before retrying.",
          );
        socket.send(response);
      } catch (failure) {
        if (
          bridge.current === current &&
          socket.readyState === WebSocket.OPEN
        ) {
          const detail = mcpErrorData(failure);
          socket.send(JSON.stringify({ id, error: detail }));
          if (!id) {
            setError(detail.message);
            disconnect();
            setStatus("connection failed");
          }
        }
      }
    };
  };
  const connected = status === "connected" || status === "connecting";
  const permission = scopes.find((entry) => entry.id === scope)!;
  const pending =
    status === "connected"
      ? (view?.proposals.filter((proposal) => proposal.status === "pending")
          .length ?? 0)
      : 0;
  const summary =
    status === "connected"
      ? `Connected · ${permission.label}`
      : status === "connecting"
        ? "Connecting agent…"
        : status === "connection failed"
          ? "Connection failed"
          : wasConnected
            ? "Agent disconnected"
            : "Connection requested";
  return (
    <>
      {setup}
      {reviewing &&
        review.host.current &&
        createPortal(
          <CanvasAgentReview
            proposals={[reviewing]}
            session={session}
            scope={review.scope}
            preview={(id) => bridge.current?.owner?.previewProposal(id)}
            setPreview={review.setPreview}
            closeExternal={() => {
              review.select();
              setExpanded(true);
            }}
            busy={!!view?.current}
            exploring={review.exploring}
            reveal={review.reveal}
            resolve={(proposal, apply) => {
              const owner = bridge.current?.owner;
              if (!owner) return "The external agent disconnected.";
              try {
                if (apply) owner.approveProposal(proposal.id);
                else owner.dismissProposal(proposal.id);
                setError("");
              } catch (failure) {
                return mcpErrorData(failure).message;
              }
            }}
          />,
          review.host.current,
        )}
      {statusHost &&
        createPortal(
          <button
            ref={indicator}
            className="er-mcp-indicator"
            aria-label="External agent connection"
            aria-expanded={expanded && !setupOpen}
            data-canvas-controls={expanded && !setupOpen ? "" : undefined}
            onKeyDown={(event) => {
              if (expanded && !setupOpen && event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                closePanel();
              }
            }}
            aria-controls={panelId}
            data-status={status}
            data-scope={scope}
            title={`${summary}${status === "connected" ? ` · Client-reported name: ${agent}` : ""}`}
            onClick={() => {
              if (setupOpen) closeSetup();
              if (expanded && !setupOpen) closePanel();
              else setExpanded(true);
            }}
          >
            <Plug size={15} />
            <span className="er-mcp-indicator-label">{summary}</span>
            {pending > 0 && (
              <span
                className="er-mcp-badge"
                aria-label={`${pending} pending agent proposal${pending === 1 ? "" : "s"}`}
              >
                {pending}
                <span> to review</span>
              </span>
            )}
            <span className="er-mcp-announcement" role="status">
              {summary}
              {pending
                ? ` · ${pending} proposal${pending === 1 ? "" : "s"} awaiting your review`
                : ""}
            </span>
          </button>,
          statusHost,
        )}
      {expanded && !setupOpen && (
        <section
          id={panelId}
          ref={panel}
          tabIndex={-1}
          aria-label="External agent control"
          className="er-mcp-control"
          data-canvas-controls=""
          role="region"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              closePanel();
            }
          }}
        >
          <header>
            <strong>{summary}</strong>
            <button
              aria-label="Close agent connection details"
              title="Close details without disconnecting"
              onClick={closePanel}
            >
              <X size={16} />
            </button>
          </header>
          {connected && (
            <p>
              Client-reported name: <b>{agent}</b> ·{" "}
              {status === "connected" ? "Granted scope" : "Requested scope"}:{" "}
              {permission.label}
            </p>
          )}
          <label>
            Agent permissions{" "}
            <select
              aria-label="Agent permissions"
              value={scope}
              disabled={connected}
              onChange={(event) => setScope(event.target.value as McpScope)}
            >
              {scopes.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
          </label>
          {!connected ? (
            <p>
              No access until you enable it. {permission.description} Your
              content may reach the agent's model provider. Only enable for an
              agent you trust. Permission lasts for this connection only.
            </p>
          ) : (
            <p>
              Access is limited to this connection. Closing these details does
              not disconnect the agent. Disconnect to revoke access or change
              permissions.
            </p>
          )}
          {connected ? (
            <button
              onClick={() => {
                disconnect();
                setStatus("disconnected");
                setScope("read-only");
                setView(undefined);
                closePanel();
              }}
            >
              Disconnect agent
            </button>
          ) : (
            <button onClick={connect}>
              {scope === "full-control"
                ? "Enable full control"
                : `Enable ${permission.label.toLowerCase()}`}
            </button>
          )}
          {!connected && (
            <button
              onClick={() => {
                disconnect();
                setEndpoint(undefined);
                setView(undefined);
                setStatus("disconnected");
                closeSetup();
              }}
            >
              {wasConnected ? "Remove connection" : "Decline connection"}
            </button>
          )}
          {error && <p role="alert">{error}</p>}
          {status === "connected" && view && (
            <>
              <p aria-live="polite">
                Current action: {view.current ?? "Idle"} ·{" "}
                {view.jobs.filter((job) => job.state !== "completed").length}{" "}
                active computation(s)
              </p>
              {view.proposals.map((proposal) => (
                <article key={proposal.id} aria-label="External agent proposal">
                  <strong>Proposed edit · {proposal.status}</strong>
                  <p>{proposal.explanation}</p>
                  <p>
                    {proposal.diff.regions.length} worksheet changes ·{" "}
                    {proposal.diff.models.length} affected models ·{" "}
                    {proposal.validation.issues.length} validation issue(s)
                  </p>
                  <details>
                    <summary>Review changes and diagnostics</summary>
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
                  <button
                    type="button"
                    disabled={proposal.status !== "pending"}
                    onClick={() => {
                      review.select(proposal.id);
                      closePanel();
                    }}
                  >
                    Preview on canvas
                  </button>
                  <button
                    disabled={proposal.status !== "pending" || !!view.current}
                    onClick={() => {
                      try {
                        bridge.current?.owner?.approveProposal(proposal.id);
                        setError("");
                      } catch (failure) {
                        setError(mcpErrorData(failure).message);
                      }
                    }}
                  >
                    Apply agent proposal
                  </button>
                  <button
                    disabled={!["pending", "stale"].includes(proposal.status)}
                    onClick={() =>
                      bridge.current?.owner?.dismissProposal(proposal.id)
                    }
                  >
                    Dismiss agent proposal
                  </button>
                </article>
              ))}
              <details>
                <summary>Agent activity ({view.activity.length})</summary>
                <p>
                  Transient activity only, not a durable audit log. Undo/Redo
                  can affect human edits; these entries attribute the agent
                  action, not the authorship of the reversed work.
                </p>
                <ol>
                  {view.activity
                    .slice()
                    .reverse()
                    .map((entry, index) => (
                      <li key={`${entry.time}-${index}`}>
                        {entry.agent} · {entry.tool} · {entry.status} ·{" "}
                        <time>{entry.time}</time>
                      </li>
                    ))}
                </ol>
                <ul>
                  {view.jobs.map((job) => (
                    <li key={job.jobId}>
                      {job.agent} · computation {job.jobId} · {job.state}
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
        </section>
      )}
    </>
  );
}
