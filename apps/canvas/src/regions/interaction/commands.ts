/** A bounded command contract shared by toolbar, marking, context and search. */
import { canArrangeCalculation } from "../calculationGroup.ts";
import { plotChoices } from "../linking.ts";
import {
  type Page,
  type Projection,
  type ConnectionEdit,
} from "../document.ts";
import {
  artifactRangeLabel,
  makeArtifact,
  type Artifact,
} from "../artifacts.ts";

export type CommandKind =
  | "canvas"
  | "equation"
  | "quantity"
  | "result"
  | "term"
  | "dataset"
  | "plot"
  | "model"
  | "note"
  | "selection";
export type Intent = "edit" | "explore" | "connect" | "inspect";
export type CommandSelection = {
  owner: string;
  kind: "result" | "term" | "plot";
  symbol?: string;
  view?: string;
  definition?: string;
};
export type CommandTarget = {
  kind: CommandKind;
  id?: string;
  owner?: string;
  symbol?: string;
  view?: string;
  ids?: string[];
};
type SimpleOperation =
  | "design.live"
  | "selection.copy-png"
  | "selection.save-png"
  | "definition.edit"
  | "mathematics.enable"
  | "mathematics.enable-v3"
  | "quantity.vary"
  | "quantity.trace"
  | "quantity.trace-values"
  | "quantity.pin-result"
  | "context.compare"
  | "response.toggle-math"
  | "response.create-model"
  | "dataset.inspect"
  | "dataset.connect"
  | "dataset.collapse"
  | "model.enter"
  | "model.open-tab"
  | "model.detail"
  | "model.toggle-fold"
  | "selection.fold-model"
  | "selection.arrange-calculation"
  | "selection.organize"
  | "selection.group"
  | "selection.model"
  | "canvas.write"
  | "canvas.fit"
  | "canvas.new"
  | "model.author"
  | "model.spring"
  | "model.scale"
  | "data.import"
  | "view.create"
  | "reference.add"
  | "canvas.undo"
  | "search.open"
  | "help.shortcuts"
  | "overlay.dependencies"
  | "overlay.requirements"
  | "canvas.stack"
  | "canvas.evaluate"
  | "history.open"
  | "workspace.open"
  | "workspace.export"
  | "workspace.download"
  | "workspace.export-json-canvas"
  | "workspace.organize"
  | "workspace.dashboard"
  | "workspace.new-tab"
  | "workspace.compare-tabs"
  | "workspace.cleanup"
  | "system.explore"
  | "marking.open";
export type CommandRequest = { target: CommandTarget } & (
  | { operation: SimpleOperation }
  | { operation: "selection.fit"; ids: readonly string[] }
  | {
      operation: "response.plot";
      input: string;
      output: string;
    }
  | { operation: "response.choose-plot"; source: string }
  | {
      operation: "response.checked-plot";
      input: string;
      output: string;
      request?: string;
    }
  | {
      operation: "definition.code" | "response.open" | "dataset.visualize";
      view: string;
    }
  | {
      operation: "quantity.connect";
      connection?: ConnectionEdit;
      symbol?: string;
    }
);
type CommandOperation = CommandRequest["operation"];

