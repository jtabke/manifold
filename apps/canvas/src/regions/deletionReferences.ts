import { indexedReferences } from "./indexedInputs.ts";
import { liveViewReferences } from "./liveView.ts";
import { conservationNetworkReferences } from "./conservationPorts.ts";
import { studyReferences } from "./investigations.ts";
import type { Artifact } from "./artifactSampling.ts";
import type { Page } from "./document.ts";
import { plotOutputs } from "./responsePlot.ts";
import { project } from "./worksheetProjection.ts";

export type DeletionBlocker = {
  id: string;
  kind:
    | "Worksheet region"
    | "Live view"
    | "Engineering problem"
    | "Live response plot"
    | "Data relation"
    | "Computed result"
    | "Model exterior"
    | "Model presentation"
    | "Drawing in area"
    | "Conservation network";
  label: string;
  sources: { id: string; label: string }[];
  selectable: boolean;
  contexts?: string[];
  fallback?: string;
  remedy?: string;
};

export class DeletionBlocked extends Error {
  readonly blockers: readonly DeletionBlocker[];
  constructor(
    blockers: readonly DeletionBlocker[],
    message = "Other objects depend on this selection. Review the references before deleting.",
  ) {
    super(message);
    this.name = "DeletionBlocked";
    this.blockers = blockers;
  }
}

export function worksheetDeletionReferences(
  page: Page,
  artifacts: readonly Artifact[],
  ids: ReadonlySet<string>,
) {
  if (!ids.size) return [];
  const blockers = new Map<string, DeletionBlocker>();
  const projection = project(page);
  const regionLabel = (id: string) => {
    const region = page.regions.find((r) => r.id === id);
    const statement = projection.statements.get(id);
    return (
      region?.label ||
      (statement && !statement.anonymous && statement.name) ||
      region?.text.slice(0, 75) ||
      "Worksheet region"
    );
  };
  const add = (
    id: string,
    kind: DeletionBlocker["kind"],
    label: string,
    sources: (string | undefined)[],
    selectable: boolean,
    context?: string,
    fallback?: string,
  ) => {
    if (ids.has(id)) return;
    const matched = sources.filter(
      (source): source is string => !!source && ids.has(source),
    );
    if (!matched.length) return;
    const existing = blockers.get(id);
    const sourceIds = new Set([
      ...(existing?.sources.map(({ id }) => id) ?? []),
      ...matched,
    ]);
    blockers.set(id, {
      id,
      kind,
      label,
      selectable,
      sources: [...sourceIds].map((source) => ({
        id: source,
        label: regionLabel(source),
      })),
      ...(context
        ? { contexts: [...new Set([...(existing?.contexts ?? []), context])] }
        : existing?.contexts
          ? { contexts: existing.contexts }
          : {}),
      ...(fallback ? { fallback } : {}),
    });
  };
  for (const r of page.regions)
    if (r.liveView)
      add(
        r.id,
        "Live view",
        r.liveView.title,
        liveViewReferences(r.liveView),
        true,
      );
  for (const net of page.networks ?? [])
    add(
      `network:${net.id}`,
      "Conservation network",
      net.name,
      conservationNetworkReferences(net),
      false,
    );
  if (page.regions.some((region) => ids.has(region.id))) {
    for (const context of page.contexts)
      for (const [owner, links] of Object.entries(
        project(page, context.id).bindings,
      ))
        add(
          owner,
          "Worksheet region",
          regionLabel(owner),
          Object.values(links),
          true,
          context.label,
        );
    for (const [owner, links] of Object.entries(page.links ?? {}))
      add(
        owner,
        "Worksheet region",
        regionLabel(owner),
        Object.values(links),
        true,
      );
    for (const region of page.regions)
      if (region.source || region.indexedBinding || region.indexedAnalysis)
        add(
          region.id,
          "Worksheet region",
          regionLabel(region.id),
          [
            region.source?.dataset ?? region.indexedBinding?.dataset,
            ...(region.indexedAnalysis
              ? indexedReferences(region.indexedAnalysis)
              : []),
          ],
          true,
        );
    for (const problem of page.problems ?? []) {
      add(
        problem.id,
        "Engineering problem",
        problem.name,
        studyReferences(problem),
        false,
      );
      const blocker = blockers.get(problem.id);
      if (blocker)
        blocker.remedy =
          "Edit or remove this problem in Design Explorer before deleting.";
    }
    for (const plot of page.plots)
      add(
        plot.id,
        "Live response plot",
        `${plotOutputs(plot).map(regionLabel).join(", ")} vs ${regionLabel(plot.input)}`,
        [
          plot.input,
          ...plotOutputs(plot),
          ...studyReferences(plot.study),
          ...(plot.view?.measurements ? [plot.view.measurements.dataset] : []),
        ],
        true,
      );
    for (const relation of page.dataRelations ?? [])
      add(
        relation.id,
        "Data relation",
        `${regionLabel(relation.output)} from ${regionLabel(relation.dataset)}`,
        [
          relation.dataset,
          relation.output,
          ...relation.bindings.map((binding) => binding.quantity),
        ],
        false,
        undefined,
        relation.output,
      );
    for (const artifact of artifacts)
      add(
        artifact.id,
        "Computed result",
        `${regionLabel(artifact.output)} vs ${regionLabel(artifact.input)}`,
        [artifact.input, artifact.output],
        false,
        undefined,
        artifact.output,
      );
  }
  for (const model of page.models ?? []) {
    const { primaryOutput, exploreInput, exterior } = model.presentation ?? {};
    const plot = page.plots.find(
      (plot) => plot.id === exterior?.source && ids.has(plot.id),
    );
    const fields = [
      ...(primaryOutput && ids.has(primaryOutput)
        ? [{ id: primaryOutput, field: "Primary output" }]
        : []),
      ...(exploreInput && ids.has(exploreInput)
        ? [{ id: exploreInput, field: "Explore input" }]
        : []),
    ];
    if (!plot && !fields.length) continue;
    blockers.set(model.id, {
      id: model.id,
      kind: fields.length ? "Model presentation" : "Model exterior",
      label: model.name,
      sources: [
        ...fields.map(({ id }) => ({ id, label: regionLabel(id) })),
        ...(plot
          ? [
              {
                id: plot.id,
                label: `${regionLabel(plot.output)} vs ${regionLabel(plot.input)}`,
              },
            ]
          : []),
      ],
      remedy: `Clear or change ${[...fields.map(({ field }) => field), ...(plot ? ["Exterior source"] : [])].join(" and ")} in model settings before deleting.`,
      selectable: false,
    });
  }
  return [...blockers.values()];
}
