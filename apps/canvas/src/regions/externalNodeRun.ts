/** Headless execution of saved external compute nodes. Selection, ordering and
 * receipt storage only; the caller supplies an approved executor. */
import type { Page } from "./document.ts";
import type {
  ExternalComputeReceipt,
  ExternalComputeRequest,
  ExternalComputeValue,
} from "./externalCompute.ts";
import {
  evaluateExternalNodeStatus,
  withExternalReceipt,
  type ExternalComputeNodeSpec,
  type ExternalNodeState,
} from "./externalComputeNode.ts";
import type { LiveView } from "./liveView.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  ancestors,
  externalReceiptFor,
  project,
} from "./worksheetProjection.ts";
import { scenarioPage } from "./designScenarios.ts";

export type ExternalNodeInfo = {
  /** Live view region holding the node. */
  region: string;
  panel: string;
  title: string;
  adapterId: string;
  adapterVersion: string;
  state: ExternalNodeState;
  missingInputs: string[];
  inputBindings: Record<string, string>;
  outputBindings: Record<string, string>;
  outputs?: Record<string, number>;
  executedAt?: string;
  backend?: string;
  substituted?: string;
  /** Present with several operating corners; `state` is then the worst of them. */
  corners?: { scenario: string; label: string; state: ExternalNodeState }[];
};

/** What storing a result needs from whatever ran the node. */
export type ExternalNodeResult = Pick<
  ExternalComputeReceipt,
  | "status"
  | "diagnostics"
  | "adapterDigest"
  | "executedAt"
  | "elapsedMs"
  | "backend"
  | "substituted"
> & {
  outputs?: Readonly<Record<string, unknown>>;
  dataOutputs?: Readonly<Record<string, string>>;
  regimes?: readonly { name: string; ok: boolean; detail?: string }[];
};

export type ExternalNodeRun = {
  region: string;
  panel: string;
  adapterId: string;
  scenario: string;
  status: ExternalComputeReceipt["status"] | "unresolved" | "current";
  outputs?: Record<string, number>;
  diagnostics: string[];
  backend?: string;
  substituted?: string;
  elapsedMs?: number;
};

const STATE_ORDER: readonly ExternalNodeState[] = [
  "unresolved",
  "uncomputed",
  "stale",
  "current",
];

export function inspectExternalNodes(page: Page): ExternalNodeInfo[] {
  const p = project(page);
  const corners =
    page.contexts.length > 1
      ? page.contexts.map((ctx) => {
          const cPage = scenarioPage(page, ctx.id);
          return { ctx, page: cPage, projection: project(cPage) };
        })
      : [];
  return page.regions.flatMap((r) =>
    (r.liveView?.panels ?? []).flatMap((panel) => {
      if (panel.kind !== "external") return [];
      const spec = panel.external;
      const status = evaluateExternalNodeStatus(page, spec, p);
      const cornerStates = corners.map((c) => ({
        scenario: c.ctx.id,
        label: c.ctx.label,
        state: evaluateExternalNodeStatus(c.page, spec, c.projection).state,
      }));
      const receipt =
        externalReceiptFor(spec, status.currentKey) ?? spec.cachedReceipt;
      return [
        {
          region: r.id,
          panel: panel.id,
          title: panel.title ?? r.liveView!.title,
          adapterId: spec.adapterId,
          adapterVersion: spec.adapterVersion,
          state:
            STATE_ORDER.find((s) => cornerStates.some((c) => c.state === s)) ??
            status.state,
          ...(cornerStates.length ? { corners: cornerStates } : {}),
          missingInputs: [...status.missingInputs],
          inputBindings: { ...spec.inputBindings },
          outputBindings: { ...spec.outputBindings },
          ...(receipt
            ? {
                outputs: { ...receipt.outputs },
                executedAt: receipt.executedAt,
                ...(receipt.backend ? { backend: receipt.backend } : {}),
                ...(receipt.substituted
                  ? { substituted: receipt.substituted }
                  : {}),
              }
            : {}),
        },
      ];
    }),
  );
}

/** Every node by default. A current node can become stale once an upstream node
 * runs, so `executeExternalNodes` decides whether to skip it at its turn. */
