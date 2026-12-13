import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import {
  activateTab,
  closeTab,
  firstTab,
  dashboardLimit,
  tabLimit,
  withCurrent,
  type CanvasTab,
  type CanvasTabs,
} from "../canvasTabs";
import type { Camera } from "../canvasScene";
import type { Page } from "../document";

type Options = {
  tabs: CanvasTabs;
  setTabs: Dispatch<SetStateAction<CanvasTabs>>;
  page: Page;
  current: () => Omit<CanvasTab, "name" | "id">;
  prepare: () => boolean;
  restore: (tab: CanvasTab, fit: boolean, object?: string) => void;
  message: (text: string) => void;
};
export function useCanvasTabs(o: Options) {
  const { tabs, setTabs } = o;
  const [dragging, setDragging] = useState<string>();
  const live = () => withCurrent(tabs, o.current());
  const current = tabs.items.find((t) => t.id === tabs.active)!;
  const comparison = tabs.items.find((t) => t.id === tabs.compare);
  const navigate = (next: CanvasTabs, fit = false, object?: string) => {
    if (next.active !== tabs.active) {
      if (!o.prepare()) return;
      o.restore(next.items.find((t) => t.id === next.active)!, fit, object);
    }
    setTabs(next);
  };
  const select = (id: string, object?: string) =>
    navigate(activateTab(live(), id), false, object);
  const add = (scope?: string, compare = false, object?: string) => {
    if (tabs.items.length >= tabLimit) {
      o.message("Close a canvas tab before opening another.");
      return;
    }
    const saved = live();
    const model = o.page.models?.find((m) => m.id === scope);
    if (scope && !model) return;
    let n = tabs.items.length + 1;
    while (tabs.items.some((t) => t.name === "View " + n)) n++;
    const id = crypto.randomUUID();
    const base = saved.items.find((t) => t.id === saved.active)!;
    const tab: CanvasTab = model
      ? {
          id,
          name: model.name.slice(0, 60),
          scope: model.id,
          camera: base.cameras[model.id] ?? { x: 0, y: 0, zoom: 1 },
          selection: [],
          history: [],
          cameras: {},
        }
      : {
          ...base,
          dashboard: undefined,
          id,
          name: "View " + n,
          selected: base.dashboard ? undefined : base.selected,
        };
    navigate(
      {
        ...saved,
        items: [...saved.items, tab],
        ...(compare ? { compare: id } : { active: id }),
      },
      !!model && !base.cameras[model.id],
      object,
    );
  };
  const openDashboard = () => {
    if (tabs.items.length >= tabLimit) {
      o.message("Close a canvas tab before opening a dashboard.");
      return;
    }
    const saved = live(),
      id = crypto.randomUUID();
    let name = "Dashboard";
    for (let n = 2; tabs.items.some((t) => t.name === name); n++)
      name = "Dashboard " + n;
    const members = new Set(o.page.models?.flatMap((m) => m.members));
    const dashboard = (o.page.models ?? [])
      .filter((m) => !members.has(m.id))
      .slice(0, dashboardLimit)
      .map((m) => m.id);
    const tab: CanvasTab = {
      id,
      name,
      dashboard,
      camera: { x: 0, y: 0, zoom: 1 },
      selection: [],
      history: [],
      cameras: {},
    };
    navigate({ items: [...saved.items, tab], active: id });
  };
  const setCards = (ids: string[]) => {
    if (
      ids.length > dashboardLimit ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !o.page.models?.some((m) => m.id === id))
    )
      return;
    setTabs((prev) => ({
      ...prev,
      items: prev.items.map((t) =>
        t.id === current.id && t.dashboard ? { ...t, dashboard: ids } : t,
      ),
    }));
  };
  const openWorksheet = (scope?: string, object?: string) => {
    const existing = tabs.items.find(
      (t) => !t.dashboard && t.scope === scope && t.id !== tabs.active,
    );
    if (existing) select(existing.id, object);
    else add(scope, false, object);
  };
  const split = (id?: string) => {
    setDragging(undefined);
    if (current.dashboard) {
      o.message("Choose a worksheet tab to compare canvases.");
      return;
    }
    if (!id && tabs.compare) {
      setTabs({ ...tabs, compare: undefined });
      return;
    }
    const worksheets = tabs.items.filter((t) => !t.dashboard);
    if (!o.prepare()) return;
    if (worksheets.length === 1) {
      add(undefined, true);
      return;
    }
    const prev =
      worksheets[
        (worksheets.findIndex((t) => t.id === tabs.active) +
          worksheets.length -
          1) %
          worksheets.length
      ];
    if (id === tabs.active) {
      const next = activateTab(live(), prev.id);
      o.restore(prev, false);
      setTabs({ ...next, compare: id });
      return;
    }
    setTabs({ ...tabs, compare: id ?? prev.id });
  };
  // Undo can remove the model in either pane. Prefer a surviving tab and
  // its exact camera. With no survivor, useModels already returns to the root.
  useEffect(() => {
    const exists = (id?: string) =>
      !id || o.page.models?.some((m) => m.id === id);
    const scope = o.current().scope;
    const survivors = tabs.items.filter((t) =>
      exists(t.id === tabs.active ? scope : t.scope),
    );
    if (survivors.length === tabs.items.length) return;
    if (!survivors.length) {
      setTabs(firstTab());
      return;
    }
    const active =
      survivors.find((t) => t.id === tabs.active) ?? survivors.at(-1)!;
    if (active.id !== tabs.active) o.restore(active, false);
    setTabs({
      items: survivors,
      active: active.id,
      compare: survivors.some((t) => t.id === tabs.compare && t !== active)
        ? tabs.compare
        : undefined,
    });
  }, [o.page.models]);
  return {
    tabs,
    openDashboard,
    setCards,
    openWorksheet,
    current,
    comparison,
    live,
    select,
    add,
    split,
    dragging,
    setDragging,
    close: (id: string) => navigate(closeTab(live(), id)),
    rename: (id: string, name: string) => {
      if (name.trim())
        setTabs((prev) => ({
          ...prev,
          items: prev.items.map((t) =>
            t.id === id ? { ...t, name: name.trim().slice(0, 60) } : t,
          ),
        }));
    },
    moveComparison: (id: string, camera: Camera) =>
      setTabs((prev) =>
        prev.compare !== id
          ? prev
          : {
              ...prev,
              items: prev.items.map((t) =>
                t.id === id ? { ...t, camera } : t,
              ),
            },
      ),
  };
}
export type CanvasTabControls = ReturnType<typeof useCanvasTabs>;
