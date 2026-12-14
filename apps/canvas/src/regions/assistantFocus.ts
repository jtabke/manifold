import type { RegionSession } from "./document.ts";
import { drawings } from "./drawing.ts";
import { MODEL_RENDERER } from "./foundationModels.ts";
import { ANALYSIS_RENDERER } from "./modelAnalysis.ts";
import { OPTIMIZATION_RENDERER } from "./modelOptimization.ts";
import { rendererViews } from "./rendererViews.ts";
import { plotOutputs } from "./responsePlot.ts";
import { project } from "./worksheetProjection.ts";

export type AssistantFocusObject = {
  id: string;
  label: string;
  kind: string;
  detail?: string;
  investigation?: boolean;
};

const abbreviated = (text: string, limit: number) => {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > limit ? line.slice(0, limit - 1) + "…" : line;
};

/** The assistant inspects worksheet IDs and independent item IDs. Storage
 * records, view IDs and computation requests are not separate user objects. */
export function assistantFocusObjects(
  session: RegionSession,
): AssistantFocusObject[] {
  const page = session.state;
  const p = project(page);
  const { document } = session;
  const objects = new Map<string, AssistantFocusObject>();
  const owner = new Map<string, string>();
  for (const model of page.models ?? [])
    for (const id of model.members) owner.set(id, model.name);
  const add = (
    id: string,
    kind: string,
    title: string,
    description?: string,
  ) => {
    if (objects.has(id)) return;
    const label = abbreviated(title, 80) || kind;
    const detail = abbreviated(
      [owner.get(id), description].filter(Boolean).join(" · "),
      120,
    );
    objects.set(id, { id, kind, label, ...(detail ? { detail } : {}) });
  };
  const symbol = (id: string) => {
    const s = p.statements.get(id);
    return s && !s.anonymous ? s.name : p.texts[id] || "Unresolved";
  };
  for (const model of page.models ?? [])
    add(
      model.id,
      "model",
      model.name,
      model.presentation?.description ?? model.outputs.map(symbol).join(", "),
    );
  for (const plot of page.plots)
    add(
      plot.id,
      "plot",
      plotOutputs(plot).map(symbol).join(", ") + " vs " + symbol(plot.input),
    );
  for (const { id, label, data, external, liveView } of page.regions) {
    const text = p.texts[id];
    const kind = p.kinds[id];
    if (liveView)
      add(
        id,
        "live view",
        liveView.title,
        liveView.panels.map((panel) => panel.kind).join(", "),
      );
    else if (data) add(id, "dataset", label || data.name);
    else if (external) add(id, "reference", label || text);
    else if (kind === "constraint") {
      const pass = p.solved.constraints.get(id)?.pass;
      add(
        id,
        "check",
        label || text,
        [
          pass === undefined ? "Unresolved" : pass ? "Passed" : "Failed",
          label && text,
        ]
          .filter(Boolean)
          .join(" · "),
      );
    } else if (kind === "quantity" || kind === "equation") {
      const title = label || symbol(id);
      add(
        id,
        kind === "quantity" ? "input" : kind,
        title,
        title !== text ? text : undefined,
      );
    } else if (text.trim() || label) add(id, kind, label || text);
  }
  for (const relation of page.dataRelations ?? [])
    add(
      relation.id,
      "dataset",
      symbol(relation.output),
      objects.get(relation.dataset)?.label,
    );
  for (const artifact of session.artifacts) {
    const title = symbol(artifact.output) + " vs " + symbol(artifact.input);
    add(artifact.id, "artifact", title, artifact.renderer);
    for (const view of artifact.views ?? [])
      add(view.id, "artifact", title, view.renderer);
  }
  for (const [renderer, kind] of [
    [MODEL_RENDERER, "scalar model"],
    [ANALYSIS_RENDERER, "analysis"],
    [OPTIMIZATION_RENDERER, "optimization"],
  ]) {
    for (const {
      reference: { item },
    } of rendererViews(document, renderer))
      add(item, kind, document.items.get(item)?.label || kind);
  }
  for (const tool of session.scene.tools)
    add(tool.id, "tool", tool.editor, objects.get(tool.object)?.label);
  for (const { id, mark } of drawings(document))
    add(id, "drawing", mark.text || mark.kind);
  for (const item of [
    ...page.plots.filter((p) => p.study),
    ...page.regions.filter((r) => r.csvStudy),
  ]) {
    const focus = objects.get(item.id);
    if (focus) focus.investigation = true;
  }
  return [...objects.values()];
}

