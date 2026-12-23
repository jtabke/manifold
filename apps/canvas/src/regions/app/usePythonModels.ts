import { createContext, useEffect, useMemo } from "react";
import type { RegionSession } from "../document";
import { PYTHON_MODEL_ADAPTER } from "../pythonModel";
import {
  createPythonModelRunner,
  pythonModels,
  refreshPythonModels,
  type PythonModelRunner,
} from "../pythonModelRunner";

export const PythonModelRunnerContext = createContext<
  PythonModelRunner | undefined
>(undefined);

const REFRESH_MS = 2000;

/** Keeps approved Python blocks up to date, and notices when their code changes. */
export function usePythonModels(session: RegionSession): PythonModelRunner {
  const runner = useMemo(() => createPythonModelRunner(session), [session]);
  const present = session.state.regions.some((r) =>
    r.liveView?.panels.some(
      (p) =>
        p.kind === "external" && p.external.adapterId === PYTHON_MODEL_ADAPTER,
    ),
  );
  useEffect(() => {
    if (!present) return;
    const sync = () => void runner.sync();
    const refresh = () => {
      if (document.visibilityState === "visible") void refreshPythonModels();
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    window.addEventListener("focus", refresh);
    const stopSession = session.subscribe(sync);
    const stopModels = pythonModels.subscribe(sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      stopSession();
      stopModels();
    };
  }, [present, runner, session]);
  return runner;
}