export function selectExternalNodes(
  page: Page,
  ids?: readonly string[],
): ExternalNodeInfo[] {
  const nodes = inspectExternalNodes(page);
  if (!nodes.length) throw Error("This workspace has no external nodes.");
  if (ids === undefined) return nodes;
  if (!Array.isArray(ids) || !ids.length)
    throw Error("Choose at least one external node ID.");
  for (const id of ids)
    if (!nodes.some((n) => n.region === id || n.panel === id))
      throw Error(`Unknown external node "${id}".`);
  return nodes.filter((n) => ids.includes(n.region) || ids.includes(n.panel));
}

function specOf(page: Page, node: ExternalNodeInfo): ExternalComputeNodeSpec {
  const panel = page.regions
    .find((r) => r.id === node.region)
    ?.liveView?.panels.find((p) => p.id === node.panel);
  if (panel?.kind !== "external") throw Error("The external node changed.");
  return panel.external;
}

/** Upstream nodes first. Nodes in a cycle keep their document order. */
function executionOrder(page: Page, nodes: readonly ExternalNodeInfo[]) {
  const p = project(page);
  const needs = new Map(
    nodes.map((node) => {
      const upstream = new Set<string>();
      for (const id of Object.values(node.inputBindings)) {
        upstream.add(id);
        for (const a of ancestors(p, id)) upstream.add(a);
      }
      const spec = specOf(page, node);
      const dataDeps = new Set<string>();
      const rawDataBindings = spec.options?.dataBindings;
      if (
        rawDataBindings &&
        typeof rawDataBindings === "object" &&
        !Array.isArray(rawDataBindings)
      ) {
        for (const v of Object.values(
          rawDataBindings as Record<string, unknown>,
        )) {
          if (
            v &&
            typeof v === "object" &&
            typeof (v as Record<string, unknown>).region === "string" &&
            typeof (v as Record<string, unknown>).panel === "string"
          ) {
            dataDeps.add(
              `${(v as Record<string, string>).region}:${(v as Record<string, string>).panel}`,
            );
          }
        }
      }
      return [
        node,
        nodes.filter(
          (other) =>
            other !== node &&
            (dataDeps.has(`${other.region}:${other.panel}`) ||
              Object.values(other.outputBindings).some((id) =>
                upstream.has(id),
              )),
        ),
      ];
    }),
  );
  const ordered: ExternalNodeInfo[] = [];
  const waiting = [...nodes];
  while (waiting.length) {
    const ready = waiting.findIndex((n) =>
      needs.get(n)!.every((other) => ordered.includes(other)),
    );
    ordered.push(...waiting.splice(Math.max(ready, 0), 1));
  }
  return ordered;
}

/** Run nodes for every operating corner, upstream nodes first. Corners that share
 * a node's inputs share its result. */
