import { CanvasSearch } from "./CanvasSearch";
import "../styles/canvasComparison.css";
import {
  lazy,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
} from "react";

const CanvasCrossoverCard = lazy(() =>
  import("./CanvasCrossoverCard").then((m) => ({
    default: m.CanvasCrossoverCard,
  })),
);
const CanvasMatrixCard = lazy(() =>
  import("./CanvasMatrixCard").then((m) => ({ default: m.CanvasMatrixCard })),
);
const CanvasMissionCard = lazy(() =>
  import("./CanvasMissionCard").then((m) => ({ default: m.CanvasMissionCard })),
);
const CanvasBlueprintCard = lazy(() =>
  import("./CanvasBlueprintCard").then((m) => ({
    default: m.CanvasBlueprintCard,
  })),
);
const CanvasSynthesizerCard = lazy(() =>
  import("./CanvasSynthesizerCard").then((m) => ({
    default: m.CanvasSynthesizerCard,
  })),
);
const PythonModelCard = lazy(() =>
  import("./PythonModelCard").then((m) => ({ default: m.PythonModelCard })),
);
const CanvasExternalComputeCard = lazy(() =>
  import("./CanvasExternalComputeCard").then((m) => ({
    default: m.CanvasExternalComputeCard,
  })),
);
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Copy,
  Download,
  LayoutDashboard,
  Pencil,
  Plus,
  Sparkles,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import type { LivePanel, LiveView } from "../liveView";
import type { Page, Plot } from "../document";
import { sameJson } from "../immutableJson";
import { project, semanticKey } from "../worksheetProjection";
import { goalPreview } from "../goalPreview";
import { displayWorksheetValue } from "../worksheetDisplayUnit";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { worksheetReadout } from "../worksheetReadout";
import { responseQuantity } from "../responsePlot";
import {
  changeInstruments,
  changeSurface,
  linkedInstruments,
  studyAssignments,
  type PlotStudy,
} from "../investigations";
import { instrumentsPreview } from "../instruments";
import { InstrumentsEditor } from "./Instruments";
import { DesignSpaceView } from "./DesignSpace";
import { evaluateDesignSpace } from "../designSpace";
import { proposeValue } from "../exploration";
import { useCandidateLink, type CandidateLinkState } from "./CandidateLink";
import { SurfaceStudyEditor } from "./SurfaceStudy";
import { LinkedPlot } from "./LinkedPlot";
import { ComparisonPlot } from "./ComparisonPlot";
import {
  LiveViewEditor,
  binding,
  sourceLabel,
  viewKinds,
} from "./LiveViewEditor";
import { LiveResults } from "./LiveResults";
import { GoalSeek, type GoalDraft, type AcceptGoal } from "./GoalSeek";
import "../styles/liveView.css";
import { PYTHON_MODEL_ADAPTER } from "../pythonModel";

type Props = {
  region?: string;
  trialBase?: Page;
  trialSlice?: Page;
  trialInput?: string;
  page: Page;
  view: LiveView;
  onChange: (view: LiveView) => void;
  onTrace?: (id: string) => void;
  onAsk?: () => void;
  onSelectView?: () => void;
  readOnly?: boolean;
  onShare?: () => void;
  onTrial?: (
    points: { input: string; value: number }[],
    output: string,
  ) => void;
  onKeep?: (
    plot: string,
    study: PlotStudy,
    spaceTab: boolean,
    name: string,
  ) => void;
  onGoal?: AcceptGoal;
};

function Reading({
  page,
  id,
  trace,
}: {
  page: Page;
  id: string;
  trace?: () => void;
}) {
  const p = project(page),
    r = page.regions.find((r) => r.id === id);
  const reading = worksheetReadout(p, id);
  const text = p.texts[id] || r?.text;
  if (!reading && p.kinds[id] === "note") return <p>{text}</p>;
  const quantity = responseQuantity(p, id);
  const value =
    reading?.kind === "value" && reading.available
      ? quantity && p.kinds[id] === "quantity" && !r?.displayUnit
        ? worksheetInputUnit(p.statements.get(id), quantity).format(
            quantity.value,
          )
        : displayWorksheetValue(
            quantity,
            r?.displayUnit,
            r?.numberFormat ?? page.numberFormat,
          )
      : (reading?.text ?? "Unavailable");
  const Tag = trace ? "button" : "div";
  return (
    <Tag className="lv-reading" onClick={trace}>
      <strong data-pass={reading?.pass}>{value}</strong>
      <small>{p.errors.get(id) ?? text}</small>
    </Tag>
  );
}

