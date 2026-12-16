import { workspaceStorage } from "./workspaceStorage.ts";
/** Saved views and groups refer to representations; they never contain engineering definitions. */
import type { Point } from "./document.ts";
import { frameBounds, type CanvasFrame } from "./selection.ts";
import {
  assertNarrative,
  retainNarrative,
  unlinkNarrative,
  type NarrativeBlock,
} from "./calculationNarrative.ts";
export type CanvasTool = Readonly<{
  collapsed?: boolean;
  id: string;
  editor: "python" | "dependencies" | "response" | "table";
  object: string;
  artifact?: string;
  context?: string;
  at: Readonly<Point>;
  width: number;
  height: number;
}>;
export type CalculationSection = Readonly<{
  id: string;
  name: string;
  members: readonly string[];
  collapsed?: boolean;
}>;
export type Calculation = Readonly<{
  sections: readonly CalculationSection[];
  descriptions: Readonly<Record<string, string>>;
  important?: readonly string[];
  narrative?: readonly NarrativeBlock[];
}>;
export type CanvasGroup = Readonly<{
  calculation?: Calculation;
  id: string;
  name: string;
  members: readonly string[];
  layout: "row" | "stack";
  collapsed?: boolean;
  auto?: boolean;
}>;
export type Camera = Readonly<{ x: number; y: number; zoom: number }>;
export type Viewpoint = Readonly<{
  id: string;
  name: string;
  camera: Camera;
  scope?: string;
  positions: Readonly<Record<string, Readonly<Point>>>;
  groups: readonly CanvasGroup[];
  tools: readonly CanvasTool[];
  closed?: readonly string[];
  pins?: Readonly<Record<string, string>>;
}>;
export type CanvasScene = Readonly<{
  version: 1;
  groups: readonly CanvasGroup[];
  tools: readonly CanvasTool[];
  viewpoints: readonly Viewpoint[];
  closed?: readonly string[];
  pins?: Readonly<Record<string, string>>;
}>;
export const SCENE_STORAGE = workspaceStorage("manifold.canvas-scene.v1");
export const emptyScene = (): CanvasScene => ({
  version: 1,
  groups: [],
  tools: [],
  viewpoints: [],
});
const object = (v: unknown): v is Record<string, unknown> =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype ||
    Object.getPrototypeOf(v) === null);
const id = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[a-z][a-zA-Z0-9-]{0,100}$/.test(v) &&
  !["constructor", "prototype"].includes(v);

export function assertCalculation(
  value: unknown,
  members: readonly string[],
): asserts value is Calculation {
  const label = (v: unknown, max: number) =>
    typeof v === "string" &&
    v.length <= max &&
    !!v.trim() &&
    !/[\p{Cc}\u2028\u2029]/u.test(v);
  if (
    !object(value) ||
    Object.keys(value).some(
      (k) =>
        !["sections", "descriptions", "important", "narrative"].includes(k),
    ) ||
    !Array.isArray(value.sections) ||
    !value.sections.length ||
    value.sections.length > members.length ||
    !object(value.descriptions)
  )
    throw Error(
      "Provide calculation sections and a table of member descriptions.",
    );
  if (
    Object.hasOwn(value, "important") &&
    (!Array.isArray(value.important) ||
      value.important.length > members.length ||
      new Set(value.important).size !== value.important.length ||
      value.important.some((id) => !members.includes(id)))
  )
    throw Error("Important rows must be distinct group member IDs.");
  if (Object.hasOwn(value, "narrative"))
    assertNarrative(value.narrative, members);
  const seen = new Set<string>();
  let index = 0;
  for (const section of value.sections) {
    if (
      !object(section) ||
      Object.keys(section).some(
        (k) => !["id", "name", "members", "collapsed"].includes(k),
      ) ||
      !id(section.id) ||
      seen.has(section.id) ||
      !label(section.name, 80) ||
      (Object.hasOwn(section, "collapsed") &&
        typeof section.collapsed !== "boolean") ||
      !Array.isArray(section.members) ||
      !section.members.length
    )
      throw Error(
        "Each section needs a unique valid ID, a single-line name (1–80 characters) and members. Collapsed must be boolean.",
      );
    seen.add(section.id);
    for (const member of section.members)
      if (index >= members.length || member !== members[index++])
        throw Error(
          "Sections must contain each group member once, in group order.",
        );
  }
  if (index !== members.length)
    throw Error("Sections must cover all group members.");
  for (const [key, description] of Object.entries(value.descriptions))
    if (!members.includes(key) || !label(description, 240))
      throw Error(
        "Descriptions must be single-line text (1–240 characters) keyed by group member ID.",
      );
}