export async function executeExternalNodes(
  start: Page,
  nodes: readonly ExternalNodeInfo[],
  execute: (
    request: ExternalComputeRequest,
    outputs: readonly string[],
  ) => Promise<ExternalNodeResult>,
  options: {
    /** Leave results that still match their inputs and tool build. */
    skipCurrent?: boolean;
    digestOf?: (
      id: string,
      version: string,
      nodeOptions?: Record<string, unknown>,
    ) => Promise<string | undefined>;
  } = {},
): Promise<{ runs: ExternalNodeRun[]; views: Map<string, LiveView> }> {
  let page = start;
  const runs: ExternalNodeRun[] = [];
  const views = new Map<string, LiveView>();
  const active = page.contexts.find((c) => c.id === page.active)!;
  // The active corner runs last, so its result is the one shown as latest.
  const corners = [...page.contexts.filter((c) => c !== active), active];
  for (const node of executionOrder(start, nodes)) {
    const digest = await options.digestOf?.(
      node.adapterId,
      node.adapterVersion,
      specOf(page, node).options,
    );
    const fresh = new Set<string>();
    for (const corner of corners) {
      const cPage = scenarioPage(page, corner.id);
      const p = project(cPage);
      const spec = specOf(page, node);
      const status = evaluateExternalNodeStatus(cPage, spec, p);
      const base = {
        region: node.region,
        panel: node.panel,
        adapterId: node.adapterId,
        scenario: corner.id,
      };
      if (status.state === "unresolved") {
        runs.push({
          ...base,
          status: "unresolved",
          diagnostics: [
            `Unresolved inputs: ${status.missingInputs.join(", ")}`,
          ],
        });
        continue;
      }
      const stored = externalReceiptFor(spec, status.currentKey);
      if (
        stored &&
        (fresh.has(status.currentKey) ||
          (options.skipCurrent &&
            (digest === undefined || digest === stored.adapterDigest)))
      ) {
        runs.push({
          ...base,
          status: "current",
          outputs: { ...stored.outputs },
          diagnostics: [],
        });
        continue;
      }
      const inputs: Record<string, ExternalComputeValue> = {};
      for (const [port, id] of Object.entries(spec.inputBindings)) {
        const q = responseQuantity(p, id)!;
        inputs[port] = { value: q.value, dimension: q.dimension };
      }
      const dataInputs: Record<string, string> = {};
      const rawDataBindings = spec.options?.dataBindings;
      if (
        rawDataBindings &&
        typeof rawDataBindings === "object" &&
        !Array.isArray(rawDataBindings)
      ) {
        for (const [port, ref] of Object.entries(
          rawDataBindings as Record<string, unknown>,
        )) {
          if (
            ref &&
            typeof ref === "object" &&
            typeof (ref as Record<string, unknown>).region === "string" &&
            typeof (ref as Record<string, unknown>).panel === "string" &&
            typeof (ref as Record<string, unknown>).port === "string"
          ) {
            const r = ref as Record<string, string>;
            const handle = p.externalDataOutputs?.get(
              `${r.region}:${r.panel}`,
            )?.[r.port];
            if (handle) dataInputs[port] = handle;
          }
        }
      }
      const receipt = await execute(
        {
          adapterId: spec.adapterId,
          adapterVersion: spec.adapterVersion,
          inputs,
          ...(Object.keys(dataInputs).length ? { dataInputs } : {}),
          ...(spec.options ? { options: spec.options } : {}),
        },
        Object.keys(spec.outputBindings),
      );
      const outputs: Record<string, number> = {};
      for (const [port, value] of Object.entries(receipt.outputs ?? {})) {
        const n =
          value && typeof value === "object" && "value" in value
            ? value.value
            : value;
        if (typeof n === "number" && Number.isFinite(n))
          outputs[port] = Object.is(n, -0) ? 0 : n;
      }
      const dataOutputs =
        receipt.dataOutputs && Object.keys(receipt.dataOutputs).length
          ? { ...receipt.dataOutputs }
          : undefined;
      const regimes = receipt.regimes?.length
        ? receipt.regimes.map((r) => ({ ...r }))
        : undefined;
      const identity = {
        ...(receipt.backend ? { backend: receipt.backend } : {}),
        ...(receipt.substituted ? { substituted: receipt.substituted } : {}),
      };
      runs.push({
        ...base,
        status: receipt.status,
        ...(receipt.status === "ok" ? { outputs } : {}),
        diagnostics: [...(receipt.diagnostics ?? [])],
        ...identity,
        elapsedMs: receipt.elapsedMs,
      });
      // A failure stores nothing, so the outputs stay unresolved.
      if (receipt.status !== "ok") continue;
      fresh.add(status.currentKey);
      const next = withExternalReceipt(spec, {
        requestKey: status.currentKey,
        adapterDigest: receipt.adapterDigest,
        outputs,
        ...(dataOutputs ? { dataOutputs } : {}),
        ...(regimes ? { regimes } : {}),
        executedAt: receipt.executedAt,
        elapsedMs: receipt.elapsedMs,
        ...identity,
      });
      page = {
        ...page,
        regions: page.regions.map((r) => {
          if (r.id !== node.region || !r.liveView) return r;
          const liveView: LiveView = {
            ...r.liveView,
            panels: r.liveView.panels.map((panel) =>
              panel.id === node.panel && panel.kind === "external"
                ? { ...panel, external: next }
                : panel,
            ),
          };
          views.set(r.id, liveView);
          return { ...r, liveView };
        }),
      };
    }
  }
  return { runs, views };
}
