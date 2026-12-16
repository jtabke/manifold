import { studySpace } from "../studySpace";
import { useMemo, useState } from "react";
import {
  candidateMetrics,
  candidateTradeSpace,
  type TradeGoals,
  type TradeScope,
  tradeStudies,
} from "../candidateTradeSpace";
import type { Page } from "../document";

function suggestedGoals(
  page: Page,
  metrics: ReturnType<typeof candidateMetrics>,
  {
    input,
    output,
    studyId,
  }: { input?: string; output?: string; studyId?: string },
): TradeGoals | undefined {
  const valid = new Set(metrics.map((m) => m.id));
  if (valid.size < 2) return;
  const spaces = studyId
    ? [studySpace(page, studyId)]
    : [
        ...page.plots.map((plot) => plot.study?.space),
        ...(page.problems ?? []).map((problem) => problem.space),
      ];
  for (const space of spaces) {
    if (!space) continue;
    const [x, y] = [space.objective, ...(space.objectives ?? [])].filter(
      (g) => valid.has(g.id) && g.mode !== "target",
    );
    if (x && y && x.id !== y.id && x.mode !== "target" && y.mode !== "target")
      return { x: x.id, y: y.id, xMode: x.mode, yMode: y.mode };
  }
  const plot = studyId
    ? page.plots.find((p) => p.id === studyId)
    : (page.plots.find((p) => p.input === input) ?? page.plots[0]);
  const problem = studyId
    ? page.problems?.find((p) => p.id === studyId)
    : !plot && page.problems?.length
      ? page.problems[0]
      : undefined;
  const goal = problem?.space.objective;
  const first = (...ids: (string | undefined)[]) =>
    ids.find((id) => id && valid.has(id));
  const x =
    first(
      input,
      plot?.input,
      problem?.space.variables[0]?.id,
      metrics.find((m) => m.kind === "quantity")?.id,
    ) ?? metrics[0].id;
  valid.delete(x);
  const y =
    first(
      output,
      plot?.output,
      goal?.id,
      metrics.find((m) => m.kind === "equation" && m.id !== x)?.id,
    ) ?? metrics.find((m) => m.id !== x)!.id;
  return {
    x,
    y,
    xMode: goal?.id === x && goal.mode === "max" ? "max" : "min",
    yMode: goal?.id === y && goal.mode === "min" ? "min" : "max",
  };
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
  const [analysisMode, setMode] = useState<"trade" | "robust" | "cross">(
    "trade",
  );
  const setRobust = (value: boolean) => setMode(value ? "robust" : "trade");
  const setCross = (value: boolean) => setMode(value ? "cross" : "trade");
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
        : suggestedGoals(page, metrics, { input, output }),
    [page, metrics, chosen, input, output],
  );
  const studies = useMemo(
    () => (open && show ? tradeStudies(page) : []),
    [page, open, show],
  );
  // Named cases have unique names within each study. An edit can reorder
  // their indices while the shelf stays open, so do not follow a stale index.
  const [test, chooseTest] = useState<{ scope: TradeScope; name?: string }>();
  function setScope(next?: TradeScope) {
    if (!next) setRobust(false);
    const space = studySpace(page, next?.plot);
    const name =
      next && next.caseIndex !== "all" && next.caseIndex > 0
        ? space?.cases[next.caseIndex - 1]?.name
        : undefined;
    chooseTest(next ? { scope: next, name } : undefined);
  }
  const [focused, inspect] = useState<string>();
  const study = studies.find((s) => s.plot === test?.scope.plot);
  const scope = useMemo(() => {
    if (!test?.name || !study) return test?.scope;
    const named = study.cases.find((c) => c.name === test.name);
    return {
      plot: study.plot,
      caseIndex: named?.caseIndex ?? "all",
    } as TradeScope;
  }, [test, study]);
  const selectedId =
    selection && (ids.includes(selection) || (selection === "trial" && trial))
      ? selection
      : trial
        ? "trial"
        : page.active;
  const { analysis, issue } = useMemo(() => {
    if (!show || !open || !goals) return {};
    try {
      return { analysis: candidateTradeSpace(page, ids, goals, trial, scope) };
    } catch (error) {
      return { issue: (error as Error).message };
    }
  }, [show, open, page, ids, goals, trial, scope]);
  const selected = analysis?.points.find((p) => p.id === selectedId);
  const check = selected?.checks.find((c) => c.id === focused);
  const currentCase = study?.cases.find(
    (c) => c.caseIndex === scope?.caseIndex,
  );
  const scopeName = scope ? (currentCase?.name ?? "All cases") : "Worksheet";
  function investigate(next?: TradeScope, checkId?: string, id?: string) {
    if (id) select(id);
    if (next) {
      setGoals(
        suggestedGoals(page, candidateMetrics(page), { studyId: next.plot }),
      );
    } else if (!chosen) setGoals(goals);
    setScope(next);
    inspect(checkId);
    setRobust(false);
    setShow(true);
  }
  return {
    show,
    studies,
    cross: analysisMode === "cross" && !!study,
    setCross,
    robust: analysisMode === "robust" && !!study,
    setRobust,
    scope,
    setScope,
    study,
    scopeName,
    check,
    inspect,
    investigate,
    issue,
    toggle: () => {
      if (!show) setGoals(goals);
      setRobust(false);
      setShow(!show);
    },
    metrics,
    analysis,
    setGoals,
    selected,
    selectedId,
    select,
    attention: analysis && {
      ...analysis.goals,
      selected: selectedId,
      ...(scope ? { scope } : {}),
      ...(check ? { check: check.id } : {}),
    },
    link: analysis && {
      page,
      points: analysis.points,
      selected: selectedId,
      select,
      scopeName: scope ? scopeName : undefined,
    },
  };
}
