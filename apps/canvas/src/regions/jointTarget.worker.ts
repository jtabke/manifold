import {
  validateSensitivityGroups,
  sensitivityRow,
  sortSensitivity,
} from "./jointSensitivity.ts";
import {
  jointTarget,
  type JointRequest,
  type JointResult,
} from "./jointTarget.ts";
import type { Page } from "./document.ts";

// Transfer the effective rows, bindings and requested study only. No session,
// datasets, saved alternatives or history cross the worker boundary.
export type JointWork = Pick<Page, "regions" | "links" | "plots"> & {
  request: JointRequest;
  comparison?: { groups: JointRequest["inputs"][]; baseline: JointResult };
};
self.onmessage = ({
  data: { regions, links, plots, request, comparison },
}: MessageEvent<JointWork>) => {
  try {
    const page: Page = {
      regions,
      links,
      active: "trial",
      contexts: [{ id: "trial", label: "Trial", base: {}, overrides: {} }],
      plots,
      layout: {},
      origin: { x: 0, y: 0 },
    };
    if (comparison) {
      const { groups, baseline } = comparison;
      validateSensitivityGroups(page, request, groups);
      const rows = groups.map((group, i) => {
        const { row } = sensitivityRow(page, request, group, baseline);
        self.postMessage({ progress: i + 1 });
        return row;
      });
      self.postMessage({ rows: sortSensitivity(rows, baseline.goals) });
      return;
    }
    self.postMessage({ result: jointTarget(page, request) });
  } catch (error) {
    self.postMessage({ error: (error as Error).message });
  }
};
