import { editCanvasSearch, placeCanvasView } from "./canvasSearchEdits.ts";
import {
  designLimitsSchema,
  designSpaceSchema,
  designStressSchema,
  liveRequestSchema,
} from "./designSpaceSchema.ts";
import {
  resolveDesignSpace,
  resolveDesignStress,
  resolveLiveRequest,
  resolveProblemLimits,
} from "./designSpaceEdits.ts";
import type { RegionSession } from "./document.ts";
import type { EngineeringProblemSettings } from "./engineeringProblems.ts";
import type { LiveRequest } from "./liveDesign.ts";
import { modelParent } from "./models.ts";
import { resolveSearchPanel } from "./searchPanel.ts";
import { workspaceGeometry } from "./workspaceLayout.ts";

export type SearchBranch = Omit<EngineeringProblemSettings, "id" | "space"> & {
  id: string;
  panel: string;
  space?: EngineeringProblemSettings["space"];
  live?: LiveRequest;
  at?: { x: number; y: number };
};

export const branchSearchFields = {
  id: { type: "string", minLength: 1 },
  panel: { type: "string", minLength: 1, maxLength: 128 },
  name: { type: "string", minLength: 1, maxLength: 160 },
  live: liveRequestSchema,
  space: designSpaceSchema,
  limits: designLimitsSchema,
  stress: designStressSchema,
  at: {
    type: "object",
    properties: {
      x: { type: "number" },
      y: { type: "number" },
    },
    required: ["x", "y"],
    additionalProperties: false,
  },
} as const;
export const branchSearchRequired = ["id", "panel", "name"] as const;
export const branchSearchHelp =
  "Use branchSearch {id,panel,name,live?,space?,limits?,stress?,at?,as?} to place an independent search beside a saved source (or at explicit canvas coordinates at:{x,y}). id is the live view region, panel its local search ID. Supply a complete live request to change the trial or a complete space to change assumptions. Omitted settings inherit from the source. The alias identifies the new view region. Inspect its search panel for the new study, discovery and parent. No worksheet inputs change.";

export function resolveBranchSearch(
  edit: Record<string, unknown>,
  target: (id: string) => string,
): SearchBranch {
  if (
    typeof edit.id !== "string" ||
    typeof edit.panel !== "string" ||
    typeof edit.name !== "string"
  )
    throw Error("Choose a live view ID, a search panel ID and a branch name.");
  const space =
    edit.space === undefined
      ? undefined
      : resolveDesignSpace(edit.space, target);
  if (space === null) throw Error("Provide the complete branch design space.");
  let at: { x: number; y: number } | undefined;
  if (edit.at !== undefined) {
    const raw = edit.at as Record<string, unknown>;
    if (
      !raw ||
      typeof raw !== "object" ||
      Array.isArray(raw) ||
      Object.keys(raw).some((k) => k !== "x" && k !== "y") ||
      typeof raw.x !== "number" ||
      typeof raw.y !== "number" ||
      !Number.isFinite(raw.x) ||
      !Number.isFinite(raw.y)
    )
      throw Error(
        "Provide finite canvas coordinates {x, y} for branchSearch.at.",
      );
    at = { x: raw.x, y: raw.y };
  }
  return {
    id: target(edit.id),
    panel: edit.panel,
    name: edit.name,
    ...(at && { at }),
    ...(space && { space }),
    ...(edit.live !== undefined && {
      live: resolveLiveRequest(edit.live, target),
    }),
    ...(edit.limits !== undefined && {
      limits: resolveProblemLimits(edit.limits, target),
    }),
    ...(edit.stress !== undefined && {
      stress: resolveDesignStress(edit.stress, target),
    }),
  };
}

export function branchSearch(
  session: RegionSession,
  request: SearchBranch,
  context?: unknown,
) {
  const page = session.state;
  const region = page.regions.find((r) => r.id === request.id);
  const panel = region?.liveView?.panels.find((p) => p.id === request.panel);
  if (!region || panel?.kind !== "search")
    throw Error("Choose a search panel on an existing live view.");
  const { problem, entry, live, issue } = resolveSearchPanel(page, panel);
  if (!problem || !live) throw Error(issue ?? "The search is unavailable.");
  const scope = modelParent(page, region.id);
  const { standalone, stacks } = workspaceGeometry(session, { scope, context });
  const settings = {
    name: request.name,
    space: request.space ?? problem.space,
    limits: request.limits ?? problem.limits,
    stress: request.stress ?? problem.stress,
  };
  return editCanvasSearch(
    session,
    {
      kind: "fork",
      problem,
      origin: { region: region.id, panel: panel.id },
      ...(request.at && { at: request.at }),
      trial: {
        live,
        view: entry?.view ?? {
          order: problem.space.variables.map((v) => v.id),
          focus: {},
        },
      },
      alternative: {
        settings,
        live: request.live ?? {
          ...live,
          limits: request.limits ?? live.limits,
        },
      },
    },
    (view, beside) =>
      placeCanvasView([...standalone, ...stacks], view, beside, page.origin),
    scope,
  );
}
