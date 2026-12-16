import {
  combinationOptions,
  findCombinations,
  type CombinationPlan,
} from "./designCombinations.ts";
import { understandSystem } from "./systemUnderstanding.ts";
import { synthesizeSystems, type SynthesisPlan } from "./systemSynthesis.ts";
import type { SystemSpec } from "./systemGraph.ts";
import type { Page } from "./document.ts";
import {
  architectureOptions,
  compareArchitecture,
  compareSavedArchitecture,
  type ArchitectureRoute,
} from "./designArchitecture.ts";

import {
  architectureSearchOptions,
  searchArchitectures,
  type ArchitectureSearch,
} from "./architectureSearch.ts";

export type SystemUnderstandingRequest =
  | true
  | { input: string; value: number };
export type ArchitectureQuery = { problem: string } & (
  | {
      combinations?: never;
      understanding?: never;
      routes?: ArchitectureRoute[];
      scenario?: never;
      index?: number;
      search?: never;
      synthesis?: never;
    }
  | {
      combinations?: never;
      understanding?: never;
      scenario: string;
      routes?: never;
      index?: number;
      search?: never;
      synthesis?: never;
    }
  | {
      combinations?: never;
      understanding?: never;
      search: ArchitectureSearch;
      synthesis?: never;
      scenario?: never;
      routes?: never;
      index?: never;
    }
  | {
      combinations?: never;
      understanding?: never;
      synthesis: SynthesisPlan;
      search?: never;
      scenario?: never;
      routes?: never;
      index?: never;
    }
  | {
      combinations: true | CombinationPlan;
      understanding?: never;
      search?: never;
      synthesis?: never;
      scenario?: never;
      routes?: never;
      index?: never;
    }
  | {
      combinations?: never;
      understanding: SystemUnderstandingRequest;
      search?: never;
      synthesis?: never;
      scenario?: never;
      routes?: never;
      index?: never;
    }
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
  allowEmpty = false,
): ArchitectureRoute[] {
  if (!Array.isArray(raw) || (!raw.length && !allowEmpty))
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

/** Resolve only ID fields. Preserve all other keys for domain validation. */
export function resolveSystemSpec(
  raw: unknown,
  resolve: (id: string) => string,
): SystemSpec {
  const spec = raw as SystemSpec;
  if (
    !spec ||
    typeof spec !== "object" ||
    Array.isArray(spec) ||
    !Array.isArray(spec.portTypes) ||
    !Array.isArray(spec.relations) ||
    !Array.isArray(spec.variables)
  )
    throw Error("Supply portTypes, relations and variables arrays.");
  const ref = (value: unknown) => resolve(id(value));
  return {
    ...spec,
    portTypes: spec.portTypes.map((row) => ({ ...row, port: ref(row?.port) })),
    relations: spec.relations.map((row) => ({
      ...row,
      model: ref(row?.model),
      other: ref(row?.other),
    })),
    variables: spec.variables.map((row) => ({
      ...row,
      model: ref(row?.model),
      input: ref(row?.input),
    })),
  };
}

/** Discovery and preview are distinct reads. The latter does not resend the
 * potentially large matrix of compatible sources and substitute models. */
export function inspectArchitecture(page: Page, raw: unknown) {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Object.keys(raw).some(
      (key) =>
        ![
          "problem",
          "routes",
          "scenario",
          "index",
          "search",
          "synthesis",
          "understanding",
          "combinations",
        ].includes(key),
    )
  )
    throw Error("Choose a saved problem with optional routes or scenario.");
  const query = raw as Record<string, unknown>;
  const problem = id(query.problem),
    active = page.active;
  const separate = [
    "combinations",
    "understanding",
    "synthesis",
    "search",
  ].find((key) => Object.hasOwn(query, key));
  if (
    separate &&
    Object.keys(query).some((key) => key !== "problem" && key !== separate)
  )
    throw Error(`Use ${separate} separately from other architecture queries.`);
  if (separate === "combinations") {
    return {
      problem,
      active,
      options: null,
      comparison: null,
      combinations:
        query.combinations === true
          ? combinationOptions(page, problem)
          : findCombinations(
              page,
              problem,
              query.combinations as CombinationPlan,
            ),
    };
  }
  if (separate === "understanding") {
    return {
      problem,
      active,
      options: null,
      comparison: null,
      understanding: understandSystem(page, problem, query.understanding),
    };
  }
  if (separate === "synthesis") {
    return {
      problem,
      active,
      options: null,
      comparison: null,
      synthesis: synthesizeSystems(
        page,
        problem,
        query.synthesis as SynthesisPlan,
      ),
    };
  }
  if (separate === "search") {
    return {
      problem,
      active,
      options: null,
      comparison: null,
      search: searchArchitectures(
        page,
        problem,
        query.search as ArchitectureSearch,
      ),
    };
  }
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
  const options = architectureOptions(page, problem);
  return {
    problem,
    active,
    options: {
      ...options,
      ...architectureSearchOptions(page, problem, options),
    },
    comparison: null,
  };
}
