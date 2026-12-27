import { savePythonFile } from "../pythonModelRunner";
import {
  createReferenceImage,
  isSupportedReferenceImageFile,
  prepareReferenceImageFile,
} from "../referenceImages";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type HTMLAttributes,
  type RefObject,
  type SetStateAction,
} from "react";
import type { Artifact, ArtifactFocus } from "../artifacts";
import type { RegionSession, Page, Point } from "../document";
import { project } from "../document";
import type { DrawingEntry } from "../drawing";
import {
  canvasScroll as viewportScroll,
  canvasZoom,
  recenterCanvas,
} from "../interaction/canvasViewport";
import type { CommandSelection } from "../interaction/commands";
import { useFrameTask } from "../interaction/frameTask";
import type { ShortcutAction } from "../interaction/shortcutBindings";
import type { useCanvasNavigation } from "../interaction/useCanvasNavigation";
import type { useRelationshipNavigation } from "../interaction/useRelationshipNavigation";
import { connectionChoices, plotChoices } from "../linking";
import type { DataSelection } from "../renderers/DatasetViews";
import type { CanvasLink } from "../renderers/LinkedProbe";
import type { CanvasLens } from "../renderers/TacticalHud";
import {
  selectionRect,
  touches,
  type CanvasFrame,
  type CanvasRect,
} from "../selection";
import { measureCanvasObjects } from "./canvasMeasurements";
import {
  createCanvasKeyHandler,
  createCanvasPointerHandlers,
  createFileShortcutHandler,
  type InspectorTab,
  placePythonModel,
} from "./regionsActions";
import {
  computeConnectionNodes,
  computeConnectionPreview,
  computeLinkReview,
  findLinkTargetAt,
  type LinkMenuState,
  type LinkTarget,
} from "./regionsHelpers";
import {
  canvasObjectId,
  canvasSelectorFor,
  type useCanvasOverlaps,
} from "./useCanvasOverlaps";
import type { useCanvasScene } from "./useCanvasScene";
import type { useModels } from "./useModels";
import type { ShortcutPreferences } from "./useShortcutPreferences";
import type { WorkspaceFileHandle } from "./workspaceFileLink";
import type { TraceRequest } from "../worksheetTrace";

export type DataGesture = {
  pointer: number;
  dataset: string;
  columns: number[];
  start: Point;
  client: Point;
  moved: boolean;
};

export type LinkGesture = {
  pointer: number;
  source: string;
  start: Point;
  client: Point;
  moved: boolean;
};

export type MarqueeGesture = {
  start: Point;
  client: Point;
  pointerId: number;
  moved: boolean;
  previous: string[];
  additive: boolean;
  frames?: CanvasFrame[];
  areaIds?: Set<string>;
};

export type DataReviewState = {
  dataset: string;
  columns: number[];
  rows: number[];
  output?: string;
  at: Point;
  kind?: DataSelection["kind"];
};

export type CanvasDivHandlers = Pick<
  HTMLAttributes<HTMLDivElement>,
  | "onContextMenu"
  | "onScroll"
  | "onPointerMoveCapture"
  | "onPointerUpCapture"
  | "onPointerCancelCapture"
  | "onLostPointerCapture"
  | "onAuxClickCapture"
  | "onPointerDownCapture"
  | "onClickCapture"
  | "onDragOver"
  | "onDrop"
  | "onPointerDown"
  | "onPointerMove"
  | "onPointerUp"
  | "onPointerCancel"
  | "onClick"
>;

