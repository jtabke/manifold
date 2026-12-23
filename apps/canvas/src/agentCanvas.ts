/** Canvas-level agent interface for workspace files.
 *
 * `agent.ts` owns worksheet and model edits. The live canvas owns the rest:
 * layout, scenarios, plots, drawings, groups, display and data views. This module
 * runs those same live operations and queries on a headless workspace, so file and
 * live agents share one implementation, one schema and one set of rules. */
import { freeze, json } from "@manifold/foundation";
import {
  agentCapabilities,
  AGENT_PROTOCOL_VERSION,
  editWorkspace,
  type AgentCapabilitiesOptions,
  type EditExtension,
} from "./agent.ts";
import { HeadlessError, headlessOperation } from "./headlessErrors.ts";
import type { HeadlessWorkspace } from "./headless.ts";
import { sessionOf } from "./headlessSessions.ts";
import { summarizeCanvas } from "./regions/assistantCanvas.ts";
import { editCanvas } from "./regions/assistantCanvasEdits.ts";
import {
  assistantCapabilities,
  definitions,
} from "./regions/assistantCanvasSchemas.ts";

/** Operations that need a running canvas, with the supported alternative. */
const LIVE_ONLY: Readonly<Record<string, string>> = {
  extractIndexedCsv:
    "extractIndexedCsv reads a stored large CSV through the live canvas. Use it over MCP, or add the rows you need with a DSL catalog block.",
};

const fileOperations = new Set(
  agentCapabilities().editSchema.properties.edits.items.oneOf.map(
    (item) => item.properties.operation.const as string,
  ),
);
const canvasOperations = Object.keys(definitions).filter(
  (name) => !fileOperations.has(name) && !Object.hasOwn(LIVE_ONLY, name),
);
const supported = new Set(canvasOperations);

const canvasExtension: EditExtension = {
  has(operation) {
    if (Object.hasOwn(LIVE_ONLY, operation))
      throw new HeadlessError("UNSUPPORTED_CONTENT", LIVE_ONLY[operation]);
    return supported.has(operation);
  },
  apply(editor, edit, aliases) {
    const session = sessionOf(editor);
    return headlessOperation(
      String(edit.operation),
      () =>
        editCanvas(
          session,
          { expectedDocumentId: session.document.id, edits: [edit] },
          undefined,
          undefined,
          aliases,
        ).aliases,
      "INVALID_INPUT",
    );
  },
};

/** Apply worksheet, model and canvas operations in one atomic batch. */
export function editCanvasWorkspace(
  workspace: HeadlessWorkspace,
  payload: unknown,
) {
  return editWorkspace(workspace, payload, canvasExtension);
}

/** `inspect_canvas` for a file. Personal state (viewport, selection, attention)
 * belongs to a live canvas and is absent. */
export function inspectCanvasWorkspace(
  workspace: HeadlessWorkspace,
  request: unknown = {},
) {
  workspace.read();
  const session = sessionOf(workspace);
  const result = headlessOperation(
    "inspectCanvas",
    () => {
      json(request);
      if (
        request &&
        typeof request === "object" &&
        Object.hasOwn(request, "indexedCsv")
      )
        throw Error(
          "indexedCsv queries read stored large CSV files through the live canvas. Use MCP inspect_canvas.",
        );
      return summarizeCanvas(session, request);
    },
    "INVALID_INPUT",
  );
  return freeze({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    documentId: workspace.read().id,
    canvas: result,
  });
}

const CANVAS_TOPIC =
  "Layout, scenarios, plots, drawings, groups, display units, CSV views and deletion on files, plus canvas FILE inspection queries.";

/** Capability discovery for the combined file interface. */
export function canvasAgentCapabilities(options?: AgentCapabilitiesOptions) {
  const { operation, topic, compact } = options ?? {};
  if (operation && supported.has(operation) && !topic && !compact) {
    const definition = definitions[operation as keyof typeof definitions];
    return freeze({
      protocolVersion: AGENT_PROTOCOL_VERSION,
      view: "operation" as const,
      operation,
      required: [...definition.required],
      schema: {
        type: "object",
        properties: {
          operation: { const: operation },
          ...definition.properties,
        },
        required: ["operation", ...definition.required],
        ...("anyOf" in definition ? { anyOf: definition.anyOf } : {}),
        additionalProperties: false,
      },
    });
  }
  if (topic === "canvas" && !operation && !compact) {
    return freeze({
      protocolVersion: AGENT_PROTOCOL_VERSION,
      view: "topic" as const,
      topic,
      summary: CANVAS_TOPIC,
      details: {
        inspect:
          "canvas FILE [--request FILE] accepts the inspect_canvas options as a JSON object. Without a request it lists objects with representation IDs, positions, scenarios, groups and plots. Follow pagination with offset and limit.",
        edit: "Use these operations in edit FILE --changes FILE --output FILE, alone or mixed with worksheet operations. IDs accept $alias and @symbol. Read a schema with capabilities --operation NAME.",
        operations: canvasOperations,
        liveOnly: LIVE_ONLY,
        guidance: Object.keys(assistantCapabilities().canvas),
        guidanceAccess: "capabilities --topic canvas.NAME",
      },
    });
  }
  if (topic?.startsWith("canvas.") && !operation && !compact) {
    const name = topic.slice("canvas.".length);
    const guidance: Readonly<Record<string, unknown>> =
      assistantCapabilities().canvas;
    if (!Object.hasOwn(guidance, name))
      throw new HeadlessError(
        "INVALID_INPUT",
        `Unknown canvas guidance "${name}". Read capabilities --topic canvas for the list.`,
      );
    return freeze({
      protocolVersion: AGENT_PROTOCOL_VERSION,
      view: "topic" as const,
      topic,
      details: guidance[name],
    });
  }
  const base = agentCapabilities(options);
  if (!compact || topic || operation) return base;
  const summary = base as unknown as {
    topics: readonly { name: string; summary: string }[];
  };
  return freeze({
    ...base,
    canvasOperations,
    topics: [...summary.topics, { name: "canvas", summary: CANVAS_TOPIC }],
  });
}