// A saved probe is local to this view. Start a trial at the worksheet's
// operating point without editing the saved study or its instrument inputs.
function followTrial(study: PlotStudy): PlotStudy {
  const next = { ...study };
  if (study.surface?.point) {
    next.surface = { ...study.surface };
    delete next.surface.point;
  }
  if (study.instruments?.inputs) {
    next.instruments = { ...study.instruments };
    delete next.instruments.inputs;
  }
  return next;
}

function InvestigationPanel({
  gridPage,
  studyPlot,
  candidates,
  page,
  plot,
  kind,
  study,
  update,
}: {
  page: Page;
  plot: Plot;
  kind: "space" | "map" | "instruments";
  study: PlotStudy;
  gridPage?: Page;
  studyPlot?: string;
  candidates?: CandidateLinkState;
  update: (value: PlotStudy) => void;
}) {
  const { surface, instruments } = study;
  const current = useMemo(() => {
    try {
      return instruments?.inputs ? instrumentsPreview(page, instruments) : page;
    } catch (e) {
      return (e as Error).message;
    }
  }, [page, instruments]);
  if (typeof current === "string") return <span role="alert">{current}</span>;
  if (kind === "space")
    return study.space ? (
      <DesignSpaceView
        page={page}
        studyPlot={studyPlot}
        space={study.space}
        change={(space) => update({ ...study, space })}
        readOnly
      />
    ) : (
      <small>Open the plot and save a design space.</small>
    );
  if (kind === "map" && surface)
    return (
      <SurfaceStudyEditor
        gridPage={gridPage}
        candidates={candidates}
        page={current}
        plot={plot}
        study={surface}
        readOnly
        change={(s) => update(changeSurface(plot, study, s))}
      />
    );
  const controls = linkedInstruments(page, plot, study);
  if (kind === "instruments" && controls)
    return (
      <InstrumentsEditor
        page={page}
        plot={plot}
        instruments={controls}
        readOnly
        change={(i) => update(changeInstruments(page, plot, study, i))}
      />
    );
  return (
    <small>
      Open the plot and save {kind === "map" ? "a design map" : "components"} to
      restore this panel.
    </small>
  );
}

type Draft = { page: Page; view: LiveView; edit: string | null };
type Preview =
  | { plot: Plot; study: PlotStudy; spaceTab: boolean; page: Page }
  | { panel: string; source: string; goal: GoalDraft };
