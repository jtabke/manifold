import { useEffect, useRef, useState } from "react";
import {
  assistantHistoryKey,
  clearAssistantHistory,
  readAssistantHistory,
  saveAssistantHistory,
} from "../assistantHistory";
import {
  createCanvasAssistant,
  type CanvasAssistant,
  type AssistantProposal,
} from "../assistant";
import type { RegionSession } from "../document";
import type { WorkspaceEdits } from "./workspaceFiles";
import type { AssistantCanvasPort } from "../assistantCanvas";
import type { AssistantObjectReference } from "../assistantReferences";
import type { AssistantToolStatus, AssistantTurn } from "../assistantTimeline";
import {
  isAssistantPermission,
  type AssistantPermission,
  type AssistantSettings,
} from "../assistantSettings";

import type { AssistantScreenshot } from "../assistantScreenshots";

export type AssistantConnectionState = "offline" | "connecting" | "ready";
export const MAX_QUEUED_ASSISTANT_MESSAGES = 3;
type QueuedMessage = {
  id: string;
  prompt: string;
  images: readonly AssistantScreenshot[];
  selection: string[];
  focusLabel: string;
  settings?: AssistantSettings;
  permission: AssistantPermission;
  workspace: string;
  connectionId: string;
};
type MessageQueue = { messages: QueuedMessage[]; paused?: string };
type Bridge = {
  id: string;
  socket: WebSocket;
  screenshots?: boolean;
  assistant: CanvasAssistant;
  active?: string;
  activeTools: Map<string, AbortController>;
  stopping?: boolean;
  stopTimer?: number;
  requestedSettings?: AssistantSettings;
  resolveConnection?: (ready: boolean) => void;
};

function abortTools(current: Bridge) {
  current.activeTools.forEach((controller) => controller.abort());
  current.activeTools.clear();
}

function disposeBridge(current: Bridge | undefined) {
  if (current) abortTools(current);
  clearTimeout(current?.stopTimer);
  current?.resolveConnection?.(false);
  current?.assistant.close();
  current?.socket.close();
}

function connectionSettings(value: unknown): AssistantSettings {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid assistant settings");
  const fields = value as Record<string, unknown>;
  if (
    typeof fields.provider !== "string" ||
    !fields.provider ||
    fields.provider.length > 150 ||
    typeof fields.model !== "string" ||
    !fields.model ||
    fields.model.length > 300 ||
    typeof fields.thinking !== "string" ||
    !["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(
      fields.thinking,
    ) ||
    !isAssistantPermission(fields.permissions)
  )
    throw Error("Invalid assistant settings");
  return {
    provider: fields.provider,
    model: fields.model,
    thinking: fields.thinking,
    permissions: fields.permissions,
  };
}