/** Incomplete discovery parameters never become an executable request. */
function commandRequest(
  operation: CommandOperation,
  target: CommandTarget,
  parameters: {
    input?: string;
    output?: string;
    view?: string;
    frameIds?: readonly string[];
  },
): CommandRequest | undefined {
  switch (operation) {
    case "selection.fit":
      return parameters.frameIds?.length
        ? { operation, target, ids: parameters.frameIds }
        : undefined;
    case "response.plot":
    case "response.checked-plot":
      return parameters.input && parameters.output
        ? {
            operation,
            target,
            input: parameters.input,
            output: parameters.output,
          }
        : undefined;
    case "response.choose-plot":
      return target.id ? { operation, target, source: target.id } : undefined;
    case "mathematics.enable":
    case "mathematics.enable-v3":
      return target.id ? { operation, target } : undefined;
    case "definition.code":
    case "response.open":
    case "dataset.visualize":
      return parameters.view
        ? { operation, target, view: parameters.view }
        : undefined;
    case "quantity.connect":
      return { operation, target };
    default:
      return { operation, target };
  }
}
export type CanvasCommand = {
  id: string;
  key: string;
  target: CommandTarget;
  targets: CommandKind[];
  label: string;
  toolbarLabel?: string;
  icon: string;
  intent?: Intent;
  keywords: string[];
  unavailable?: string;
  parameters: Record<string, string | string[]>;
  preview: string;
  undo: {
    kind: "document" | "view" | "navigation" | "none";
    description: string;
  };
  run: () => void;
};
/** Describes reversal; it never executes or changes engineering state. */
const undoEffect = (
  kind: CanvasCommand["undo"]["kind"],
  description: string,
): CanvasCommand["undo"] => ({ kind, description });
export type CommandContext = {
  page: Page;
  projection: Projection;
  target: CommandTarget;
  artifacts: readonly Artifact[];
  columns: number[];
  previewActive: boolean;
  canVary: boolean;
  collapsed: boolean;
  canUndo: boolean;
  supportsArtifacts: boolean;
  fitSelectionIds?: readonly string[];
};

export function commandTarget(
  p: Projection,
  selected?: string,
  detail?: CommandSelection,
  ids: string[] = [],
  isDataset = false,
  isModel = false,
): CommandTarget {
  if (ids.length > 1) return { kind: "selection", ids: [...ids] };
  if (!selected) return { kind: "canvas" };
  if (detail?.owner === selected) {
    if (detail.kind === "term") {
      const source =
        detail.symbol &&
        (p.bindings[selected]?.[detail.symbol] ||
          (p.sources[detail.symbol]?.length === 1
            ? p.sources[detail.symbol][0]
            : undefined));
      return {
        kind: "term",
        owner: selected,
        id: source || undefined,
        symbol: detail.symbol,
      };
    }
    return {
      kind: detail.kind,
      id: detail.definition || selected,
      owner: selected,
      view: detail.view,
    };
  }
  return {
    kind: isDataset
      ? "dataset"
      : isModel
        ? "model"
        : p.kinds[selected] === "quantity"
          ? "quantity"
          : p.statements.has(selected) || p.kinds[selected] === "draft"
            ? "equation"
            : "note",
    id: selected,
    owner: selected,
  };
}

export function commandSubject({
  target,
  projection: p,
  page,
  artifacts,
}: CommandContext) {
  const indexed = page.regions.find((r) => r.id === target.id)?.indexedCsv;
  if (indexed) return "Dataset " + indexed.name;
  if (page.regions.some((r) => r.id === target.id && r.liveView))
    return "Live view";
  const name = target.id && p.statements.get(target.id)?.name;
  if (target.kind === "term")
    return `Term ${target.symbol} in ${p.statements.get(target.owner!)?.name || "equation"}`;
  if (target.kind === "plot") {
    const a =
      artifacts.find((a) => a.id === target.view) ||
      page.plots.find((plot) => plot.id === target.view);
    return `Plot ${name || "response"}${a ? ` against ${p.statements.get(a.input)?.name || "input"}` : ""}`;
  }
  if (target.kind === "selection") return `${target.ids?.length} selected`;
  if (target.kind === "dataset")
    return `Dataset ${page.regions.find((r) => r.id === target.id)?.data?.name || "unavailable"}`;
  if (target.kind === "model")
    return `Model ${page.models?.find((m) => m.id === target.id)?.name || "unavailable"}`;
  return target.kind === "canvas"
    ? "Canvas"
    : `${target.kind[0].toUpperCase()}${target.kind.slice(1)}${name ? ` ${name}` : ""}`;
}

