import type { LiveRequest } from "./liveDesign.ts";
import type { DiscoveryView } from "./savedDiscovery.ts";
import { systemSpace } from "./systemGraph.ts";
import type { Page, RegionSession } from "./document.ts";
import {
  type DesignSpace,
  designSpaceDimensions,
  validateDesignSpace,
  validateProblemDefinition,
} from "./designSpaceInputs.ts";
import { project } from "./worksheetProjection.ts";
import { proposeValue } from "./exploration.ts";
import { designCoordinate, designPointEvaluator } from "./designSpace.ts";
import { stressPointEvaluator, type DesignStress } from "./designStress.ts";
import { designAssignments } from "./designSpaceStudy.ts";

function keyed<T>(record: Record<string, T>, target: (id: string) => string) {
  if (!record || typeof record !== "object" || Array.isArray(record))
    throw Error("Use an object keyed by worksheet IDs.");
  const entries = Object.entries(record).map(
    ([key, v]) => [target(key), v] as const,
  );
  const mapped = Object.fromEntries(entries);
  if (Object.keys(mapped).length !== entries.length)
    throw Error("Use one value per worksheet ID.");
  return mapped;
}

// Resolve aliases exactly as for case inputs. The problem owner validates
// goal membership, finite scores and target-error bounds on save.
export function resolveProblemLimits(
  value: unknown,
  target: (id: string) => string,
) {
  return keyed(value as Record<string, number>, target);
}

/** Resolve only reference fields. The full shape is checked by the domain
 * validator after resolution, including any unknown nested properties. */
export function resolveDesignSpace(
  value: unknown,
  target: (id: string) => string,
): DesignSpace | null {
  if (value === null) return null;
  const id = (raw: string) => {
    if (typeof raw !== "string" || !raw)
      throw Error("Choose a worksheet ID or an earlier creation alias.");
    return target(raw);
  };
  const space = value as DesignSpace;
  if (
    !Array.isArray(space.variables) ||
    !Array.isArray(space.cases) ||
    !Array.isArray(space.requirements)
  )
    throw Error("Provide variables, requirements and cases for Design Space.");
  return {
    ...space,
    variables: space.variables.map((v) => ({ ...v, id: id(v?.id) })),
    requirements: space.requirements.map(id),
    ...(space.focus?.check !== undefined
      ? { focus: { ...space.focus, check: id(space.focus.check) } }
      : {}),
    ...(Array.isArray(space.constants)
      ? { constants: space.constants.map(id) }
      : {}),
    objective: { ...space.objective, id: id(space.objective?.id) },
    ...(Array.isArray(space.objectives)
      ? { objectives: space.objectives.map((o) => ({ ...o, id: id(o?.id) })) }
      : {}),
    ...(Array.isArray(space.uncertainty?.ranges)
      ? {
          uncertainty: {
            ...space.uncertainty,
            ranges: space.uncertainty.ranges.map((r) => ({
              ...r,
              id: id(r?.id),
            })),
          },
        }
      : {}),
    cases: space.cases.map((c) => ({ ...c, inputs: keyed(c?.inputs, id) })),
    ...(space.dimensions !== undefined
      ? { dimensions: keyed(space.dimensions, id) }
      : {}),
  };
}

function sourcePlot(session: RegionSession, plot: string) {
  const source = session.state.plots.find((p) => p.id === plot);
  if (!source) throw Error("Choose a worksheet response plot.");
  return source;
}

/** Edit only this part of the investigation, preserving other saved views. */
export function setDesignSpace(
  session: RegionSession,
  plot: string,
  space: DesignSpace | null,
) {
  const study = { ...sourcePlot(session, plot).study };
  if (space === null) delete study.space;
  else {
    validateDesignSpace(session.state, space);
    study.space = space.dimensions
      ? space
      : {
          ...space,
          dimensions: designSpaceDimensions(session.state, space),
        };
  }
  session.setInvestigation(plot, Object.keys(study).length ? study : null);
}

/** Re-evaluate the selected index on the staged worksheet. An agent cannot
 * supply its own values or its own evidence of feasibility. */
export function keepDesignPoint(
  session: RegionSession,
  plot: string,
  index: number,
  name: string,
) {
  const space = sourcePlot(session, plot).study?.space;
  if (!space) throw Error("Save a design space on this plot first.");
  return keepPoint(session, space, index, name);
}

export function keepProblemPoint(
  session: RegionSession,
  problem: string,
  index: number,
  name: string,
) {
  const saved = session.state.problems?.find((p) => p.id === problem);
  if (!saved) throw Error("Choose a saved engineering problem.");
  return keepPoint(
    session,
    systemSpace(session.state, saved, false),
    index,
    name,
  );
}

function keepPoint(
  session: RegionSession,
  space: DesignSpace,
  index: number,
  name: string,
) {
  if (!Number.isSafeInteger(index) || index < 0 || typeof name !== "string")
    throw Error("Choose a grid index and a new design name.");
  const assignments = designAssignments(session.state, space, index);
  return session.saveScenario(name, assignments);
}