/** Keep object text out of suggested instructions. The composer attaches
 * stable IDs separately and the assistant inspects the current worksheet. */
export function assistantFocusStarters(
  item: AssistantFocusObject,
  readOnly: boolean,
): { label: string; prompt: string }[] {
  const explore = {
    label: "Explore a range",
    prompt:
      "Offer an interactive exploration of the attached input, or the main adjustable input driving this response. Use the existing worksheet and explain how the output and checks change across the range.",
  };
  const study = item.investigation
    ? [
        {
          label: "Explain this selection",
          prompt:
            "Inspect the saved investigation for the attached object. Explain the selected rows or operating point, trace the result back to its sources and checks, and flag any missing evidence. Keep the working design unchanged.",
        },
      ]
    : [];
  switch (item.kind) {
    case "live view":
      return [
        {
          label: "Explain this view",
          prompt:
            "Inspect the attached live view, its panels and saved selection. Explain what is measured or calculated and flag missing values or failed checks.",
        },
        {
          label: "Trace the data",
          prompt:
            "Trace the attached live view’s selected results through the transformations and equations to the original records. Check units and identify any missing matches.",
        },
      ];
    case "plot":
      return [
        ...study,
        {
          label: "Explain this plot",
          prompt:
            "Explain the attached plot at its current operating point. Trace the response back to its inputs and equations.",
        },
        explore,
        {
          label: "Check the limits",
          prompt:
            "Inspect the attached plot and its checks. Where does the response cross a limit, and which ranges are unverified?",
        },
        ...(readOnly
          ? []
          : [
              {
                label: "Create a model from this plot",
                prompt:
                  "Review the attached plot’s inputs, outputs, checks and shared sources. Propose a folded model with this live plot and keep shared sources connected.",
              },
            ]),
      ];
    case "model":
      return [
        {
          label: "Explain this model",
          prompt:
            "Walk through the attached model from inputs to results. Link to the governing equations.",
        },
        explore,
        {
          label: "Review model checks",
          prompt:
            "Review the attached model’s failed or unresolved checks. Explain what drives each one.",
        },
        {
          label: "Find sensitive inputs",
          prompt:
            "Which adjustable inputs most affect the main result of the attached model? Explain what the current evidence supports.",
        },
      ];
    case "check":
      return [
        {
          label: "Explain this check",
          prompt:
            "Explain the attached requirement, its current result and margin. Flag any missing information.",
        },
        {
          label: "Trace the inputs",
          prompt:
            "Trace the attached check to its input quantities. Which changes could improve the margin without relaxing the requirement?",
        },
      ];
    case "input":
      return [
        {
          label: "What depends on this?",
          prompt:
            "Trace the attached input to the results, plots and checks it affects.",
        },
        explore,
        {
          label: "Review this assumption",
          prompt:
            "Review the attached input’s units and assumptions. What evidence would be needed to justify its value?",
        },
      ];
    case "equation":
      return [
        {
          label: "Explain this equation",
          prompt:
            "Explain each term in the attached equation, where its value comes from and how the result is calculated.",
        },
        {
          label: "Check units and assumptions",
          prompt:
            "Check the units, assumptions and unresolved dependencies of the attached equation.",
        },
      ];
    case "dataset":
      return [
        ...study,
        {
          label: "Summarize this dataset",
          prompt:
            "Summarize the columns, units and available measurements in the attached dataset. Flag missing information.",
        },
        {
          label: "Trace data use",
          prompt:
            "Which calculations and plots depend on the attached dataset? Trace them to their source columns.",
        },
      ];
    default:
      return [];
  }
}
