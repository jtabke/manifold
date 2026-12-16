import { isDialogEvent } from "../interaction/modalInput";
import {
  canvasScroll,
  canvasZoom,
  scrollCanvasTo,
} from "../interaction/canvasViewport";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
  type PointerEvent,
} from "react";
import type { Artifact } from "../artifacts";
import { drawingGeometry, placeDrawings } from "../drawingGeometry";
import {
  measureCanvasObjects,
  observeCanvasObjects,
} from "./canvasMeasurements";
import { type Page, type Point, type RegionSession } from "../document";
import { alignSelection } from "../alignment";
import { createScenePreview } from "../interaction/scenePreview";
import { frameBounds, type CanvasFrame } from "../selection";
import {
  groupMembers,
  detachMember,
  dockObjects,
  planDock,
  planDetach,
  type GroupLayoutPlan,
  groupPlacements,
  calculationLayout,
  dockTarget,
  type CanvasScene,
  type CanvasGroup,
  type CanvasTool,
  type Camera,
  type Viewpoint,
} from "../canvasScene";
import type { SpatialDrag } from "../renderers/CanvasObjects";
import {
  withCalculationRow,
  type CalculationCursor,
} from "../calculationEntry";
import { sameJson } from "../immutableJson.ts";
import { positionDrawings } from "../selectionOperations.ts";
import { useFrameTask } from "../interaction/frameTask";
const STALE_GESTURE =
  "This workspace changed during the gesture. Try the move again.";
