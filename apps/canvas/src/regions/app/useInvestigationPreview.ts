import { useMemo, useState } from "react";
import type { Page } from "../document";
import {
  resolveInvestigation,
  type SavedInvestigation,
} from "../savedInvestigations";
import type {
  RobustnessRequest,
  candidateRobustness,
} from "../candidateRobustness";
import { useRobustnessWork } from "../renderers/robustnessWork";
type Request = Exclude<SavedInvestigation["request"], { pair: unknown }>;
// Run only the comparison when browsing. Optimization and boundary probes
// remain explicit. No result stored in the document can stand in for a run.
function summaryRequest(r: Request): RobustnessRequest {
  if (!("from" in r)) return r;
  const { from, inputs, ...comparison } = r;
  if ("expansion" in comparison) {
    const { expansion, ...settings } = comparison;
    return settings;
  }
  return comparison;
}

function rank(
  result: ReturnType<typeof candidateRobustness>,
  target: Request["target"],
) {
  const { rows, objective } = result;
  const loss = (value: number | null) =>
    value === null
      ? Infinity
      : target
        ? target.mode === "atLeast"
          ? -value
          : value
        : objective.mode === "target"
          ? Math.abs(value - objective.target!)
          : objective.mode === "max"
            ? -value
            : value;
  const ranked = [...rows].sort(
    (a, b) =>
      Number(b.overall.pass === true) - Number(a.overall.pass === true) ||
      loss(a.overall.worst) - loss(b.overall.worst),
  );

  return ranked;
}

export function useInvestigationPreview(
  page: Page,
  ids: string[],
  entry?: SavedInvestigation,
) {
  const resolved = useMemo(() => {
    if (!entry) return {};
    try {
      const r = resolveInvestigation(page, entry).request;
      return "pair" in r ? { cross: r } : { request: summaryRequest(r) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [entry, page]);
  const reply = useRobustnessWork(page, entry?.ids ?? ids, resolved.request);
  const result = reply && "result" in reply ? reply.result : undefined;
  const issue =
    resolved.error ?? (reply && "error" in reply ? reply.error : undefined);

  const [selection, setSelection] = useState<{ study: string; id: string }>();
  const ranked = useMemo(
    () =>
      result && entry && !("pair" in entry.request)
        ? rank(result, entry.request.target)
        : [],
    [result, entry],
  );
  const points = useMemo(
    () =>
      ranked.map(({ id, label, overall }) => ({
        id,
        label,
        status:
          overall.pass === true
            ? ("passed" as const)
            : overall.pass === false
              ? ("failed" as const)
              : ("unresolved" as const),
      })),
    [ranked],
  );
  const selected =
    points.find((p) => entry?.id === selection?.study && p.id === selection?.id)
      ?.id ?? points[0]?.id;
  const link = result &&
    entry && {
      page,
      points,
      scopeName: entry.name,
      selected,
      select: (id: string) => setSelection({ study: entry.id, id }),
    };
  return {
    cross: resolved.cross,
    result,
    ranked,
    issue,
    unavailable: !!resolved.error,
    link,
  };
}
