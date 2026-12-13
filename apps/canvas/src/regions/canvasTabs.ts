import type { Camera } from "./canvasScene.ts";
import type { ModelLocation } from "./workspaceMemory.ts";

/** Personal navigation, never a second copy of worksheet content or layout. */
export type CanvasTab = ModelLocation & {
  dashboard?: string[];
  id: string;
  name: string;
  selected?: string;
  selection: string[];
  history: ModelLocation[];
  cameras: Record<string, Camera>;
};
export type CanvasTabs = {
  active: string;
  compare?: string;
  items: CanvasTab[];
};
export const dashboardLimit = 24;
export const tabLimit = 12;
export function firstTab(): CanvasTabs {
  const id = crypto.randomUUID();
  return {
    active: id,
    items: [
      {
        id,
        name: "Overview",
        camera: { x: 0, y: 0, zoom: 1 },
        selection: [],
        history: [],
        cameras: {},
      },
    ],
  };
}
export function withCurrent(
  tabs: CanvasTabs,
  current: Omit<CanvasTab, "name" | "id">,
): CanvasTabs {
  return {
    ...tabs,
    items: tabs.items.map((t) =>
      t.id === tabs.active ? { ...t, ...current } : t,
    ),
  };
}
export function activateTab(tabs: CanvasTabs, id: string): CanvasTabs {
  if (!tabs.items.some((t) => t.id === id))
    throw Error("This canvas tab is no longer open.");
  return {
    ...tabs,
    active: id,
    compare: tabs.items.find((t) => t.id === id)?.dashboard
      ? undefined
      : tabs.compare === id
        ? tabs.active
        : tabs.compare,
  };
}
export function closeTab(tabs: CanvasTabs, id: string): CanvasTabs {
  const index = tabs.items.findIndex((t) => t.id === id);
  if (index < 0 || tabs.items.length === 1) return tabs;
  const items = tabs.items.filter((t) => t.id !== id);
  const active =
    tabs.active === id
      ? items[Math.min(index, items.length - 1)].id
      : tabs.active;
  return {
    items,
    active,
    compare:
      items.find((t) => t.id === active)?.dashboard ||
      tabs.compare === id ||
      tabs.compare === active
        ? undefined
        : tabs.compare,
  };
}
export function restoreTabs(
  raw: unknown,
  knownScope: (id: unknown) => boolean,
  ids: Set<string>,
): CanvasTabs | undefined {
  if (!raw || typeof raw !== "object") return;
  const value = raw as CanvasTabs;
  if (!Array.isArray(value.items) || value.items.length > tabLimit) return;
  const used = new Set<string>();
  const validCamera = (c: Camera) =>
    c &&
    [c.x, c.y, c.zoom].every(Number.isFinite) &&
    c.zoom >= 0.1 &&
    c.zoom <= 2 &&
    Math.abs(c.x) + Math.abs(c.y) < 1e12;
  const location = (t: ModelLocation): ModelLocation => ({
    scope: t.scope,
    camera: { x: t.camera.x, y: t.camera.y, zoom: t.camera.zoom },
    view: t.view === "system" && !t.scope ? "system" : "canvas",
  });
  const valid = (t: ModelLocation) =>
    t && knownScope(t.scope) && validCamera(t.camera);
  const items: CanvasTab[] = [];
  for (const tab of value.items) {
    if (
      !valid(tab) ||
      typeof tab.id !== "string" ||
      !/^[-a-zA-Z0-9]{1,80}$/.test(tab.id) ||
      used.has(tab.id) ||
      typeof tab.name !== "string" ||
      !tab.name.trim()
    )
      continue;
    used.add(tab.id);
    items.push({
      ...location(tab),
      ...(Array.isArray(tab.dashboard)
        ? {
            dashboard: [
              ...new Set(
                tab.dashboard.filter(
                  (key) => typeof key === "string" && key && knownScope(key),
                ),
              ),
            ].slice(0, dashboardLimit),
            scope: undefined,
            view: "canvas" as const,
          }
        : {}),
      id: tab.id,
      name: tab.name.trim().slice(0, 60),
      selection: Array.isArray(tab.selection)
        ? tab.selection.filter((id) => ids.has(id)).slice(0, 256)
        : [],
      selected:
        tab.selected && ids.has(tab.selected) ? tab.selected : undefined,
      history: Array.isArray(tab.history)
        ? tab.history.filter(valid).slice(-32).map(location)
        : [],
      cameras: Object.fromEntries(
        Object.entries(tab.cameras || {})
          .filter(
            ([id, c]) => (id === "root" || knownScope(id)) && validCamera(c),
          )
          .slice(-32),
      ),
    });
  }
  if (!used.has(value.active)) return;
  return {
    items,
    active: value.active,
    compare:
      !items.some(
        (t) => t.dashboard && (t.id === value.active || t.id === value.compare),
      ) &&
      value.compare &&
      used.has(value.compare) &&
      value.compare !== value.active
        ? value.compare
        : undefined,
  };
}
