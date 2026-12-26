/** Runs approved Python blocks for one open canvas.
 *
 * A person approves one version of one model by pressing Run. While that version is
 * unchanged, its block reruns when an input changes. Approval lasts for this page
 * load and is never saved in the workspace. */
import {
  checkDeclaredModel,
  parseModelDeclaration,
  type DeclaredModelCheck,
  type ModelCall,
  type ModelCallResult,
  type ModelDeclaration,
  type ModelHost,
} from "./declaredModel.ts";
import { scenarioPage } from "./designScenarios.ts";
import type { Page, RegionSession } from "./document.ts";
import {
  MAX_FIT_RUNS,
  evaluateFit,
  fitRunCount,
  fitRuns,
  planFitRuns,
  type Fit,
  type FitRun,
} from "./modelApproximation.ts";
import {
  EVALUATE,
  setLiveApprovals,
  type LiveApproval,
  type LiveApprovals,
} from "./liveModelClient.ts";
import { setModelDiskDigests } from "./liveModels.ts";
import type {
  ExternalComputeCachedReceipt,
  ExternalComputeNodeSpec,
} from "./externalComputeNode.ts";
import {
  executeExternalNodes,
  inspectExternalNodes,
} from "./externalNodeRun.ts";
import {
  PYTHON_MODEL_ADAPTER,
  fitDomain,
  modelDataInputs,
  modelInputs,
  modelFromCanvas,
  pythonModelNode,
  rebindPythonModel,
  runPythonModelNode,
} from "./pythonModel.ts";
import {
  verifyPythonAgainstCsv,
  type BenchVerificationResult,
} from "./pythonBenchVerify.ts";

export type PythonModelEntry = Readonly<{
  id: string;
  file?: string;
  sha256?: string;
  declaration?: ModelDeclaration;
  error?: string;
}>;
export type PythonModelState = Readonly<{
  /** Undefined until the first reply; null when no folder was given. */
  folder?: string | null;
  models: readonly PythonModelEntry[];
  /** Model ID to the approved version of its code. */
  approved: Readonly<Record<string, string>>;
  running: boolean;
  errors: Readonly<Record<string, string>>;
  /** Approved and fast enough to answer while a value moves. */
  live: LiveApprovals;
  /** Runs that take long enough to report. */
  runs: Readonly<Record<string, { seconds: number; progress?: number }>>;
  /** Results before the code last changed, by input key. */
  previous: Readonly<Record<string, readonly ExternalComputeCachedReceipt[]>>;
  fits: Readonly<Record<string, FitState>>;
  /** Signed discrepancy (fast/approx minus full) at the last confirmed run, by model and output port. */
  fidelityGap: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Pictures and tables, by model and exact inputs. */
  shown: ReadonlyMap<string, Shown>;
}>;
export type FitState = Readonly<
  | { step: "running"; done: number; total: number }
  | { step: "failed"; error: string }
  | { step: "ready"; sha256: string; fit: Fit; runs: readonly FitRun[] }
>;
export type ShownItem = Readonly<
  | { kind: "columns"; columns: readonly ShownColumn[] }
  | { kind: "grid"; rows: readonly (readonly (number | null)[])[] }
  | { kind: "image"; png: string }
  | { kind: "error"; message: string }
>;
export type ShownColumn = {
  name: string;
  values: readonly (number | string | null)[];
};
export type Shown = Readonly<Record<string, ShownItem>>;

const LIST = "/api/python-models";
/** A slower model keeps its stored results and runs only after an edit. */
const LIVE_MS = 25;
/** A model slower than this runs only when a person asks. */
const MANUAL_MS = 5000;
/** Keeps each request inside the server's size limit. */
const MAX_CALLS = 1000;

