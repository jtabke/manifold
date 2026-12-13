import { useEffect, useState } from "react";
import {
  activateTab,
  closeTab,
  firstTab,
  tabLimit,
  withCurrent,
  type CanvasTab,
  type CanvasTabs,
} from "../canvasTabs";
import type { Camera } from "../canvasScene";
import type { Page } from "../document";

type Options = {
  initial?: CanvasTabs;
  page: Page;
  current: () => Omit<CanvasTab, "name" | "id">;
  prepare: () => boolean;
  restore: (tab: CanvasTab, fit: boolean, object?: string) => void;
  message: (text: string) => void;
};
export function useCanvasTabs(o: Options) {
  const [tabs, setTabs] = useState(o.initial ?? firstTab);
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
  const add = (scope?: string, compare = false) => {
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
      : { ...base, id, name: "View " + n };
    navigate(
      {
        ...saved,
        items: [...saved.items, tab],
        ...(compare ? { compare: id } : { active: id }),
      },
      !!model && !base.cameras[model.id],
    );
  };
  const split = (id?: string) => {
    setDragging(undefined);
    if (!id && tabs.compare) {
      setTabs({ ...tabs, compare: undefined });
      return;
    }
    if (!o.prepare()) return;
    if (tabs.items.length === 1) {
      add(undefined, true);
      return;
    }
    const prev =
      tabs.items[
        (tabs.items.findIndex((t) => t.id === tabs.active) +
          tabs.items.length -
          1) %
          tabs.items.length
      ];
    if (id === tabs.active) {
      const next = activateTab(live(), prev.id);
      navigate({ ...next, compare: id });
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