export function validateScene(value: unknown): asserts value is CanvasScene {
  const s = value as CanvasScene;
  const refId = (v: unknown): v is string =>
    typeof v === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9:._-]{0,159}$/.test(v) &&
    !["constructor", "prototype"].includes(v);
  const point = (v: unknown) =>
    object(v) &&
    typeof v.x === "number" &&
    typeof v.y === "number" &&
    Number.isFinite(v.x + v.y) &&
    Math.abs(v.x) + Math.abs(v.y) < 1e12;
  const validCalculation = (g: Record<string, unknown>, members: string[]) => {
    if (Object.hasOwn(g, "calculation"))
      assertCalculation(g.calculation, members);
    return true;
  };
  const groups = (v: unknown): v is CanvasGroup[] =>
    Array.isArray(v) &&
    v.length <= 32 &&
    v.every(
      (g) =>
        object(g) &&
        id(g.id) &&
        typeof g.name === "string" &&
        g.name.length <= 80 &&
        ["row", "stack"].includes(g.layout as string) &&
        Array.isArray(g.members) &&
        g.members.length >= 2 &&
        g.members.length <= 128 &&
        g.members.every(refId) &&
        validCalculation(g, g.members) &&
        (g.collapsed === undefined || typeof g.collapsed === "boolean") &&
        (g.auto === undefined || typeof g.auto === "boolean"),
    ) &&
    new Set(v.flatMap((g) => g.members)).size ===
      v.reduce((sum, g) => sum + g.members.length, 0) &&
    new Set(v.map((g) => g.id)).size === v.length;
  const tools = (v: unknown): v is CanvasTool[] =>
    Array.isArray(v) &&
    v.length <= 24 &&
    v.every(
      (t) =>
        object(t) &&
        id(t.id) &&
        (t.collapsed === undefined || typeof t.collapsed === "boolean") &&
        refId(t.object) &&
        [t.artifact, t.context].every((x) => x === undefined || refId(x)) &&
        ["python", "dependencies", "response", "table"].includes(
          t.editor as string,
        ) &&
        point(t.at) &&
        typeof t.width === "number" &&
        typeof t.height === "number" &&
        t.width >= 320 &&
        t.width <= 1100 &&
        t.height >= 180 &&
        t.height <= 750,
    ) &&
    new Set(v.map((t) => t.id)).size === v.length;
  const pins = (v: unknown) =>
    v === undefined ||
    (object(v) &&
      Object.entries(v).length <= 128 &&
      Object.entries(v).every(([k, c]) => refId(k) && refId(c)));
  const closed = (v: unknown) =>
    v === undefined || (Array.isArray(v) && v.length <= 128 && v.every(refId));
  if (!object(s) || !pins(s.pins) || !closed(s.closed))
    throw Error("Invalid canvas visibility.");
  if (
    !object(s) ||
    s.version !== 1 ||
    !groups(s.groups) ||
    !tools(s.tools) ||
    !Array.isArray(s.viewpoints) ||
    s.viewpoints.length > 12 ||
    !s.viewpoints.every(
      (v) =>
        object(v) &&
        id(v.id) &&
        typeof v.name === "string" &&
        !!v.name.trim() &&
        v.name.length <= 80 &&
        (v.scope === undefined || refId(v.scope)) &&
        object(v.camera) &&
        point(v.camera) &&
        typeof v.camera.zoom === "number" &&
        v.camera.zoom >= 0.1 &&
        v.camera.zoom <= 2 &&
        object(v.positions) &&
        Object.entries(v.positions).length <= 1024 &&
        Object.entries(v.positions).every(([k, p]) => refId(k) && point(p)) &&
        groups(v.groups) &&
        tools(v.tools) &&
        pins(v.pins) &&
        closed(v.closed),
    )
  )
    throw Error("Unsupported canvas arrangement.");
}
export function restoreScene(raw: string): CanvasScene {
  if (raw.length > 500_000) throw Error("Unsupported canvas arrangement.");
  const s: unknown = JSON.parse(raw);
  validateScene(s);
  return structuredClone({
    version: 1,
    groups: s.groups,
    tools: s.tools,
    viewpoints: s.viewpoints,
    ...(s.closed ? { closed: s.closed } : {}),
    ...(s.pins ? { pins: s.pins } : {}),
  });
}
export function groupMembers(
  groups: readonly CanvasGroup[],
  id: string,
): readonly string[] {
  return (
    groups.find((g) => g.id === id || g.members.includes(id))?.members || [id]
  );
}
/** Retain authored labels and folds across regrouping. A split section keeps
 * its ID on its first run, and subsequent runs get distinct local IDs. */
