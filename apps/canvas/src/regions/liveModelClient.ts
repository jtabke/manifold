/** Blocking access to approved models on the local canvas server, for the page and
 * for its background workers. Only fast models are offered here. */
import type { ModelCallResult } from "./declaredModel.ts";
import { setLiveModelHost, type LiveModel } from "./liveModels.ts";

/** Model name -> approved version of its code. */
export type LiveApprovals = Readonly<Record<string, string>>;
export const EVALUATE = "/api/python-models/evaluate";
/** A model that takes longer than this for one request is no longer live. */
const TIMEOUT_MS = 2000;
const MAX_CALLS = 1000;

let approvals: LiveApprovals = {};
let onFailure: ((model: string, status: number) => void) | undefined;

function request(
  model: string,
  sha256: string,
  calls: readonly Readonly<Record<string, number>>[],
): ModelCallResult[] {
  const http = new XMLHttpRequest();
  http.open("POST", EVALUATE, false);
  http.setRequestHeader("Content-Type", "application/json");
  http.send(
    JSON.stringify({
      model,
      sha256,
      calls: calls.map((inputs) => ({ inputs, factors: {} })),
      allowExecution: true,
      timeoutMs: TIMEOUT_MS,
    }),
  );
  let body: { results?: ModelCallResult[]; error?: string } = {};
  try {
    body = JSON.parse(http.responseText);
  } catch {
    // Reported below.
  }
  if (http.status !== 200 || !body.results) {
    onFailure?.(model, http.status);
    const error = body.error ?? "The canvas server did not answer.";
    return calls.map(() => ({ error }));
  }
  return body.results;
}

export function setLiveApprovals(
  next: LiveApprovals,
  failed?: (model: string, status: number) => void,
): void {
  approvals = next;
  onFailure = failed ?? onFailure;
  const models = new Map<string, LiveModel>(
    Object.entries(next).map(([model, sha256]) => [
      model,
      {
        version: sha256,
        run: (calls) => {
          const results: ModelCallResult[] = [];
          for (let i = 0; i < calls.length; i += MAX_CALLS)
            results.push(
              ...request(model, sha256, calls.slice(i, i + MAX_CALLS)),
            );
          return results;
        },
      },
    ]),
  );
  setLiveModelHost(models.size ? (node) => models.get(node.model) : undefined);
}
export const liveApprovals = () => approvals;

const MESSAGE = "manifold-live-models";
/** Give a new worker the functions this page may use, before its first job. */
export function withLiveModels(worker: Worker): Worker {
  if (Object.keys(approvals).length)
    worker.postMessage({ [MESSAGE]: approvals });
  return worker;
}
/** Worker side. Import `liveModelWorker.ts` before the worker's own handler. */
export function receiveLiveModels(scope: {
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent) => void,
  ) => void;
}): void {
  scope.addEventListener("message", (event) => {
    const given = event.data?.[MESSAGE];
    if (!given) return;
    event.stopImmediatePropagation();
    setLiveApprovals(given);
  });
}