export function resolveCommands(
  c: CommandContext,
  execute: (request: CommandRequest) => void,
): CanvasCommand[] {
  const { target: t, projection: p, page } = c;
  const commands: CanvasCommand[] = [];
  const definition = t.id && p.statements.get(t.id);
  const resolved =
    !!definition &&
    !p.errors.has(t.id!) &&
    p.solved.values.has(definition.name);
  const add = (
    id: CommandOperation,
    label: string,
    icon: string,
    intent: Intent | undefined,
    options: {
      toolbar?: string;
      frameIds?: readonly string[];
      unavailable?: string;
      input?: string;
      output?: string;
      view?: string;
      operation?: CommandOperation;
      preview?: string;
      undo?: CanvasCommand["undo"];
      keywords?: string[];
    } = {},
  ) => {
    const request = commandRequest(options.operation || id, t, options);
    const unavailable =
      options.unavailable ||
      (!request ? "Required command inputs are unavailable." : undefined);
    commands.push({
      id,
      key: [
        id,
        t.kind,
        t.id || t.owner || "canvas",
        options.output || "",
        options.input || "",
        options.view || "",
      ].join(":"),
      target: t,
      targets: [t.kind],
      label,
      toolbarLabel: options.toolbar,
      icon,
      intent,
      keywords: [
        label,
        options.toolbar || "",
        t.symbol || "",
        definition ? definition.name : "",
        ...(options.keywords || []),
      ],
      unavailable,
      parameters: {
        ...(t.id ? { target: t.id } : {}),
        ...(t.ids ? { targets: t.ids } : {}),
        ...(options.input ? { input: options.input } : {}),
        ...(options.output ? { output: options.output } : {}),
        ...(options.view ? { view: options.view } : {}),
      },
      preview: options.preview || label,
      undo:
        options.undo ||
        undoEffect(
          "navigation",
          "Changes selection or view; engineering definitions remain unchanged.",
        ),
      run: () => {
        if (!unavailable && request) execute(request);
      },
    });
  };
  const editUndo: CanvasCommand["undo"] = undoEffect(
    "document",
    "Undo restores the previous committed definition or value.",
  );
  const missing = !t.id
    ? `Define ${t.symbol || "the quantity"} before using this command.`
    : undefined;
  if (page.regions.some((r) => r.id === t.id && r.liveView)) {
    add("selection.fit", "Fit view", "focus", undefined, { frameIds: [t.id!] });
  } else if (
    ["equation", "quantity", "term", "result", "plot", "note"].includes(t.kind)
  ) {
    const bound = page.regions.some((r) => r.id === t.id && r.indexedBinding);
    const editLabel =
      t.kind === "term"
        ? `Edit definition of ${t.symbol}`
        : t.kind === "quantity"
          ? "Edit value"
          : t.kind === "plot"
            ? "Edit source equation"
            : "Edit equation";
    if (bound)
      add("definition.edit", "Show source analysis", "inspect", "edit", {
        toolbar: "Source",
      });
    else
      add(
        "definition.edit",
        t.kind === "note" ? "Edit note" : editLabel,
        "edit",
        "edit",
        {
          toolbar:
            t.kind === "plot"
              ? "Edit source"
              : t.kind === "result"
                ? undefined
                : t.kind === "term"
                  ? "Edit definition"
                  : t.kind === "quantity"
                    ? "Edit value"
                    : "Edit",
          unavailable: missing,
          undo: editUndo,
        },
      );
    const livePlot =
      t.kind === "plot" && page.plots.find((plot) => plot.id === t.view);
    if (livePlot) {
      add(
        "response.create-model",
        "Create model from plot",
        "model",
        undefined,
        {
          view: livePlot.id,
          toolbar: "Create model",
          keywords: ["fold", "group", "inputs", "response", "encapsulate"],
          preview:
            "Review the inputs, outputs and checks before folding this plot and its calculations into a live model.",
          undo: undoEffect(
            "document",
            "Undo restores the plot and its original worksheet layout.",
          ),
        },
      );
      add(
        "response.toggle-math",
        livePlot.mathFolded ? "Show plot math" : "Fold plot math",
        "layers",
        undefined,
        {
          view: livePlot.id,
          keywords: [
            "hide",
            "show",
            "equations",
            "collapse",
            "expand",
            "formulas",
          ],
          preview:
            "Toggle resolved supporting equations on the canvas. Inputs remain editable.",
          undo: undoEffect(
            "document",
            "Undo restores the previous plot presentation.",
          ),
        },
      );
    }
    if (t.kind !== "note") {
      const scalar =
        (t.kind === "quantity" || t.kind === "term") &&
        t.id &&
        p.kinds[t.id] === "quantity";
      if (scalar && !bound)
        add("quantity.vary", "Vary input", "vary", "explore", {
          toolbar: "Vary",
          unavailable: !c.canVary
            ? "This definition has no editable resolved scalar input."
            : undefined,
          preview:
            "Preview a bound value and its consequences; accept, keep an alternative or cancel without changing the baseline.",
          undo: editUndo,
        });
      const region = t.id ? page.regions.find((r) => r.id === t.id) : undefined;
      if (region && region.mathVersion !== 3)
        add(
          "mathematics.enable-v3",
          "Use scientific math (v3)",
          "edit",
          undefined,
          {
            preview:
              "Explicitly change this equation’s function/constant rules. Existing saved calculations retain their original interpretation. Undo restores the old rules.",
            undo: editUndo,
            keywords: ["math", "functions", "scientific", "upgrade"],
          },
        );
      // Keep the original v2 command available for historical source.
      if (region && !region.mathVersion)
        add(
          "mathematics.enable",
          "Use scientific math (v2)",
          "edit",
          undefined,
          {
            preview:
              "Explicitly opt this equation into the fixed v2 rules. Undo restores its earlier interpretation.",
            undo: editUndo,
            keywords: ["math", "scientific", "v2", "upgrade"],
          },
        );
      const choices = t.id ? plotChoices(page, t.id) : [];
      const sole = choices.length === 1 ? choices[0] : undefined;
      add(
        "response.plot",
        "Plot response",
        "plot",
        scalar ? undefined : "explore",
        {
          toolbar: ["equation", "result", "plot"].includes(t.kind)
            ? "Plot"
            : undefined,
          operation: sole ? "response.plot" : "response.choose-plot",
          input: sole?.input,
          output: sole?.output,
          unavailable: c.previewActive
            ? "Accept or revert the current preview before plotting."
            : !choices.length
              ? missing ||
                (p.errors.get(t.id!)
                  ? `Resolve the calculation: ${p.errors.get(t.id!)}`
                  : "A resolved equation and an assigned input are required to plot a response.")
              : undefined,
          preview: sole
            ? "Create a live plot from the worksheet definitions."
            : "Choose which assigned input to vary in a live response plot.",
          undo: undoEffect("document", "Undo removes the live response plot."),
          keywords: ["explore", "visualize", "live", "compare", "multi-line"],
        },
      );
      const relatedArtifacts = c.artifacts.filter(
        (a) => a.output === t.id || a.input === t.id,
      );
      const pairs = relatedArtifacts.map(
        (a) =>
          `${p.statements.get(a.output)?.name || a.output} / ${p.statements.get(a.input)?.name || a.input}`,
      );
      for (const [index, artifact] of relatedArtifacts.entries()) {
        const pair = pairs[index];
        const response =
          pairs.filter((label) => label === pair).length > 1
            ? `${pair} · ${artifactRangeLabel(artifact)} · Run ${index + 1}`
            : pair;
        add(
          "response.open",
          `Open checked response plot (${response})`,
          "plot",
          undefined,
          { view: artifact.id, keywords: ["plot", "response", "open"] },
        );
        add(
          "definition.code",
          relatedArtifacts.length === 1
            ? "Inspect computation"
            : `Inspect computation (${response})`,
          "code",
          undefined,
          { view: artifact.id, keywords: ["Python"] },
        );
      }
      add("quantity.connect", "Connect", "connect", "connect", {
        unavailable: missing,
        preview:
          "Open connection choices and review their meaning, units and scope before acceptance.",
        undo: undoEffect(
          "document",
          "Opening the review changes nothing; Undo reverses an accepted connection.",
        ),
      });
      add(
        "quantity.trace",
        t.kind === "quantity"
          ? "Find uses"
          : ["result", "plot"].includes(t.kind)
            ? "Inspect source"
            : "Trace",
        "inspect",
        "inspect",
        {
          toolbar:
            t.kind === "equation"
              ? "Trace"
              : t.kind === "quantity"
                ? "Find uses"
                : t.kind === "term"
                  ? "Find uses"
                  : ["result", "plot"].includes(t.kind)
                    ? "Inspect source"
                    : undefined,
          unavailable: missing,
          keywords: ["inspect", "trace", "source", "uses"],
        },
      );
      if (definition && t.kind !== "plot")
        add("quantity.pin-result", "Pin in Results", "inspect", undefined, {
          keywords: ["watch", "pin", "result", "requirement"],
          preview:
            "Keep this value or requirement in the Results panel while working elsewhere.",
        });
      if (t.kind !== "plot" || livePlot)
        add("quantity.trace-values", "Trace values", "inspect", undefined, {
          toolbar: livePlot ? "Trace" : undefined,
          unavailable: !p.statements.has(
            (t.kind === "term" ? t.owner : t.id) ?? "",
          )
            ? "Choose a parsed worksheet expression to trace."
            : undefined,
          preview: "Follow scalar definitions to the terms that use them.",
          keywords: ["values", "dependencies", "inputs", "uses"],
        });
      add("context.compare", "Try alternative", "compare", undefined, {
        toolbar: ["result", "plot"].includes(t.kind) ? "Compare" : undefined,
        unavailable: c.previewActive
          ? "Accept or revert the current preview first."
          : !resolved
            ? "Resolve the selected calculation before comparing assumptions."
            : !page.regions.some(
                  (r) => p.kinds[r.id] === "quantity" && !p.errors.has(r.id),
                )
              ? "Define an input before comparing alternatives."
              : undefined,
        preview:
          "Preserve the current assumptions and create a separate alternative.",
        undo: undoEffect(
          "document",
          "Undo removes the newly created alternative.",
        ),
        keywords: ["compare", "scenario", "original"],
      });
    }
  } else if (page.regions.some((r) => r.id === t.id && r.indexedCsv)) {
    add("selection.fit", "Fit view", "focus", undefined, { frameIds: [t.id!] });
    add(
      "dataset.collapse",
      c.collapsed ? "Expand data" : "Collapse data",
      "layers",
      "edit",
    );
  } else if (t.kind === "dataset") {
    add("dataset.inspect", "Inspect data", "inspect", "inspect", {
      toolbar: "Inspect",
    });
    add("dataset.connect", "Connect data", "connect", "connect", {
      toolbar: "Connect",
      unavailable: !c.columns.length
        ? "Select data columns before connecting them to an equation."
        : undefined,
      preview:
        "Review column mappings, units and paired record scope before accepting.",
      undo: undoEffect(
        "document",
        "Undo reverses an accepted data relationship.",
      ),
    });
    const relation = page.dataRelations?.find((r) => r.dataset === t.id);
    add("dataset.visualize", "Visualize calculated data", "plot", "explore", {
      toolbar: "Visualize",
      unavailable: !relation
        ? "Connect columns to an equation before visualizing its calculated response."
        : undefined,
      view: relation?.id,
    });
    add(
      "dataset.collapse",
      c.collapsed ? "Expand data" : "Collapse data",
      "layers",
      "edit",
    );
  } else if (t.kind === "model") {
    add("model.enter", "Enter model", "enter", "edit");
    add("model.open-tab", "Open model in new tab", "layers", undefined, {
      undo: undoEffect("navigation", "Close the tab to return."),
    });
    const folded = page.models?.find((m) => m.id === t.id)?.presentation
      ?.folded;
    add(
      "model.toggle-fold",
      folded ? "Expand model" : "Fold model",
      "layers",
      folded ? "inspect" : undefined,
      {
        keywords: ["compact", "collapse", "expand", "ports"],
        preview: folded
          ? "Return to the model interface."
          : "Keep the main result, key inputs and checks on the canvas.",
        undo: undoEffect(
          "document",
          "Undo restores the previous model presentation.",
        ),
      },
    );
    if (!folded) add("model.detail", "Show detail", "layers", "inspect");
    add("canvas.fit", "Fit all", "focus", "explore", {
      keywords: ["fit canvas", "fit page", "zoom"],
    });
  } else if (t.kind === "selection") {
    add("selection.organize", "Organize", "organize", "edit", {
      undo: undoEffect("document", "Undo restores the previous arrangement."),
    });
    if (canArrangeCalculation(p, t.ids ?? []))
      add(
        "selection.arrange-calculation",
        "Arrange calculation",
        "organize",
        undefined,
        {
          preview:
            "Stack inputs, equations and checks in dependency order and move them as a group.",
          keywords: ["equations", "align", "group", "dependencies"],
          undo: undoEffect(
            "document",
            "Undo restores the original groups and positions.",
          ),
        },
      );
    add("selection.group", "Group", "group", undefined, {
      undo: undoEffect(
        "view",
        "Detach the visual group to restore independent arrangement.",
      ),
    });
    add("selection.fold-model", "Fold into model", "model", undefined, {
      preview: "Review inputs and outputs, then fold this work into one model.",
      keywords: ["compact", "collapse", "equations"],
      undo: undoEffect(
        "document",
        "Undo restores the original worksheet layout.",
      ),
    });
    add("selection.model", "Make model", "model", undefined, {
      preview:
        "Review the proposed model boundary and interface before creating it.",
      undo: undoEffect("document", "Undo reverses model creation."),
    });
    add("quantity.connect", "Connect", "connect", "connect", {
      unavailable: !t.ids?.some((id) => p.statements.has(id))
        ? "Select mathematical quantities to connect."
        : undefined,
    });
  } else {
    add("canvas.write", "Write here", "edit", "edit", { undo: editUndo });
    add("data.import", "Import CSV", "import", "explore", {
      undo: undoEffect("document", "Undo removes the imported source."),
    });
    add("reference.add", "Add reference", "reference", "connect", {
      undo: editUndo,
    });
    add("canvas.fit", "Fit all", "focus", "inspect", {
      keywords: ["fit canvas", "fit page", "zoom"],
    });
  }
  if (
    t.kind === "canvas" ||
    t.kind === "selection" ||
    page.regions.some((r) => r.id === t.id) ||
    page.plots.some((q) => q.id === t.view)
  )
    add("view.create", "Create live view", "layers", undefined, {
      keywords: [
        "compose",
        "combine",
        "panels",
        "table",
        "charts",
        "join",
        "transform",
      ],
      preview:
        "Arrange linked panels on the canvas. The sources stay in place.",
      undo: undoEffect("document", "Undo removes the live view."),
    });
  if (
    c.fitSelectionIds?.length &&
    !commands.some((item) => item.id === "selection.fit")
  )
    add("selection.fit", "Fit selection", "focus", undefined, {
      frameIds: c.fitSelectionIds,
      preview:
        "Frame the selected objects without changing the worksheet or Undo history.",
      keywords: ["zoom", "frame"],
    });
  if (t.kind !== "canvas") {
    for (const [operation, label] of [
      ["selection.copy-png", "Copy as PNG"],
      ["selection.save-png", "Save as PNG…"],
    ] as const)
      add(operation, label, "image", undefined, {
        preview:
          operation === "selection.copy-png"
            ? "Copy a tightly cropped PNG of the selection on a white or dark background."
            : "Download a tightly cropped PNG of the selection with a transparent background.",
        undo: undoEffect("none", "Export changes no saved work or history."),
        keywords: [
          "image",
          operation === "selection.copy-png" ? "clipboard" : "transparent",
          "background",
          "screenshot",
          "export",
        ],
      });
  }
  if (
    (t.kind === "plot" && t.view) ||
    (t.kind === "model" && t.id) ||
    (resolved && ["equation", "quantity", "term", "result"].includes(t.kind))
  )
    add("design.live", "Live design", "plot", undefined, {
      keywords: ["optimize", "map", "tradeoffs", "study"],
      preview: "Explore driving inputs and limits in a temporary study.",
      unavailable: c.previewActive
        ? "Finish the active preview first."
        : undefined,
      undo: undoEffect(
        "navigation",
        "Close Live design to discard the preview.",
      ),
    });
  if (t.kind !== "canvas")
    add("canvas.write", "Write below", "edit", undefined, { undo: editUndo });
  return commands;
}

