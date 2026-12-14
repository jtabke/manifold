import { useMemo, useState } from "react";
import {
  candidateMetrics,
  candidateTradeSpace,
  type TradeGoals,
} from "../candidateTradeSpace";
import type { Page } from "../document";

function suggestedGoals(
  page: Page,
  metrics: ReturnType<typeof candidateMetrics>,
  input?: string,
  output?: string,
): TradeGoals | undefined {
  const valid = new Set(metrics.map((m) => m.id));
  if (valid.size < 2) return;
  for (const plot of page.plots) {
    const space = plot.study?.space;
    if (!space) continue;
    const [x, y] = [space.objective, ...(space.objectives ?? [])].filter(
      (g) => valid.has(g.id) && g.mode !== "target",
    );
    if (x && y && x.id !== y.id && x.mode !== "target" && y.mode !== "target")
      return { x: x.id, y: y.id, xMode: x.mode, yMode: y.mode };
  }
  const plot = page.plots.find((p) => p.input === input) ?? page.plots[0];
  const first = (...ids: (string | undefined)[]) =>
    ids.find((id) => id && valid.has(id));
  const x =
    first(input, plot?.input, metrics.find((m) => m.kind === "quantity")?.id) ??
    metrics[0].id;
  valid.delete(x);
  const y =
    first(
      output,
      plot?.output,
      metrics.find((m) => m.kind === "equation" && m.id !== x)?.id,
    ) ?? metrics.find((m) => m.id !== x)!.id;
  return { x, y, xMode: "min", yMode: "max" };
}

export function useTradeSpace(
  page: Page,
  ids: string[],
  open: boolean,
  trial?: Page,
  input?: string,
  output?: string,
) {
  const [show, setShow] = useState(false);
  const [chosen, setGoals] = useState<TradeGoals>();
  const [selection, select] = useState<string>();
  const metrics = useMemo(
    () => (open ? candidateMetrics(page) : []),
    [open, page],
  );
  const goals = useMemo(
    () =>
      chosen &&
      [chosen.x, chosen.y].every((id) => metrics.some((m) => m.id === id))
        ? chosen
        : suggestedGoals(page, metrics, input, output),
    [page, metrics, chosen, input, output],
  );
  const analysis = useMemo(
    () =>
      show && open && goals
        ? candidateTradeSpace(page, ids, goals, trial)
        : undefined,
    [show, open, page, ids, goals, trial],
  );
  const selected =
    analysis?.points.find((p) => p.id === selection) ?? analysis?.points[0];
  return {
    show,
    toggle: () => {
      if (!show) setGoals(goals);
      setShow(!show);
    },
    metrics,
    analysis,
    setGoals,
    selected,
    select,
    attention: analysis && { ...analysis.goals, selected: selected?.id },
    link: analysis && {
      page,
      points: analysis.points,
      selected: selected?.id,
      select,
    },
  };
}