export type UseRegionsCanvasEventsOptions = {
  session: RegionSession;
  page: Page;
  accepted: ReturnType<typeof project>;
  artifacts: Artifact[];
  artifactMode: boolean;
  canvas: RefObject<HTMLDivElement | null>;
  zoom: number;
  places: Record<string, Point>;
  drawingEntries: readonly DrawingEntry[];
  activeTabId: string;
  traceAvailable: boolean;
  dashboard: string[] | undefined;
  valueTrace: unknown;
  exploration: unknown;
  investigation: unknown;
  explorer: unknown;
  shortcutPreferences: ShortcutPreferences;
  performShortcut: (action: ShortcutAction) => void;
  actionPointer: RefObject<Point | undefined>;
  lastCanvasPress: RefObject<{ id?: string; point: Point } | undefined>;
  skipBlur: RefObject<boolean>;
  revealAreaCanvas: RefObject<(() => void) | undefined>;
  dataGesture: RefObject<DataGesture | undefined>;
  linkGesture: RefObject<LinkGesture | undefined>;
  marqueeGesture: RefObject<MarqueeGesture | undefined>;
  directDrag: RefObject<number | undefined>;
  marquee: boolean;
  setMarquee: Dispatch<SetStateAction<boolean>>;
  dataSelection: DataSelection | undefined;
  setDataSelection: Dispatch<SetStateAction<DataSelection | undefined>>;
  dataRelatedIds: ReadonlySet<string>;
  dataReview: DataReviewState | undefined;
  setDataReview: Dispatch<SetStateAction<DataReviewState | undefined>>;
  linkMenu: LinkMenuState | undefined;
  setLinkMenu: Dispatch<SetStateAction<LinkMenuState | undefined>>;
  canvasSelection: string[];
  setCanvasSelection: Dispatch<SetStateAction<string[]>>;
  selected: string | undefined;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  selectedId: string | undefined;
  viewSelection: string | undefined;
  setAreaSelection: Dispatch<SetStateAction<string | undefined>>;
  setSelectionDetail: Dispatch<SetStateAction<CommandSelection | undefined>>;
  artifactFocus: ArtifactFocus | undefined;
  setArtifactFocus: Dispatch<SetStateAction<ArtifactFocus | undefined>>;
  term: string | undefined;
  setTerm: Dispatch<SetStateAction<string | undefined>>;
  overlay: "none" | "dependencies" | "requirements";
  setOverlay: Dispatch<
    SetStateAction<"none" | "dependencies" | "requirements">
  >;
  editing: string | undefined;
  commit: (continuation?: boolean) => boolean;
  fresh: (at?: Point, text?: string) => void;
  begin: (id: string, span?: { start: number; end: number }) => void;
  writingPoint: () => Point;
  palette: "slash" | "search" | undefined;
  setPalette: Dispatch<SetStateAction<"slash" | "search" | undefined>>;
  paletteOpen: (kind: "slash" | "search") => void;
  actionMenu: unknown;
  openActionMenu: (
    x: number,
    y: number,
    target?: string,
    mode?: "pie" | "context",
    held?: boolean,
  ) => void;
  fitObjectId: (element: Element) => string | undefined;
  actionTarget: (element: Element) => string | undefined;
  actionDetail: (
    element: Element,
    owner?: string,
  ) => CommandSelection | undefined;
  overlaps: ReturnType<typeof useCanvasOverlaps>;
  spatial: ReturnType<typeof useCanvasScene>;
  hierarchy: ReturnType<typeof useModels>;
  navigation: ReturnType<typeof useCanvasNavigation>;
  relationshipNav: ReturnType<typeof useRelationshipNavigation>;
  canvasPoint: (clientX: number, clientY: number) => Point;
  readCanvasFrames: (ids?: ReadonlySet<string>) => CanvasFrame[];
  revealCommandObject: (id: string) => void;
  setMessage: (text: string) => void;
  saveWorkspaceFile: () => Promise<void>;
  pickWorkspace: () => Promise<void>;
  openWorkspace: (file: File, handle?: WorkspaceFileHandle) => Promise<void>;
  importCsv: (file: File, point?: Point) => Promise<void>;
  lensId: string | undefined;
  presenting: boolean;
  setCanvasLens: Dispatch<SetStateAction<CanvasLens>>;
  setShowMinimap: Dispatch<SetStateAction<boolean>>;
  duplicateSelected: () => void;
  gestureActive: boolean;
  deleteSelected: () => void;
  nudgeSelection: (delta: Point) => void;
  concept: string | undefined;
  setConcept: Dispatch<SetStateAction<string | undefined>>;
  referenceEditor: string | undefined;
  history: boolean;
  setHistory: Dispatch<SetStateAction<boolean>>;
  systemActive: boolean;
  reviewMode: boolean;
  setReviewMode: Dispatch<SetStateAction<boolean>>;
  linked: unknown;
  setCanvasLink: Dispatch<SetStateAction<CanvasLink | undefined>>;
  liveTrial: unknown;
  setLiveTrial: Dispatch<
    SetStateAction<
      { source: string; inputs: Record<string, number> } | undefined
    >
  >;
  causalTarget: string | undefined;
  setCausalTarget: Dispatch<SetStateAction<string | undefined>>;
  jointSolverOpen: boolean;
  setJointSolverOpen: Dispatch<SetStateAction<boolean>>;
  inspectorOpen: boolean;
  setInspectorOpen: Dispatch<SetStateAction<boolean>>;
  setInspectorTab: Dispatch<SetStateAction<InspectorTab>>;
  setInspectorFocusId: Dispatch<SetStateAction<string | undefined>>;
  setTraceRequest: Dispatch<SetStateAction<TraceRequest | undefined>>;
  closeValueTrace: () => void;
  trialState: Parameters<typeof createCanvasKeyHandler>[0]["trialState"];
  setTrialDisplay: Parameters<
    typeof createCanvasKeyHandler
  >[0]["setTrialDisplay"];
  shelfBack: (() => void) | undefined;
  revertExploration: () => void;
  trialsExpand: boolean;
};

