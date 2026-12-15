import type { Page } from "../document";
import type { JointRequest } from "../jointTarget";
import type { JointWork } from "../jointTarget.worker";
import { project } from "../worksheetProjection";
export function jointWork(page: Page, request: JointRequest): JointWork {
  const p = project(page);
  const work: JointWork = {
    request,
    links: page.links,
    plots: request.study
      ? page.plots
          .filter((plot) => plot.id === request.study!.plot)
          .map((plot) => ({
            ...plot,
            study: { space: plot.study?.space },
          }))
      : [],
    regions: page.regions.flatMap(
      ({
        id,
        mathVersion,
        label,
        provisional,
        displayUnit,
        data,
        indexedCsv,
        external,
        liveView,
        source,
        indexedBinding,
      }) =>
        data || indexedCsv || external || liveView
          ? []
          : [
              {
                id,
                text: p.texts[id],
                mathVersion,
                label,
                provisional,
                displayUnit,
                source,
                indexedBinding,
              },
            ],
    ),
  };
  return work;
}
export function jointWorker() {
  return new Worker(new URL("../jointTarget.worker.ts", import.meta.url), {
    type: "module",
  });
}