export function calculationForMembers(
  members: readonly string[],
  sources: readonly CanvasGroup[],
): Calculation | undefined {
  const important = members.filter((id) =>
    sources.some((group) => group.calculation?.important?.includes(id)),
  );
  const origin = new Map<string, CalculationSection>();
  const descriptions: Record<string, string> = {};
  for (const { calculation } of sources) {
    if (!calculation) continue;
    for (const section of calculation.sections)
      for (const member of section.members) origin.set(member, section);
    for (const [member, text] of Object.entries(calculation.descriptions))
      if (members.includes(member)) descriptions[member] = text;
  }
  if (!members.some((m) => origin.has(m))) return;
  const reserved = new Set([...origin.values()].map((section) => section.id));
  let suffix = 0;
  const freshId = () => {
    while (reserved.has(`section-${++suffix}`)) continue;
    return `section-${suffix}`;
  };
  const fallback = {
    id: reserved.has("additional") ? freshId() : "additional",
    name: "Additional rows",
    members: [],
  };
  const sections: CalculationSection[] = [];
  let start = 0;
  while (start < members.length) {
    const section = origin.get(members[start]) ?? fallback;
    let end = start + 1;
    while (
      end < members.length &&
      (origin.get(members[end]) ?? fallback) === section
    )
      end++;
    const id = sections.some((s) => s.id === section.id)
      ? freshId()
      : section.id;
    sections.push({ ...section, id, members: members.slice(start, end) });
    start = end;
  }
  const narrative = sources
    .flatMap((g) => g.calculation?.narrative ?? [])
    .filter((b) => members.includes(b.row))
    .map((b) => retainNarrative(b, members));
  return {
    sections,
    descriptions,
    ...(important.length && { important }),
    ...(narrative.length && { narrative }),
  };
}
function retainMembers(
  group: CanvasGroup,
  members: readonly string[],
): CanvasGroup {
  if (members.length === group.members.length) return group;
  const calculation = calculationForMembers(members, [group]);
  return { ...group, members, ...(calculation && { calculation }) };
}
export function duplicateCalculations(
  groups: readonly CanvasGroup[],
  mapping: ReadonlyMap<string, string>,
): CanvasGroup[] {
  return groups.flatMap((group) => {
    if (!group.calculation) return [];
    const members = group.members.filter((id) => mapping.has(id));
    if (members.length < 2) return [];
    const calculation = calculationForMembers(members, [group])!;
    const remap = (id: string) => mapping.get(id)!;
    return [
      {
        ...group,
        id: `group-${crypto.randomUUID()}`,
        members: members.map(remap),
        calculation: {
          ...(calculation.important && {
            important: calculation.important.map(remap),
          }),
          ...(calculation.narrative && {
            narrative: calculation.narrative.map((b) => ({
              ...b,
              row: remap(b.row),
              ...(b.values && { values: b.values.map(remap) }),
              ...(b.target && { target: mapping.get(b.target) ?? b.target }),
            })),
          }),
          sections: calculation.sections.map((section) => ({
            ...section,
            members: section.members.map(remap),
          })),
          descriptions: Object.fromEntries(
            Object.entries(calculation.descriptions).map(([id, text]) => [
              remap(id),
              text,
            ]),
          ),
        },
      },
    ];
  });
}