export function useRegionsCanvasEvents(o: UseRegionsCanvasEventsOptions) {
  const {
    session,
    page,
    accepted,
    artifacts,
    artifactMode,
    canvas,
    zoom,
    places,
    drawingEntries,
    activeTabId,
    traceAvailable,
    dashboard,
    valueTrace,
    exploration,
    investigation,
    explorer,
    shortcutPreferences,
    performShortcut,
    actionPointer,
    lastCanvasPress,
    skipBlur,
    revealAreaCanvas,
    dataGesture,
    linkGesture,
    marqueeGesture,
    directDrag,
    marquee,
    setMarquee,
    dataSelection,
    setDataSelection,
    dataRelatedIds,
    dataReview,
    setDataReview,
    linkMenu,
    setLinkMenu,
    canvasSelection,
    setCanvasSelection,
    selected,
    setSelected,
    selectedId,
    viewSelection,
    setAreaSelection,
    setSelectionDetail,
    artifactFocus,
    setArtifactFocus,
    term,
    setTerm,
    overlay,
    setOverlay,
    editing,
    commit,
    fresh,
    begin,
    writingPoint,
    palette,
    setPalette,
    paletteOpen,
    actionMenu,
    openActionMenu,
    fitObjectId,
    actionTarget,
    actionDetail,
    overlaps,
    spatial,
    hierarchy,
    navigation,
    relationshipNav,
    canvasPoint,
    readCanvasFrames,
    revealCommandObject,
    setMessage,
    saveWorkspaceFile,
    pickWorkspace,
    openWorkspace,
    importCsv,
    lensId,
    presenting,
    setCanvasLens,
    setShowMinimap,
    duplicateSelected,
    gestureActive,
    deleteSelected,
    nudgeSelection,
    concept,
    setConcept,
    referenceEditor,
    history,
    setHistory,
    systemActive,
    reviewMode,
    setReviewMode,
    linked,
    setCanvasLink,
    liveTrial,
    setLiveTrial,
    causalTarget,
    setCausalTarget,
    jointSolverOpen,
    setJointSolverOpen,
    inspectorOpen,
    setInspectorOpen,
    setInspectorTab,
    setInspectorFocusId,
    setTraceRequest,
    closeValueTrace,
    trialState,
    setTrialDisplay,
    shelfBack,
    revertExploration,
    trialsExpand,
  } = o;

  const [dataDrag, setDataDrag] = useState<{
    start: Point;
    end: Point;
    target?: string;
  }>();
  const [linkDrag, setLinkDrag] = useState<{
    source: string;
    start: Point;
    end: Point;
    target?: LinkTarget;
  }>();
  const marqueeRect = useRef<CanvasRect | undefined>(undefined);
  const marqueeElement = useRef<HTMLDivElement>(null);
  const suppressCanvasClick = useRef(false);
  const tracePress = useRef<Element | null>(null);

  const [altHeld, setAltHeld] = useState(false);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Alt") setAltHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Alt") setAltHeld(false);
    };
    const onBlur = () => setAltHeld(false);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const xrayAvailable =
    traceAvailable &&
    !dashboard &&
    !valueTrace &&
    !exploration &&
    !investigation &&
    !explorer;
  const [xray, setXray] = useState<{ temporary: boolean; initial?: string }>();
  useEffect(() => {
    setXray(undefined);
  }, [activeTabId]);
  const xrayKey = !Object.values(shortcutPreferences.bindings).some((keys) =>
    keys.includes("F8"),
  );
  useEffect(() => {
    if (!xrayAvailable) setXray(undefined);
  }, [xrayAvailable]);
  useEffect(() => {
    if (!xray?.temporary) return;
    const release = () => setXray(undefined);
    const up = (event: KeyboardEvent) => {
      if (event.key === "F8") release();
    };
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", release);
    };
  }, [xray?.temporary]);

  const openDataReview = (
    dataset: string,
    columns: number[],
    rows: number[],
    output?: string,
    at?: Point,
  ) => {
    // Prefer an open side of the source so the selected cell remains visible.
    const node = canvas.current,
      camera = viewportScroll(node),
      scale = canvasZoom(node, zoom),
      left = camera.x / scale + 16,
      right = (camera.x + (node?.clientWidth || 0)) / scale - 420 - 16,
      source = readCanvasFrames(new Set([dataset]))[0],
      beside =
        source &&
        [source.x + source.width + 28, source.x - 420 - 28].find(
          (x) => x >= left && x <= right,
        );
    setDataReview({
      dataset,
      columns,
      rows,
      output,
      kind: dataSelection?.kind,
      at: at || {
        x: beside ?? Math.max(left, right),
        y: camera.y / scale + 20,
      },
    });
  };

  function updateMarquee(clientX: number, clientY: number, pointerId: number) {
    const gesture = marqueeGesture.current;
    if (
      !gesture ||
      gesture.pointerId !== pointerId ||
      (!gesture.moved &&
        Math.hypot(clientX - gesture.client.x, clientY - gesture.client.y) < 5)
    )
      return;
    if (!gesture.moved) {
      // Measure once, after any writer commit has rendered, not on every move.
      gesture.frames = readCanvasFrames();
      gesture.areaIds = new Set(
        drawingEntries.filter((e) => e.mark.kind === "area").map((e) => e.id),
      );
      setMarquee(true);
      setSelected(undefined);
      setArtifactFocus(undefined);
      setTerm(undefined);
      setOverlay("none");
    }
    gesture.moved = true;
    suppressCanvasClick.current = true;
    const rect = selectionRect(gesture.start, canvasPoint(clientX, clientY));
    marqueeRect.current = rect;
    paintMarquee();
    // A marquee inside an area selects its contents, not the entire physical area.
    const areaIds = gesture.areaIds!;
    const hits = gesture
      .frames!.filter(
        (f) =>
          touches(rect, f) &&
          (!areaIds.has(f.id) ||
            (rect.x <= f.x &&
              rect.y <= f.y &&
              rect.x + rect.width >= f.x + f.width &&
              rect.y + rect.height >= f.y + f.height)),
      )
      .map((f) => f.id);
    const ids = [
      ...new Set([...(gesture.additive ? gesture.previous : []), ...hits]),
    ];
    setCanvasSelection((previous) =>
      previous.length === ids.length && previous.every((id, i) => id === ids[i])
        ? previous
        : ids,
    );
  }
  function paintMarquee() {
    const node = marqueeElement.current,
      rect = marqueeRect.current;
    if (!node || !rect) return;
    node.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
    node.style.width = `${rect.width}px`;
    node.style.height = `${rect.height}px`;
  }
  useLayoutEffect(paintMarquee, [marquee]);
  const marqueeFrame = useFrameTask(
    (event: { clientX: number; clientY: number; pointerId: number }) =>
      updateMarquee(event.clientX, event.clientY, event.pointerId),
  );

  const linkPreviewFrame = useFrameTask<
    Pick<globalThis.PointerEvent, "pointerId" | "clientX" | "clientY">
  >(({ pointerId, clientX, clientY }) => {
    const data = dataGesture.current,
      link = linkGesture.current,
      gesture = data || link;
    if (gesture?.pointer !== pointerId || !gesture.moved) return;
    const end = canvasPoint(clientX, clientY),
      target = findLinkTargetAt(clientX, clientY);
    if (data) setDataDrag({ start: data.start, end, target: target?.region });
    else if (link)
      setLinkDrag({ source: link.source, start: link.start, end, target });
  });

  const pointerHandlersRef = useRef({
    move: (_event: globalThis.PointerEvent) => {},
    up: (_event: globalThis.PointerEvent) => {},
    cancel: (_event: Event) => {},
  });
  pointerHandlersRef.current = createCanvasPointerHandlers({
    dataGesture,
    linkGesture,
    setCanvasSelection,
    setSelected,
    setTerm,
    setOverlay,
    suppressCanvasClick,
    linkPreviewFrame,
    setDataDrag,
    setLinkDrag,
    setLinkMenu,
    accepted,
    dataSelection,
    openDataReview,
    setMessage,
    canvasPoint,
  });
  useEffect(() => {
    const onMove = (event: globalThis.PointerEvent) =>
      pointerHandlersRef.current.move(event);
    const onUp = (event: globalThis.PointerEvent) =>
      pointerHandlersRef.current.up(event);
    const onCancel = (event: Event) => pointerHandlersRef.current.cancel(event);
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onCancel);
    };
  }, []);

  const fileActionRef = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    // Capture document actions before editors consume their own key events.
    const onKey = (event: KeyboardEvent) => fileActionRef.current(event);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const keyListenerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyListenerRef.current(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  fileActionRef.current = createFileShortcutHandler({
    lensId,
    presenting,
    actionMenu,
    saveWorkspaceFile,
    pickWorkspace,
  });
  keyListenerRef.current = createCanvasKeyHandler({
    actionMenu,
    xrayAvailable,
    xray,
    setXray,
    xrayKey,
    actionPointer,
    canvas,
    canvasSelection,
    setCanvasSelection,
    viewSelection,
    selected,
    setSelected,
    selectedId,
    dashboard,
    shortcutPreferences,
    performShortcut,
    fitObjectId,
    overlaps,
    actionTarget,
    actionDetail,
    setSelectionDetail,
    openActionMenu,
    paletteOpen,
    editing,
    palette,
    setPalette,
    presenting,
    setCanvasLens,
    setShowMinimap,
    navigation,
    duplicateSelected,
    gestureActive,
    marqueeGesture,
    marqueeFrame,
    setMarquee,
    spatial,
    deleteSelected,
    nudgeSelection,
    concept,
    setConcept,
    referenceEditor,
    history,
    setHistory,
    systemActive,
    exploration,
    dataReview,
    setDataReview,
    dataDrag,
    setDataDrag,
    dataSelection,
    setDataSelection,
    dataGesture,
    linkGesture,
    linkDrag,
    setLinkDrag,
    linkMenu,
    setLinkMenu,
    linkPreviewFrame,
    suppressCanvasClick,
    fresh,
    writingPoint,
    session,
    relationshipNav,
    reviewMode,
    setReviewMode,
    linked,
    setCanvasLink,
    liveTrial,
    setLiveTrial,
    causalTarget,
    setCausalTarget,
    jointSolverOpen,
    setJointSolverOpen,
    inspectorOpen,
    setInspectorOpen,
    setInspectorTab,
    setInspectorFocusId,
    term,
    setTerm,
    valueTrace,
    closeValueTrace,
    trialState,
    setTrialDisplay,
    shelfBack,
    revertExploration,
    artifactFocus,
    setArtifactFocus,
    trialsExpand,
    overlay,
    setOverlay,
    page,
    hierarchy,
    begin,
    places,
  });

  const linkingSource =
    linkDrag?.source ||
    (linkMenu?.mode !== "plot" && linkMenu?.source) ||
    undefined;
  const linkingTarget = linkDrag?.target || linkMenu?.target;
  const linkReview = useMemo(
    () =>
      computeLinkReview(
        page,
        accepted,
        artifacts,
        linkingSource,
        linkingTarget,
      ),
    [
      page,
      artifacts,
      linkingSource,
      linkingTarget?.region,
      linkingTarget?.artifact,
      linkingTarget?.symbol,
      linkingTarget?.unsupported,
      accepted,
    ],
  );
  const connectionPreview = useMemo(
    () =>
      computeConnectionPreview(page, session.document, artifacts, linkReview),
    [page, linkReview],
  );
  const acceptConnection = () => {
    if (!linkReview || linkReview.error) return;
    const nextArtifact = linkReview.artifact;
    try {
      session.atomic((staged) => {
        if (linkReview.edit) {
          const result = staged.connect(linkReview.edit);
          if (!result.ok)
            throw Error(result.error || "The connection could not be made.");
        }
        if (nextArtifact)
          staged.setArtifacts((items) =>
            items.map((a) =>
              a.id === nextArtifact.id
                ? { ...nextArtifact, receipt: undefined }
                : a,
            ),
          );
      });
    } catch (error) {
      setMessage((error as Error).message);
      return;
    }
    setLinkMenu(undefined);
    setArtifactFocus(
      nextArtifact
        ? {
            id: nextArtifact.id,
            target: nextArtifact.requirement ? "requirement" : "input",
            view: linkingTarget?.view,
          }
        : undefined,
    );
  };
  const inspectConnections = (source: string, at?: Point) => {
    setTraceRequest(undefined);
    revealAreaCanvas.current?.();
    setSelected(source);
    setTerm(undefined);
    setArtifactFocus(undefined);
    setOverlay("none");
    setLinkMenu({
      source,
      at: at || {
        x: (places[source]?.x || 110) + 140,
        y: (places[source]?.y || 110) + 80,
      },
      mode: "inspect",
    });
  };
  const navigateLink = (source: string) => {
    if (spatial.revealMember(source))
      requestAnimationFrame(() => revealCommandObject(source));
    else revealCommandObject(source);
    inspectConnections(source);
  };
  const connectionNodes = computeConnectionNodes(page, accepted, linkMenu);
  const linkFrameId = linkDrag?.target?.region || linkDrag?.target?.view;
  const linkFrame =
    linkFrameId && canvas.current
      ? measureCanvasObjects(
          canvas.current,
          zoom,
          canvas.current.querySelectorAll<HTMLElement>(
            canvasSelectorFor(linkFrameId),
          ),
        )[0]
      : undefined;
  const menuSource = linkMenu && accepted.statements.get(linkMenu.source);
  const menuChoices =
    linkMenu?.mode === "actions" || linkMenu?.mode === "plot"
      ? plotChoices(page, linkMenu.source)
      : [];
  const pickConnection = (source?: string, target?: string) => {
    const id =
      source ||
      canvasSelection.find(
        (id) =>
          accepted.statements.get(id)?.relation === "=" &&
          !accepted.errors.has(id),
      ) ||
      selectedId;
    if (!id) {
      setMessage("Select a quantity to connect.");
      return;
    }
    setPalette(undefined);
    setLinkMenu({
      source: id,
      at: {
        x: (viewportScroll(canvas.current).x + 180) / zoom,
        y: (viewportScroll(canvas.current).y + 120) / zoom,
      },
      mode: "choose",
      target: target ? { region: target } : undefined,
    });
  };
  const connectChoices =
    linkMenu?.mode === "choose"
      ? connectionChoices(page, linkMenu.source, linkMenu.target?.region)
      : [];

  const canvasHandlers: CanvasDivHandlers = {
    onContextMenu(e) {
      if (
        !(e.target as Element).closest(
          "input,textarea,select,[contenteditable=true]",
        )
      )
        e.preventDefault();
    },
    onScroll(e) {
      recenterCanvas(e.currentTarget);
    },
    onPointerMoveCapture(e) {
      actionPointer.current = { x: e.clientX, y: e.clientY };
      if (navigation.move(e)) return;
      spatial.move(e);
      if (
        spatial.moving() &&
        directDrag.current === e.pointerId &&
        !e.currentTarget.hasPointerCapture(e.pointerId)
      )
        e.currentTarget.setPointerCapture(e.pointerId);
      if (spatial.moving()) suppressCanvasClick.current = true;
      if (spatial.movingSelection()) e.stopPropagation();
    },
    onPointerUpCapture(e) {
      if (directDrag.current === e.pointerId) directDrag.current = undefined;
      if (!navigation.up(e)) spatial.finishPointer(e);
    },
    onPointerCancelCapture(e) {
      if (directDrag.current === e.pointerId) directDrag.current = undefined;
      if (!navigation.up(e)) spatial.cancel(e);
    },
    onLostPointerCapture(e) {
      const gesture = marqueeGesture.current;
      if (gesture?.pointerId === e.pointerId) {
        marqueeFrame.cancel();
        marqueeGesture.current = undefined;
        setCanvasSelection(gesture.previous);
        setMarquee(false);
        suppressCanvasClick.current = true;
      }
      navigation.end();
      spatial.lostCapture(e);
    },
    onAuxClickCapture: navigation.click,
    onPointerDownCapture(e) {
      // Cancelling a scrub releases capture. A later pointer-up on the
      // paper can retarget its click to the canvas, not to the control.
      tracePress.current = (e.target as Element).closest(
        ".er-trace-tray, [data-trace-row] math",
      );
      // Portalled toolbars are React descendants, not canvas gestures.
      if (
        !e.currentTarget.contains(e.target as Node) ||
        (e.target as Element).closest(".er-trace-tray, .xr-card")
      )
        return;
      // Connection input is idle or owned by exactly one pointer, across both kinds.
      if (dataGesture.current || linkGesture.current) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      actionPointer.current = { x: e.clientX, y: e.clientY };
      const object = canvasObjectId(e.target as Element);
      const press = {
        id: object,
        point: { x: e.clientX, y: e.clientY },
      };
      if (
        (e.button === 2 || (e.button === 0 && e.ctrlKey)) &&
        !(e.target as Element).closest(
          "input,textarea,select,[contenteditable=true],.cs-search",
        )
      ) {
        e.preventDefault();
        e.stopPropagation();
        lastCanvasPress.current = press;
        if (overlaps.picked && object !== overlaps.picked) overlaps.clear();
        setSelectionDetail(
          actionDetail(e.target as Element, actionTarget(e.target as Element)),
        );
        openActionMenu(
          e.clientX,
          e.clientY,
          actionTarget(e.target as Element),
          "context",
        );
        return;
      }
      if (
        e.pointerType === "touch" &&
        e.currentTarget.querySelector("[data-drawing-active]")
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (
        !(
          e.pointerType === "touch" &&
          (e.target as Element).closest("[data-trace-use],[data-trace-origin]")
        ) &&
        navigation.down(e)
      )
        return;
      lastCanvasPress.current = press;
      if (overlaps.picked && object !== overlaps.picked) overlaps.clear();
      if (
        (e.target as Element).closest(
          "[data-drawing-surface],[data-drawing-editor],.er-equation-resize,.er-equation-display",
        )
      )
        return;
      if (
        relationshipNav.focus?.mode === "arrange" &&
        (e.target as Element).closest('button[aria-label^="Move "]')
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const dataHandle = (e.target as Element).closest<HTMLElement>(
        "[data-dataset-link]",
      );
      if (dataHandle && e.button === 0) {
        e.preventDefault();
        if (editing) {
          skipBlur.current = true;
          if (!commit()) return;
        }
        dataGesture.current = {
          pointer: e.pointerId,
          dataset: dataHandle.dataset.datasetLink!,
          columns: dataHandle.dataset.columns!.split(",").map(Number),
          start: canvasPoint(e.clientX, e.clientY),
          client: { x: e.clientX, y: e.clientY },
          moved: false,
        };
        return;
      }
      const hitRegion = (e.target as Element).closest<HTMLElement>(
        "[data-region-id]",
      )?.dataset.regionId;
      if (dataSelection && hitRegion && !dataRelatedIds.has(hitRegion))
        setDataSelection(undefined);
      if (spatial.captureStart(e, canvasSelection)) return;
      const directObject = canvasObjectId(e.target as Element);
      if (
        e.button === 0 &&
        !e.shiftKey &&
        directObject &&
        canvasSelection.includes(directObject) &&
        !(e.target as Element).closest(
          "button,a,summary,input,textarea,select,[role=button]:not(.er-note),[role=slider],[contenteditable],[data-link-source],[data-canvas-controls],.er-actions,.er-editable-math,.er-term,.er-note-reference,.er-result,.er-plot > svg,[data-plot-detail]",
        )
      ) {
        e.preventDefault();
        e.stopPropagation();
        directDrag.current = e.pointerId;
        spatial.start(directObject, e, false, canvasSelection, true);
        return;
      }
      if ((e.target as Element).closest('button[aria-label^="Move "]')) {
        setSelected(undefined);
        setTerm(undefined);
        setLinkMenu(undefined);
      }
      if (e.button !== 0) return;
      if (!marqueeGesture.current) suppressCanvasClick.current = false;
      const target = e.target as Element;
      const source = target
        .closest("[data-link-source]")
        ?.getAttribute("data-link-source");
      if (source && !e.shiftKey && !target.closest(".er-editable-math")) {
        e.preventDefault();
        if (editing) {
          skipBlur.current = true;
          if (!commit()) return;
        }
        linkGesture.current = {
          pointer: e.pointerId,
          source,
          start: canvasPoint(e.clientX, e.clientY),
          client: { x: e.clientX, y: e.clientY },
          moved: false,
        };
        return;
      }
      if (
        target.closest(
          "[data-source-row],[data-measurement-row],[data-calculated-row]",
        )
      )
        return;
      if (!target.closest(".er-link-popover")) setLinkMenu(undefined);
      if (target.closest("input,textarea,[contenteditable],.er-actions"))
        return;
      if (
        target.closest(
          "[data-region-id],[data-plot-id],[data-view-id],[data-tool-id],[data-data-relation-id],[data-model-id]",
        )
      ) {
        if (
          e.shiftKey &&
          !target.closest("[data-trace-use],[data-trace-origin]")
        ) {
          e.preventDefault();
          if (editing) {
            skipBlur.current = true;
            commit();
          }
        } else setCanvasSelection([]);
      }
    },
    onClickCapture(e) {
      const traceStart = tracePress.current;
      tracePress.current = null;
      if (e.detail && traceStart && !traceStart.contains(e.target as Node)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (navigation.click(e)) return;
      if (suppressCanvasClick.current) {
        suppressCanvasClick.current = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (
        !e.shiftKey ||
        (e.target as Element).closest(
          "input,textarea,[contenteditable],[data-source-row],[data-measurement-row],[data-calculated-row],[data-trace-use],[data-trace-origin]",
        )
      )
        return;
      const object = (e.target as Element).closest<HTMLElement>(
        "[data-region-id],[data-plot-id],[data-view-id],[data-tool-id],[data-data-relation-id],[data-model-id]",
      );
      if (!object) return;
      e.preventDefault();
      e.stopPropagation();
      const id =
        object.dataset.regionId ||
        object.dataset.viewId ||
        object.dataset.toolId ||
        object.dataset.modelId ||
        object.dataset.dataRelationId ||
        object.dataset.plotId!;
      setCanvasSelection((current) =>
        current.includes(id)
          ? current.filter((item) => item !== id)
          : [...current, id],
      );
      setSelected(undefined);
      setArtifactFocus(undefined);
      setTerm(undefined);
    },
    onDragOver(e) {
      if (e.dataTransfer.types.includes("Files")) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }
    },
    onDrop(e) {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      if (e.dataTransfer.files.length !== 1) {
        setMessage("Drop one workspace, CSV, image or Python file at a time.");
        return;
      }
      const file = e.dataTransfer.files[0];
      if (/\.(manifold|json)$/i.test(file.name)) {
        const item = e.dataTransfer.items[0] as
          | (DataTransferItem & {
              getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
            })
          | undefined;
        if (
          artifactMode &&
          /\.manifold$/i.test(file.name) &&
          item?.getAsFileSystemHandle
        ) {
          void item
            .getAsFileSystemHandle()
            .catch(() => null)
            .then((handle) =>
              openWorkspace(
                file,
                handle?.kind === "file"
                  ? (handle as WorkspaceFileHandle)
                  : undefined,
              ),
            );
        } else void openWorkspace(file);
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const at = {
        x: (e.clientX - rect.left + viewportScroll(e.currentTarget).x) / zoom,
        y: (e.clientY - rect.top + viewportScroll(e.currentTarget).y) / zoom,
      };
      if (/\.py$/i.test(file.name)) {
        void file
          .text()
          .then((text) => savePythonFile(file.name, text))
          .then(([entry]) => {
            if (!entry)
              throw Error(
                `${file.name} has no function whose inputs all have number defaults.`,
              );
            const placed = placePythonModel(
              session,
              entry,
              at,
              hierarchy.scope,
            );
            if (placed.id) setSelected(placed.id);
            setMessage(placed.message);
          })
          .catch((error) => setMessage((error as Error).message));
        return;
      }
      if (isSupportedReferenceImageFile(file)) {
        void prepareReferenceImageFile(file)
          .then((image) => {
            const id = createReferenceImage(session, image, at);
            setSelected(id);
            setMessage(
              `Placed reference image "${image.name}" — click Mark up to sketch over it or Translate to turn it into a live model.`,
            );
          })
          .catch((error) => setMessage((error as Error).message));
        return;
      }
      void importCsv(file, at);
    },
    onPointerDown(e) {
      if (
        e.button !== 0 ||
        (e.target as Element).closest(
          "button,input,textarea,.er-region,.er-plot,.er-popover,.er-investigation,.er-expansion-position,.er-spatial-compare,.er-selection-tools,.er-link-popover,.cs-tool,.cs-group,.cs-viewpoints,.er-data-result,.ref-img-card,.sb-block,.sb-matrix-card,.sb-wire-pill",
        )
      )
        return;
      if (marqueeGesture.current) return;
      const committedEditing = !!editing;
      if (editing) {
        skipBlur.current = true;
        if (!commit()) {
          skipBlur.current = false;
          return;
        }
        setSelected(undefined);
        setAreaSelection(undefined);
      }
      e.preventDefault();
      e.currentTarget.focus({ preventScroll: true });
      suppressCanvasClick.current = committedEditing;
      marqueeGesture.current = {
        start: canvasPoint(e.clientX, e.clientY),
        client: { x: e.clientX, y: e.clientY },
        pointerId: e.pointerId,
        moved: false,
        previous: canvasSelection,
        additive: e.shiftKey,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove(e) {
      if (marqueeGesture.current?.pointerId !== e.pointerId) return;
      e.preventDefault();
      marqueeFrame.schedule({
        clientX: e.clientX,
        clientY: e.clientY,
        pointerId: e.pointerId,
      });
    },
    onPointerUp(e) {
      if (marqueeGesture.current?.pointerId !== e.pointerId) return;
      marqueeFrame.cancel();
      updateMarquee(e.clientX, e.clientY, e.pointerId);
      marqueeGesture.current = undefined;
      setMarquee(false);
      if (e.currentTarget.hasPointerCapture(e.pointerId))
        e.currentTarget.releasePointerCapture(e.pointerId);
    },
    onPointerCancel(e) {
      const gesture = marqueeGesture.current;
      if (gesture?.pointerId !== e.pointerId) return;
      marqueeFrame.cancel();
      setCanvasSelection(gesture.previous);
      marqueeGesture.current = undefined;
      suppressCanvasClick.current = true;
      setMarquee(false);
    },
    onClick(e) {
      if (suppressCanvasClick.current) {
        suppressCanvasClick.current = false;
        return;
      }
      if (
        (e.target as Element).closest(
          "button,input,textarea,.er-region,.er-plot,.er-popover,.er-investigation,.er-expansion-position,.er-spatial-compare,.er-selection-tools,.er-link-popover,.cs-tool,.cs-group,.cs-viewpoints,.er-data-result,.ref-img-card,.sb-block,.sb-matrix-card,.sb-wire-pill",
        )
      )
        return;
      if (relationshipNav.focus?.mode === "arrange") {
        relationshipNav.restore();
        return;
      }
      if (systemActive) return;
      const rect = e.currentTarget.getBoundingClientRect();
      fresh({
        x: (e.clientX - rect.left + viewportScroll(e.currentTarget).x) / zoom,
        y: (e.clientY - rect.top + viewportScroll(e.currentTarget).y) / zoom,
      });
    },
  };

  return {
    altHeld,
    setAltHeld,
    xrayAvailable,
    xray,
    setXray,
    xrayKey,
    dataDrag,
    linkDrag,
    marqueeElement,
    openDataReview,
    linkReview,
    connectionPreview,
    acceptConnection,
    inspectConnections,
    navigateLink,
    connectionNodes,
    linkFrame,
    menuSource,
    menuChoices,
    pickConnection,
    connectChoices,
    canvasHandlers,
  };
}
