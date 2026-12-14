import { indexedReferences } from "./indexedInputs.ts";
/** Focused reads use existing semantic projections; no computation or DOM access. */
import { current } from "@manifold/foundation";
import type { HeadlessWorkspace } from "../headless.ts";
import { inspectCanvas } from "./assistantCanvas.ts";
import { summarizeLiveView } from "./assistantLiveViews.ts";
import { canvasSchemas } from "./canvasSchemas.ts";
import { indexedLinks } from "./indexedLinks.ts";
import { project } from "./worksheetProjection.ts";
import type { RegionSession } from "./document.ts";
import { McpError } from "./mcpProtocol.ts";

export function inspectMcpFocus(
  session: RegionSession,
  workspace: HeadlessWorkspace,
  name: string,
  args: Record<string, unknown>,
  attention: unknown,
) {
  const documentId = session.document.id;
  const id = args.id as string;
  const equation = (regionId: string) => {
    const region = workspace
      .worksheet()
      .regions.find((entry) => entry.id === regionId);
    if (!region)
      throw new McpError("ITEM_NOT_FOUND", "Worksheet region not found");
    return region;
  };
  if (name === "inspect_model")
    return { documentId, model: workspace.describeModel(id) };
  if (name === "inspect_equation") return { documentId, region: equation(id) };
  if (name === "inspect_selection") {
    const selected = (attention as { selection?: unknown } | undefined)
      ?.selection;
    const ids = args.ids ?? selected ?? [];
    if (
      !Array.isArray(ids) ||
      ids.length > 50 ||
      ids.some((value) => typeof value !== "string")
    )
      throw new McpError("INVALID_ARGUMENTS", "Select at most 50 object IDs");
    const snapshot = inspectCanvas(session);
    const objectsById = new Map(
      snapshot.objects.map((entry) => [entry.id, entry] as const),
    );
    const drawingsByKey = new Map<string, (typeof snapshot.drawings)[number]>();
    for (const entry of snapshot.drawings) {
      drawingsByKey.set(entry.id, entry);
      if (entry.view) drawingsByKey.set(entry.view, entry);
    }
    const regionIdByItem = new Map<string, string>();
    for (const entry of session.state.regions) {
      regionIdByItem.set(entry.id, entry.id);
      regionIdByItem.set("region:" + entry.id, entry.id);
    }
    let worksheetById:
      | Map<
          string,
          ReturnType<HeadlessWorkspace["worksheet"]>["regions"][number]
        >
      | undefined;
    const getEquation = (regionId: string) => {
      if (!worksheetById) {
        worksheetById = new Map(
          workspace.worksheet().regions.map((entry) => [entry.id, entry]),
        );
      }
      const region = worksheetById.get(regionId);
      if (!region)
        throw new McpError("ITEM_NOT_FOUND", "Worksheet region not found");
      return region;
    };
    return {
      documentId,
      selection: ids,
      objects: ids.map((selectedId: string) => {
        const representation = objectsById.get(selectedId);
        const itemId =
          session.document.views.get(selectedId)?.reference.item ?? selectedId;
        const regionId = regionIdByItem.get(itemId);
        if (regionId) {
          const live = session.state.regions.find(
            (r) => r.id === regionId,
          )?.liveView;
          if (live)
            return {
              id: selectedId,
              representation,
              liveView: summarizeLiveView(regionId, live),
            };
          return {
            id: selectedId,
            representation,
            region: getEquation(regionId),
          };
        }
        if (
          current(session.document, itemId)?.schema ===
          "scalar-model-instance@1"
        )
          return {
            id: selectedId,
            representation,
            model: workspace.describeModel(itemId),
          };
        const drawing = drawingsByKey.get(selectedId);
        if (drawing)
          return {
            id: selectedId,
            representation,
            drawing: {
              ...drawing,
              pointCount: drawing.mark.points.length,
              pointsTruncated: drawing.mark.points.length > 64,
              mark: {
                ...drawing.mark,
                points: drawing.mark.points.slice(0, 64),
              },
            },
          };
        if (representation) return { id: selectedId, representation };
        return {
          id: selectedId,
          error: {
            code: "ITEM_NOT_FOUND",
            message: "Selected object no longer exists",
          },
        };
      }),
    };
  }
  if (name === "inspect_dependencies") {
    const depth = args.depth ?? 2,
      limit = args.limit ?? 50,
      direction = args.direction ?? "upstream";
    if (
      !Number.isInteger(depth) ||
      Number(depth) < 1 ||
      Number(depth) > 8 ||
      !Number.isInteger(limit) ||
      Number(limit) < 1 ||
      Number(limit) > 100 ||
      !["upstream", "downstream"].includes(String(direction))
    )
      throw new McpError(
        "INVALID_ARGUMENTS",
        "Use depth 1–8, limit 1–100 and upstream/downstream direction",
      );
    const graph = new Map<string, string[]>();
    const projection = project(session.state);
    for (const region of session.state.regions) {
      const inputs = new Set(
        Object.values(projection.bindings[region.id] ?? {}),
      );
      if (region.indexedAnalysis) {
        for (const id of indexedReferences(region.indexedAnalysis))
          inputs.add(id);
      }
      if (region.indexedBinding) {
        const { dataset } = region.indexedBinding;
        inputs.add(dataset);
        const { driver } = indexedLinks(session.state.regions, dataset);
        if (driver) inputs.add(driver);
      }
      graph.set(region.id, [...inputs]);
    }
    for (const [itemId] of session.document.items.entries()) {
      const revision = current(session.document, itemId);
      if (!revision) continue;
      const refs =
        canvasSchemas.get(revision.schema)?.references(revision.body) ?? [];
      graph.set(itemId, [
        ...new Set(
          refs
            .filter(
              (ref) =>
                ref.document === session.document.document &&
                ref.selection.kind === "follow",
            )
            .map((ref) => ref.item),
        ),
      ]);
    }
    if (!graph.has(id))
      throw new McpError("ITEM_NOT_FOUND", "Dependency target not found");
    let downstream: Map<string, string[]> | undefined;
    if (direction === "downstream") {
      downstream = new Map();
      for (const [key, values] of graph) {
        for (const target of values) {
          let list = downstream.get(target);
          if (!list) {
            list = [];
            downstream.set(target, list);
          }
          list.push(key);
        }
      }
    }
    const links = (target: string) =>
      direction === "upstream"
        ? (graph.get(target) ?? [])
        : (downstream?.get(target) ?? []);
    const visited = new Set([id]);
    const queue = [{ id, depth: 0 }];
    const nodes: { id: string; depth: number }[] = [];
    const edges: { from: string; to: string }[] = [];
    let truncated = false;
    for (let head = 0; head < queue.length; head++) {
      const node = queue[head]!;
      const adjacent = links(node.id);
      if (node.depth >= Number(depth)) {
        if (adjacent.some((value) => !visited.has(value))) truncated = true;
        continue;
      }
      for (const next of adjacent) {
        if (!visited.has(next)) {
          if (nodes.length >= Number(limit)) {
            truncated = true;
            continue;
          }
          visited.add(next);
          const entry = { id: next, depth: node.depth + 1 };
          nodes.push(entry);
          queue.push(entry);
        }
        // Only return edges whose endpoints are included in this bounded response.
        if (edges.length < 500)
          edges.push(
            direction === "upstream"
              ? { from: node.id, to: next }
              : { from: next, to: node.id },
          );
        else truncated = true;
      }
    }
    return {
      documentId,
      id,
      direction,
      nodes,
      edges,
      truncated,
      semantics:
        "Worksheet bindings, indexed CSV quantities and their active selection sources, and current local follow references. Pinned history and cross-document references are not traversed; visual connectors are not computational dependencies.",
    };
  }
  throw new McpError("UNKNOWN_TOOL", "Unknown focused inspection tool");
}
