/** Owner-validated request recipes; changed scalar values stay in their authored records. */
import * as f from "@manifold/foundation";
import { prepare, type Artifact } from "./artifactSampling.ts";
import { canvasSchemas } from "./canvasSchemas.ts";
import type { Page } from "./document.ts";
import { sameJson } from "./immutableJson.ts";
import type { SourceSelection } from "./resultSnapshot.ts";
import {
  samplingPlanSchema,
  planReference,
  readSamplingPlan,
  type SamplingPlan,
  type SamplingJob,
} from "./samplingPlanSchema.ts";
export {
  samplingPlanSchema,
  samplingSelector,
  planReference,
  samplingReference,
  readSamplingPlan,
  type SamplingPlan,
  type SamplingJob,
} from "./samplingPlanSchema.ts";

const json = (value: unknown) => value as f.Json,
  validatedRoots = new WeakMap<object, WeakSet<object>>(),
  validatedPlanByBody = new WeakMap<
    object,
    {
      page: Page;
      context: string;
      artifact: string;
      document: string;
      request: string;
      items: f.Document["items"];
    }
  >(),
  jobs = new WeakMap<object, { selection: string; job: SamplingJob }>(),
  artifactRequestKey = (artifact: Artifact) =>
    f.canonical(
      json({
        input: artifact.input,
        output: artifact.output,
        low: artifact.low,
        high: artifact.high,
        ...(artifact.code === undefined ? {} : { code: artifact.code }),
      }),
    ),
  resources: f.Resources = {
    read: () => ({
      status: "unavailable",
      reason: "Worksheet sources are inline",
    }),
  };

export function compileSamplingPlan(
  page: Page,
  artifact: Artifact,
  context: string,
  sources: f.Document | SourceSelection,
): SamplingPlan {
  const binding = {
    document: sources.document,
    artifact: artifact.id,
    context,
  };
  try {
    const captured = prepare({ ...page, active: context }, artifact, sources),
      c = page.contexts.find((c) => c.id === context)!;
    const { legacy: _, ...bounded } = captured;
    f.assert(
      f.byteLength(f.canonical(json(bounded))) <= 128 * 1024,
      "Calculation capture budget exceeded",
    );
    const plan: SamplingPlan = {
      ...binding,
      status: "ready",
      request: {
        input: artifact.input,
        output: artifact.output,
        low: artifact.low,
        high: artifact.high,
        ...(artifact.code === undefined ? {} : { code: artifact.code }),
      },
      definitions: captured.definitions.map((value) =>
        Object.hasOwn(c.base, value.id) || Object.hasOwn(c.overrides, value.id)
          ? { value }
          : { reference: f.reference(sources.document, "region:" + value.id) },
      ),
      bindings: captured.dependencies,
      sources: captured.sources,
    };
    samplingPlanSchema.validate(json(plan));
    return plan;
  } catch (error) {
    return {
      ...binding,
      status: "blocked",
      reason: String(error).slice(0, 2000),
    };
  }
}

export function samplingJob(
  document: f.Document,
  artifact: string,
  context: string,
): SamplingJob {
  const reference = planReference(document, artifact, context),
    plan = readSamplingPlan(document, artifact, context),
    selection = f.canonical(
      samplingPlanSchema.references(json(plan)).map((r) => {
        const got = f.resolve(document, r);
        return [
          r.item,
          got.status === "resolved" ? got.revision.id : got.status,
        ];
      }),
    ),
    prior = jobs.get(plan);
  if (prior?.selection === selection) return prior.job;
  const got = f.project(document, reference, canvasSchemas, resources);
  f.assert(
    got.status === "resolved" && got.projection.type === "sampling-capture@1",
    got.status === "resolved" ? "Invalid sampling projection" : got.reason,
  );
  const job = got.projection.value as unknown as SamplingJob;
  if (f.deeplyFrozen(plan)) jobs.set(plan, { selection, job });
  return job;
}

export function validateSamplingPlans(
  document: f.Document,
  page: Page,
  artifacts: readonly Artifact[],
  allowLegacy = false,
) {
  const prior = validatedRoots.get(document.items);
  if (prior?.has(document.revisions)) return;
  for (const artifact of artifacts) {
    const record = f.current(document, "artifact:" + artifact.id)!;
    if (record.schema === "canvas-artifact@1") {
      f.assert(
        allowLegacy,
        "Legacy artifact requires migration before publication",
      );
      continue;
    }
    f.assert(
      f.object(record.body) &&
        f.object(record.body.plans) &&
        Object.keys(record.body.plans).sort().join() ===
          page.contexts
            .map((c) => c.id)
            .sort()
            .join(),
      "Sampling plan contexts mismatch",
    );
    for (const context of page.contexts) {
      const plan = readSamplingPlan(document, artifact.id, context.id);
      const request = artifactRequestKey(artifact);
      const planHit = validatedPlanByBody.get(plan);
      if (
        planHit &&
        planHit.page === page &&
        planHit.context === context.id &&
        planHit.artifact === artifact.id &&
        planHit.document === document.document &&
        planHit.request === request &&
        (plan.status === "ready"
          ? plan.sources.every(
              (s) =>
                s.reference.selection.kind === "pin" &&
                f.current(document, s.reference.item)?.id ===
                  s.reference.selection.revision,
            )
          : planHit.items === document.items)
      )
        continue;
      const expected = compileSamplingPlan(
        page,
        artifact,
        context.id,
        document,
      );
      f.assert(
        sameJson(plan, expected),
        "Sampling plan differs from accepted worksheet meaning",
      );
      if (!allowLegacy && f.deeplyFrozen(plan))
        validatedPlanByBody.set(plan, {
          page,
          context: context.id,
          artifact: artifact.id,
          document: document.document,
          request,
          items: document.items,
        });
    }
  }
  if (!allowLegacy) {
    const roots = prior ?? new WeakSet<object>();
    roots.add(document.revisions);
    validatedRoots.set(document.items, roots);
  }
}
