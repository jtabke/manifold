/** Runs approved Python blocks for one open canvas.
 *
 * A person approves one version of one model by pressing Run. While that version is
 * unchanged, its block reruns when an input changes. Approval lasts for this page
 * load and is never saved in the workspace. */
import {
  checkDeclaredModel,
  parseModelDeclaration,
  type DeclaredModelCheck,
  type ModelDeclaration,
  type ModelHost,
} from "./declaredModel.ts";
import type { RegionSession } from "./document.ts";
import {
  EVALUATE,
  setLiveApprovals,
  type LiveApprovals,
} from "./liveModelClient.ts";
import type { ExternalComputeNodeSpec } from "./externalComputeNode.ts";
import {
  executeExternalNodes,
  inspectExternalNodes,
} from "./externalNodeRun.ts";
import {
  PYTHON_MODEL_ADAPTER,
  modelFromCanvas,
  pythonModelNode,
  runPythonModelNode,
} from "./pythonModel.ts";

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
}>;

const LIST = "/api/python-models";
/** A slower model keeps its stored results and runs only after an edit. */
const LIVE_MS = 25;
/** Keeps each request inside the server's size limit. */
const MAX_CALLS = 1000;

let state: PythonModelState = {
  models: [],
  approved: {},
  running: false,
  errors: {},
  live: {},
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
async function post(action: "folder" | "save", body: unknown) {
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
  let body: { folder?: string | null; models?: Record<string, unknown>[] };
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
  update({
    folder: typeof body.folder === "string" ? body.folder : null,
    models: (body.models ?? []).map((m): PythonModelEntry => {
      const id = String(m.id);
      if (typeof m.error === "string") return { id, error: m.error };
      const base = { id, file: String(m.file), sha256: String(m.sha256) };
      try {
        return { ...base, declaration: parseModelDeclaration(m.declaration) };
      } catch (error) {
        return { ...base, error: (error as Error).message };
      }
    }),
  });
  if (updateLive()) recompute();
}

/** Fastest time for one evaluation, by version of the code. */
const times = new Map<string, number>();
const tooSlow = new Set<string>();

/** Offer approved, fast models to the worksheet. True when that changed. */
function updateLive(): boolean {
  const live = Object.fromEntries(
    Object.keys(state.approved).flatMap((model) => {
      const sha256 = approvedVersion(model);
      return sha256 &&
        !tooSlow.has(sha256) &&
        (times.get(sha256) ?? Infinity) <= LIVE_MS
        ? [[model, sha256]]
        : [];
    }),
  );
  if (JSON.stringify(live) === JSON.stringify(state.live)) return false;
  setLiveApprovals(live, (model, status) => {
    const sha256 = live[model];
    if (status === 504 && sha256) tooSlow.add(sha256);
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

function hostFor(model: string, sha256: string): ModelHost {
  return async (calls) => {
    const results = [];
    for (let i = 0; i < calls.length; i += MAX_CALLS) {
      const response = await fetch(EVALUATE, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          sha256,
          calls: calls.slice(i, i + MAX_CALLS),
          allowExecution: true,
        }),
      });
      const body = await response.json();
      if (!response.ok) {
        if (response.status === 409) await refreshPythonModels();
        throw Error(body.error ?? "The model could not run.");
      }
      const each = body.elapsedMs / Math.min(calls.length, MAX_CALLS);
      times.set(sha256, Math.min(times.get(sha256) ?? Infinity, each));
      results.push(...body.results);
    }
    return results;
  };
}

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
  sync: () => Promise<void>;
};

export function createPythonModelRunner(
  session: RegionSession,
): PythonModelRunner {
  recompute = () => session.recompute();
  let busy = false;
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
        approvedVersion(modelOf(n.region, n.panel)),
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
            hostFor(model, sha256),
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
  async function sync() {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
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
        tried = (await pass(byHand))
          ? { document: session.document, approved: state.approved }
          : undefined;
      } while (again);
    } finally {
      busy = false;
    }
  }
  return {
    sync,
    async approveAndRun(model) {
      const entry = state.models.find((m) => m.id === model);
      if (!entry?.sha256)
        throw Error("This model is not in the models folder.");
      pressed = true;
      update({ approved: { ...state.approved, [model]: entry.sha256 } });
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
  return checkDeclaredModel(
    modelFromCanvas(session, spec, title),
    hostFor(model, sha256),
  );
}
