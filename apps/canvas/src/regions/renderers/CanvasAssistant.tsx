import { createPortal } from "react-dom";
import { AssistantDockTitle } from "./WorkspaceDock";
import { CanvasAgentReview } from "./CanvasAgentReview";
import { AssistantFocusPicker } from "./AssistantFocusPicker";
import { assistantFocusStarters } from "../assistantFocus";
import { useAssistantDraftFocus } from "../app/useAssistantDraftFocus";
import {
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import "../styles/assistant.css";
import {
  AssistantConnection,
  AssistantModelPicker,
  AssistantPermissions,
  useAssistantSetup,
} from "./AssistantConnection";
import {
  AtSign,
  Sparkles,
  ArrowDown,
  ArrowUp,
  MessageSquare,
  Settings,
  ShieldCheck,
  Square,
  X,
  Info,
  Expand,
  Shrink,
  PanelRight,
  PanelsTopLeft,
  Move,
  Maximize2,
  ListPlus,
  Pencil,
  Paperclip,
} from "lucide-react";
import type { Page, Point, RegionSession } from "../document";
import { scenarioReading } from "../designScenarios";
import {
  MAX_QUEUED_ASSISTANT_MESSAGES,
  useCanvasAssistant,
} from "../app/useCanvasAssistant";
import { AssistantConversation } from "./AssistantConversation";
import { AssistantScreenshots } from "./AssistantScreenshots";
import {
  MAX_ASSISTANT_SCREENSHOTS,
  prepareAssistantScreenshot,
  type AssistantScreenshot,
} from "../assistantScreenshots";
import type { WorkspaceEdits } from "../app/workspaceFiles";
import type { AssistantCanvasPort } from "../assistantCanvas";
import { useAssistantWindow } from "../app/useAssistantWindow";
import { assistantLiveLabel } from "../assistantTimeline";

const firstQuestions = [
  {
    label: "Size something",
    prompt: "Which pump do I need to lift 2,000 litres 15 metres every night?",
  },
  {
    label: "Choose between parts",
    prompt:
      "Which battery and solar panel does a remote weather station need to run all winter?",
  },
  {
    label: "Check an idea",
    prompt:
      "Can an aluminium tube 2 m long carry a 40 kg load at its end without bending more than 20 mm?",
  },
];
const starters = [
  {
    label: "Explain this work",
    prompt:
      "Explain the selected work, or the worksheet if nothing is selected. Summarize the relationships and assumptions.",
  },
  {
    label: "Review assumptions",
    prompt:
      "Review the assumptions and units in this work. Point out missing information without inventing results.",
  },
  {
    label: "Suggest a next step",
    prompt:
      "Inspect this work and suggest a useful next step. Explain your reasoning before proposing any edits.",
  },
];

export function CanvasAssistant({
  onWorking,
  session,
  reviewHost,
  setPreview,
  showDesign,
  exploring,
  trialPage,
  scope,
  selection,
  edits,
  endChat,
  externalAgentSetupOpen,
  openExternalAgentSetup,
  anchor,
  canvas,
  floating,
  minimized,
  readingExpanded,
  changePresentation,
  reveal,
}: {
  floating: boolean;
  minimized: boolean;
  readingExpanded: boolean;
  changePresentation: (value: {
    floating: boolean;
    minimized: boolean;
    readingExpanded?: boolean;
  }) => void;
  reveal: (id: string, input?: string) => Promise<boolean>;
  canvas: AssistantCanvasPort;
  /** The question being worked on, or nothing. */
  onWorking?: (question: string | undefined) => void;
  anchor: Point & {
    focus?: string[];
    question?: string;
    submit?: boolean;
    sessionKey?: string;
  };
  session: RegionSession;
  trialPage?: Page;
  scope?: string;
  reviewHost?: React.RefObject<HTMLDivElement | null>;
  setPreview: (page: RegionSession["state"] | null | undefined) => void;
  showDesign: (id: string) => void;
  exploring: boolean;
  selection: string[];
  edits: WorkspaceEdits;
  endChat: () => boolean;
  externalAgentSetupOpen: boolean;
  openExternalAgentSetup: (trigger: HTMLButtonElement) => void;
}) {
  const dockTitle = useContext(AssistantDockTitle);
  const rawSessionKey = anchor.sessionKey ?? session.document.document;
  const sessionKey = /^[A-Za-z0-9:_-]{1,120}$/.test(rawSessionKey)
    ? rawSessionKey
    : undefined;
  const assistant = useCanvasAssistant(session, edits, canvas, sessionKey);
  const connectedSessionKey = useRef(sessionKey);
  useEffect(() => {
    if (connectedSessionKey.current === sessionKey) return;
    connectedSessionKey.current = sessionKey;
    if (assistant.connection !== "offline") assistant.disconnect();
  }, [sessionKey, assistant.connection]);
  const {
    connection,
    connect,
    disconnect,
    turns,
    proposals,
    busy,
    submitting,
    queue,
    canResumeQueue,
    resumeQueue,
    takeQueued,
    error,
    stop,
    resolve,
  } = assistant;
  const [prompt, setPrompt] = useState("");
  const blank =
    !session.state.regions.length &&
    !session.state.models?.length &&
    !session.state.plots.length &&
    !!session.document.views.entries().next().done &&
    !session.artifacts.length;
  const [asked, setAsked] = useState<string>();
  const [screenshots, setScreenshots] = useState<
    readonly AssistantScreenshot[]
  >([]);
  const [screenshotError, setScreenshotError] = useState("");
  const [preparingScreenshots, setPreparingScreenshots] = useState(false);
  const preparing = useRef(false);
  const screenshotInput = useRef<HTMLInputElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const cancelledSend = useRef(false);
  const readingHold = useRef(false);
  const requestInput = useRef<HTMLTextAreaElement>(null);
  const conversation = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const changingPresentation = useRef(false);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const windowControls = useAssistantWindow(anchor);
  const movable = floating && !windowControls.compact;
  const [picking, setPicking] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const hasDraft =
    !!prompt.trim() || screenshots.length > 0 || preparingScreenshots;
  const focus = useAssistantDraftFocus(session, selection, anchor, hasDraft);
  const { attached, name: contextName } = focus;
  const closePicker = () => {
    setPicking(false);
    requestInput.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (minimized) setPicking(false);
  }, [minimized]);
  const holdReading = () => {
    changingPresentation.current = false;
    readingHold.current = true;
    followLatest.current = false;
    setAwayFromLatest(true);
  };
  const setReadingExpanded = (readingExpanded: boolean) =>
    changePresentation({ floating, minimized: false, readingExpanded });
  const hideChat = () => {
    changePresentation({ floating, minimized: true });
    requestAnimationFrame(() =>
      document.getElementById("assistant-restore")?.focus(),
    );
  };
  useLayoutEffect(() => {
    const input = requestInput.current;
    if (!input) return;
    const fit = () => {
      if (!input.getClientRects().length) return;
      input.style.height = "auto";
      input.style.height = Math.min(144, input.scrollHeight) + "px";
    };
    fit();
    let width = input.clientWidth;
    const observer = new ResizeObserver(() => {
      if (input.clientWidth === width) return;
      width = input.clientWidth;
      fit();
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [prompt, minimized]);
  useLayoutEffect(() => {
    // Hidden metrics and host reparenting are not evidence of user scrolling.
    changingPresentation.current = true;
    if (minimized) return;
    let settled = 0;
    const frame = requestAnimationFrame(() => {
      const element = conversation.current;
      if (element?.getClientRects().length && followLatest.current)
        element.scrollTop = element.scrollHeight;
      settled = requestAnimationFrame(() => {
        changingPresentation.current = false;
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(settled);
    };
  }, [minimized, floating, readingExpanded]);
  useLayoutEffect(() => {
    const element = conversation.current;
    if (
      !minimized &&
      !changingPresentation.current &&
      element?.getClientRects().length &&
      followLatest.current
    )
      element.scrollTop = element.scrollHeight;
  }, [turns, proposals, settingsOpen, minimized, floating, readingExpanded]);
  useLayoutEffect(() => {
    const element = conversation.current;
    const content = element?.firstElementChild;
    if (minimized || !element || !content) return;
    const observer = new ResizeObserver(() => {
      if (
        !changingPresentation.current &&
        followLatest.current &&
        element.getClientRects().length
      )
        element.scrollTop = element.scrollHeight;
    });
    observer.observe(content);
    observer.observe(element);
    return () => observer.disconnect();
  }, [turns.length > 0, minimized]);
  useEffect(() => {
    if (minimized) return;
    const selectedHistory = () => {
      const range = window.getSelection();
      if (
        range &&
        !range.isCollapsed &&
        conversation.current?.contains(range.anchorNode)
      )
        holdReading();
    };
    document.addEventListener("selectionchange", selectedHistory);
    return () =>
      document.removeEventListener("selectionchange", selectedHistory);
  }, [minimized]);
  const focusComposer = useEffectEvent(() => {
    if (!minimized && !externalAgentSetupOpen && !picking)
      requestInput.current?.focus();
  });
  const hideConnectedSettings = useEffectEvent(() => {
    if (connection === "ready" && !externalAgentSetupOpen)
      setSettingsOpen(false);
  });
  useEffect(() => {
    focusComposer();
  }, [anchor, connection, minimized]);
  useEffect(() => {
    hideConnectedSettings();
  }, [connection]);
  const setup = useAssistantSetup(connection, connect, {
    busy: busy || submitting,
    permissions: assistant.permissions,
    setPermissions: assistant.setPermissions,
    activeSettings: assistant.settings,
    sessionKey,
  });
  const readOnly = setup.permissions === "read-only";
  const directEdits = setup.permissions === "direct-edits";
  const activeTurn = busy ? turns.at(-1) : undefined;
  const queueFull = queue.messages.length >= MAX_QUEUED_ASSISTANT_MESSAGES;
  const waitingToDispatch = !busy && !!queue.messages.length && !queue.paused;
  const connecting =
    submitting || setup.starting || connection === "connecting";
  const connectionLabel = connecting
    ? "Connecting…"
    : connection === "ready"
      ? "Connected"
      : "Connects when you send";
  const suggested = focus.primary
    ? assistantFocusStarters(focus.primary, readOnly)
    : [];
  const contextual = suggested.length > 0;
  const readings =
    trialPage && anchor.question && !turns.length && !minimized
      ? {
          saved: scenarioReading(session.state),
          trial: scenarioReading(trialPage),
        }
      : undefined;
  const draftRevision = useRef(0);
  const previousQuestion = useRef<typeof anchor | undefined>(undefined);
  useLayoutEffect(() => {
    if (!anchor.question || previousQuestion.current === anchor) return;
    previousQuestion.current = anchor;
    // Never send automatically or overwrite a question already being written.
    const question = anchor.question;
    if (anchor.submit) {
      // The person already pressed Enter on this question.
      setPrompt(question);
      setAsked(question);
      return;
    }
    setPrompt((draft) => (draft.trim() ? draft : question));
    draftRevision.current++;
  }, [anchor]);
  const requiresImageModel =
    screenshots.length > 0 && setup.acceptsImages === false;
  const canSend =
    !focus.warning &&
    !setup.loading &&
    !waitingToDispatch &&
    !preparingScreenshots &&
    !requiresImageModel &&
    hasDraft &&
    (!busy || (!queueFull && activeTurn?.phase !== "stopping"));
  const attachScreenshots = async (files: File[]) => {
    if (!files.length || preparing.current || connecting) return;
    const room = MAX_ASSISTANT_SCREENSHOTS - screenshots.length;
    let error =
      files.length > room ? "Attach up to three screenshots per message." : "";
    if (!room) {
      setScreenshotError(error);
      return;
    }
    preparing.current = true;
    setPreparingScreenshots(true);
    const images: AssistantScreenshot[] = [];
    try {
      for (const file of files.slice(0, room)) {
        try {
          images.push(await prepareAssistantScreenshot(file));
        } catch (failure) {
          error = (failure as Error).message;
        }
      }
      setScreenshots((previous) => [...previous, ...images]);
      setScreenshotError(error);
    } finally {
      preparing.current = false;
      setPreparingScreenshots(false);
    }
  };
  const cancelSend = () => {
    cancelledSend.current = true;
    setup.cancelStart();
    disconnect();
  };
  const send = async () => {
    if (connecting || !canSend) return;
    const text = prompt;
    const revision = draftRevision.current;
    const images = screenshots;
    cancelledSend.current = false;
    readingHold.current = false;
    followLatest.current = true;
    setAwayFromLatest(false);
    const sent = await assistant.send(
      text,
      images,
      attached,
      // Keep a short local caption even if an edit later renames the object.
      attached.slice(0, 2).map(contextName).join(" · ") +
        (attached.length > 2 ? " +" + (attached.length - 2) : ""),
      async () => {
        const ready = await setup.start();
        if (!ready && !cancelledSend.current) setSettingsOpen(true);
        return ready && !cancelledSend.current;
      },
      setup.preferences,
    );
    if (sent) {
      if (draftRevision.current === revision) focus.release();
      setPrompt((draft) => (draft === text ? "" : draft));
      setScreenshots((draft) =>
        draft.filter((image) => !images.includes(image)),
      );
      setScreenshotError("");
    }
  };
  useEffect(() => {
    if (!asked || prompt !== asked || !canSend || connecting) return;
    setAsked(undefined);
    void send();
  }, [asked, prompt, canSend, connecting]);
  const working = busy || asked ? (turns.at(-1)?.prompt ?? asked) : undefined;
  useEffect(() => {
    onWorking?.(working);
    return () => onWorking?.(undefined);
  }, [working]);
  const pendingCount = proposals.filter(
    (proposal) => proposal.status === "pending",
  ).length;
  return (
    <>
      {proposals.length > 0 &&
        reviewHost?.current &&
        createPortal(
          <CanvasAgentReview
            preview={assistant.preview}
            setPreview={setPreview}
            showDesign={showDesign}
            exploring={exploring}
            proposals={proposals}
            session={session}
            scope={scope}
            objects={focus.objects}
            busy={busy || connection !== "ready"}
            resolve={resolve}
            reveal={reveal}
          />,
          reviewHost.current,
        )}
      {minimized && (
        <button
          id="assistant-restore"
          type="button"
          className="assistant-restore"
          aria-label="Restore canvas assistant"
          onClick={() => changePresentation({ floating, minimized: false })}
        >
          <MessageSquare size={17} aria-hidden="true" /> Agent
          <span role="status">
            {busy || submitting
              ? activeTurn
                ? `${assistantLiveLabel(activeTurn.phase, activeTurn.tools)}…`
                : "Connecting…"
              : error
                ? "Needs attention"
                : pendingCount
                  ? `${pendingCount} to review`
                  : "Resume conversation"}
          </span>
        </button>
      )}
      <dialog
        open
        hidden={minimized}
        className={`canvas-assistant ${floating ? "is-floating" : "is-embedded"}${readingExpanded ? " is-reading" : ""}`}
        style={floating && !readingExpanded ? windowControls.bounds : undefined}
        aria-label="Canvas assistant Pi · experimental"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            if (picking) {
              closePicker();
              return;
            }
            if (windowControls.cancel()) return;
            if (readingExpanded) setReadingExpanded(false);
            else hideChat();
          }
        }}
      >
        <header className="assistant-header">
          <div
            className="assistant-heading"
            {...(movable && !readingExpanded ? windowControls.move : {})}
            tabIndex={movable && !readingExpanded ? 0 : undefined}
            role={movable && !readingExpanded ? "button" : undefined}
            aria-label={
              movable && !readingExpanded
                ? "Move floating assistant"
                : undefined
            }
            title={
              movable && !readingExpanded
                ? "Drag to move · Arrow keys move · Shift for larger steps"
                : undefined
            }
          >
            {movable && !readingExpanded ? (
              <Move size={16} aria-hidden="true" />
            ) : (
              <Sparkles size={16} aria-hidden="true" />
            )}
            {dockTitle ?? <h2>Agent</h2>}
            <span
              className={`assistant-connection-state is-${connection}`}
              title={connectionLabel}
              role="status"
            >
              <span className="assistant-visually-hidden">
                {connectionLabel}
              </span>
            </span>
          </div>
          <div className="assistant-inline-actions">
            <button
              type="button"
              aria-label={
                readingExpanded ? "Exit expanded chat" : "Expand chat"
              }
              aria-pressed={readingExpanded}
              title={
                readingExpanded
                  ? "Exit expanded chat"
                  : "Expand chat for reading"
              }
              onClick={() => setReadingExpanded(!readingExpanded)}
            >
              {readingExpanded ? (
                <Shrink size={16} aria-hidden="true" />
              ) : (
                <Expand size={16} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              aria-label={
                floating ? "Dock assistant panel" : "Float assistant panel"
              }
              title={
                floating ? "Dock assistant panel" : "Float assistant panel"
              }
              onClick={() =>
                changePresentation({ floating: !floating, minimized: false })
              }
            >
              {floating ? (
                <PanelRight size={16} aria-hidden="true" />
              ) : (
                <PanelsTopLeft size={16} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              aria-label="Assistant settings"
              title="Assistant settings"
              aria-expanded={settingsOpen}
              aria-controls="assistant-settings"
              onClick={() => {
                setSettingsOpen(!settingsOpen);
                if (settingsOpen) requestInput.current?.focus();
              }}
            >
              <Settings size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={hideChat}
              aria-label="Hide chat"
              title="Hide chat · Escape · keeps the session running"
            >
              <X size={17} aria-hidden="true" />
            </button>
          </div>
        </header>
        <div className="assistant-body">
          <section
            id="assistant-settings"
            hidden={!settingsOpen}
            aria-label="Assistant settings"
          >
            <AssistantConnection
              setup={setup}
              connection={connection}
              connect={connect}
              disconnect={disconnect}
              openExternalAgentSetup={openExternalAgentSetup}
              endAndClearChat={() => {
                if (
                  window.confirm(
                    "End this chat and clear its saved transcript? This stops any active request and discards drafts, queued messages, and unaccepted proposals. Applied canvas edits stay.",
                  ) &&
                  endChat()
                )
                  assistant.discardHistory();
              }}
            />
          </section>
          <div
            className="assistant-conversation-scroll"
            ref={conversation}
            tabIndex={0}
            role="region"
            aria-label="Conversation history"
            onPointerDownCapture={(event) => {
              if ((event.target as Element).closest("summary")) holdReading();
            }}
            onWheel={(event) => {
              changingPresentation.current = false;
              if (event.deltaY < 0) followLatest.current = false;
              if (event.deltaY > 0) readingHold.current = false;
            }}
            onKeyDown={(event) => {
              if (
                ["Enter", " "].includes(event.key) &&
                (event.target as Element).closest("summary")
              ) {
                holdReading();
                return;
              }
              if (["ArrowDown", "PageDown", "End"].includes(event.key))
                readingHold.current = false;
              if (
                !event.nativeEvent.isComposing &&
                ["Home", "PageUp", "ArrowUp"].includes(event.key)
              ) {
                changingPresentation.current = false;
                followLatest.current = false;
              }
            }}
            onScroll={(event) => {
              if (
                minimized ||
                changingPresentation.current ||
                !event.currentTarget.getClientRects().length
              )
                return;
              const element = event.currentTarget;
              followLatest.current =
                !readingHold.current &&
                element.scrollHeight -
                  element.clientHeight -
                  element.scrollTop <
                  48;
              setAwayFromLatest(!followLatest.current);
            }}
          >
            {!turns.length ? (
              <section
                className="assistant-welcome"
                aria-label="Get started with the assistant"
              >
                {attached.length > 1 || (readings && attached.length > 0) ? (
                  <>
                    <div className="assistant-focus-heading">
                      <Sparkles size={16} aria-hidden="true" />
                      Request focus
                    </div>
                    <h3>
                      {readings
                        ? "Current trial"
                        : attached.length + " objects"}
                    </h3>
                    <ul className="assistant-focus-summary">
                      {attached.slice(0, 5).map((id) => {
                        const item = focus.lookup(id);
                        return (
                          <li key={id}>
                            <strong>{contextName(id)}</strong>
                            <span>{item?.kind}</span>
                            {readings && anchor.focus?.includes(id) ? (
                              <small>
                                Saved {readings.saved(id).value} → Trial{" "}
                                {readings.trial(id).value}
                              </small>
                            ) : (
                              item?.detail && <small>{item.detail}</small>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    {attached.length > 5 && (
                      <p>And {attached.length - 5} more</p>
                    )}
                  </>
                ) : (
                  <>
                    <div className="assistant-focus-heading">
                      <Sparkles size={16} aria-hidden="true" />
                      {contextual ? focus.primary?.kind : "Canvas"}
                    </div>
                    <h3>
                      {contextual
                        ? focus.primary?.label
                        : blank
                          ? "What are you trying to decide?"
                          : "Work through this canvas"}
                    </h3>
                    <p>
                      {contextual
                        ? "Choose a question to edit, or write your own."
                        : blank
                          ? "Describe the situation and what you know. The agent works out an answer that you can check and change."
                          : "Ask about a calculation or check an assumption. Type @ to include specific objects."}
                    </p>
                    <div className="assistant-starters">
                      {(contextual
                        ? suggested
                        : blank
                          ? firstQuestions
                          : starters
                      ).map((starter) => (
                        <button
                          key={starter.label}
                          type="button"
                          disabled={!!prompt.trim() || submitting}
                          onClick={() => {
                            setPrompt(starter.prompt);
                            requestInput.current?.focus();
                          }}
                        >
                          {starter.label}
                          <ArrowUp size={14} aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </section>
            ) : (
              <AssistantConversation
                startExploration={canvas.startExploration}
                turns={turns}
                proposals={proposals}
                busy={busy}
                connection={connection}
                resolve={resolve}
                reveal={reveal}
                hasDraft={hasDraft}
                reuseFocus={
                  connecting
                    ? undefined
                    : (ids) => {
                        focus.pin(hasDraft ? [...attached, ...ids] : ids);
                        requestInput.current?.focus({ preventScroll: true });
                      }
                }
                editPrompt={(value, images, ids) => {
                  focus.pin(ids);
                  setPrompt(value);
                  setScreenshots(images);
                  setScreenshotError("");
                  requestInput.current?.focus({ preventScroll: true });
                }}
              />
            )}
          </div>
          {awayFromLatest && (
            <button
              type="button"
              className="assistant-jump"
              onClick={() => {
                const element = conversation.current;
                readingHold.current = false;
                followLatest.current = true;
                if (element) element.scrollTop = element.scrollHeight;
                setAwayFromLatest(false);
              }}
            >
              <ArrowDown size={14} aria-hidden="true" /> Jump to latest
            </button>
          )}
        </div>
        <footer className="assistant-footer">
          {connection === "offline" && turns.some((turn) => turn.restored) && (
            <p className="assistant-history-notice">
              Restored chat is for reference. The model will not receive these
              earlier messages.
            </p>
          )}
          {queue.messages.length > 0 && (
            <section className="assistant-queue" aria-label="Queued messages">
              <div className="assistant-queue-heading">
                <strong role="status">
                  {queue.paused
                    ? "Queue paused"
                    : `${queue.messages.length} queued`}
                  {queueFull && !queue.paused ? " · queue full" : ""}
                </strong>
                {canResumeQueue && (
                  <button type="button" onClick={resumeQueue}>
                    Resume queue
                  </button>
                )}
              </div>
              {queue.paused && <p>{queue.paused}</p>}
              <ol>
                {queue.messages.map((message, index) => (
                  <li key={message.id}>
                    <span title={message.prompt}>
                      {message.prompt}
                      {message.prompt && !!message.images.length ? " · " : ""}
                      {!!message.images.length &&
                        `${message.images.length} screenshot${message.images.length === 1 ? "" : "s"}`}
                    </span>
                    <button
                      type="button"
                      aria-label={`Edit queued message ${index + 1}`}
                      title={
                        hasDraft
                          ? "Finish the current draft first"
                          : "Move to composer"
                      }
                      disabled={hasDraft}
                      onClick={() => {
                        const queued = takeQueued(message.id);
                        if (queued) {
                          focus.pin(queued.selection);
                          setPrompt(queued.prompt);
                          setScreenshots(queued.images);
                          setScreenshotError("");
                        }
                        requestInput.current?.focus();
                      }}
                    >
                      <Pencil size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove queued message ${index + 1}`}
                      title="Remove queued message"
                      onClick={() => takeQueued(message.id)}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {error && (
            <p role="alert" className="assistant-error">
              {error}
            </p>
          )}
          <form
            className="assistant-composer-form"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <div className="assistant-composer-surface">
              <div
                className="assistant-context assistant-context-chips"
                aria-label="Canvas context"
                role="group"
              >
                <button
                  type="button"
                  className="assistant-add-focus"
                  aria-label="Add canvas context"
                  title="Add canvas context · @"
                  data-assistant-picker-trigger=""
                  aria-haspopup="listbox"
                  aria-expanded={picking}
                  disabled={connecting || attached.length >= focus.limit}
                  onClick={() => (picking ? closePicker() : setPicking(true))}
                >
                  <AtSign size={14} aria-hidden="true" />
                  {!attached.length && "Add context"}
                </button>
                {attached.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="assistant-context-chip"
                    data-missing={!focus.available(id) || undefined}
                    disabled={connecting}
                    aria-label={`Remove ${contextName(id)} from request focus`}
                    title={`Remove ${contextName(id)} from this request`}
                    onClick={() => focus.remove(id)}
                  >
                    <span>{contextName(id)}</span>
                    <X size={12} aria-hidden="true" />
                  </button>
                ))}
                {focus.different && selection.length > 0 && (
                  <button
                    type="button"
                    className="assistant-use-selection"
                    disabled={connecting}
                    title="Replace the attached objects with the current selection"
                    onClick={() => focus.pin(selection)}
                  >
                    Use selection
                  </button>
                )}
              </div>
              {focus.warning && (
                <p role="alert" className="assistant-error">
                  {focus.warning}
                </p>
              )}
              {picking && !minimized && (
                <AssistantFocusPicker
                  objects={focus.objects}
                  attached={attached}
                  add={(id) => {
                    focus.add(id);
                    closePicker();
                  }}
                  close={() => setPicking(false)}
                />
              )}
              <span
                className="assistant-visually-hidden"
                id="assistant-input-context"
              >
                {attached.length
                  ? `${attached.length} selected object(s) will be attached. `
                  : "Worksheet context. "}
                Paste a screenshot here or choose Attach screenshots. The whole
                worksheet remains inspectable. Context and attached or requested
                images go to your model. Enter to{" "}
                {busy ? "queue a follow-up" : "send"}. Shift+Enter for a new
                line.{" "}
                {readOnly
                  ? "Read-only access; editing tools are disabled."
                  : directEdits
                    ? "Supported edits are applied without approval. You can undo them."
                    : "Every edit needs your approval."}
              </span>
              <label className="assistant-composer">
                <span className="assistant-visually-hidden">
                  {readOnly
                    ? "Ask about the canvas"
                    : "Ask about or edit the canvas"}
                </span>
                <textarea
                  ref={requestInput}
                  maxLength={10000}
                  value={prompt}
                  onChange={(event) => {
                    draftRevision.current++;
                    setPrompt(event.target.value);
                  }}
                  onPaste={(event) => {
                    const images = Array.from(event.clipboardData.files).filter(
                      (file) => file.type.startsWith("image/"),
                    );
                    if (!images.length) return;
                    if (!event.clipboardData.getData("text/plain"))
                      event.preventDefault();
                    void attachScreenshots(images);
                  }}
                  aria-describedby="assistant-input-context"
                  placeholder={
                    busy
                      ? "Queue a follow-up…"
                      : readOnly
                        ? "Ask about the canvas…"
                        : "Ask a question or type @…"
                  }
                  onKeyDown={(event) => {
                    if (
                      event.key === "@" &&
                      !event.nativeEvent.isComposing &&
                      !connecting &&
                      attached.length < focus.limit
                    ) {
                      const field = event.currentTarget;
                      if (
                        field.selectionStart === field.selectionEnd &&
                        (!field.selectionStart ||
                          /\s/.test(field.value[field.selectionStart - 1]))
                      ) {
                        event.preventDefault();
                        setPicking(true);
                        return;
                      }
                    }
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      void send();
                    }
                  }}
                  rows={2}
                />
              </label>
              <AssistantScreenshots
                images={screenshots}
                locked={connecting}
                remove={(id) => {
                  setScreenshots((previous) =>
                    previous.filter((image) => image.id !== id),
                  );
                  setScreenshotError("");
                }}
              />
              {preparingScreenshots && (
                <p className="assistant-screenshot-note" role="status">
                  Preparing screenshots…
                </p>
              )}
              {screenshots.length > 0 && !preparingScreenshots && (
                <p className="assistant-screenshot-note">
                  Your model provider receives everything visible in attached
                  screenshots. Remove sensitive content before sending.
                </p>
              )}
              {(requiresImageModel || screenshotError) && (
                <p
                  role="alert"
                  className="assistant-screenshot-note assistant-screenshot-error"
                >
                  {requiresImageModel
                    ? "This model does not accept screenshots. Choose an image-capable model or remove the attachments."
                    : screenshotError}
                </p>
              )}
              <input
                ref={screenshotInput}
                type="file"
                hidden
                multiple
                accept="image/png,image/jpeg,image/webp"
                aria-label="Screenshot files"
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files ?? []);
                  event.currentTarget.value = "";
                  void attachScreenshots(files);
                }}
              />
              <div className="assistant-composer-toolbar">
                <AssistantModelPicker setup={setup} />
                <div className="assistant-composer-actions">
                  <button
                    type="button"
                    className="assistant-attach"
                    aria-label="Attach screenshots"
                    title={
                      screenshots.length >= MAX_ASSISTANT_SCREENSHOTS
                        ? "Three screenshots attached"
                        : "Attach screenshots or paste into the message"
                    }
                    disabled={
                      connecting ||
                      preparingScreenshots ||
                      screenshots.length >= MAX_ASSISTANT_SCREENSHOTS
                    }
                    onClick={() => screenshotInput.current?.click()}
                  >
                    <Paperclip size={17} aria-hidden="true" />
                  </button>
                  {busy && (
                    <button
                      type="button"
                      onClick={stop}
                      className="assistant-stop"
                      disabled={activeTurn?.phase === "stopping"}
                      aria-label="Stop request"
                      title={
                        activeTurn?.phase === "stopping"
                          ? "Waiting for Stop acknowledgement"
                          : "Stop request"
                      }
                    >
                      <Square size={13} aria-hidden="true" /> Stop
                    </button>
                  )}
                  {connecting && !busy ? (
                    <button
                      type="button"
                      className="assistant-stop"
                      onClick={cancelSend}
                      aria-label="Cancel send"
                      title="Cancel connection and keep the draft"
                    >
                      <Square size={13} aria-hidden="true" /> Cancel
                    </button>
                  ) : (
                    <button
                      type="submit"
                      aria-label={busy ? "Queue follow-up" : "Send request"}
                      title={
                        busy
                          ? "Queue after the current request · Enter"
                          : "Send · Enter. New line · Shift+Enter"
                      }
                      disabled={!canSend}
                    >
                      {busy ? (
                        <ListPlus size={18} aria-hidden="true" />
                      ) : (
                        <ArrowUp size={19} aria-hidden="true" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>
            <div className="assistant-access-bar">
              <div className="assistant-access-mode">
                <ShieldCheck size={15} aria-hidden="true" />
                <AssistantPermissions
                  setup={setup}
                  label="Assistant permissions"
                />
              </div>
              <button
                type="button"
                className="assistant-access"
                aria-label="What the assistant can access"
                aria-expanded={privacyOpen}
                aria-controls="assistant-access-details"
                onClick={() => setPrivacyOpen(!privacyOpen)}
              >
                <Info size={13} aria-hidden="true" /> Access details
              </button>
            </div>
            <p
              hidden={!privacyOpen}
              id="assistant-access-details"
              className="assistant-privacy assistant-access-note"
            >
              <strong>
                {readOnly
                  ? "Canvas edits are disabled."
                  : directEdits
                    ? "Supported edits are applied immediately. Undo reverses each batch."
                    : "Every edit requires your approval."}
              </strong>{" "}
              Selection is a focus hint, not an access restriction. The
              assistant can inspect the worksheet and request canvas images.
              Inspected content and screenshots you attach go to your model
              provider. Recent message text stays in this tab after a reload.
              Use End &amp; clear chat in Assistant settings to remove it.
              Credential controls are excluded from canvas images the assistant
              requests, but attached screenshots are not redacted. No shell
              access or automatic computation.
            </p>
          </form>
        </footer>
        {floating && !readingExpanded && (
          <button
            type="button"
            className="assistant-window-resize"
            aria-label="Resize floating assistant"
            title="Drag to resize · Arrow keys resize"
            {...windowControls.resize}
          >
            <Maximize2 size={12} aria-hidden="true" />
          </button>
        )}
      </dialog>
    </>
  );
}