export function workspaceCommands(
  c: CommandContext,
  execute: (request: CommandRequest) => void,
): CanvasCommand[] {
  const target: CommandTarget = { kind: "canvas" };
  const commands: CanvasCommand[] = resolveCommands(
    { ...c, target, fitSelectionIds: undefined },
    execute,
  ).map((command) => ({ ...command, intent: undefined }));
  const definitions: [
    SimpleOperation,
    string,
    string,
    CanvasCommand["undo"]?,
  ][] = [
    ["canvas.new", "New canvas", "create"],
    ["model.author", "Create reusable model", "layers"],
    ["model.spring", "Insert spring model", "layers"],
    ["model.scale", "Insert force scale model", "layers"],
    [
      "canvas.undo",
      "Undo",
      "undo",
      undoEffect(
        "none",
        "Undo restores the previous accepted state; Redo reapplies the undone edit.",
      ),
    ],
    ["search.open", "All actions", "search"],
    [
      "help.shortcuts",
      "Keyboard shortcuts",
      "inspect",
      undoEffect("none", "Opening help changes no saved work or history."),
    ],
    [
      "workspace.dashboard",
      "New dashboard",
      "layers",
      undoEffect("navigation", "Close the dashboard tab to return."),
    ],
    [
      "workspace.new-tab",
      "New canvas tab",
      "layers",
      undoEffect("navigation", "Close the tab to return."),
    ],
    [
      "workspace.compare-tabs",
      "Toggle tab comparison",
      "layers",
      undoEffect("view", "Toggle again to close comparison."),
    ],
    ["overlay.dependencies", "Reveal dependencies", "inspect"],
    ["overlay.requirements", "Reveal requirements", "inspect"],
    [
      "workspace.organize",
      "Organize workspace",
      "organize",
      undoEffect(
        "document",
        "Preview the layout first. Undo restores the previous positions.",
      ),
    ],
    [
      "canvas.stack",
      "Stack regions",
      "organize",
      undoEffect("document", "Undo restores the previous arrangement."),
    ],
    ["canvas.evaluate", "Recalculate", "code"],
    ["history.open", "Calculation history", "inspect"],
    ["marking.open", "Marking menu (experimental)", "focus"],
    ["workspace.open", "Open workspace", "import"],
    ["workspace.export", "Save workspace file", "reference"],
    ["workspace.download", "Download workspace copy", "reference"],
    [
      "workspace.export-json-canvas",
      "Export JSON Canvas map",
      "reference",
      undoEffect(
        "none",
        "Downloads worksheet text without changing saved work or history.",
      ),
    ],
  ];
  if (c.supportsArtifacts)
    definitions.push([
      "workspace.cleanup",
      "Review workspace cleanup",
      "organize",
      undoEffect(
        "none",
        "Review unused history and saved data; cleanup cannot itself be undone.",
      ),
    ]);
  if (c.page.models && c.page.models.length > 1)
    definitions.push([
      "system.explore",
      "Explore system relationships",
      "layers",
    ]);
  for (const [id, label, icon, undo] of definitions) {
    const unavailable =
      id === "canvas.undo" && !c.canUndo
        ? "No changes to undo yet."
        : undefined;
    commands.push({
      id,
      key: id,
      target,
      targets: ["canvas"],
      label,
      icon,
      keywords:
        id === "help.shortcuts"
          ? [label, "help", "hotkeys", "keys"]
          : id === "workspace.export"
            ? [label, "export", "save as", "backup", ".manifold"]
            : id === "workspace.open"
              ? [label, "file", "import", ".manifold"]
              : id === "workspace.export-json-canvas"
                ? [label, "file", "download", "Obsidian", ".canvas"]
                : [label],
      unavailable,
      parameters: {},
      preview: label,
      undo:
        undo ??
        undoEffect(
          "navigation",
          "This workspace operation does not change engineering definitions.",
        ),
      run: () => {
        if (!unavailable) execute({ operation: id, target });
      },
    });
  }
  return commands;
}