/** Removing content (unlike detaching it) also invalidates saved arrangements. */
export function removeGroupMembers(
  groups: readonly CanvasGroup[],
  removed: ReadonlySet<string>,
) {
  return groups
    .map((group) =>
      retainMembers(
        group,
        group.members.filter((id) => !removed.has(id)),
      ),
    )
    .filter((group) => group.members.length > 1)
    .map((group) => unlinkNarrative(group, removed));
}
export function removeSceneMembers(
  scene: CanvasScene,
  removed: ReadonlySet<string>,
): CanvasScene {
  const strip = <T extends CanvasScene | Viewpoint>(arrangement: T): T => {
    const entries = <V>(source: Readonly<Record<string, V>>) =>
      Object.fromEntries(
        Object.entries(source).filter(([id]) => !removed.has(id)),
      );
    return {
      ...arrangement,
      groups: removeGroupMembers(arrangement.groups, removed),
      ...(arrangement.closed && {
        closed: arrangement.closed.filter((id) => !removed.has(id)),
      }),
      ...(arrangement.pins && { pins: entries(arrangement.pins) }),
      ...("positions" in arrangement && {
        positions: entries(arrangement.positions),
      }),
    };
  };
  return { ...strip(scene), viewpoints: scene.viewpoints.map(strip) };
}

export function detachMember(
  groups: readonly CanvasGroup[],
  id: string,
): CanvasGroup[] {
  return groups
    .map((g) =>
      retainMembers(
        g,
        g.members.filter((m) => m !== id),
      ),
    )
    .filter((g) => g.members.length > 1);
}
export function dockObjects(
  groups: readonly CanvasGroup[],
  source: string,
  target: string,
  layout: CanvasGroup["layout"],
  metadataSources: readonly CanvasGroup[] = groups,
): readonly CanvasGroup[] {
  const members = [
    ...new Set([
      ...groupMembers(groups, target),
      ...groupMembers(groups, source),
    ]),
  ];
  if (members.length < 2) return groups;
  const targetGroup = groups.find(
    (g) => g.id === target || g.members.includes(target),
  );
  const calculation = calculationForMembers(members, metadataSources);
  return [
    ...groups.filter((g) => !g.members.some((id) => members.includes(id))),
    {
      id: targetGroup?.id || `group-${crypto.randomUUID()}`,
      name: targetGroup?.name || "Analysis",
      ...(calculation && { calculation }),
      members,
      layout,
      auto: true,
    },
  ];
}
/** A calculation is anchored by its first row, even while that row is folded.
 * Explicit anchors denote the top of the whole stack, including its first
 * header. Replaying placements without an anchor must not add that header twice. */
