import { jointTarget, type JointRequest } from "./jointTarget.ts";
import type { Page } from "./document.ts";

// Transfer the effective rows, bindings and requested study only. No session,
// datasets, saved alternatives or history cross the worker boundary.
export type JointWork = Pick<Page, "regions" | "links" | "plots"> & {
  request: JointRequest;
};
self.onmessage = ({
  data: { regions, links, plots, request },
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
    self.postMessage({ result: jointTarget(page, request) });
  } catch (error) {
    self.postMessage({ error: (error as Error).message });
  }
};