/** Cardinal categories never rotate when the engineering object changes. */
export function markingCommands(commands: CanvasCommand[]) {
  return (["edit", "explore", "connect", "inspect"] as Intent[]).map((intent) =>
    commands.find((c) => c.intent === intent),
  );
}
export function toolbarCommands(commands: CanvasCommand[], kind: CommandKind) {
  const order =
    kind === "plot" && commands.some((c) => c.id === "response.toggle-math")
      ? ["definition.edit", "quantity.trace-values", "response.create-model"]
      : kind === "result" || kind === "plot"
        ? ["quantity.trace", "response.plot", "context.compare"]
        : kind === "quantity" || kind === "term"
          ? ["definition.edit", "quantity.vary", "quantity.trace"]
          : kind === "dataset"
            ? ["dataset.inspect", "dataset.connect", "dataset.visualize"]
            : ["definition.edit", "response.plot", "quantity.trace"];
  return order
    .flatMap((id) =>
      commands.filter((command) => command.id === id && command.toolbarLabel),
    )
    .slice(0, 3);
}
export function requestedPlotCommand(
  c: CommandContext,
  query: string,
  execute: (request: CommandRequest) => void,
): CanvasCommand | undefined {
  if (
    !c.supportsArtifacts ||
    !/^plot\s+.+\s+(?:versus|vs\.?)\s+.+\s+from\s+/i.test(query)
  )
    return;
  const base = resolveCommands(c, execute).find(
    (command) => command.id === "response.plot",
  );
  if (!base) return;
  let binding: Pick<Artifact, "output" | "input"> | undefined;
  let unavailable = base.unavailable;
  if (!unavailable && c.target.id) {
    for (const output of new Set(
      plotChoices(c.page, c.target.id).map((choice) => choice.output),
    )) {
      try {
        binding = makeArtifact(c.page, output, query);
        if (
          c.projection.kinds[c.target.id] === "quantity" &&
          binding.input !== c.target.id
        )
          throw Error("The requested input must match the selected quantity.");
        unavailable = undefined;
        break;
      } catch (error) {
        binding = undefined;
        unavailable = (error as Error).message;
      }
    }
  }
  return {
    ...base,
    id: "response.checked-plot",
    key: `response.checked-plot:${base.key}:${query}`,
    label: "Run checked calculation",
    unavailable,
    parameters: {
      ...(binding ? { input: binding.input, output: binding.output } : {}),
      request: query,
    },
    preview: query,
    undo: undoEffect("document", "Undo removes the checked response plot."),
    run: () => {
      if (!unavailable && binding)
        execute({
          operation: "response.checked-plot",
          target: base.target,
          output: binding.output,
          input: binding.input,
          request: query,
        });
    },
  };
}
export function searchCommands(
  commands: CanvasCommand[],
  query: string,
  recent: string[],
) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return commands
    .filter((c) =>
      words.every((word) => c.keywords.join(" ").toLowerCase().includes(word)),
    )
    .sort(
      (a, b) =>
        Number(!!a.unavailable) - Number(!!b.unavailable) ||
        (recent.includes(a.key) ? recent.indexOf(a.key) : 999) -
          (recent.includes(b.key) ? recent.indexOf(b.key) : 999),
    );
}
