import { useEffect, useRef, useState, type Ref, type ReactNode } from "react";
import {
  Activity,
  ChartNoAxesCombined,
  Columns2,
  Columns3,
  LayoutDashboard,
  Layers2,
  BookOpen,
  Pencil,
  Plus,
  X,
} from "lucide-react";
import type { CanvasTabControls } from "../app/useCanvasTabs";
import "../styles/canvasTabs.css";

export function CanvasPanes({
  panesRef,
  live,
  explore,
  trial,
  candidates,
  controls: c,
  children,
  comparison,
  dashboard,
  gestureHint,
  leftTools,
  workflowRail,
}: {
  explore: () => void;
  live?: { toggle: () => void; panel: ReactNode };
  panesRef: Ref<HTMLDivElement>;
  trial?: ReactNode;
  candidates?: {
    count: number;
    investigationCount: number;
    browsing: boolean;
    browse: () => void;
    toggle: () => void;
    panel: ReactNode;
  };
  controls: CanvasTabControls;
  children: ReactNode;
  comparison?: ReactNode;
  dashboard?: ReactNode;
  gestureHint?: { text: string; active?: boolean };
  leftTools?: ReactNode;
  workflowRail?: ReactNode;
}) {
  const { tabs, current } = c;
  const [rename, setRename] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const focus = (index: number) =>
    list.current
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      [index]?.focus({ preventScroll: true });
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    setRename(undefined);
  }, [tabs.active]);
  const name = current.name;
  return (
    <>
      <div className="canvas-panes" ref={panesRef}>
        <div
          className="canvas-primary"
          id={dashboard ? undefined : "active-canvas-tab"}
          inert={!!dashboard}
          aria-hidden={!!dashboard}
          style={
            dashboard
              ? { position: "absolute", inset: 0, visibility: "hidden" }
              : undefined
          }
          role="tabpanel"
          aria-label={name}
        >
          {children}
          {!dashboard && candidates?.panel}
          {c.dragging && tabs.items.length > 1 && (
            <div
              className="canvas-split-target"
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                c.split(c.dragging);
              }}
            >
              <Columns2 size={19} />
              Compare here
            </div>
          )}
        </div>
        {dashboard && (
          <div
            className="canvas-dashboard-pane"
            id="active-canvas-tab"
            role="tabpanel"
            aria-label={name}
          >
            {dashboard}
            {candidates?.panel}
          </div>
        )}
        {comparison}
        {trial}
        {live?.panel}
      </div>
      <div
        className="canvas-tabs"
        data-canvas-controls
        onKeyDown={(e) => {
          if (e.key !== "Tab") e.stopPropagation();
        }}
      >
        <div ref={list} role="tablist" aria-label="Canvas tabs">
          {tabs.items.map((t, i) => {
            const active = t.id === tabs.active;
            return (
              <div
                className="canvas-tab"
                key={t.id}
                data-current={active || undefined}
                data-comparing={t.id === tabs.compare || undefined}
              >
                {active && rename !== undefined ? (
                  <input
                    autoFocus
                    maxLength={60}
                    aria-label="Canvas tab name"
                    value={rename}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setRename(e.target.value)}
                    onBlur={() => {
                      c.rename(t.id, rename);
                      setRename(undefined);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        e.currentTarget.blur();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setRename(undefined);
                      }
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    role="tab"
                    tabIndex={active ? 0 : -1}
                    aria-selected={active}
                    aria-controls={active ? "active-canvas-tab" : undefined}
                    title={t.name + " · Double-click to rename"}
                    draggable={
                      !t.dashboard &&
                      !current.dashboard &&
                      tabs.items.length > 1
                    }
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData(
                        "application/x-manifold-canvas-tab",
                        t.id,
                      );
                      c.setDragging(t.id);
                    }}
                    onDragEnd={() => c.setDragging(undefined)}
                    onClick={() => {
                      if (!active) c.select(t.id);
                    }}
                    onDoubleClick={() => setRename(t.name)}
                    onKeyDown={(e) => {
                      if (e.key === "F2") {
                        e.preventDefault();
                        setRename(t.name);
                        return;
                      }
                      if (e.key === "Delete" && tabs.items.length > 1) {
                        e.preventDefault();
                        c.close(t.id);
                        requestAnimationFrame(() =>
                          focus(Math.min(i, tabs.items.length - 2)),
                        );
                        return;
                      }
                      const index =
                        e.key === "Home"
                          ? 0
                          : e.key === "End"
                            ? tabs.items.length - 1
                            : e.key === "ArrowLeft"
                              ? (i + tabs.items.length - 1) % tabs.items.length
                              : e.key === "ArrowRight"
                                ? (i + 1) % tabs.items.length
                                : -1;
                      if (index < 0) return;
                      e.preventDefault();
                      c.select(tabs.items[index].id);
                      focus(index);
                    }}
                  >
                    {t.dashboard ? (
                      <LayoutDashboard size={13} />
                    ) : t.id === tabs.compare ? (
                      <Columns2 size={13} />
                    ) : t.scope ? (
                      <Layers2 size={13} />
                    ) : null}
                    <span>{t.name}</span>
                  </button>
                )}
                {tabs.items.length > 1 && (
                  <button
                    aria-label={"Close canvas tab " + t.name}
                    title="Close tab"
                    className="canvas-tab-close"
                    onClick={() => c.close(t.id)}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <button
          aria-label="New canvas tab"
          title="New view of this canvas"
          onClick={() => c.add()}
        >
          <Plus size={16} />
        </button>
        <button
          aria-label="New dashboard"
          title="New dashboard of live model cards"
          onClick={c.openDashboard}
        >
          <LayoutDashboard size={15} />
        </button>
        {leftTools}
        <div className="canvas-tabs-spacer">
          {!gestureHint?.active && workflowRail}
          {gestureHint && (
            <span
              className="cs-gesture-hint"
              data-active={gestureHint.active || undefined}
              title={gestureHint.text}
            >
              {gestureHint.text}
            </span>
          )}
        </div>
        {live && (
          <button
            className="canvas-live"
            aria-label="Open live design"
            title="Live design"
            aria-pressed={!!live.panel}
            onClick={live.toggle}
          >
            <Activity size={15} />
            <span>Live design</span>
          </button>
        )}
        <button
          className="canvas-explore"
          title="Open Design Explorer"
          aria-label="Open Design Explorer"
          onClick={explore}
        >
          <ChartNoAxesCombined size={15} />
          <span>Design Explorer</span>
        </button>
        {!!candidates?.investigationCount && (
          <button
            aria-label="Open investigations"
            title="Open saved investigations"
            className="cs-toggle cs-investigate"
            aria-pressed={candidates.browsing}
            onClick={candidates.browse}
          >
            <BookOpen size={15} />
            <span>Investigations</span>{" "}
            <span>{candidates.investigationCount}</span>
          </button>
        )}
        {candidates && (
          <button
            aria-label="Candidates"
            aria-pressed={!!candidates.panel && !candidates.browsing}
            title="Compare saved designs and the current trial"
            className="cs-toggle"
            onClick={candidates.toggle}
          >
            <Columns3 size={14} /> Candidates <span>{candidates.count}</span>
          </button>
        )}
        <button
          aria-label="Rename canvas tab"
          title="Rename tab (F2)"
          onClick={() => setRename(name)}
        >
          <Pencil size={14} />
        </button>
        <button
          aria-label="Compare tabs"
          disabled={!!current.dashboard}
          aria-pressed={!!tabs.compare}
          title={
            tabs.compare
              ? "End comparison"
              : "Compare with the previous tab or drag a tab onto the canvas"
          }
          onClick={() => c.split()}
        >
          <Columns2 size={16} />
        </button>
      </div>
    </>
  );
}