export function calculationLayout(
  group: CanvasGroup,
  frames: readonly CanvasFrame[],
  anchor?: Point,
) {
  if (!group.auto || group.layout !== "stack" || !group.calculation) return;
  const byId = new Map(frames.map((frame) => [frame.id, frame]));
  const rows = group.members.flatMap((id) => byId.get(id) ?? []);
  const bounds = frameBounds(rows);
  if (!bounds) return;
  const headerHeight = 32,
    inset = headerHeight + 8;
  const x = anchor?.x ?? bounds.x,
    top = anchor?.y ?? Math.max(44, bounds.y - inset),
    hidden = new Set(
      group.calculation.sections.flatMap((s) => (s.collapsed ? s.members : [])),
    ),
    width = Math.max(
      350,
      ...rows.filter((row) => !hidden.has(row.id)).map((row) => row.width),
    );
  const placements: Record<string, Point> = Object.create(null);
  let y = top,
    bottom = top;
  const headers = group.calculation.sections.map((section) => {
    const header = { id: section.id, x, y, width, height: headerHeight };
    bottom = y + headerHeight;
    y += inset;
    for (const id of section.members) {
      const frame = byId.get(id);
      if (!frame) continue;
      placements[id] = { x, y };
      if (section.collapsed) continue;
      bottom = y + frame.height;
      y = bottom + 24;
    }
    return header;
  });
  return {
    placements,
    headers,
    hidden,
    bounds: { x, y: top, width, height: bottom - top },
  };
}
export function groupPlacements(
  group: CanvasGroup,
  frames: CanvasFrame[],
  anchor?: Point,
): Record<string, Point> {
  const stack = calculationLayout(group, frames, anchor);
  if (stack) return stack.placements;
  const ordered = group.members
      .map((id) => frames.find((f) => f.id === id))
      .filter((f): f is CanvasFrame => !!f),
    bounds = frameBounds(ordered);
  if (!bounds) return {};
  const out: Record<string, Point> = Object.create(null);
  let x = anchor?.x ?? bounds.x,
    y = anchor?.y ?? bounds.y;
  for (const frame of ordered) {
    out[frame.id] = { x, y };
    if (group.layout === "row") x += Math.max(160, frame.width) + 24;
    else y += frame.height + 24;
  }
  return out;
}
export type GroupLayoutPlan = Readonly<{
  groups: readonly CanvasGroup[];
  placements: Record<string, Point>;
  destinations: CanvasFrame[];
}>;
/** Include every remaining peer: even dissolving a two-item group must not snap it back. */
export function planDetach(
  groups: readonly CanvasGroup[],
  moving: readonly string[],
  frames: CanvasFrame[],
): GroupLayoutPlan | undefined {
  const selected = new Set(moving),
    partial = groups.filter(
      (g) =>
        g.members.some((id) => selected.has(id)) &&
        !g.members.every((id) => selected.has(id)),
    ),
    peers = new Set(
      partial.flatMap((g) => g.members.filter((id) => !selected.has(id))),
    );
  if ([...peers].some((id) => !frames.some((f) => f.id === id))) return;
  const next = groups.flatMap((g) => {
    if (!partial.includes(g)) return [g];
    const members = g.members.filter((id) => !selected.has(id));
    return members.length > 1 ? [retainMembers(g, members)] : [];
  });
  const placements: Record<string, Point> = Object.create(null);
  for (const previous of partial) {
    const remaining = next.find((g) => g.id === previous.id);
    if (remaining?.auto)
      Object.assign(placements, groupPlacements(remaining, frames));
  }
  for (const f of frames)
    if (peers.has(f.id) && !Object.hasOwn(placements, f.id))
      placements[f.id] = { x: f.x, y: f.y };
  return {
    groups: next,
    placements,
    destinations: frames
      .filter((f) => peers.has(f.id))
      .map((f) => ({ ...f, ...placements[f.id] })),
  };
}
/** Proposed geometry only; callers accept this same plan as one authored operation. */
export function planDock(
  groups: readonly CanvasGroup[],
  source: string,
  target: string,
  layout: CanvasGroup["layout"],
  frames: CanvasFrame[],
  asGroup = false,
): GroupLayoutPlan | undefined {
  const moving = asGroup ? groupMembers(groups, source) : [source],
    targets = groupMembers(groups, target);
  if (
    moving.some((id) => targets.includes(id)) ||
    [...moving, ...targets].some((id) => !frames.some((f) => f.id === id))
  )
    return;
  const departure = planDetach(groups, moving, frames),
    anchor = frameBounds(frames.filter((f) => targets.includes(f.id)));
  if (!departure || !anchor) return;
  // Look up metadata before departure pruned a moving row from its old section.
  const next = dockObjects(departure.groups, source, target, layout, groups),
    merged = next.find((g) => g.members.includes(moving[0]));
  if (!merged) return;
  const placements = Object.assign(
    departure.placements,
    groupPlacements(merged, frames, anchor),
  );
  return {
    groups: next,
    placements,
    destinations: frames
      .filter((f) => Object.hasOwn(placements, f.id))
      .map((f) => ({ ...f, ...placements[f.id] })),
  };
}
export function dockTarget(
  source: string,
  point: Point,
  frames: CanvasFrame[],
  groups: readonly CanvasGroup[],
): { id: string; layout: CanvasGroup["layout"] } | undefined {
  const own = new Set(groupMembers(groups, source));
  const candidates = frames
    .filter(
      (f) =>
        !own.has(f.id) &&
        f.id !== source &&
        point.x >= f.x - 28 &&
        point.x <= f.x + f.width + 28 &&
        point.y >= f.y - 28 &&
        point.y <= f.y + f.height + 28,
    )
    .map((f) => ({
      f,
      dx: Math.min(Math.abs(point.x - f.x), Math.abs(point.x - f.x - f.width)),
      dy: Math.min(Math.abs(point.y - f.y), Math.abs(point.y - f.y - f.height)),
    }))
    .filter((v) => Math.min(v.dx, v.dy) < 32)
    .sort((a, b) => Math.min(a.dx, a.dy) - Math.min(b.dx, b.dy));
  const v = candidates[0];
  return v ? { id: v.f.id, layout: v.dy <= v.dx ? "stack" : "row" } : undefined;
}
