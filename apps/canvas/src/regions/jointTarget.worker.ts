import "./liveModelWorker.ts";
import {
  jointBoundary,
  type BoundaryRequest,
  type BoundaryResult,
} from "./jointBoundary.ts";
import { necessaryBounds, type NecessaryBounds } from "./necessaryBounds.ts";
import {
  validateSensitivityGroups,
  sensitivityRow,
  sortSensitivity,
  type SensitivityRow,
} from "./jointSensitivity.ts";
import {
  jointTarget,
  type JointRequest,
  type JointResult,
} from "./jointTarget.ts";
import { jointTradeoffs, type TradeoffResult } from "./jointTradeoffs.ts";
import type { Page } from "./document.ts";

// Transfer the effective rows, bindings and requested study only. No session,
// datasets, saved alternatives or history cross the worker boundary.
export type JointJob =
  | JointRequest
  | (JointRequest & { tradeoffs: true })
  | BoundaryRequest
  | (JointRequest & { groups: JointRequest["inputs"][] });
export type JointWork = Pick<
  Page,
  "regions" | "links" | "plots" | "problems"
> & {
  request: JointJob;
  baseline?: JointResult;
};
export type JointReply = {
  result?: JointResult;
  necessary?: NecessaryBounds;
  tradeoffs?: TradeoffResult;
  rows?: SensitivityRow[];
  boundary?: BoundaryResult;
  progress?: number;
  total?: number;
  error?: string;
};
const send = (message: JointReply) => self.postMessage(message);
self.onmessage = ({
  data: { regions, links, plots, problems, request, baseline },
}: MessageEvent<JointWork>) => {
  try {
    const page: Page = {
      regions,
      links,
      active: "trial",
      contexts: [{ id: "trial", label: "Trial", base: {}, overrides: {} }],
      plots,
      problems,
      layout: {},
      origin: { x: 0, y: 0 },
    };
    if ("tradeoffs" in request) {
      send({
        tradeoffs: jointTradeoffs(page, request, baseline, (progress, total) =>
          send({ progress, total }),
        ),
      });
      return;
    }
    if ("axis" in request) {
      send({
        boundary: jointBoundary(
          page,
          request,
          (progress, total) => send({ progress, total }),
          baseline,
        ),
      });
      return;
    }
    if ("groups" in request) {
      const { groups, ...base } = request;
      validateSensitivityGroups(page, base, groups);
      const initial = baseline ?? jointTarget(page, base);
      const rows = groups.map((group, i) => {
        const { row } = sensitivityRow(page, base, group, initial);
        send({ progress: i + 1 });
        return row;
      });
      send({ rows: sortSensitivity(rows, initial.goals) });
      return;
    }
    const result = jointTarget(page, request);
    send({ result, necessary: necessaryBounds(page, result) });
  } catch (error) {
    send({ error: (error as Error).message });
  }
};