let state: PythonModelState = {
  models: [],
  approved: {},
  running: false,
  errors: {},
  live: {},
  runs: {},
  previous: {},
  fits: {},
  fidelityGap: {},
  shown: new Map(),
};
const listeners = new Set<() => void>();
function update(change: Partial<PythonModelState>) {
  state = { ...state, ...change };
  listeners.forEach((l) => l());
}
export const pythonModels = {
  get: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

const FOLDER_KEY = "manifold.python-folder";
/** Send one request to the local server, or throw its reason. */
async function post(
  action:
    | "folder"
    | "save"
    | "source"
    | "edit"
    | "stop"
    | "fit-get"
    | "fit-save",
  body: unknown,
) {
  const response = await fetch(`${LIST}/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const reply = await response.json().catch(() => ({}));
  if (!response.ok)
    throw Error(reply.error ?? "The canvas server did not answer.");
  return reply;
}
/** Use a folder the person named, now and after the server restarts. */
export async function choosePythonFolder(folder: string): Promise<void> {
  await post("folder", { folder });
  localStorage.setItem(FOLDER_KEY, folder);
  await refreshPythonModels();
}
/** Keep a dropped file in the models folder and return the models it defines. */
export async function savePythonFile(
  name: string,
  text: string,
): Promise<PythonModelEntry[]> {
  const saved: { models: { id: string }[] } = await post("save", {
    name,
    text,
  });
  await refreshPythonModels();
  return state.models.filter((m) => saved.models.some((s) => s.id === m.id));
}

let listed = "";
let restored = false;
/** Read the models folder. Reading never runs code. */
export async function refreshPythonModels(): Promise<void> {
  let body: {
    folder?: string | null;
    models?: Record<string, unknown>[];
    running?: PythonModelState["runs"];
  };
  try {
    const response = await fetch(LIST, { cache: "no-store" });
    if (!response.ok) throw Error();
    body = await response.json();
  } catch {
    body = { folder: null, models: [] };
  }
  if (body.folder === null && !restored) {
    restored = true;
    const folder = localStorage.getItem(FOLDER_KEY);
    if (folder)
      try {
        body = await post("folder", { folder });
      } catch {
        // The folder moved. The person can choose it again.
      }
  }
  const text = JSON.stringify(body);
  if (text === listed) return;
  listed = text;
  const nextModels = (body.models ?? []).map((m): PythonModelEntry => {
    const id = String(m.id);
    if (typeof m.error === "string") return { id, error: m.error };
    const base = { id, file: String(m.file), sha256: String(m.sha256) };
    try {
      return { ...base, declaration: parseModelDeclaration(m.declaration) };
    } catch (error) {
      return { ...base, error: (error as Error).message };
    }
  });
  update({
    runs: body.running ?? {},
    folder: typeof body.folder === "string" ? body.folder : null,
    models: nextModels,
  });
  const digests: Record<string, string> = {};
  for (const m of nextModels) if (m.sha256) digests[m.id] = m.sha256;
  const digestsChanged = setModelDiskDigests(digests);
  if (updateLive() || digestsChanged) recompute();
}

/** Fastest time for one evaluation, by version of the code. */
const times = new Map<string, number>();
const tooSlow = new Set<string>();

function sameApproval(
  a: LiveApproval | undefined,
  b: LiveApproval | undefined,
): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      typeof a === "object" &&
      typeof b === "object" &&
      "fidelity" in a &&
      "fidelity" in b &&
      a.sha256 === b.sha256 &&
      a.fidelity === b.fidelity)
  );
}

/** Offer approved, fast models to the worksheet. True when that changed. */
function updateLive(): boolean {
  const live = Object.fromEntries(
    Object.keys(state.approved).flatMap((model): [string, LiveApproval][] => {
      const sha256 = approvedVersion(model);
      const fit = state.fits[model];
      const entry = state.models.find((m) => m.id === model);
      if (!sha256) return [];
      if (!tooSlow.has(sha256) && (times.get(sha256) ?? Infinity) <= LIVE_MS)
        return [[model, sha256]];
      if (fit?.step === "ready" && fit.sha256 === sha256)
        return [[model, fit.fit]];
      if (entry?.declaration?.fastFunction)
        return [[model, { sha256, fidelity: "fast" }]];
      return [];
    }),
  );
  const names = Object.keys(live);
  if (
    names.length === Object.keys(state.live).length &&
    names.every((name) => sameApproval(live[name], state.live[name]))
  )
    return false;
  setLiveApprovals(live, (model, status) => {
    const sha256 = live[model];
    if (status === 504 && typeof sha256 === "string") tooSlow.add(sha256);
    // Never change what the page computes from in the middle of a calculation.
    queueMicrotask(() => {
      if (status === 409) void refreshPythonModels();
      if (updateLive()) recompute();
    });
  });
  update({ live });
  return true;
}
let recompute = () => {};

const shownKey = (
  model: string,
  sha256: string,
  inputs: Readonly<Record<string, number>>,
  dataInputs?: Readonly<Record<string, string>>,
) =>
  JSON.stringify([
    model,
    sha256,
    Object.entries(inputs).sort(([a], [b]) => (a < b ? -1 : 1)),
    dataInputs
      ? Object.entries(dataInputs).sort(([a], [b]) => (a < b ? -1 : 1))
      : null,
  ]);
const MAX_SHOWN = 24;
function remember(key: string, item: Shown) {
  const shown = new Map(state.shown);
  shown.delete(key);
  shown.set(key, item);
  while (shown.size > MAX_SHOWN) shown.delete(shown.keys().next().value!);
  update({ shown });
}

async function evaluate(
  model: string,
  sha256: string,
  calls: readonly (ModelCall & { show?: true })[],
  fidelity: "full" | "fast" = "full",
): Promise<(ModelCallResult & { shown?: Shown })[]> {
  const response = await fetch(EVALUATE, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      sha256,
      ...(fidelity === "fast" ? { fidelity: "fast" } : {}),
      calls,
      allowExecution: true,
    }),
  });
  const body = await response.json();
  if (!response.ok) {
    if (response.status === 409) await refreshPythonModels();
    throw Error(body.error ?? "The model could not run.");
  }
  if (fidelity === "full") {
    const ms = typeof body.modelMs === "number" ? body.modelMs : body.elapsedMs;
    const each = ms / calls.length;
    times.set(sha256, Math.min(times.get(sha256) ?? Infinity, each));
  }
  return body.results;
}
function hostFor(
  model: string,
  sha256: string,
  show = false,
  fidelity: "full" | "fast" = "full",
): ModelHost {
  return async (calls) => {
    const results: ModelCallResult[] = [];
    for (let i = 0; i < calls.length; i += MAX_CALLS) {
      const part = calls.slice(i, i + MAX_CALLS);
      const single = show && part.length === 1;
      const answers = await evaluate(
        model,
        sha256,
        single ? [{ ...part[0], show: true }] : part,
        fidelity,
      );
      const { shown } = answers[0];
      if (single && shown)
        remember(
          shownKey(
            model,
            sha256,
            part[0].inputs,
            part[0].dataInputs as Readonly<Record<string, string>> | undefined,
          ),
          shown,
        );
      results.push(...answers);
    }
    return results;
  };
}

/** Pictures and tables for the block's present inputs. */
export function shownFor(
  page: Page,
  spec: ExternalComputeNodeSpec,
): { key: string; load: () => Promise<void> } | undefined {
  const { model } = pythonModelNode(spec)!;
  const sha256 = approvedVersion(model);
  const inputs = sha256 && modelInputs(page, spec);
  if (!inputs) return undefined;
  const dataInputs = modelDataInputs(page, spec);
  const key = shownKey(model, sha256, inputs, dataInputs);
  return {
    key,
    async load() {
      if (!state.shown.has(key))
        await hostFor(
          model,
          sha256,
          true,
        )([{ inputs, factors: {}, ...(dataInputs ? { dataInputs } : {}) }]);
    },
  };
}
export const isSlow = (model: string) => {
  const sha256 = approvedVersion(model);
  const ms = sha256 ? (times.get(sha256) ?? 0) : 0;
  return { slow: ms > LIVE_MS, manual: ms > MANUAL_MS, ms };
};

export type PythonSource = {
  sha256: string;
  files: { name: string; text: string }[];
  omitted: number;
};
export const readPythonSource = (model: string): Promise<PythonSource> =>
  post("source", { model });
const approvedKey = (model: string) =>
  `manifold.python-approved ${state.folder} ${model}`;
/** The code as it was when the person last pressed Run. */
export function approvedSource(model: string): PythonSource | undefined {
  try {
    return JSON.parse(localStorage.getItem(approvedKey(model)) ?? "null");
  } catch {
    return undefined;
  }
}
async function rememberApproval(model: string, sha256: string) {
  try {
    const source = await readPythonSource(model);
    if (source.sha256 === sha256)
      localStorage.setItem(approvedKey(model), JSON.stringify(source));
  } catch {
    // Without it, the next change is shown as a whole file.
  }
}
/** Replace the model's file. It still runs only after approval. */
export async function editPythonSource(
  model: string,
  sha256: string,
  text: string,
): Promise<void> {
  await post("edit", { model, sha256, text });
  await refreshPythonModels();
}
export async function stopPythonModel(model: string): Promise<void> {
  stopping.add(model);
  await post("stop", { model });
}
const stopping = new Set<string>();

/** The version a person approved, while the folder still holds that version. */
export function approvedVersion(model: string): string | undefined {
  const entry = state.models.find((m) => m.id === model);
  return entry?.sha256 && state.approved[model] === entry.sha256
    ? entry.sha256
    : undefined;
}

export type PythonModelRunner = {
  /** Call only from a person's own action. */
  approveAndRun: (model: string) => Promise<void>;
  /** Fit a fast stand-in to many runs of a slow, approved model. */
  approximate: (spec: ExternalComputeNodeSpec) => Promise<void>;
  /** Put a table on the canvas as ordinary data, below the block. */
  addData: (name: string, csv: string, region: string | undefined) => void;
  /** Rewire scalar or data input ports on a block through the domain command. */
  rebind: (request: Parameters<typeof rebindPythonModel>[1]) => void;
  /** Compare an approved Python block against a measured bench CSV on the canvas. */
  verifyBench: (
    spec: ExternalComputeNodeSpec,
    csvRegionId: string,
  ) => Promise<BenchVerificationResult>;
  sync: () => Promise<void>;
};

export function createPythonModelRunner(
  session: RegionSession,
): PythonModelRunner {
  recompute = () => session.recompute();
  let activeSync: Promise<void> | undefined;
  let again = false;
  /** A person pressed Run and that run has not started yet. */
  let pressed = false;
  /** The document and versions last tried, so a failure is not repeated in a loop. */
  let tried: { document: unknown; approved: unknown } | undefined;

  async function pass(byHand: boolean) {
    const page = session.state;
    const accepted = session.document;
    const nodes = inspectExternalNodes(page).filter(
      (n) =>
        n.adapterId === PYTHON_MODEL_ADAPTER &&
        approvedVersion(modelOf(n.region, n.panel)) &&
        (byHand || !isSlow(modelOf(n.region, n.panel)).manual),
    );
    if (!nodes.length) return true;
    // Storing a result now would discard the steps a person can still redo.
    if (!byHand && session.canRedo) return true;
    let changed = false;
    const errors = { ...state.errors };
    for (const n of nodes) delete errors[modelOf(n.region, n.panel)];
    try {
      const { runs, views } = await executeExternalNodes(
        page,
        nodes,
        async (request, outputs) => {
          const { model } = pythonModelNode(request)!;
          const sha256 = approvedVersion(model);
          if (!sha256)
            throw Error("The code changed. Review it and run it again.");
          update({ running: true });
          return runPythonModelNode(
            request,
            sha256,
            async (calls) => {
              const results = await hostFor(model, sha256, true)(calls);
              await recordFidelityGap(model, sha256, calls, results);
              addToFit(model, sha256, calls, results);
              return results;
            },
            outputs,
          );
        },
        {
          skipCurrent: true,
          digestOf: async (_id, _version, options) =>
            approvedVersion(
              pythonModelNode({ adapterId: PYTHON_MODEL_ADAPTER, options })!
                .model,
            ),
        },
      );
      for (const run of runs)
        if (run.status !== "ok" && run.status !== "current")
          errors[modelOf(run.region, run.panel)] = run.diagnostics.join(" ");
      const liveChanged = updateLive();
      if (session.document !== accepted) again = changed = true;
      else if (views.size && (byHand || !session.canRedo))
        session.recordExternalResults(views, !byHand);
      else if (liveChanged) session.recompute();
    } catch (error) {
      for (const n of nodes)
        errors[modelOf(n.region, n.panel)] = (error as Error).message;
    }
    update({ running: false, errors });
    return !changed;
  }
  function modelOf(region: string, panel: string): string {
    const found = session.state.regions
      .find((r) => r.id === region)
      ?.liveView?.panels.find((p) => p.id === panel);
    return found?.kind === "external"
      ? (pythonModelNode(found.external)?.model ?? "")
      : "";
  }
  function sync(): Promise<void> {
    if (activeSync) {
      again = true;
      return activeSync;
    }
    activeSync = (async () => {
      // Yield a microtask so `activeSync` is assigned before pass() triggers updates.
      await Promise.resolve();
      try {
        do {
          again = false;
          const byHand = pressed;
          pressed = false;
          if (
            !byHand &&
            tried?.document === session.document &&
            tried.approved === state.approved
          )
            break;
          const { approved } = state;
          tried = (await pass(byHand))
            ? { document: session.document, approved }
            : undefined;
        } while (again);
      } finally {
        activeSync = undefined;
      }
    })();
    return activeSync;
  }
  const receiptsOf = (model: string) =>
    session.state.regions
      .flatMap((r) =>
        (r.liveView?.panels ?? []).flatMap((p) =>
          p.kind === "external" && pythonModelNode(p.external)?.model === model
            ? [p.external.cachedReceipt, ...(p.external.otherReceipts ?? [])]
            : [],
        ),
      )
      .filter((r) => r !== undefined);
  function persistFit(
    model: string,
    sha256: string,
    fit: Fit,
    runs: readonly FitRun[],
  ) {
    void post("fit-save", { model, sha256, fit, runs }).catch(() => {});
  }
  async function restorePersistedFit(model: string, sha256: string) {
    try {
      const saved = await post("fit-get", { model, sha256 });
      if (
        saved?.found &&
        saved.fit &&
        approvedVersion(model) === sha256 &&
        state.fits[model]?.step !== "ready"
      ) {
        update({
          fits: {
            ...state.fits,
            [model]: {
              step: "ready",
              sha256,
              fit: saved.fit as Fit,
              runs: (saved.runs ?? []) as FitRun[],
            },
          },
        });
        if (updateLive()) recompute();
      }
    } catch {
      // Cache is optional; ignore unavailable disk cache.
    }
  }
  async function recordFidelityGap(
    model: string,
    sha256: string,
    calls: readonly ModelCall[],
    results: readonly ModelCallResult[],
  ) {
    const idx = calls.length - 1;
    if (idx < 0) return;
    const call = calls[idx];
    const real = results[idx];
    if ("error" in real) return;
    const entry = state.models.find((m) => m.id === model);
    let approxOutputs: Readonly<Record<string, number>> | undefined;
    if (entry?.declaration?.fastFunction) {
      try {
        const [fast] = await evaluate(
          model,
          sha256,
          [
            {
              inputs: call.inputs,
              factors: {},
              ...(call.dataInputs ? { dataInputs: call.dataInputs } : {}),
            },
          ],
          "fast",
        );
        if (fast && !("error" in fast)) approxOutputs = fast.outputs;
      } catch {
        // Ignore fast-model comparison failures so full results still land.
      }
    } else {
      const old = state.fits[model];
      if (old?.step === "ready" && old.sha256 === sha256) {
        const est = evaluateFit(old.fit, call.inputs);
        if (!("error" in est)) approxOutputs = est.outputs;
      }
    }
    if (!approxOutputs) return;
    const gap: Record<string, number> = {};
    for (const [port, realVal] of Object.entries(real.outputs)) {
      const fastVal = approxOutputs[port];
      if (
        typeof fastVal === "number" &&
        Number.isFinite(fastVal) &&
        Number.isFinite(realVal)
      )
        gap[port] = fastVal - realVal;
    }
    update({ fidelityGap: { ...state.fidelityGap, [model]: gap } });
  }
  /** A real run makes the stand-in exact at that point. */
  function addToFit(
    model: string,
    sha256: string,
    calls: readonly ModelCall[],
    results: readonly ModelCallResult[],
  ) {
    const old = state.fits[model];
    if (old?.step !== "ready" || old.sha256 !== sha256) return;
    const added = calls.flatMap((c, i): FitRun[] => {
      const r = results[i];
      const inside = !("error" in evaluateFit(old.fit, c.inputs));
      return "error" in r || !inside
        ? []
        : [{ inputs: c.inputs, outputs: r.outputs }];
    });
    if (!added.length) return;
    try {
      const runs = [...added, ...old.runs].slice(0, MAX_FIT_RUNS);
      const fit = fitRuns(old.fit.ranges, old.fit.fixed, runs);
      update({ fits: { ...state.fits, [model]: { ...old, fit, runs } } });
      persistFit(model, sha256, fit, runs);
    } catch {
      // The previous stand-in is still valid.
    }
  }
  return {
    sync,
    rebind(request) {
      rebindPythonModel(session, request);
    },
    async verifyBench(spec, csvRegionId) {
      const { model } = pythonModelNode(spec)!;
      const sha256 = approvedVersion(model);
      if (!sha256) throw Error("Run the model first.");
      return verifyPythonAgainstCsv(
        session.state,
        spec,
        csvRegionId,
        hostFor(model, sha256),
      );
    },
    addData(name, csv, region) {
      const { layout, regions } = session.state;
      const at = (region && layout[region]) || session.state.origin;
      const height =
        regions.find((r) => r.id === region)?.liveView?.height ?? 0;
      session.importData(name, csv, { x: at.x, y: at.y + height + 40 });
    },
    async approximate(spec) {
      const { model, units } = pythonModelNode(spec)!;
      const sha256 = approvedVersion(model);
      if (!sha256) throw Error("Run the model first.");
      const set = (fit: FitState) =>
        update({ fits: { ...state.fits, [model]: fit } });
      stopping.delete(model);
      try {
        const { ranges, fixed } = fitDomain(session.state, spec, units);
        // Start with the present design in every corner, so the approximation is
        // exact for the values already on the canvas.
        const present = session.state.contexts.map(
          (c) => modelInputs(scenarioPage(session.state, c.id), spec)!,
        );
        const plan = [
          ...present,
          ...planFitRuns(ranges, fixed, fitRunCount(ranges.length)),
        ];
        const runs: FitRun[] = [];
        for (const [done, inputs] of plan.entries()) {
          if (stopping.has(model)) throw Error("Stopped.");
          set({ step: "running", done, total: plan.length });
          const [r] = await evaluate(model, sha256, [{ inputs, factors: {} }]);
          // A run that fails somewhere leaves a gap, not a wrong value.
          if (!("error" in r)) runs.push({ inputs, outputs: r.outputs });
        }
        const fit = fitRuns(ranges, fixed, runs);
        set({
          step: "ready",
          sha256,
          fit,
          runs,
        });
        persistFit(model, sha256, fit, runs);
        if (updateLive()) session.recompute();
      } catch (error) {
        set({ step: "failed", error: (error as Error).message });
      }
    },
    async approveAndRun(model) {
      const entry = state.models.find((m) => m.id === model);
      if (!entry?.sha256)
        throw Error("This model is not in the models folder.");
      pressed = true;
      stopping.delete(model);
      // One update, so that no reader sees a half-made approval.
      const fresh = state.approved[model] !== entry.sha256;
      update({
        approved: { ...state.approved, [model]: entry.sha256 },
        ...(fresh
          ? {
              previous: {
                ...state.previous,
                [model]: receiptsOf(model).filter(
                  (r) => r.adapterDigest !== entry.sha256,
                ),
              },
              fits: Object.fromEntries(
                Object.entries(state.fits).filter(([name]) => name !== model),
              ),
              fidelityGap: Object.fromEntries(
                Object.entries(state.fidelityGap).filter(
                  ([name]) => name !== model,
                ),
              ),
            }
          : {}),
      });
      if (fresh) {
        void rememberApproval(model, entry.sha256);
        await restorePersistedFit(model, entry.sha256);
      }
      await sync();
    },
  };
}

/** Test which assumptions would change the verdict, at the canvas's own values. */
export function checkPythonBlock(
  session: RegionSession["state"],
  spec: ExternalComputeNodeSpec,
  title: string,
): Promise<DeclaredModelCheck> {
  const { model } = pythonModelNode(spec)!;
  const sha256 = approvedVersion(model);
  if (!sha256) throw Error("Run the model first.");
  return checkDeclaredModel(modelFromCanvas(session, spec, title), (calls) => {
    const live = state.live[model];
    if (live && typeof live === "object" && "fidelity" in live)
      return hostFor(model, sha256, false, "fast")(calls);
    // A slow function is tested through its approximation.
    return live && typeof live !== "string"
      ? Promise.resolve(calls.map((c) => evaluateFit(live, c.inputs)))
      : hostFor(model, sha256)(calls);
  });
}