export function LiveViewCard({
  region,
  trialBase,
  trialSlice,
  trialInput,
  page,
  view,
  onChange,
  onTrace,
  onAsk,
  onSelectView,
  readOnly,
  onShare,
  onGoal,
  onKeep,
  onTrial,
}: Props) {
  const link = useCandidateLink();
  const candidates = readOnly ? undefined : link;
  const [draft, edit] = useState<Draft>();
  const [designName, nameDesign] = useState<string>();
  const [error, report] = useState("");
  const savedProbe = useState<Preview>();
  const trialProbe = useState<Preview>();
  // During a baseline peek neither an independent view probe nor a trial
  // probe should obscure the accepted worksheet. Retain both on release.
  const comparingBaseline = trialBase === page;
  const [probe, setPreview] = trialBase ? trialProbe : savedProbe;
  const preview = comparingBaseline ? undefined : probe;
  const [size, resize] = useState<Pick<LiveView, "width" | "height">>();
  const drag = useRef<
    { x: number; y: number; scale: number; view: LiveView } | undefined
  >(undefined);
  const [tools, showTools] = useState<string>();
  const card = useRef<HTMLDivElement>(null);
  const [readerWidth, measure] = useState(view.width);
  useLayoutEffect(() => {
    if (!readOnly) return;
    const el = card.current!;
    const observer = new ResizeObserver(() => measure(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, [readOnly]);
  const { panels, selection } = view;
  // Only the actively manipulated study drives readouts, response plots
  // and query predictions. Each saved study retains its own operating point.
  const active = useMemo(() => {
    if (
      trialBase &&
      preview &&
      ("goal" in preview ? preview.goal.page : preview.page) !== page
    )
      return;
    if (preview && "goal" in preview) {
      const { goal, source } = preview;
      const plot = page.plots.find((p) => p.id === source);
      if (
        !plot ||
        !panels.some(
          (p) =>
            p.kind === "goal" && p.id === preview.panel && p.source === source,
        )
      )
        return;
      // Selection and arrangement are independent of the proposed input.
      // Drop the preview when its worksheet, plot or display unit changes.
      const before = goal.page;
      if (
        before !== page &&
        (page.active !== before.active ||
          semanticKey(page) !== semanticKey(before) ||
          !sameJson(
            plot,
            before.plots.find((p) => p.id === source),
          ) ||
          page.regions.find((r) => r.id === plot.output)?.displayUnit !==
            before.regions.find((r) => r.id === plot.output)?.displayUnit)
      )
        return;
      const choice = goal.result?.solutions[0];
      const current =
        before === page
          ? goal
          : {
              ...goal,
              page,
              preview: choice ? goalPreview(page, plot, choice) : undefined,
            };
      return {
        page: current.preview,
        label: choice?.text,
        panel: preview.panel,
        goal: current,
      };
    }
    if (
      !preview ||
      !panels.some(
        (p) =>
          (preview.spaceTab
            ? p.kind === "space"
            : p.kind === "map" || p.kind === "instruments") &&
          "source" in p &&
          p.source === preview.plot.id,
      )
    )
      return;
    const plot = page.plots.find((p) => p.id === preview.plot.id);
    if (!plot || !sameJson(plot.study, preview.plot.study)) return;
    try {
      if (
        preview.page !== page &&
        (preview.page.active !== page.active ||
          semanticKey(preview.page) !== semanticKey(page))
      )
        return;
      const s = preview.study.space;
      const edits =
        preview.spaceTab && s && s.selected !== undefined
          ? Object.entries(
              evaluateDesignSpace(page, s).points[s.selected].inputs,
            ).map(([region, value]) => ({
              region,
              text: proposeValue(page, region, value).text,
            }))
          : studyAssignments(page, plot, preview.study);
      const values = Object.fromEntries(edits.map((e) => [e.region, e.text]));
      return {
        plot,
        study: preview.study,
        probeInputs:
          !preview.spaceTab && preview.study.surface?.point
            ? [
                ...new Set([
                  plot.input,
                  preview.study.surface.input,
                  ...edits.map((e) => e.region),
                ]),
              ]
            : undefined,
        canKeep: preview.spaceTab
          ? !!(
              s &&
              s.selected !== undefined &&
              evaluateDesignSpace(page, s).points[s.selected].pass
            )
          : edits.length > 0 &&
            edits.every(
              (a) => !page.regions.find((r) => r.id === a.region)?.source,
            ),
        label: edits.map((e) => e.text).join(" · "),
        page: {
          ...page,
          contexts: page.contexts.map((c) =>
            c.id === page.active
              ? { ...c, overrides: { ...c.overrides, ...values } }
              : c,
          ),
        },
      };
    } catch {
      return;
    }
  }, [page, panels, preview, trialBase]);
  const probeInputs = active?.probeInputs;
  const displayed = active?.page ?? page;
  const open = (key?: string | null) => {
    report("");
    showTools(undefined);
    edit(key === undefined ? undefined : { page, view, edit: key });
  };
  const commit = (next: LiveView, base = view) => {
    if (!sameJson(base, view))
      return report("This view changed. Cancel and reopen the editor.");
    const ids = new Set(
      next.panels.flatMap((p) =>
        "query" in p ? [p.query.source, p.query.join?.source] : [],
      ),
    );
    const records = next.selection?.filter((s) => ids.has(s.id)) ?? [];
    const clean = { ...next };
    if (records.length) clean.selection = records;
    else delete clean.selection;
    try {
      onChange(clean);
      open();
    } catch (e) {
      report((e as Error).message);
    }
  };
  const select = (selection: NonNullable<LiveView["selection"]>) =>
    commit({ ...view, selection });
  const move = (from: number, to: number) => {
    const next = panels.slice();
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    commit({ ...view, panels: next });
  };
  const panelBody = (panel: LivePanel) => {
    if ("query" in panel)
      return (
        <LiveResults
          page={displayed}
          panel={panel}
          selection={selection}
          select={select}
        />
      );
    if (panel.kind === "search")
      return (
        <CanvasSearch
          region={trialBase || readOnly ? undefined : region}
          page={trialBase ?? page}
          panel={panel}
        />
      );
    if (panel.kind === "crossover")
      return (
        <Suspense
          fallback={<div className="cs-loading">Loading crossover…</div>}
        >
          <CanvasCrossoverCard
            page={trialBase ?? page}
            spec={panel.crossover}
            onUpdateSpec={
              readOnly
                ? undefined
                : (nextSpec) =>
                    commit({
                      ...view,
                      panels: view.panels.map((p) =>
                        p.id === panel.id
                          ? { ...panel, crossover: nextSpec }
                          : p,
                      ),
                    })
            }
          />
        </Suspense>
      );
    if (panel.kind === "matrix")
      return (
        <Suspense fallback={<div className="cs-loading">Loading matrix…</div>}>
          <CanvasMatrixCard
            page={trialBase ?? page}
            spec={panel.matrix}
            onOverlayRows={
              readOnly
                ? undefined
                : (crossover) =>
                    commit({
                      ...view,
                      columns: Math.max(view.columns, 1),
                      height: Math.max(view.height, 740),
                      panels: [
                        ...view.panels,
                        {
                          id: `panel-${crypto.randomUUID()}`,
                          title: "Selected Architecture Crossover",
                          kind: "crossover",
                          crossover,
                        },
                      ],
                    })
            }
          />
        </Suspense>
      );
    if (panel.kind === "mission")
      return (
        <Suspense fallback={<div className="cs-loading">Loading mission…</div>}>
          <CanvasMissionCard
            page={trialBase ?? page}
            spec={panel.mission}
            onChangeSpec={
              readOnly
                ? undefined
                : (nextMission) =>
                    commit({
                      ...view,
                      panels: view.panels.map((p) =>
                        p.id === panel.id
                          ? { ...panel, mission: nextMission }
                          : p,
                      ),
                    })
            }
          />
        </Suspense>
      );
    if (panel.kind === "blueprint")
      return (
        <Suspense
          fallback={<div className="cs-loading">Loading blueprint…</div>}
        >
          <CanvasBlueprintCard
            page={trialBase ?? page}
            spec={panel.blueprint}
            onChangeSpec={
              readOnly
                ? undefined
                : (nextBp) =>
                    commit({
                      ...view,
                      panels: view.panels.map((p) =>
                        p.id === panel.id ? { ...panel, blueprint: nextBp } : p,
                      ),
                    })
            }
          />
        </Suspense>
      );
    if (panel.kind === "synthesizer")
      return (
        <Suspense
          fallback={<div className="cs-loading">Loading BOM synthesizer…</div>}
        >
          <CanvasSynthesizerCard
            page={trialBase ?? page}
            spec={panel.synthesizer}
            onChangeSpec={
              readOnly
                ? undefined
                : (nextSyn) =>
                    commit({
                      ...view,
                      panels: view.panels.map((p) =>
                        p.id === panel.id
                          ? { ...panel, synthesizer: nextSyn }
                          : p,
                      ),
                    })
            }
          />
        </Suspense>
      );
    if (
      panel.kind === "external" &&
      panel.external.adapterId === PYTHON_MODEL_ADAPTER
    )
      return (
        <Suspense
          fallback={<div className="cs-loading">Loading Python model…</div>}
        >
          <PythonModelCard
            region={region}
            page={page}
            spec={panel.external}
            title={panel.title ?? view.title}
            readOnly={readOnly}
            onTrace={readOnly ? undefined : onTrace}
          />
        </Suspense>
      );
    if (panel.kind === "external")
      return (
        <Suspense
          fallback={<div className="cs-loading">Loading external compute…</div>}
        >
          <CanvasExternalComputeCard
            page={trialBase ?? page}
            spec={panel.external}
            onTrace={readOnly ? undefined : onTrace}
            onChangeSpec={
              readOnly
                ? undefined
                : (nextExternal) =>
                    commit({
                      ...view,
                      panels: view.panels.map((p) =>
                        p.id === panel.id
                          ? { ...panel, external: nextExternal }
                          : p,
                      ),
                    })
            }
          />
        </Suspense>
      );
    const id = panel.source;
    if (panel.kind === "value")
      return (
        <Reading
          page={displayed}
          id={id}
          trace={readOnly ? undefined : () => onTrace?.(id)}
        />
      );
    const plot = page.plots.find((p) => p.id === id)!;
    if (panel.kind === "goal")
      return (
        <GoalSeek
          page={page}
          plot={plot}
          draft={active?.panel === panel.id ? active.goal : undefined}
          change={(goal) =>
            setPreview(goal ? { panel: panel.id, source: id, goal } : undefined)
          }
          apply={readOnly ? undefined : onGoal}
        />
      );
    if (panel.kind === "plot") {
      const dataset = plot.view?.measurements?.dataset;
      if (
        dataset &&
        panels.some(
          (p) =>
            "query" in p &&
            (p.query.source === dataset || p.query.join?.source === dataset),
        )
      ) {
        const selectedRows = selection
          ?.filter((s) => s.id === dataset)
          .map((s) => s.row);
        const linked = {
          ...displayed,
          regions: displayed.regions.map((r) =>
            r.id === dataset
              ? { ...r, csvStudy: { views: [], selectedRows } }
              : r,
          ),
        };
        return (
          <div className="lv-response">
            <LinkedPlot
              page={linked}
              candidates={candidates}
              plot={plot}
              contexts={[page.active]}
              onRow={(row) => select([{ id: dataset, row }])}
            />
          </div>
        );
      }
      return (
        <ComparisonPlot
          page={displayed}
          candidates={candidates}
          plot={plot}
          inspect={readOnly ? undefined : onTrace}
        />
      );
    }
    const local = active?.plot?.id === id ? active : undefined;
    const follow = trialBase && !local && panel.kind !== "space";
    const study = local?.study ?? plot.study ?? {};
    const onAxis =
      trialInput === plot.input || trialInput === study.surface?.input;
    return (
      <InvestigationPanel
        studyPlot={!readOnly ? plot.id : undefined}
        candidates={candidates}
        page={panel.kind === "space" && trialBase ? trialBase : page}
        gridPage={follow && onAxis ? (trialSlice ?? trialBase) : undefined}
        plot={plot}
        kind={panel.kind}
        study={follow ? followTrial(study) : study}
        update={(study) =>
          setPreview({ plot, study, page, spaceTab: panel.kind === "space" })
        }
      />
    );
  };
  const width = readOnly ? readerWidth : (size?.width ?? view.width);
  const columns = Math.min(
    view.columns,
    Math.max(1, Math.floor((width - 18) / 282)),
    Math.max(
      1,
      panels.reduce((sum, p) => sum + (p.span ?? 1), 0),
    ),
  );
  // Flow in source order and let a single trailing panel use the remaining row.
  let used = 0;
  const spans = panels.map((p, i) => {
    let span = Math.min(columns, p.span ?? 1);
    if (used + span > columns) used = 0;
    if (i === panels.length - 1 && used === 0 && p.span === undefined)
      span = columns;
    used = (used + span) % columns;
    return span;
  });
  const singleCardKind =
    panels.length === 1 &&
    (panels[0].kind === "blueprint" ||
      panels[0].kind === "mission" ||
      panels[0].kind === "matrix" ||
      panels[0].kind === "crossover" ||
      panels[0].kind === "synthesizer" ||
      panels[0].kind === "external")
      ? panels[0].kind
      : undefined;
  return (
    <div
      ref={card}
      role="group"
      aria-label={view.title}
      className="lv-card"
      data-search={
        (panels.length === 1 && panels[0].kind === "search") || undefined
      }
      data-single-card={singleCardKind}
      data-canvas-controls=""
      style={
        readOnly
          ? { width: "100%" }
          : { width, height: size?.height ?? view.height }
      }
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape" && (draft || tools)) {
          open();
          e.preventDefault();
        } else if (e.key === "Escape" && !e.defaultPrevented && onSelectView) {
          (e.target as HTMLElement).blur();
          return;
        }
        e.stopPropagation();
      }}
    >
      {!readOnly && (
        <div className="lv-head">
          <LayoutDashboard size={16} />
          <strong
            role={onSelectView && !draft ? "button" : undefined}
            tabIndex={onSelectView && !draft ? 0 : undefined}
            aria-label={
              onSelectView && !draft ? "Select view " + view.title : undefined
            }
            title={
              onSelectView && !draft
                ? view.title +
                  " · Select · Shift-click to combine · Double-click to edit"
                : view.title
            }
            onClick={draft ? undefined : onSelectView}
            onDoubleClick={() => {
              if (!draft && onSelectView) open(null);
            }}
            onKeyDown={(e) => {
              if (
                !draft &&
                onSelectView &&
                (e.key === "Enter" || e.key === " ")
              ) {
                e.preventDefault();
                onSelectView();
              }
            }}
          >
            {draft
              ? draft.edit === null
                ? "Edit layout"
                : draft.edit
                  ? "Edit panel"
                  : "Add panel"
              : active?.goal && active.label
                ? "Preview · " + active.label
                : view.title}
          </strong>
          {singleCardKind && !draft && (
            <span className="lv-kind-pill">
              {panels[0].kind === "external" &&
              panels[0].external.adapterId === PYTHON_MODEL_ADAPTER
                ? "Python"
                : viewKinds[singleCardKind]}
            </span>
          )}
          {trialBase && !draft && (
            <span className="lv-trial">
              {comparingBaseline
                ? "Baseline"
                : active?.page
                  ? "View probe"
                  : "Trial"}
            </span>
          )}
          {!draft && (
            <>
              <button
                aria-label="Add panel"
                title="Add panel"
                onClick={() => open("")}
              >
                <Plus size={15} />
                <span>Panel</span>
              </button>
              <button
                aria-label="Edit layout"
                title="Edit title and layout"
                onClick={() => open(null)}
              >
                <SlidersHorizontal size={15} />
              </button>
              {onShare && !panels.some((p) => p.kind === "search") && (
                <button
                  aria-label="Share"
                  title="Share live view"
                  onClick={onShare}
                >
                  <Download size={15} />
                </button>
              )}
              <button
                aria-label="Ask agent"
                title="Ask agent about this live view"
                onClick={onAsk}
              >
                <Sparkles size={15} />
              </button>
            </>
          )}
        </div>
      )}
      {draft && (
        <LiveViewEditor
          page={draft.page}
          view={draft.view}
          error={error}
          edit={draft.edit}
          save={(next) => commit(next, draft.view)}
          cancel={() => open()}
        />
      )}
      {/* Keep in-progress probes mounted while editing a view's layout. */}
      {(!draft || panels.some((p) => p.kind === "search")) && (
        <>
          {error && <span role="alert">{error}</span>}
          {active?.page && !active.goal && (
            <div className="lv-selection">
              <span>View preview · {active.label || "Current inputs"}</span>
              {onTrial && probeInputs && !readOnly && (
                <button
                  onClick={() => {
                    try {
                      const p = project(active.page);
                      const points = probeInputs.map((input) => {
                        const q = responseQuantity(p, input);
                        if (!q)
                          throw Error(
                            "Resolve the map inputs before starting a trial.",
                          );
                        return { input, value: q.value };
                      });
                      onTrial(points, active.plot.output);
                      setPreview(undefined);
                      nameDesign(undefined);
                      report("");
                    } catch (e) {
                      report((e as Error).message);
                    }
                  }}
                >
                  Use map point
                </button>
              )}
              {onKeep &&
                !readOnly &&
                active.canKeep &&
                preview &&
                "plot" in preview &&
                (designName === undefined ? (
                  <button onClick={() => nameDesign("")}>Keep as design</button>
                ) : (
                  <>
                    <input
                      aria-label="New design name"
                      maxLength={80}
                      autoFocus
                      value={designName}
                      onChange={(e) => nameDesign(e.target.value)}
                    />
                    <button
                      disabled={!designName.trim()}
                      onClick={() => {
                        try {
                          onKeep(
                            preview.plot.id,
                            preview.study,
                            preview.spaceTab,
                            designName,
                          );
                          setPreview(undefined);
                          nameDesign(undefined);
                          report("");
                        } catch (e) {
                          report((e as Error).message);
                        }
                      }}
                    >
                      Save design
                    </button>
                  </>
                ))}
              <button
                onClick={() => {
                  setPreview(undefined);
                  nameDesign(undefined);
                  report("");
                }}
              >
                Reset preview
              </button>
            </div>
          )}
          {!!selection?.length && (
            <div className="lv-selection">
              <span>
                {selection.length} source{" "}
                {selection.length === 1 ? "row" : "rows"} selected
              </span>
              <button onClick={() => select([])}>
                Clear selection <X size={12} />
              </button>
            </div>
          )}
          {panels.length ? (
            <div
              className="lv-grid"
              style={{
                gridTemplateColumns: "repeat(" + columns + ",minmax(0,1fr))",
              }}
            >
              {panels.map((panel, i) => {
                const source = binding(panel),
                  origin = sourceLabel(page, source),
                  title = panel.title || origin;
                const more = tools === panel.id;
                return (
                  <section
                    className="lv-panel"
                    style={{ gridColumn: "span " + spans[i] }}
                    data-panel={panel.id}
                    data-xray-source={"query" in panel ? undefined : source}
                    data-display={panel.kind}
                    key={panel.id}
                  >
                    <div className="lv-tools">
                      {readOnly ||
                      panel.kind === "search" ||
                      panel.kind === "crossover" ||
                      panel.kind === "matrix" ||
                      panel.kind === "mission" ||
                      panel.kind === "blueprint" ||
                      panel.kind === "external" ? (
                        <strong className="lv-name">{title}</strong>
                      ) : (
                        <button
                          className="lv-name"
                          title={"Trace " + origin}
                          aria-label={"Trace " + title}
                          onClick={() => onTrace?.(source)}
                        >
                          <span>{title}</span>
                          <ArrowUpRight size={12} />
                        </button>
                      )}
                      <small>
                        {trialBase && panel.kind === "space"
                          ? "Saved search"
                          : panel.kind !== "value" && viewKinds[panel.kind]}
                      </small>
                      {!readOnly && (
                        <>
                          <button
                            title="Edit panel"
                            aria-label={"Edit panel " + title}
                            onClick={() => open(panel.id)}
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            title="Arrange panel"
                            aria-label={"Arrange panel " + title}
                            aria-expanded={more}
                            onClick={() =>
                              showTools(more ? undefined : panel.id)
                            }
                          >
                            <span>•••</span>
                          </button>
                        </>
                      )}
                    </div>
                    {more && (
                      <div className="lv-arrange">
                        <button
                          title="Move earlier"
                          aria-label={"Move earlier " + title}
                          disabled={i === 0}
                          onClick={() => move(i, i - 1)}
                        >
                          <ArrowUp size={14} />
                        </button>
                        <button
                          title="Move later"
                          aria-label={"Move later " + title}
                          disabled={i === panels.length - 1}
                          onClick={() => move(i, i + 1)}
                        >
                          <ArrowDown size={14} />
                        </button>
                        <button
                          title="Duplicate panel"
                          aria-label={"Duplicate panel " + title}
                          onClick={() =>
                            commit({
                              ...view,
                              panels: [
                                ...panels.slice(0, i + 1),
                                { ...panel, id: crypto.randomUUID() },
                                ...panels.slice(i + 1),
                              ],
                            })
                          }
                        >
                          <Copy size={13} />
                          Duplicate
                        </button>
                        <button
                          title="Remove panel"
                          aria-label={"Remove panel " + title}
                          onClick={() =>
                            commit({
                              ...view,
                              panels: panels.filter((p) => p !== panel),
                            })
                          }
                        >
                          <Trash2 size={13} />
                          Remove
                        </button>
                      </div>
                    )}
                    {panelBody(panel)}
                  </section>
                );
              })}
            </div>
          ) : readOnly ? (
            <small>No panels in this view</small>
          ) : (
            <button className="lv-empty" onClick={() => open("")}>
              Choose a worksheet source
            </button>
          )}
          {!readOnly && (
            <div
              className="lv-grip"
              title="Resize live view"
              onPointerDown={(e) => {
                const el = card.current!;
                drag.current = {
                  x: e.clientX,
                  y: e.clientY,
                  scale: el.getBoundingClientRect().width / el.offsetWidth,
                  view,
                };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (d)
                  resize({
                    width: Math.max(
                      320,
                      Math.round(d.view.width + (e.clientX - d.x) / d.scale),
                    ),
                    height: Math.max(
                      220,
                      Math.round(d.view.height + (e.clientY - d.y) / d.scale),
                    ),
                  });
              }}
              onPointerUp={() => {
                if (size && drag.current)
                  commit({ ...view, ...size }, drag.current.view);
                drag.current = undefined;
                resize(undefined);
              }}
              onLostPointerCapture={() => {
                drag.current = undefined;
                resize(undefined);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
