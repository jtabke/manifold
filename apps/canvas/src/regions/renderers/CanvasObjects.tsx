import { useState, type PointerEvent } from "react";
import {
  Code2,
  GripVertical,
  Link2,
  Maximize2,
  MoreHorizontal,
  X,
  ChevronDown,
  ArrowDown,
  ArrowRight,
  Ungroup,
  ListTree,
} from "lucide-react";
import { AreaEditor, type EditorProps } from "./AreaEditors";
import type { CanvasGroup, CanvasTool } from "../canvasScene";
import type { CanvasRect } from "../selection";
import type { Page, Point } from "../document";
import type { Projection } from "../worksheetProjection";
import { calculationSummary } from "../calculationSummary";
import "../styles/canvasObjects.css";
import "../styles/calculationGroup.css";
import { useLayoutGesture } from "../interaction/useLayoutGesture";
export function CanvasToolView({
  tool,
  accepted,
  complete,
  cancel,
  cancelVersion,
  zoom,
  hidden,
  editorProps,
  change,
  close,
  focus,
  detach,
  grouped,
}: {
  tool: CanvasTool;
  accepted: CanvasTool;
  complete: (tool: CanvasTool, before: CanvasTool) => void;
  cancel: () => void;
  cancelVersion: number;
  zoom: number;
  hidden: boolean;
  editorProps: Omit<EditorProps, "area">;
  change: (tool: CanvasTool) => void;
  close: () => void;
  focus: () => void;
  detach: () => void;
  grouped: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const layout = useLayoutGesture({
    geometry: tool,
    zoom,
    cancelVersion,
    minHeight: 180,
    cancel,
    complete: (geometry) => complete({ ...tool, ...geometry }, accepted),
  });
  const collapsed = tool.editor === "python" && tool.collapsed !== false;
  const label =
    tool.editor === "python"
      ? "Implementation"
      : tool.editor === "dependencies"
        ? "Relationships"
        : tool.editor === "response"
          ? "Response"
          : "Table";
  return (
    <section
      className="cs-tool"
      data-tool-id={tool.id}
      data-model-object={tool.object}
      data-artifact-id={tool.artifact}
      aria-label={`Canvas ${label.toLowerCase()}`}
      style={{
        left: layout.value.at.x,
        top: layout.value.at.y,
        width: layout.value.width,
        height: collapsed ? 40 : layout.value.height,
        display: hidden ? "none" : undefined,
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if ((e.target as Element).closest("input,textarea,[role=slider]"))
          e.stopPropagation();
      }}
      onPointerMove={layout.move}
      onPointerUp={layout.finish}
      onPointerCancel={layout.cancel}
      onLostPointerCapture={layout.cancel}
    >
      <header
        className="cs-tool-head"
        onDoubleClick={(e) => {
          if (!(e.target as Element).closest("button,select")) focus();
        }}
      >
        <button
          aria-label="Move canvas tool"
          className="cs-object-grip"
          onPointerDown={(e) => layout.start(e)}
        >
          <GripVertical size={15} />
        </button>
        {tool.editor === "python" ? (
          <Code2 size={14} />
        ) : tool.editor === "dependencies" ? (
          <Link2 size={14} />
        ) : null}
        <select
          aria-label="Artifact representation"
          value={tool.editor}
          onChange={(e) =>
            change({
              ...tool,
              collapsed: false,
              editor: e.target.value as CanvasTool["editor"],
            })
          }
        >
          <option value="python">Implementation</option>
          <option value="response" disabled={!tool.artifact}>
            Response
          </option>
          <option value="table" disabled={!tool.artifact}>
            Table
          </option>
          <option value="dependencies">Relationships</option>
        </select>
        {tool.editor === "python" && (
          <button
            aria-label={
              collapsed ? "Expand implementation" : "Collapse implementation"
            }
            onClick={() => change({ ...tool, collapsed: !collapsed })}
          >
            <ChevronDown size={14} />
          </button>
        )}
        <span className="cs-space" />
        <select
          className={tool.context ? "cs-pinned" : "cs-following"}
          aria-label="Canvas tool scenario"
          value={tool.context || "follow"}
          onChange={(e) =>
            change({
              ...tool,
              context: e.target.value === "follow" ? undefined : e.target.value,
            })
          }
        >
          <option value="follow">
            Following ·{" "}
            {
              editorProps.page.contexts.find(
                (c) => c.id === editorProps.page.active,
              )?.label
            }
          </option>
          {editorProps.page.contexts.map((c) => (
            <option value={c.id} key={c.id}>
              Pinned · {c.label}
            </option>
          ))}
        </select>
        <div className="cs-secondary">
          <button aria-label="Focus canvas tool" onClick={focus}>
            <Maximize2 size={14} />
          </button>
          <button
            aria-label="Canvas tool actions"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            <MoreHorizontal size={16} />
          </button>
          <button aria-label="Close canvas tool" onClick={close}>
            <X size={14} />
          </button>
        </div>
        {menu && (
          <div className="cs-tool-menu" role="menu">
            {grouped && (
              <button
                role="menuitem"
                onClick={() => {
                  detach();
                  setMenu(false);
                }}
              >
                Detach from group
              </button>
            )}
            <button
              role="menuitem"
              onClick={() => {
                focus();
                setMenu(false);
              }}
            >
              Focus
            </button>
            <button role="menuitem" onClick={close}>
              Close view
            </button>
          </div>
        )}
      </header>
      <div className="cs-tool-body" hidden={collapsed}>
        <AreaEditor
          {...editorProps}
          area={{
            id: tool.id,
            editor: tool.editor,
            weight: 1,
            object: tool.object,
            artifact: tool.artifact,
            context: tool.context,
          }}
        />
      </div>
      {!collapsed && (
        <button
          className="cs-tool-resize"
          aria-label="Resize canvas tool"
          onPointerDown={(e) => layout.start(e, true)}
        >
          ◢
        </button>
      )}
    </section>
  );
}
export function CanvasGroupView({
  page,
  projection,
  editCalculation,
  sectionHeaders,
  toggleSection,
  promote,
  group,
  bounds,
  compact,
  zoom,
  focus,
  collapse,
  ungroup,
  arrange,
  start,
  move,
  end,
}: {
  page: Page;
  projection: Projection;
  editCalculation?: () => void;
  sectionHeaders: readonly (CanvasRect & { id: string })[];
  toggleSection: (sectionId: string) => void;
  promote?: () => void;
  group: CanvasGroup;
  bounds: CanvasRect;
  compact: boolean;
  zoom: number;
  focus: () => void;
  collapse: () => void;
  ungroup: () => void;
  arrange: (layout: CanvasGroup["layout"]) => void;
  start: (e: PointerEvent) => void;
  move: (e: PointerEvent) => void;
  end: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const summary =
    compact && group.calculation
      ? calculationSummary(group, projection, page)
      : undefined;
  return (
    <div
      className={`cs-group ${compact ? "is-compact" : ""}`}
      data-group-id={group.id}
      data-calculation={group.calculation ? "" : undefined}
      aria-label="Canvas analysis group"
      style={{
        left: bounds.x - 12,
        top: Math.max(4, bounds.y - 40),
        width: `var(--gesture-width, ${summary ? 332 : compact ? 270 : bounds.width + 24}px)`,
        height: `var(--gesture-height, ${summary ? "auto" : compact ? "74px" : `${bounds.height + 52}px`})`,
      }}
      onDoubleClick={(e) => {
        if (!(e.target as Element).closest("button")) focus();
      }}
    >
      <header
        className="cs-group-head"
        style={{ fontSize: 12 / Math.min(1, zoom) }}
      >
        <button
          aria-label="Move canvas group"
          className="cs-object-grip"
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
        >
          <GripVertical size={14} />
        </button>
        <b>{group.name}</b>
        <small>
          {group.members.length} {group.calculation ? "rows" : "objects"}
        </small>
        <span className="cs-space" />
        {!compact && editCalculation && (
          <button
            className="cs-edit-sections"
            aria-label="Edit calculation sections"
            title="Edit sections and row descriptions"
            onClick={editCalculation}
          >
            <ListTree size={15} /> Sections
          </button>
        )}
        <button
          aria-label={compact ? "Expand canvas group" : "Collapse canvas group"}
          onClick={collapse}
        >
          <ChevronDown size={14} />
        </button>
        <div className="cs-secondary">
          <button aria-label="Focus canvas group" onClick={focus}>
            <Maximize2 size={14} />
          </button>
          <button aria-label="Group actions" onClick={() => setMenu(!menu)}>
            <MoreHorizontal size={15} />
          </button>
        </div>
        {menu && (
          <div className="cs-tool-menu" role="menu">
            <button
              role="menuitem"
              onClick={() => {
                arrange("row");
                setMenu(false);
              }}
            >
              <ArrowRight size={13} />
              Arrange in a row
            </button>
            <button
              role="menuitem"
              onClick={() => {
                arrange("stack");
                setMenu(false);
              }}
            >
              <ArrowDown size={13} />
              Arrange in a stack
            </button>
            <button role="menuitem" onClick={ungroup}>
              <Ungroup size={13} />
              Ungroup
            </button>
            {promote && (
              <button
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  promote();
                }}
              >
                Make model…
              </button>
            )}
          </div>
        )}
      </header>
      {summary && (
        <section
          className="cs-summary"
          aria-label="Calculation summary"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className="cs-summary-values">
            {(["inputs", "outputs"] as const).map((key) =>
              summary[key].length ? (
                <div key={key}>
                  <strong>{key === "inputs" ? "Inputs" : "Results"}</strong>
                  {summary[key].map(({ id, label, text, detail }) => (
                    <div key={id} title={detail} data-summary-row={id}>
                      <span>{label}</span>
                      <b>{text}</b>
                    </div>
                  ))}
                </div>
              ) : null,
            )}
          </div>
          <footer>
            <span>
              Checks ·{" "}
              {summary.checks.passed +
                summary.checks.failed +
                summary.checks.unavailable ===
              0 ? (
                "None"
              ) : (
                <>
                  <span className="cs-summary-pass">
                    {summary.checks.passed} passed
                  </span>
                  {" · "}
                  <span
                    className={
                      summary.checks.failed ? "cs-summary-fail" : undefined
                    }
                  >
                    {summary.checks.failed} failed
                  </span>
                  {!!summary.checks.unavailable && (
                    <span className="cs-summary-fail">
                      {" "}
                      · {summary.checks.unavailable} unavailable
                    </span>
                  )}
                </>
              )}
            </span>
            <button type="button" onClick={collapse}>
              Show work
            </button>
          </footer>
        </section>
      )}
      {sectionHeaders.map((header, index) => {
        const section = group.calculation?.sections[index];
        if (!section || header.id !== section.id) return null;
        return (
          <button
            type="button"
            key={section.id}
            className="cs-section"
            data-section-id={section.id}
            aria-expanded={!section.collapsed}
            aria-label={`${section.collapsed ? "Expand" : "Collapse"} section ${section.name}`}
            title={section.name}
            style={{
              top: header.y - Math.max(4, bounds.y - 40) - 1,
              height: header.height,
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              toggleSection(section.id);
            }}
          >
            <ChevronDown size={15} />
            <span>{section.name}</span>
            <small>{section.members.length}</small>
          </button>
        );
      })}
    </div>
  );
}
export type SpatialDrag = {
  id: string;
  start: Point;
  members: Record<string, Point>;
  client: Point;
  group?: boolean;
  multiple?: boolean;
  moved: boolean;
};