export function resolveDesignStress(
  value: unknown,
  target: (id: string) => string,
): DesignStress {
  const stress = value as DesignStress;
  if (!stress || Array.isArray(stress) || !Array.isArray(stress.ranges))
    throw Error("Provide design stress settings with input deviations.");
  return {
    ...stress,
    ranges: stress.ranges.map((r) => {
      if (!r || Array.isArray(r) || typeof r.input !== "string" || !r.input)
        throw Error("Choose a stress input ID or earlier creation alias.");
      return { ...r, input: target(r.input) };
    }),
  };
}

export function resolveLiveRequest(
  value: unknown,
  target: (id: string) => string,
): LiveRequest {
  const request = value as LiveRequest;
  if (
    !Array.isArray(request?.free) ||
    typeof request.objective !== "string" ||
    request.free.some((id) => typeof id !== "string")
  )
    throw Error("Provide a Live design objective and free variable IDs.");
  return {
    ...request,
    inputs: resolveProblemInputs(request.inputs, target),
    limits: resolveProblemLimits(request.limits, target),
    free: request.free.map((id) => target(id)),
    objective: target(request.objective),
  };
}
export function resolveDiscoveryView(
  value: unknown,
  target: (id: string) => string,
): DiscoveryView {
  const view = value as DiscoveryView;
  if (
    !Array.isArray(view?.order) ||
    view.order.some((id) => typeof id !== "string")
  )
    throw Error("Provide an axis order using variable IDs.");
  const { parent } = view;
  if (
    parent !== undefined &&
    (typeof parent?.problem !== "string" ||
      (parent.entry !== undefined && typeof parent.entry !== "string"))
  )
    throw Error("Choose a source problem ID.");
  return {
    ...view,
    order: view.order.map((id) => target(id)),
    focus: keyed(view.focus, target),
    ...(view.pin !== undefined && { pin: keyed(view.pin, target) }),
    ...(parent !== undefined && {
      parent: {
        ...parent,
        problem: target(parent.problem),
        ...(parent.entry !== undefined && { entry: target(parent.entry) }),
        live: resolveLiveRequest(parent.live, target),
      },
    }),
  };
}

export function resolveProblemInputs(
  inputs: unknown,
  target: (id: string) => string,
) {
  return keyed(inputs as Record<string, number>, target);
}

// Adaptive indices are transient. Validate the actual assignments and all
// cases on the staged problem, even when the preview showed only one case.
export function keepProblemDesign(
  session: RegionSession,
  problem: string,
  inputs: Record<string, number>,
  name: string,
  stress = false,
) {
  const { assignments } = problemDesignAssignments(
    session.state,
    problem,
    inputs,
    name,
    stress,
  );
  return session.saveScenario(name, assignments);
}

export function problemDesignAssignments(
  page: Page,
  problem: string,
  inputs: Record<string, number>,
  name: string,
  stress = false,
  effectiveSpace?: DesignSpace,
) {
  const saved = page.problems?.find((p) => p.id === problem);
  const space =
    effectiveSpace ?? (saved ? systemSpace(page, saved, false) : undefined);
  if (typeof stress !== "boolean" || (stress && !saved?.stress))
    throw Error(
      "Use a boolean stress flag and save stress settings before rechecking.",
    );
  if (!space) throw Error("Choose a saved engineering problem.");
  validateProblemDefinition(page, space);
  if (
    !inputs ||
    typeof inputs !== "object" ||
    Array.isArray(inputs) ||
    Object.keys(inputs).length !== space.variables.length ||
    typeof name !== "string"
  )
    throw Error("Supply one physical input per variable and a design name.");
  const p = project(page);
  const assignments = space.variables.map((v) => {
    const value = inputs[v.id];
    if (
      !Object.hasOwn(inputs, v.id) ||
      !Number.isFinite(value) ||
      value < v.low ||
      value > v.high ||
      designCoordinate(page, p, v, value)?.value !== value
    )
      throw Error(
        "Use the exact, in-bounds input values for every problem variable.",
      );
    return { region: v.id, text: proposeValue(page, v.id, value).text };
  });
  const evaluate =
    stress && saved?.stress
      ? stressPointEvaluator(page, space, saved.stress)
      : designPointEvaluator(page, space);
  const point = evaluate(inputs, 0);
  if (!point.pass)
    throw Error(
      "Choose a resolved design that passes the selected requirements in every case.",
    );
  return { assignments, point };
}

/** Construct the same live panels as the canvas, with optional worksheet readouts. */
export function pinDesignSpace(
  session: RegionSession,
  plot: string,
  readings: readonly string[] = [],
  at?: { x: number; y: number },
) {
  if (!sourcePlot(session, plot).study?.space)
    throw Error("Save a design space before pinning it.");
  if (!Array.isArray(readings) || new Set(readings).size !== readings.length)
    throw Error("Choose distinct worksheet readings.");
  const columns = Math.max(1, Math.min(3, readings.length));
  return session.createLiveView(
    {
      title: "Design space",
      width: 1040,
      height: 780,
      columns,
      panels: [
        { id: crypto.randomUUID(), kind: "space", source: plot, span: columns },
        ...readings.map((source) => ({
          id: crypto.randomUUID(),
          kind: "value" as const,
          source,
        })),
      ],
    },
    at,
  );
}
