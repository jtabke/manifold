import type { Page } from "./document.ts";
import {
  architectureOptions,
  compareArchitecture,
  compareSavedArchitecture,
  type ArchitectureRoute,
} from "./designArchitecture.ts";

export type ArchitectureQuery = { problem: string; index?: number } & (
  | { routes?: ArchitectureRoute[]; scenario?: never }
  | { scenario: string; routes?: never }
);

function id(value: unknown): string {
  if (typeof value !== "string" || !value)
    throw Error("Expected a nonempty architecture ID.");
  return value;
}

/** Resolve creation aliases in the same batch without silently discarding fields. */
export function resolveArchitectureRoutes(
  raw: unknown,
  resolve: (id: string) => string,
): ArchitectureRoute[] {
  if (!Array.isArray(raw) || !raw.length)
    throw Error("Provide at least one architecture route.");
  return raw.map((route) => {
    if (
      !route ||
      typeof route !== "object" ||
      Array.isArray(route) ||
      Object.keys(route).some((key) => key !== "target" && key !== "source")
    )
      throw Error("Use only target and source IDs on each route.");
    return {
      target: resolve(id(route.target)),
      source: resolve(id(route.source)),
    };
  });
}

/** Discovery and preview are distinct reads. The latter does not resend the
 * potentially large matrix of compatible sources and substitute models. */
export function inspectArchitecture(page: Page, raw: unknown) {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Object.keys(raw).some(
      (key) => !["problem", "routes", "scenario", "index"].includes(key),
    )
  )
    throw Error("Choose a saved problem with optional routes or scenario.");
  const query = raw as Record<string, unknown>;
  const problem = id(query.problem),
    active = page.active;
  if (Object.hasOwn(query, "routes") && Object.hasOwn(query, "scenario"))
    throw Error("Preview new routes or compare a saved scenario, separately.");
  function inspect(result: ReturnType<typeof compareArchitecture>) {
    if (!Object.hasOwn(query, "index")) return result.summary;
    if (typeof query.index !== "number")
      throw Error("Supply a numeric architecture grid index.");
    return { ...result.summary, point: result.point(query.index) };
  }
  if (Object.hasOwn(query, "routes")) {
    const routes = resolveArchitectureRoutes(query.routes, (v) => v);
    return {
      problem,
      active,
      routes,
      options: null,
      comparison: inspect(compareArchitecture(page, problem, routes)),
    };
  }
  if (Object.hasOwn(query, "scenario")) {
    const scenario = id(query.scenario);
    return {
      problem,
      active,
      scenario,
      options: null,
      comparison: inspect(compareSavedArchitecture(page, problem, scenario)),
    };
  }
  if (Object.hasOwn(query, "index"))
    throw Error("Choose routes or a saved scenario to inspect a grid point.");
  return {
    problem,
    active,
    options: architectureOptions(page, problem),
    comparison: null,
  };
}
