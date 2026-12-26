import {
  Activity,
  Code2,
  Compass,
  Cpu,
  Database,
  GitBranch,
  LayoutGrid,
  Presentation,
  Search,
  X,
  Zap,
} from "lucide-react";
import type { Page } from "../document";
import { project } from "../document";
import { display } from "../../notebook/math";
import { modelPath } from "../models";
import {
  commandSubject,
  type CanvasCommand,
  type CommandContext,
} from "../interaction/commands";
import { concepts } from "./paletteConcepts";

export type StudioPaletteActions = {
  onJointSolve?: () => void;
  onTidyCanvas?: () => void;
  onToggleReview?: () => void;
  onSwitchScenario?: (id: string) => void;
  onOpenDsl?: () => void;
  onOpenStudy?: () => void;
  onOpenCompute?: () => void;
  reviewMode?: boolean;
};

type Props = {
  palette: "slash" | "search";
  query: string;
  setQuery: (query: string) => void;
  setPalette: (mode: "slash" | "search" | undefined) => void;
  close: () => void;
  addConcept: (name: string) => void;
  requestedConnection?: CanvasCommand;
  requestedPlot?: CanvasCommand;
  selectedContext: CommandContext;
  scopeLabel: string;
  page: Page;
  p: ReturnType<typeof project>;
  paletteCommands: CanvasCommand[];
  recentCommands: string[];
  executeCommand: (command: CanvasCommand) => void;
  enterModel: (id: string) => void;
  revealRegion: (id: string) => void;
  regionOwner: (id: string) => string | undefined;
  studioActions?: StudioPaletteActions;
};
export function CommandPalette({
  palette,
  query,
  setQuery,
  setPalette,
  close,
  addConcept,
  requestedConnection,
  requestedPlot,
  selectedContext,
  scopeLabel,
  page,
  p,
  paletteCommands,
  recentCommands,
  executeCommand,
  enterModel,
  revealRegion,
  regionOwner,
  studioActions,
}: Props) {
  const qLower = query.trim().toLowerCase();
  const quickStudioItems = [
    ...(studioActions?.onJointSolve
      ? [
          {
            id: "studio.solve",
            label: "Run Unified Joint Solve",
            hint: "Verify Math + 2D + ODE + Corners and compute minimum-norm fix",
            icon: <Zap size={13} />,
            run: studioActions.onJointSolve,
          },
        ]
      : []),
    ...(studioActions?.onOpenDsl
      ? [
          {
            id: "studio.dsl",
            label: "Open Live System DSL (Code ↔ Canvas)",
            hint: "Inspect, edit, and round-trip declarative System DSL directly with the canvas",
            icon: <Code2 size={13} />,
            run: studioActions.onOpenDsl,
          },
        ]
      : []),
    ...(studioActions?.onOpenStudy
      ? [
          {
            id: "studio.study",
            label: "Open Unified Study (Pareto / Yield / Variants)",
            hint: "Run multi-objective Pareto sweeps, Monte Carlo yield, and variant trade studies",
            icon: <Compass size={13} />,
            run: studioActions.onOpenStudy,
          },
        ]
      : []),
    ...(studioActions?.onOpenCompute
      ? [
          {
            id: "studio.compute",
            label: "Open External Compute Adapters",
            hint: "Run verified external compute adapters (FEA/CFD/Python/SPICE) into live equations",
            icon: <Cpu size={13} />,
            run: studioActions.onOpenCompute,
          },
        ]
      : []),
    ...(studioActions?.onTidyCanvas
      ? [
          {
            id: "studio.tidy",
            label: "Tidy System Layout",
            hint: "Arrange Inputs, Equations, Catalogs & Live Cards into clean zones",
            icon: <LayoutGrid size={13} />,
            run: studioActions.onTidyCanvas,
          },
        ]
      : []),
    ...(studioActions?.onToggleReview
      ? [
          {
            id: "studio.review",
            label: studioActions.reviewMode
              ? "Exit Executive Review Mode"
              : "Enter Executive Review Mode",
            hint: "Hide authoring chrome while keeping scenarios & live charts interactive (P)",
            icon: <Presentation size={13} />,
            run: studioActions.onToggleReview,
          },
        ]
      : []),
    ...(studioActions?.onSwitchScenario && page.contexts.length > 1
      ? page.contexts.map((c) => ({
          id: `studio.corner.${c.id}`,
          label: `Switch Corner → ${c.label}`,
          hint:
            c.id === page.active
              ? "Active operating corner"
              : "Switch active corner scenario with live ghost overlays",
          icon: <GitBranch size={13} />,
          run: () => studioActions.onSwitchScenario!(c.id),
        }))
      : []),
  ].filter(
    (item) =>
      !qLower || `${item.label} ${item.hint}`.toLowerCase().includes(qLower),
  );
  const commandItem = (command: CanvasCommand) => (
    <button
      className="er-command-item"
      key={command.key}
      aria-label={command.label}
      data-command-id={command.id}
      data-command-key={command.key}
      disabled={!!command.unavailable}
      title={`${command.preview} · ${command.undo.description}`}
      onClick={() => executeCommand(command)}
    >
      <b>{command.label}</b>
      <span>
        {command.unavailable ||
          (recentCommands.includes(command.key) ? "Recently used · " : "") +
            command.preview}
      </span>
    </button>
  );

  return (
    <div className="er-scrim" onMouseDown={close}>
      <section
        className="er-palette"
        data-canvas-controls=""
        aria-label={
          palette === "slash" ? "Add to canvas" : "Objects and commands"
        }
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (
            e.key === "Escape" &&
            !e.nativeEvent.isComposing &&
            e.keyCode !== 229
          ) {
            e.preventDefault();
            e.stopPropagation();
            close();
            return;
          }
          if (
            !["ArrowUp", "ArrowDown"].includes(e.key) ||
            e.nativeEvent.isComposing ||
            e.keyCode === 229
          )
            return;
          const items = [
            ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
              ".er-command-item:not(:disabled)",
            ),
          ];
          if (!items.length) return;
          e.preventDefault();
          e.stopPropagation();
          const active = items.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          const next =
            active === -1
              ? e.key === "ArrowDown"
                ? 0
                : items.length - 1
              : (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) %
                items.length;
          items[next].focus();
        }}
      >
        <header>
          <Search size={16} />
          <input
            aria-label="Search commands"
            autoFocus
            placeholder={
              palette === "slash"
                ? "Write, import, or plot…"
                : "Find a quantity or action…"
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") {
                e.preventDefault();
                const first = e.currentTarget
                  .closest("section")
                  ?.querySelector<HTMLButtonElement>(
                    ".er-command-item:not(:disabled)",
                  );
                first?.click();
              }
            }}
          />
          <button aria-label="Close commands" onClick={close}>
            <X size={15} />
          </button>
        </header>
        {palette === "slash" ? (
          <>
            <small className="er-palette-caption">Add to canvas</small>
            {concepts
              .filter(([name]) =>
                ["Equation", "Note", "Data", "Plot"].includes(name),
              )
              .filter(([name, description]) =>
                (name + description)
                  .toLowerCase()
                  .includes(query.toLowerCase()),
              )
              .map(([name, description]) => (
                <button
                  className="er-command-item"
                  key={name}
                  onClick={() => {
                    setPalette(undefined);
                    addConcept(name);
                  }}
                >
                  <b>{name}</b>
                  <span>{description}</span>
                </button>
              ))}
          </>
        ) : (
          <>
            {requestedConnection && commandItem(requestedConnection)}
            {requestedPlot && commandItem(requestedPlot)}
            <p className="er-command-context" aria-label="Command context">
              {commandSubject(selectedContext)} · {scopeLabel} ·{" "}
              {
                page.contexts.find((context) => context.id === page.active)
                  ?.label
              }
            </p>
            {qLower && paletteCommands.map(commandItem)}
            {quickStudioItems.length > 0 && (
              <>
                <small className="er-palette-caption">Engineering Studio</small>
                {quickStudioItems.map((item) => (
                  <button
                    className="er-command-item er-command-rich"
                    key={item.id}
                    data-studio-command={item.id}
                    onClick={() => {
                      setPalette(undefined);
                      item.run();
                    }}
                  >
                    <span className="er-cmd-icon">{item.icon}</span>
                    <span className="er-cmd-text">
                      <b>{item.label}</b>
                      <span>{item.hint}</span>
                    </span>
                  </button>
                ))}
              </>
            )}
            {!qLower && page.regions.length > 0 && (
              <small className="er-palette-caption">Live System Objects</small>
            )}
            {(page.models || [])
              .filter((m) => m.name.toLowerCase().includes(qLower))
              .map((m) => (
                <button
                  className="er-command-item"
                  key={m.id}
                  onClick={() => {
                    setPalette(undefined);
                    enterModel(m.id);
                  }}
                >
                  <b>{m.name}</b>
                  <span>Model · {m.members.length} objects</span>
                </button>
              ))}
            {page.regions
              .filter(
                (r) =>
                  (r.liveView || r.data) &&
                  `${r.liveView?.title || ""} ${r.data?.name || ""}`
                    .toLowerCase()
                    .includes(qLower),
              )
              .map((r) => (
                <button
                  className="er-command-item er-command-rich"
                  key={r.id}
                  onClick={() => {
                    setPalette(undefined);
                    revealRegion(r.id);
                  }}
                >
                  <span className="er-cmd-icon">
                    {r.liveView ? (
                      <Activity size={13} />
                    ) : (
                      <Database size={13} />
                    )}
                  </span>
                  <span className="er-cmd-text">
                    <b>{r.liveView?.title || r.data?.name}</b>
                    <span>
                      {r.liveView
                        ? `Live engineering view · ${r.liveView.panels.map((pn) => pn.kind).join(", ")}`
                        : `CSV dataset`}
                    </span>
                  </span>
                </button>
              ))}
            {page.regions
              .filter(
                (r) =>
                  !(r.liveView || r.data) &&
                  r.text &&
                  `${p.statements.get(r.id)?.name || ""} ${r.label || ""} ${r.text}`
                    .toLowerCase()
                    .includes(qLower),
              )
              .map((r) => {
                const st = p.statements.get(r.id);
                const val = st?.name ? p.solved.values.get(st.name) : undefined;
                const cond = p.solved.constraints.get(r.id);
                return (
                  <button
                    className="er-command-item er-command-rich"
                    key={r.id}
                    onClick={() => {
                      setPalette(undefined);
                      revealRegion(r.id);
                    }}
                  >
                    <span className="er-cmd-text">
                      <b>{st?.name || "Thought"}</b>
                      <span>
                        {p.texts[r.id]}
                        {regionOwner(r.id) &&
                          ` · ${modelPath(page, regionOwner(r.id))
                            .map((m) => m.name)
                            .join(" / ")}`}
                      </span>
                    </span>
                    {cond ? (
                      <span
                        className="er-cmd-badge"
                        data-pass={cond.pass ? "true" : "false"}
                      >
                        {cond.pass ? "Pass" : "Fail"}
                      </span>
                    ) : val ? (
                      <span className="er-cmd-val">{display(val)}</span>
                    ) : null}
                  </button>
                );
              })}
            {!qLower && paletteCommands.length > 0 && (
              <>
                <small className="er-palette-caption">Canvas Commands</small>
                {paletteCommands.map(commandItem)}
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