type Options = {
  page: Page;
  session: RegionSession;
  artifacts: Artifact[];
  canvas: RefObject<HTMLDivElement | null>;
  zoom: number;
  setZoom: Dispatch<SetStateAction<number>>;
  places: Record<string, Point>;
  readFrames: (ids?: ReadonlySet<string>) => CanvasFrame[];
  extraFrames: CanvasFrame[];
  drawing: ReturnType<typeof drawingGeometry>;
  setRegionHeights: Dispatch<SetStateAction<Record<string, number>>>;
  sceneError?: string;
  calculationCursor?: CalculationCursor;
};
type SceneGesture = SpatialDrag & {
  document: RegionSession["document"];
  pointer: number;
  last?: { clientX: number; clientY: number };
  released?: boolean;
  frames: CanvasFrame[];
  visibleIds: Set<string>;
  departure: ReturnType<typeof planDetach>;
  bounds: ReturnType<typeof frameBounds>;
  automatic: {
    positions: Record<string, Point>;
    stacks: Map<string, NonNullable<ReturnType<typeof calculationLayout>>>;
  };
  ownsPositions: boolean;
  presentation: ReturnType<typeof createScenePreview>;
};
type DockTarget = NonNullable<ReturnType<typeof dockTarget>>;
type PendingDock = {
  gesture: SceneGesture;
  target: DockTarget;
  at: { x: number; y: number };
  timer?: number;
  plan?: GroupLayoutPlan;
  displayed?: boolean;
};
export function useCanvasScene(o: Options) {
  const scene = o.session.scene;
  const setScene = (
    update: CanvasScene | ((scene: CanvasScene) => CanvasScene),
  ) => {
    try {
      o.session.setScene(update);
      setError("");
    } catch (failure) {
      setError((failure as Error).message);
    }
  };
  const [error, setError] = useState(o.sceneError || ""),
    [moving, setMoving] = useState(false),
    [dock, setDock] = useState<
      (DockTarget & { plan?: GroupLayoutPlan }) | undefined
    >(),
    [focus, setFocus] = useState<
      { id: string; camera: Camera; section?: string } | undefined
    >(),
    [viewMenu, setViewMenu] = useState(false),
    [cancelVersion, setCancelVersion] = useState(0);
  const previewValue = useRef<Record<string, Point>>({});
  const guideLayer = useRef<HTMLDivElement>(null);
  const gesture = useRef<SceneGesture | undefined>(undefined),
    pendingDock = useRef<PendingDock | undefined>(undefined),
    sizes = useRef(new Map<string, Pick<CanvasFrame, "width" | "height">>());
  const latest = useRef(o);
  latest.current = o;
  const [measureVersion, measured] = useState(0);
  const clearDock = (render = true) => {
    if (pendingDock.current?.timer !== undefined)
      window.clearTimeout(pendingDock.current.timer);
    pendingDock.current = undefined;
    if (render) setDock(undefined);
  };
  useEffect(
    () => () => {
      clearDock(false);
      gesture.current?.presentation.clear();
    },
    [],
  );
  useLayoutEffect(() => gesture.current?.presentation.refresh());
  useLayoutEffect(() => {
    const pending = pendingDock.current;
    if (dock?.plan && pending?.plan === dock.plan && !pending.gesture.released)
      pending.displayed = true;
  }, [dock]);
  const observed = useRef<
    | { canvas: HTMLElement; objects: ReturnType<typeof observeCanvasObjects> }
    | undefined
  >(undefined);
  useLayoutEffect(() => {
    const canvas = o.canvas.current;
    if (observed.current?.canvas === canvas) return;
    observed.current?.objects.disconnect();
    observed.current = undefined;
    if (!canvas) return;
    const objects = observeCanvasObjects(
      canvas,
      (targets) => {
        const heights = new Map<string, number>();
        const frames = measureCanvasObjects(
          canvas,
          latest.current.zoom,
          targets,
          (id, h) => heights.set(id, h),
        );
        let changed = false;
        for (const { id, width, height } of frames) {
          const before = sizes.current.get(id);
          if (
            !before ||
            Math.abs(before.width - width) > 0.5 ||
            Math.abs(before.height - height) > 0.5
          ) {
            sizes.current.set(id, { width, height });
            changed = true;
          }
        }
        if (changed) measured((v) => v + 1);
        if (heights.size)
          latest.current.setRegionHeights((previous) => {
            let next = previous;
            for (const [id, h] of heights)
              if (Math.abs((previous[id] ?? 0) - h) > 0.5) {
                if (next === previous)
                  next = Object.assign(Object.create(null), previous);
                next[id] = h;
              }
            return next;
          });
      },
      () => !!gesture.current?.moved,
    );
    observed.current = { canvas, objects };
    objects.flush();
  });
  useLayoutEffect(
    () => () => {
      observed.current?.objects.disconnect();
      observed.current = undefined;
    },
    [],
  );
  useLayoutEffect(() => {
    // Reconcile only work deferred during the preview, after the DOM has settled.
    if (!moving) observed.current?.objects.flush();
  }, [cancelVersion, moving]);
  const raw = useMemo<CanvasFrame[]>(
    () => [
      ...o.extraFrames.map((f) => ({
        ...f,
        height: sizes.current.get(f.id)?.height || f.height,
      })),
      ...(o.page.models || []).map((m) => ({
        id: m.id,
        kind: "plot" as const,
        ...(o.places[m.id] || o.page.layout[m.id] || { x: 120, y: 140 }),
        width: sizes.current.get(m.id)?.width || 370,
        height: sizes.current.get(m.id)?.height || 260,
      })),
      ...o.page.regions.map((r) => ({
        id: r.id,
        kind: "region" as const,
        ...o.places[r.id],
        width: sizes.current.get(r.id)?.width || 500,
        height: sizes.current.get(r.id)?.height || 70,
      })),
      ...(o.page.dataRelations || []).map((r) => ({
        id: r.id,
        kind: "plot" as const,
        ...o.places[r.id],
        width: 550,
        height: sizes.current.get(r.id)?.height || 470,
      })),
      ...o.page.plots.map((p) => ({
        id: p.id,
        kind: "plot" as const,
        ...(p.at || o.places[p.id]),
        width: p.width,
        height: p.height,
      })),
      ...o.artifacts
        .flatMap((a) => [a, ...(a.views || [])])
        .map((a) => ({
          id: a.id,
          kind: "plot" as const,
          ...a.at,
          width: a.width,
          height: sizes.current.get(a.id)?.height || a.height,
        })),
      ...scene.tools.map((t) => {
        return {
          id: t.id,
          kind: "plot" as const,
          ...t.at,
          width: t.width,
          height:
            t.editor === "python" && t.collapsed !== false ? 40 : t.height,
        };
      }),
    ],
    [o.extraFrames, o.page, o.places, o.artifacts, scene.tools, measureVersion],
  );
  const objectIndex = useMemo(() => new Map(raw.map((f) => [f.id, f])), [raw]);
  const drawingFrame = (scene: typeof o.drawing, id: string) => {
    const entry = scene.byId.get(id);
    return entry && scene.frame(entry);
  };
  useLayoutEffect(() => {
    for (const id of sizes.current.keys())
      if (!objectIndex.has(id)) sizes.current.delete(id);
  }, [objectIndex]);
  const baseFrame = (id: string) =>
    objectIndex.get(id) ?? drawingFrame(o.drawing, id);
  // Following a link is navigation, not permission to change saved folds.
  // Project a single revealed section until the user leaves group focus.
  const presentedGroups = useMemo(
    () =>
      !focus?.section
        ? scene.groups
        : scene.groups.map((g) => {
            if (g.id !== focus.id || !g.calculation) return g;
            return {
              ...g,
              calculation: {
                ...g.calculation,
                sections: g.calculation.sections.map((section) =>
                  section.id === focus.section
                    ? { ...section, collapsed: false }
                    : section,
                ),
              },
            };
          }),
    [scene.groups, focus?.id, focus?.section],
  );
  const automatic = useMemo(() => {
    if (gesture.current) return gesture.current.automatic;
    const positions: Record<string, Point> = Object.create(null);
    const stacks: SceneGesture["automatic"]["stacks"] = new Map();
    for (const group of presentedGroups) {
      if (!group.auto) continue;
      const g = o.calculationCursor
        ? withCalculationRow(group, o.calculationCursor)
        : group;
      const frames = g.members.flatMap((id) => baseFrame(id) ?? []);
      const stack = calculationLayout(g, frames);
      if (stack) stacks.set(g.id, stack);
      Object.assign(positions, stack?.placements ?? groupPlacements(g, frames));
    }
    return { positions, stacks };
  }, [
    presentedGroups,
    o.calculationCursor,
    objectIndex,
    o.drawing,
    gesture.current?.id,
  ]);
  const displayed = automatic.positions;
  const lastPlacements = useRef<Record<string, Point>>({});
  const drawingPlacements = useMemo(() => {
    const next = Object.fromEntries(
      Object.entries(displayed).filter(([id]) => o.drawing.byId.has(id)),
    );
    if (!sameJson(lastPlacements.current, next)) lastPlacements.current = next;
    return lastPlacements.current;
  }, [o.drawing, displayed]);
  const drawing = useMemo(
    () => placeDrawings(o.drawing, drawingPlacements),
    [o.drawing, drawingPlacements],
  );
  const frame = (id: string) => {
    const f = objectIndex.get(id);
    return f
      ? displayed[id]
        ? { ...f, ...displayed[id] }
        : f
      : drawingFrame(drawing, id);
  };
  // Materialize a mixed scene only for an interaction that asks for one.
  // Worksheet layout/measurements must not walk or re-create every drawing.
  const allFrames = () => [
    ...drawing.frames,
    ...raw.map((f) => (displayed[f.id] ? { ...f, ...displayed[f.id] } : f)),
  ];
  const compact = (g: CanvasGroup) =>
    (!!g.collapsed || o.zoom < 0.65) && focus?.id !== g.id;
  const sectionHeaders = (g: CanvasGroup) =>
    compact(g) ? [] : (automatic.stacks.get(g.id)?.headers ?? []);
  const groupBounds = (g: CanvasGroup) =>
    automatic.stacks.get(g.id)?.bounds ??
    frameBounds(g.members.flatMap((id) => frame(id) ?? []));
  // Reflow rebuilds the calculation stacks on every worksheet edit. Keep
  // visibility stable for the drawing layer until membership changes.
  const lastHidden = useRef(new Set<string>());
  const hidden = useMemo(() => {
    const ids = new Set(scene.groups.filter(compact).flatMap((g) => g.members));
    for (const stack of automatic.stacks.values())
      for (const id of stack.hidden) ids.add(id);
    const previous = lastHidden.current;
    if (previous.size === ids.size && [...ids].every((id) => previous.has(id)))
      return previous;
    lastHidden.current = ids;
    return ids;
  }, [scene.groups, automatic.stacks, o.zoom < 0.65, focus?.id]);
  const closed = useMemo(() => new Set(scene.closed || []), [scene.closed]);
  const groupedViews = useMemo(
    () => new Set(scene.groups.flatMap((g) => g.members)),
    [scene.groups],
  );
  const camera = (): Camera => ({
    x: canvasScroll(o.canvas.current).x,
    y: canvasScroll(o.canvas.current).y,
    zoom: o.zoom,
  });
  const setCamera = (c: Camera) => {
    o.setZoom(c.zoom);
    requestAnimationFrame(() =>
      scrollCanvasTo(o.canvas.current, { left: c.x, top: c.y }),
    );
  };
  const patchPositions = (
    placements: Record<string, Point>,
    checkpoint = true,
    groups?: readonly CanvasGroup[],
    update?: (scene: CanvasScene) => CanvasScene,
    edit?: (staged: RegionSession) => void,
  ) => {
    const place = <T extends { id: string; at: Point }>(a: T): T =>
      placements[a.id] ? { ...a, at: placements[a.id] } : a;
    try {
      o.session.atomic((staged) => {
        const value: unknown = edit?.(staged);
        if (value && typeof (value as { then?: unknown }).then === "function") {
          void Promise.resolve(value).catch(() => undefined);
          throw Error("Layout edits must be synchronous.");
        }
        positionDrawings(staged, placements);
        staged.arrange(placements, checkpoint);
        staged.setArtifacts((items) =>
          items.map((a) => ({
            ...place(a),
            ...(a.views ? { views: a.views.map(place) } : {}),
          })),
        );
        staged.setScene((s) => {
          const next = {
            ...s,
            ...(groups ? { groups } : {}),
            tools: s.tools.map(place),
          };
          return update ? update(next) : next;
        });
      });
      setError("");
      return true;
    } catch (failure) {
      setError((failure as Error).message);
      return false;
    }
  };

  const arrangeGroup = (id: string, layout: CanvasGroup["layout"]) => {
    const group = scene.groups.find((g) => g.id === id);
    if (!group) return;
    const next = { ...group, layout, auto: true };
    patchPositions(
      groupPlacements(next, allFrames()),
      true,
      scene.groups.map((g) => (g.id === id ? next : g)),
    );
  };
  const dockTogether = (
    source: string,
    target: string,
    layout: CanvasGroup["layout"],
  ) => {
    const groups = dockObjects(scene.groups, source, target, layout),
      group = groups.find((g) =>
        g.members.includes(groupMembers(scene.groups, source)[0]),
      );
    if (group)
      patchPositions(groupPlacements(group, allFrames()), true, groups);
  };
  const restoreFocus = () => {
    if (focus) setCamera(focus.camera);
    setFocus(undefined);
  };
  const focusObject = (id: string, section?: string) => {
    const group = scene.groups.find(
      (g) => g.id === id || g.members.includes(id),
    );
    const bounds = group ? groupBounds(group) : frame(id);
    if (!bounds || !o.canvas.current) return;
    setFocus({ id, section, camera: focus?.camera || camera() });
    const viewport = o.canvas.current,
      z = Math.max(
        0.35,
        Math.min(
          1.5,
          (viewport.clientWidth - 120) / bounds.width,
          (viewport.clientHeight - 140) / bounds.height,
        ),
      );
    setCamera({
      zoom: z,
      x: bounds.x * z - (viewport.clientWidth - bounds.width * z) / 2,
      y: bounds.y * z - 95,
    });
  };
  const revealMember = (id: string) => {
    if (!hidden.has(id)) return false;
    const group = o.session.scene.groups.find((g) => g.members.includes(id));
    if (!group) return false;
    const section = group.calculation?.sections.find(
      (s) => s.collapsed && s.members.includes(id),
    );
    focusObject(group.id, section?.id);
    return true;
  };
  const detach = (id: string) =>
    setScene((s) => ({ ...s, groups: detachMember(s.groups, id) }));
  const closeTool = (id: string) =>
    setScene((s) => ({
      ...s,
      tools: s.tools.filter((t) => t.id !== id),
      groups: detachMember(s.groups, id),
    }));
  const closeView = (id: string) =>
    setScene((s) => ({
      ...s,
      closed: [...new Set([...(s.closed || []), id])],
      groups: detachMember(s.groups, id),
    }));
  const openTool = (
    editor: CanvasTool["editor"],
    object: string,
    artifact?: string,
    context?: string,
    at?: Point,
  ) => {
    const same = scene.tools.find(
      (t) =>
        t.editor === editor &&
        t.object === object &&
        t.artifact === artifact &&
        t.context === context,
    );
    if (same) {
      if (editor === "python")
        setScene((s) => ({
          ...s,
          tools: s.tools.map((t) =>
            t.id === same.id ? { ...t, collapsed: false } : t,
          ),
        }));
      o.canvas.current
        ?.querySelector(`[data-tool-id="${same.id}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
    if (scene.tools.length >= 24) {
      setError("This prototype supports up to 24 canvas tool views.");
      return;
    }
    const source = frame(artifact || object),
      position = at || {
        x: source?.x || 120,
        y: (source?.y || 100) + (source?.height || 70) + 36,
      };
    const tool: CanvasTool = {
      id: `tool-${crypto.randomUUID()}`,
      editor,
      collapsed: false,
      object,
      ...(artifact === undefined ? {} : { artifact }),
      ...(context === undefined ? {} : { context }),
      at: position,
      width: editor === "dependencies" ? 450 : 520,
      height: editor === "dependencies" ? 270 : editor === "python" ? 300 : 410,
    };
    setScene((s) => ({ ...s, tools: [...s.tools, tool] }));
  };
  const point = (e: { clientX: number; clientY: number }): Point => {
    const node = o.canvas.current!,
      rect = node.getBoundingClientRect(),
      scale = canvasZoom(node, o.zoom);
    return {
      x: (e.clientX - rect.left + canvasScroll(node).x) / scale,
      y: (e.clientY - rect.top + canvasScroll(node).y) / scale,
    };
  };
  const start = (
    id: string,
    e: PointerEvent,
    group = false,
    selection: string[] = [],
    direct = false,
  ) => {
    if (
      e.button !== 0 ||
      (gesture.current && gesture.current.pointer !== e.pointerId)
    )
      return;
    clearDock();
    moveFrame.cancel();
    gesture.current?.presentation.clear();
    previewValue.current = {};
    setMoving(false);
    const measured = o.readFrames(),
      allFrames = measuredFrames(measured);
    const multiple = !group && selection.includes(id) && selection.length > 1;
    const members = multiple
        ? selection
        : group
          ? groupMembers(scene.groups, id)
          : [id],
      origins = Object.fromEntries(
        allFrames
          .filter((f) => members.includes(f.id))
          .map((f) => [f.id, { x: f.x, y: f.y }]),
      );
    gesture.current = {
      document: o.session.document,
      pointer: e.pointerId,
      id,
      start: point(e),
      client: { x: e.clientX, y: e.clientY },
      members: origins,
      moved: false,
      group: group || multiple || direct,
      ownsPositions: group || multiple || direct,
      multiple,
      frames: allFrames,
      visibleIds: new Set(measured.map((f) => f.id)),
      departure: planDetach(scene.groups, members, allFrames),
      bounds:
        (group && automatic.stacks.get(id)?.bounds) ||
        frameBounds(allFrames.filter((f) => members.includes(f.id))),
      automatic,
      presentation: createScenePreview(
        o.canvas.current!,
        allFrames,
        scene.groups,
        compact,
        guideLayer,
        o.zoom,
      ),
    };
  };
  const captureStart = (e: PointerEvent, selection: string[] = []) => {
    if (e.button !== 0) return;
    const el = e.target as Element,
      handle = el.closest('button[aria-label^="Move "]');
    if (!handle) return;
    const obj = handle.closest<HTMLElement>(
      "[data-region-id],[data-plot-id],[data-view-id],[data-tool-id],[data-data-relation-id],[data-model-id]",
    );
    const id =
      obj?.dataset.regionId ||
      obj?.dataset.plotId ||
      obj?.dataset.modelId ||
      obj?.dataset.viewId ||
      obj?.dataset.toolId ||
      obj?.dataset.dataRelationId;
    if (id) {
      start(id, e, false, selection);
      if (
        gesture.current &&
        (obj?.dataset.regionId || obj?.dataset.dataRelationId)
      )
        gesture.current.ownsPositions = true;
      if (
        gesture.current?.multiple &&
        gesture.current.pointer === e.pointerId
      ) {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        return true;
      }
    }
    return false;
  };
  const measuredFrames = (measured = o.readFrames()) => {
    const byId = new Map(measured.map((f) => [f.id, f]));
    return allFrames().map((f) => byId.get(f.id) ?? f);
  };
  const currentDockPlan = (g: SceneGesture, target: DockTarget) => {
    if (
      !o.canvas.current ||
      g.document.document !== o.session.document.document ||
      g.document.id !== o.session.document.id
    )
      return;
    const measured = o.readFrames();
    if (
      !measured.some((f) => f.id === target.id) ||
      hidden.has(target.id) ||
      closed.has(target.id)
    )
      return;
    return planDock(
      scene.groups,
      g.id,
      target.id,
      target.layout,
      measuredFrames(measured),
      g.group,
    );
  };
  const latestDockPlan = useRef(currentDockPlan);
  latestDockPlan.current = currentDockPlan;
  const hoverDock = (
    g: SceneGesture,
    target: DockTarget | undefined,
    e: { clientX: number; clientY: number },
  ) => {
    const pending = pendingDock.current;
    if (
      target &&
      pending?.gesture === g &&
      pending.target.id === target.id &&
      pending.target.layout === target.layout &&
      Math.hypot(e.clientX - pending.at.x, e.clientY - pending.at.y) <= 8
    )
      return;
    clearDock();
    if (!target) return;
    const next: PendingDock = {
      gesture: g,
      target,
      at: { x: e.clientX, y: e.clientY },
    };
    pendingDock.current = next;
    setDock(target);
    next.timer = window.setTimeout(() => {
      if (pendingDock.current !== next || gesture.current !== g || g.released)
        return;
      next.timer = undefined;
      const plan = latestDockPlan.current(g, target);
      if (!plan) {
        clearDock();
        return;
      }
      next.plan = plan;
      setDock({ ...target, plan });
    }, 450);
  };
  type Move = Pick<
    PointerEvent,
    "pointerId" | "clientX" | "clientY" | "altKey"
  >;
  const renderMove = (e: Move) => {
    const g = gesture.current;
    if (!g || g.released || g.pointer !== e.pointerId) return;
    g.last = { clientX: e.clientX, clientY: e.clientY };
    const p = point(e);
    let dx = p.x - g.start.x,
      dy = p.y - g.start.y;
    if (
      !g.moved &&
      Math.hypot(e.clientX - g.client.x, e.clientY - g.client.y) < 5
    )
      return;
    const visibleIds = g.visibleIds,
      departure = g.departure;
    if (!departure) {
      cancel();
      return;
    }
    const moving = g.bounds;
    const aligned =
      moving && !e.altKey
        ? alignSelection(
            { ...moving, x: moving.x + dx, y: moving.y + dy },
            g.frames.filter(
              (f) =>
                !g.members[f.id] &&
                !hidden.has(f.id) &&
                !closed.has(f.id) &&
                visibleIds.has(f.id),
            ),
            (g.group ? 4 : 1) / o.zoom,
            120 / o.zoom,
          )
        : { dx: 0, dy: 0, guides: [] };
    if (moving && g.group) {
      dx += aligned.dx;
      dy += aligned.dy;
    }
    // Closing a gap in the source group must be visible before release too.
    if (g.ownsPositions || departure.destinations.length) {
      const next = {
        ...departure.placements,
        ...(g.ownsPositions
          ? Object.fromEntries(
              Object.entries(g.members).map(([id, at]) => [
                id,
                { x: at.x + dx, y: at.y + dy },
              ]),
            )
          : {}),
      };
      previewValue.current = next;
      g.presentation.show(next, aligned.guides);
    } else g.presentation.show({}, aligned.guides);
  };
  const moveFrame = useFrameTask(renderMove);
  const move = (e: Move) => {
    const g = gesture.current;
    if (!g || g.released || g.pointer !== e.pointerId) return;
    if (
      !g.moved &&
      Math.hypot(e.clientX - g.client.x, e.clientY - g.client.y) < 5
    )
      return;
    if (!g.moved) setMoving(true);
    g.moved = true;
    g.last = { clientX: e.clientX, clientY: e.clientY };
    // Dwell ownership changes immediately, even if the next display frame is delayed.
    hoverDock(
      g,
      e.altKey || g.multiple
        ? undefined
        : dockTarget(
            g.id,
            point(e),
            g.frames.filter(
              (f) =>
                !hidden.has(f.id) &&
                !closed.has(f.id) &&
                g.visibleIds.has(f.id),
            ),
            scene.groups,
          ),
      e,
    );
    moveFrame.schedule({
      pointerId: e.pointerId,
      clientX: e.clientX,
      clientY: e.clientY,
      altKey: e.altKey,
    });
  };
  const clearGesture = () => {
    moveFrame.cancel();
    gesture.current?.presentation.clear();
    gesture.current = undefined;
    previewValue.current = {};
    clearDock();
    setMoving(false);
  };
  const end = (
    tool?: CanvasTool,
    before?: CanvasTool,
    completion?: {
      placements: Record<string, Point>;
      edit?: (staged: RegionSession) => void;
      expected?: RegionSession["document"];
    },
  ) => {
    const candidate = tool && before ? { tool, before } : undefined;
    const placements = completion?.placements ?? {};
    const edit = completion
      ? (staged: RegionSession) => {
          if (
            completion.expected &&
            (completion.expected.document !== staged.document.document ||
              completion.expected.id !== staged.document.id)
          )
            throw Error(STALE_GESTURE);
          return completion.edit?.(staged);
        }
      : undefined;
    moveFrame.flush();
    const proposed = previewValue.current;
    const g = gesture.current,
      pending = pendingDock.current,
      docking =
        pending?.gesture === g && pending?.displayed ? pending.plan : undefined;
    clearGesture();
    if (
      (g &&
        (g.document.document !== o.session.document.document ||
          g.document.id !== o.session.document.id)) ||
      (candidate &&
        !sameJson(
          o.session.scene.tools.find((t) => t.id === candidate.tool.id),
          candidate.before,
        ))
    ) {
      setError(STALE_GESTURE);
      return;
    }
    const update = candidate
      ? (s: CanvasScene): CanvasScene => ({
          ...s,
          tools: s.tools.map((t) =>
            t.id === candidate.tool.id ? { ...candidate.tool, at: t.at } : t,
          ),
        })
      : undefined;
    if (!g?.moved) {
      if (update || completion)
        patchPositions(placements, true, undefined, update, edit);
      return;
    }
    const fresh = docking
      ? latestDockPlan.current(g, pending!.target)
      : planDetach(scene.groups, Object.keys(g.members), measuredFrames());
    // Allow subpixel DOM rounding at fractional zoom, not unpreviewed rearrangement.
    // Acceptance still uses the exact coordinates shown, never the refreshed ones.
    const tolerance = 0.5 / o.zoom;
    const matches =
      fresh &&
      (docking
        ? fresh.destinations.length === docking.destinations.length &&
          fresh.destinations.every((f, index) => {
            const shown = docking.destinations[index];
            return (
              f.id === shown.id &&
              (["x", "y", "width", "height"] as const).every(
                (key) => Math.abs(f[key] - shown[key]) <= tolerance,
              )
            );
          })
        : fresh.destinations.every(
            (f) =>
              Object.hasOwn(proposed, f.id) &&
              Math.abs(f.x - proposed[f.id].x) <= tolerance &&
              Math.abs(f.y - proposed[f.id].y) <= tolerance,
          ));
    if (!fresh || !matches) {
      setError("The layout changed during the preview. Try the move again.");
      return;
    }
    const groups = docking?.groups || fresh.groups;
    const positions = docking
      ? { ...placements, ...docking.placements }
      : g.ownsPositions
        ? { ...placements, ...proposed }
        : candidate
          ? {
              ...proposed,
              ...placements,
              [candidate.tool.id]: candidate.tool.at,
            }
          : { ...proposed, ...placements };
    patchPositions(positions, true, groups, update, edit);
  };
  const cancel = (event?: { pointerId: number }) => {
    if (event && event.pointerId !== gesture.current?.pointer) return;
    setCancelVersion((v) => v + 1);
    clearGesture();
  };
  const sceneKeyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  const sceneBlurRef = useRef<() => void>(() => {});
  sceneKeyRef.current = (e: KeyboardEvent) => {
    if (isDialogEvent(e)) return;
    const g = gesture.current;
    if (e.key === "Alt" && g?.last)
      move({ ...g.last, pointerId: g.pointer, altKey: e.type === "keydown" });
    if (e.key === "Escape" && gesture.current) {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  };
  sceneBlurRef.current = () => {
    if (gesture.current) cancel();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => sceneKeyRef.current(e);
    const onBlur = () => sceneBlurRef.current();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
  const saveViewpoint = (name: string, scope?: string) => {
    if (!name.trim()) return;
    const view: Viewpoint = {
      id: `viewpoint-${crypto.randomUUID()}`,
      name: name.trim().slice(0, 80),
      camera: camera(),
      ...(scope ? { scope } : {}),
      positions: Object.fromEntries(
        allFrames().map((f) => [f.id, { x: f.x, y: f.y }]),
      ),
      groups: structuredClone(scene.groups),
      tools: structuredClone(scene.tools),
      pins: { ...scene.pins },
      closed: [...(scene.closed || [])],
    };
    setScene((s) => ({
      ...s,
      viewpoints: [
        ...s.viewpoints.filter((v) => v.name !== view.name),
        view,
      ].slice(-12),
    }));
  };
  const restoreViewpoint = (
    view: Viewpoint,
    navigate?: (scope: string | undefined, camera: Camera) => void,
  ) => {
    if (
      view.scope &&
      !o.page.models?.some((model) => model.id === view.scope)
    ) {
      setError("This named view's model is unavailable.");
      return;
    }
    const known = new Set(Object.keys(view.positions));
    const restored = patchPositions(view.positions, true, undefined, (s) => ({
      ...s,
      groups: [
        ...s.groups.filter((g) => g.members.every((id) => !known.has(id))),
        ...structuredClone(view.groups),
      ],
      tools: [
        ...s.tools.filter((t) => !view.tools.some((v) => v.id === t.id)),
        ...structuredClone(view.tools),
      ],
      pins: { ...s.pins, ...view.pins },
      closed: [
        ...(s.closed || []).filter((id) => !known.has(id)),
        ...(view.closed || []),
      ],
    }));
    if (!restored) return;
    setFocus(undefined);
    if (navigate) navigate(view.scope, view.camera);
    else setCamera(view.camera);
    setViewMenu(false);
  };
  // Renderers capture their baseline at pointer-down; completion must use current docking intent.
  const latestEnd = useRef(end);
  latestEnd.current = end;
  return {
    cancelVersion,
    guideLayer,
    movingSelection: () => !!gesture.current?.multiple,
    moving: () => !!gesture.current?.moved,
    scene,
    finishTool: (tool: CanvasTool, before: CanvasTool) =>
      latestEnd.current(tool, before),
    finishPositions: (
      placements: Record<string, Point>,
      edit?: (staged: RegionSession) => void,
      expected?: RegionSession["document"],
    ) =>
      latestEnd.current(undefined, undefined, { placements, edit, expected }),
    setScene,
    error,
    preview: displayed,
    dock,
    get frames() {
      return allFrames();
    },
    frame,
    objectFrames: raw,
    drawing,
    hidden,
    closed,
    groupedViews,
    focus,
    focusObject,
    groupBounds,
    sectionHeaders,
    presentedGroups,
    clearSectionReveal: () =>
      setFocus((current) => current && { ...current, section: undefined }),
    revealMember,
    restoreFocus,
    compact,
    arrangeGroup,
    dockTogether,
    detach,
    closeTool,
    closeView,
    openTool,
    patchPositions,
    captureStart,
    move,
    end: (event?: { pointerId: number }) => {
      if (!event || event.pointerId === gesture.current?.pointer)
        latestEnd.current();
    },
    finishPointer: (event: Move) => {
      const current = gesture.current;
      if (!current || current.pointer !== event.pointerId) return;
      if (
        Math.hypot(
          event.clientX - current.client.x,
          event.clientY - current.client.y,
        ) >= 5
      ) {
        current.moved = true;
        moveFrame.schedule(event);
      }
      moveFrame.flush();
      if (!current.moved) {
        clearGesture();
        return;
      }
      current.released = true;
      const pending = pendingDock.current;
      if (pending?.timer !== undefined) {
        window.clearTimeout(pending.timer);
        pending.timer = undefined;
      }
      if (!pending?.displayed) clearDock();
      // Scene-owned moves have no renderer-local resize/edit to compose.
      if (current.ownsPositions) {
        latestEnd.current();
        return;
      }
      requestAnimationFrame(() => {
        if (gesture.current === current) latestEnd.current();
      });
    },
    lostCapture: (event: { pointerId: number }) => {
      const current = gesture.current;
      if (current && !current.released) cancel(event);
    },
    cancel,
    start,
    viewMenu,
    setViewMenu,
    saveViewpoint,
    restoreViewpoint,
    pin: (id: string, context?: string) =>
      setScene((s) => {
        const pins = { ...s.pins };
        if (context) pins[id] = context;
        else delete pins[id];
        return { ...s, pins };
      }),
  };
}