/** Owns transient transport and review state; accepted edits stay in RegionSession. */
export function useCanvasAssistant(
  session: RegionSession,
  edits: WorkspaceEdits,
  canvas: AssistantCanvasPort,
  sessionKey?: string,
) {
  const canvasPort = useRef(canvas);
  canvasPort.current = canvas;
  const [connection, setConnection] =
    useState<AssistantConnectionState>("offline");
  const [submitting, setSubmitting] = useState(false);
  const submission = useRef(false);
  // Keyed by document identity + optional Intent Pin sessionKey so each pin resumes its own transcript.
  const historyKey = assistantHistoryKey(session.document.document, sessionKey);
  const [turns, setTurns] = useState(() => readAssistantHistory(historyKey));
  const previousHistoryKey = useRef(historyKey);
  const latestTurns = useRef(turns);
  latestTurns.current = turns;
  useEffect(() => {
    if (previousHistoryKey.current === historyKey) return;
    previousHistoryKey.current = historyKey;
    const restored = readAssistantHistory(historyKey);
    latestTurns.current = restored;
    setTurns(restored);
  }, [historyKey]);
  const latest = turns.at(-1);
  const latestId = latest?.id;
  const endedAt = latest?.endedAt;
  useEffect(() => {
    const save = () => saveAssistantHistory(historyKey, latestTurns.current);
    // Save on send and completion, not on every streaming delta. Keep partial
    // text on a normal reload; it is restored as an interrupted turn.
    save();
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, [historyKey, latestId, endedAt]);
  const [proposals, setProposals] = useState<AssistantProposal[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [permissions, changePermissions] =
    useState<AssistantPermission>("reviewed-edits");
  const permission = useRef<AssistantPermission>("reviewed-edits");
  const [settings, setSettings] = useState<AssistantSettings>();
  const bridge = useRef<Bridge | undefined>(undefined);
  const [queue, setQueue] = useState<MessageQueue>({ messages: [] });
  const queueRef = useRef(queue);
  const updateQueue = (next: MessageQueue) => {
    queueRef.current = next;
    setQueue(next);
  };
  const pauseQueue = (reason: string) => {
    if (queueRef.current.messages.length)
      updateQueue({ ...queueRef.current, paused: reason });
  };
  const takeQueued = (id: string) => {
    const message = queueRef.current.messages.find((entry) => entry.id === id);
    if (!message) return;
    const messages = queueRef.current.messages.filter(
      (entry) => entry.id !== id,
    );
    updateQueue(
      messages.length ? { ...queueRef.current, messages } : { messages },
    );
    return message;
  };
  const sync = () => setProposals(bridge.current?.assistant.proposals() ?? []);
  const setPermissions = (next: AssistantPermission) => {
    try {
      if (!isAssistantPermission(next))
        throw Error("Unknown assistant permission mode");
      bridge.current?.assistant.setPermissions(next);
      permission.current = next;
      changePermissions(next);
      sync();
    } catch (failure) {
      setError((failure as Error).message);
    }
  };
  const updateTurn = (
    id: string,
    update: (turn: AssistantTurn) => AssistantTurn,
  ) =>
    setTurns((previous) =>
      previous.map((turn) => (turn.id === id ? update(turn) : turn)),
    );
  const endTurn = (
    id: string,
    phase: "complete" | "failed" | "stopped" | "disconnected",
    error?: string,
  ) => {
    const endedAt = performance.now();
    updateTurn(id, (turn) => ({
      ...turn,
      phase,
      endedAt,
      error,
      tools: turn.tools.map((tool) =>
        tool.status === "running"
          ? { ...tool, status: phase === "stopped" ? "stopped" : "incomplete" }
          : tool,
      ),
    }));
  };
  const disconnect = (message?: string) => {
    const current = bridge.current;
    bridge.current = undefined;
    if (current && permission.current === "direct-edits")
      setPermissions("reviewed-edits");
    if (current)
      pauseQueue(
        "Connection ended. Move a message to the composer to send it again.",
      );
    if (current?.active) endTurn(current.active, "disconnected", message);
    else if (message) setError(message);
    disposeBridge(current);
    setConnection("offline");
    setBusy(false);
    setProposals([]);
    setSettings(undefined);
  };
  useEffect(() => {
    let workspace = session.document.document;
    const detach = session.subscribe(() => {
      if (workspace !== session.document.document) {
        workspace = session.document.document;
        pauseQueue(
          "Workspace changed. Move a message to the composer to send it in this workspace.",
        );
        if (permission.current === "direct-edits")
          setPermissions("reviewed-edits");
      }
      if (bridge.current) setProposals(bridge.current.assistant.proposals());
    });
    return () => {
      detach();
      const current = bridge.current;
      bridge.current = undefined;
      disposeBridge(current);
    };
  }, [session]);
  const connect = async (url: string): Promise<boolean> => {
    try {
      const endpoint = new URL(url);
      if (
        endpoint.protocol !== "ws:" ||
        endpoint.hostname !== "127.0.0.1" ||
        endpoint.pathname !== "/" ||
        endpoint.username ||
        endpoint.password ||
        endpoint.hash ||
        !/^[a-f0-9]{64}$/.test(endpoint.searchParams.get("token") ?? "")
      )
        throw Error(
          "Paste the private ws://127.0.0.1 connection URL printed by the companion",
        );
      disconnect();
      setError("");
      setConnection("connecting");
      const socket = new WebSocket(endpoint);
      const current: Bridge = {
        id: crypto.randomUUID(),
        socket,
        assistant: createCanvasAssistant(session, () =>
          canvasPort.current.inspect(),
        ),
        activeTools: new Map(),
      };
      current.assistant.setPermissions(permission.current);
      const connected = new Promise<boolean>((resolve) => {
        current.resolveConnection = resolve;
      });
      bridge.current = current;
      socket.onmessage = async (event) => {
        if (bridge.current !== current) return;
        try {
          const message = JSON.parse(event.data);
          if (message.type === "ready") {
            current.screenshots = message.screenshots === true;
            if (message.settings !== undefined) {
              const accepted = connectionSettings(message.settings);
              // A companion may restrict access, but cannot promote the user's
              // read-only choice while the connection is being established.
              if (accepted.permissions === "read-only")
                setPermissions("read-only");
              setSettings({ ...accepted, permissions: permission.current });
            }
            setConnection("ready");
            current.resolveConnection?.(true);
            current.resolveConnection = undefined;
            return;
          }
          if (message.type === "error" && !message.requestId) {
            setError(message.message);
            return;
          }
          const requestId = current.active;
          if (!requestId || message.requestId !== requestId) return;
          if (message.type === "done" || message.type === "error") {
            current.assistant.end(requestId);
            current.active = undefined;
            current.requestedSettings = undefined;
            abortTools(current);
            const stopped = current.stopping || message.cancelled;
            current.stopping = false;
            clearTimeout(current.stopTimer);
            current.stopTimer = undefined;
            if (stopped || message.type === "error")
              pauseQueue(stopped ? "Request stopped." : "Request failed.");
            setBusy(false);
            endTurn(
              requestId,
              stopped
                ? "stopped"
                : message.type === "error"
                  ? "failed"
                  : "complete",
              !stopped && message.type === "error"
                ? String(message.message).slice(0, 1000)
                : undefined,
            );
          } else if (message.type === "tool_activity") {
            const status = message.status as AssistantToolStatus;
            if (
              typeof message.id !== "string" ||
              ![
                "complete",
                "failed",
                "stopped",
                "blocked",
                "timeout",
                "limit",
                "incomplete",
              ].includes(status)
            )
              return;
            current.activeTools.get(message.id)?.abort();
            current.activeTools.delete(message.id);
            updateTurn(requestId, (turn) => {
              if (turn.tools.some((tool) => tool.id === message.id))
                return {
                  ...turn,
                  tools: turn.tools.map((tool) =>
                    tool.id === message.id ? { ...tool, status } : tool,
                  ),
                };
              if (
                (status !== "blocked" && status !== "limit") ||
                turn.tools.length >= 51
              )
                return turn;
              return {
                ...turn,
                tools: [
                  ...turn.tools,
                  { id: message.id, name: String(message.name ?? ""), status },
                ],
              };
            });
          } else if (current.stopping) {
            return;
          } else if (message.type === "phase") {
            if (message.phase === "reasoning" || message.phase === "waiting")
              updateTurn(requestId, (turn) => ({
                ...turn,
                phase: message.phase,
              }));
          } else if (message.type === "settings") {
            const accepted = connectionSettings(message.settings),
              requested = current.requestedSettings;
            if (
              !requested ||
              Object.keys(accepted).some(
                (key) =>
                  accepted[key as keyof AssistantSettings] !==
                  requested[key as keyof AssistantSettings],
              )
            )
              throw Error("Companion settings do not match this request");
            setSettings(accepted);
            updateTurn(requestId, (turn) => ({ ...turn, settings: accepted }));
          } else if (message.type === "text") {
            if (typeof message.text === "string")
              updateTurn(requestId, (turn) => ({
                ...turn,
                phase: "writing",
                answer: turn.answer + message.text,
              }));
          } else if (message.type === "tool") {
            const { id, name } = message;
            if (
              typeof id !== "string" ||
              typeof name !== "string" ||
              !current.assistant.active(requestId)
            )
              return;
            if (current.activeTools.has(id)) return;
            const controller = new AbortController();
            current.activeTools.set(id, controller);
            updateTurn(requestId, (turn) =>
              turn.tools.length < 51
                ? {
                    ...turn,
                    phase: "waiting",
                    tools: [...turn.tools, { id, name, status: "running" }],
                  }
                : turn,
            );
            const stillRunning = () =>
              bridge.current === current &&
              current.assistant.active(requestId) &&
              current.activeTools.get(id) === controller;
            try {
              if (message.name === "look_at_canvas" && edits.read().editing)
                throw Error(
                  "Finish or cancel the current canvas edit before capturing an image",
                );
              const guard = () => {
                if (!stillRunning()) throw Error("Tool request cancelled.");
                if (
                  name === "prepare_edit" &&
                  permission.current === "direct-edits" &&
                  edits.read().editing
                )
                  throw Error(
                    "Finish or cancel the current canvas edit before the assistant can apply changes.",
                  );
              };
              guard();
              const responseValue =
                message.name === "look_at_canvas"
                  ? await canvasPort.current.capture(message.args)
                  : await current.assistant.tool(
                      message.requestId,
                      message.name,
                      message.args,
                      guard,
                      controller.signal,
                    );
              const result =
                message.name === "inspect_canvas"
                  ? {
                      ...responseValue,
                      attention: canvasPort.current.inspect(),
                    }
                  : responseValue;
              if (!stillRunning()) return;
              if (message.name === "look_at_canvas" && edits.read().editing)
                throw Error(
                  "Canvas editing began during capture; finish or cancel the edit and look again",
                );
              sync();
              const response = JSON.stringify({
                type: "tool_result",
                id: message.id,
                requestId: message.requestId,
                // Report direct applications succinctly; large review diffs stay in the local timeline.
                result:
                  name === "prepare_edit" &&
                  "appliedDocumentId" in result &&
                  result.appliedDocumentId
                    ? {
                        id: (result as AssistantProposal).id,
                        status: "applied",
                        documentId: (result as AssistantProposal).documentId,
                        appliedDocumentId: result.appliedDocumentId,
                      }
                    : result,
              });
              if (new TextEncoder().encode(response).byteLength > 1_800_000)
                throw Error(
                  "Canvas tool result is too large; inspect a smaller page or one object",
                );
              socket.send(response);
              const references = [
                "inspect_workspace",
                "inspect_canvas",
                "inspect_plot",
              ].includes(name)
                ? (
                    result as {
                      references: readonly AssistantObjectReference[];
                    }
                  ).references
                : [];
              current.activeTools.delete(id);
              updateTurn(requestId, (turn) => ({
                ...turn,
                ...(name === "inspect_canvas" &&
                "exploration" in result &&
                result.exploration
                  ? { exploration: result.exploration }
                  : {}),
                references: references.length
                  ? [
                      ...new Map(
                        [...turn.references, ...references].map((reference) => [
                          reference.href,
                          reference,
                        ]),
                      ).values(),
                    ]
                  : turn.references,
                tools: turn.tools.map((tool) =>
                  tool.id === id
                    ? {
                        ...tool,
                        status: "complete",
                        references: references.slice(0, 3),
                      }
                    : tool,
                ),
              }));
            } catch (failure) {
              if (!stillRunning()) return;
              const error =
                failure instanceof Error
                  ? failure.message
                  : "Canvas tool failed";
              const note =
                name === "look_at_canvas" && error.includes("canvas edit")
                  ? "Finish or cancel the open canvas edit, then request another capture."
                  : undefined;
              socket.send(
                JSON.stringify({ type: "tool_result", id, requestId, error }),
              );
              current.activeTools.delete(id);
              updateTurn(requestId, (turn) => ({
                ...turn,
                tools: turn.tools.map((tool) =>
                  tool.id === id ? { ...tool, status: "failed", note } : tool,
                ),
              }));
            }
          }
        } catch {
          disconnect("Invalid companion response. Reconnect to try again.");
        }
      };
      socket.onclose = () => {
        if (bridge.current !== current) return;
        disconnect(
          current.resolveConnection
            ? "Could not connect the assistant. Check Pi configuration and try again."
            : "Reconnect to continue. Pending proposals were discarded; accepted canvas edits are preserved.",
        );
      };
      return connected;
    } catch (failure) {
      setError((failure as Error).message);
      return false;
    }
  };
  const sendError = (failure: unknown) =>
    failure instanceof Error ? failure.message : "Could not send the request";
  const canDispatch = (message: QueuedMessage) =>
    message.workspace === session.document.document &&
    message.connectionId === bridge.current?.id &&
    message.permission === permission.current;
  const startTurn = (current: Bridge, message: QueuedMessage) => {
    if (!canDispatch(message))
      throw Error(
        "Workspace, connection or access changed. Move the message to the composer to send it again.",
      );
    if (current.active || current.socket.readyState !== WebSocket.OPEN)
      throw Error("The assistant is not ready for another request.");
    if (edits.read().editing)
      throw Error("Finish or cancel the current canvas edit before sending.");
    const { id, prompt, images, selection, settings: requested } = message;
    checkScreenshotSupport(current, images);
    current.assistant.begin(id, message.permission);
    try {
      current.socket.send(
        JSON.stringify({
          type: "prompt",
          requestId: id,
          activity: true,
          text: prompt,
          selection,
          ...(images.length
            ? {
                images: images.map(({ mimeType, data }) => ({
                  mimeType,
                  data,
                })),
              }
            : {}),
          ...(requested ? { settings: requested } : {}),
        }),
      );
    } catch (failure) {
      current.assistant.end(id);
      throw failure;
    }
    current.active = id;
    current.requestedSettings = requested;
    setTurns((previous) => [
      ...previous,
      {
        id,
        prompt,
        images,
        selection,
        focusLabel: message.focusLabel,
        answer: "",
        references: [],
        phase: "waiting",
        startedAt: performance.now(),
        tools: [],
        ...(requested ? { settings: requested } : {}),
      },
    ]);
    setBusy(true);
    setError("");
  };
  const drainQueue = () => {
    const current = bridge.current;
    const { messages, paused } = queueRef.current;
    if (
      !current ||
      current.active ||
      submission.current ||
      paused ||
      !messages.length ||
      connection !== "ready"
    )
      return;
    try {
      startTurn(current, messages[0]);
      updateQueue({ messages: messages.slice(1) });
    } catch (failure) {
      pauseQueue(sendError(failure));
    }
  };
  useEffect(drainQueue);
  const resumeQueue = () => {
    if (
      busy ||
      submitting ||
      connection !== "ready" ||
      !queueRef.current.messages.every(canDispatch)
    )
      return;
    updateQueue({ messages: queueRef.current.messages });
  };
  function checkScreenshotSupport(
    current: Bridge,
    images: readonly AssistantScreenshot[],
  ) {
    if (images.length && !current.screenshots)
      throw Error(
        "This companion does not accept screenshots. Restart it to load the updated assistant, then reconnect.",
      );
  }
  const send = async (
    text: string,
    images: readonly AssistantScreenshot[],
    selection: string[],
    focusLabel: string,
    ensureConnection: () => Promise<boolean>,
    preferences?: AssistantSettings,
  ): Promise<boolean> => {
    const prompt = text.trim();
    if (submission.current || (!prompt && !images.length)) return false;
    const workspace = session.document.document;
    const attached = [...new Set(selection)];
    const intent = (current: Bridge): QueuedMessage => ({
      id: crypto.randomUUID(),
      prompt,
      images: [...images],
      selection: attached,
      focusLabel,
      settings: preferences
        ? connectionSettings({
            ...preferences,
            permissions: permission.current,
          })
        : undefined,
      permission: permission.current,
      workspace,
      connectionId: current.id,
    });
    const active = bridge.current;
    if (active?.active) {
      if (
        active.stopping ||
        queueRef.current.messages.length >= MAX_QUEUED_ASSISTANT_MESSAGES
      )
        return false;
      try {
        checkScreenshotSupport(active, images);
        updateQueue({
          ...queueRef.current,
          messages: [...queueRef.current.messages, intent(active)],
        });
        return true;
      } catch (failure) {
        setError(sendError(failure));
        return false;
      }
    }
    // Preserve FIFO order during the render between turns.
    if (queueRef.current.messages.length && !queueRef.current.paused)
      return false;
    if (edits.read().editing) {
      setError(
        "Finish or cancel the current canvas edit before asking the assistant.",
      );
      return false;
    }
    submission.current = true;
    setSubmitting(true);
    try {
      if (connection !== "ready" && !(await ensureConnection())) return false;
      const current = bridge.current;
      if (!current) return false;
      startTurn(current, intent(current));
      return true;
    } catch (failure) {
      setError(sendError(failure));
      return false;
    } finally {
      submission.current = false;
      setSubmitting(false);
    }
  };
  const stop = () => {
    const current = bridge.current;
    if (!current?.active || current.stopping) return;
    // Revoke browser tool authority immediately, even before Pi acknowledges cancellation.
    const id = current.active;
    current.stopping = true;
    pauseQueue("Request stopped.");
    current.assistant.end(id);
    abortTools(current);
    updateTurn(id, (turn) => ({ ...turn, phase: "stopping" }));
    try {
      current.socket.send(JSON.stringify({ type: "cancel", requestId: id }));
      current.stopTimer = window.setTimeout(() => {
        if (bridge.current === current && current.active === id)
          disconnect(
            "Stop was not acknowledged. Canvas-tool access was revoked and the connection closed.",
          );
      }, 10_000);
    } catch {
      disconnect(
        "The companion could not acknowledge Stop. The connection was closed.",
      );
    }
  };
  const resolve = (
    proposal: AssistantProposal,
    apply: boolean,
    scenarioName?: string,
  ) => {
    try {
      if (apply && edits.read().editing)
        throw Error(
          "Finish or cancel the current canvas edit before applying this proposal.",
        );
      if (!bridge.current) throw Error("Reconnect to review this edit.");
      if (apply && scenarioName !== undefined)
        bridge.current.assistant.keepScenario(proposal.id, scenarioName);
      else if (apply) bridge.current.assistant.apply(proposal.id);
      else bridge.current?.assistant.dismiss(proposal.id);
      setError("");
      sync();
    } catch (failure) {
      const message = (failure as Error).message;
      setError(message);
      sync();
      return message;
    }
  };

  const discardHistory = () => {
    latestTurns.current = [];
    setTurns([]);
    clearAssistantHistory(historyKey);
  };

  return {
    connection,
    turns,
    proposals,
    preview: (id: string) => bridge.current?.assistant.preview(id),
    busy,
    submitting,
    queue,
    resumeQueue,
    canResumeQueue:
      !!queue.paused &&
      !busy &&
      !submitting &&
      connection === "ready" &&
      queue.messages.every(canDispatch),
    takeQueued,
    error,
    settings,
    permissions,
    setPermissions,
    connect,
    disconnect: () => disconnect(),
    discardHistory,
    send,
    stop,
    resolve,
  };
}
