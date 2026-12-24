import { worksheetInputUnit } from "../worksheetInputUnit";
import { bindingReading, indexedBindingViews } from "../indexedBindings";
import type { IndexedMetric } from "../indexedMetrics";
import { indexedLinks } from "../indexedLinks";
import type { IndexedSelection } from "../indexedSelection";
import type { IndexedAnalysis } from "../indexedAnalysis";
import { IndexedCsvRegion } from "./IndexedCsvRegion";
import type { IndexedCsv, IndexedCsvView } from "../indexedCsv";
import { LiveViewCard } from "./LiveViewCard";
import type { LiveView } from "../liveView";
import { zoomBand } from "../semanticZoom";
import { affectedRows, externallySet } from "../worksheetProjection";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { SearchActions } from "./CanvasSearch";
import { worksheetZoomLinks, worksheetZoomLimit } from "../worksheetZoom";
import "../styles/worksheetZoom.css";
import "../styles/worksheetInstruments.css";
import {
  ArrowLeftRight,
  Check,
  GripVertical,
  Link2,
  MoreHorizontal,
  MoveHorizontal,
  Plus,
  X,
} from "lucide-react";
import { quantityLiteral, references } from "../../notebook/math";
import { ancestors, type Page, type Point, type Projection } from "../document";
import type { DataSelection } from "../dataFeedback";
import type { DatasetComputation, DatasetStates } from "../datasetModel";
import { matchesMeasurementText } from "../dataSources";
import type { WorksheetTrace } from "../worksheetTrace";
import type { Scrub } from "../interaction/useNumberScrub";
import {
  commandSubject,
  resolveCommands,
  toolbarCommands,
  type CanvasCommand,
  type CommandContext,
  type CommandRequest,
} from "../interaction/commands";
import { revealCanvasElement } from "../interaction/canvasViewport";
import { RegionCommandMenu } from "./RegionCommandMenu";
import { ExternalReferenceView } from "./ExternalReferenceView";
import type { CsvVisualization } from "../visualization";
import { DataRegion } from "./DataRegion";
import { MathLine, MathName, FormattedQuantity } from "./MathLine";
import { useStackAlignment } from "./useStackAlignment";
import type { CanvasGroup } from "../canvasScene";
import { calculationHighlights } from "../calculationSummary";
import { constraintMargin } from "../constraintMargin";
import { CalculationNarrative } from "./CalculationNarrative";
import { EquationSubstitution } from "./EquationSubstitution";
import { EquationDisplay } from "./EquationDisplay";
import {
  MAX_EQUATION_WIDTH,
  MIN_EQUATION_WIDTH,
  type EquationDisplayEdit,
} from "../equationDisplay";
import { useLayoutGesture } from "../interaction/useLayoutGesture";
import { ScrubNumber } from "./Interactions";
import { sourceSpans } from "../editing";
import { RecordFeedback } from "./DatasetViews";
import { displayWorksheetValue } from "../worksheetDisplayUnit";
import { ResultUnitControl } from "./DisplaySettings";
import { ReferencedNote } from "./ReferencedNote";

type SheetCommands = {
  enabled: boolean;
  contextFor: (id: string) => CommandContext;
  dispatch: (command: CommandRequest) => void;
  execute: (command: CanvasCommand) => void;
  more: (x: number, y: number, id: string) => void;
};

function WorksheetCommands({
  context,
  quiet,
  maxWidth,
  dispatch,
  execute,
  more,
}: Pick<SheetCommands, "dispatch" | "execute"> & {
  context: CommandContext;
  quiet: boolean;
  maxWidth: number;
  more: (x: number, y: number) => void;
}) {
  const kind = context.target.kind,
    subject = commandSubject(context);
  return (
    <RegionCommandMenu key={JSON.stringify(context.target)}>
      {() => (
        <div
          className={quiet ? "er-object-actions" : "er-region-actions"}
          style={{ maxWidth }}
          role="toolbar"
          aria-label={`${subject} actions`}
          data-selection-kind={kind}
        >
          <span className="er-command-selection">{subject}</span>
          {toolbarCommands(resolveCommands(context, dispatch), kind).map(
            (command) => (
              <button
                key={command.key}
                data-command-id={command.id}
                data-command-key={command.key}
                disabled={!!command.unavailable}
                title={command.unavailable || command.preview}
                onClick={(event) => {
                  event.stopPropagation();
                  execute(command);
                }}
              >
                {command.toolbarLabel}
              </button>
            ),
          )}
          <button
            aria-label="More region actions"
            title="All actions"
            onClick={(event) => {
              event.stopPropagation();
              const rect = event.currentTarget.getBoundingClientRect();
              more(rect.left, rect.bottom);
            }}
          >
            <MoreHorizontal size={17} />
          </button>
        </div>
      )}
    </RegionCommandMenu>
  );
}

type SheetData = {
  indexed: {
    applyFit: (preview: import("../indexedFit").IndexedFitPreview) => void;
    showAnalysis?: { dataset: string };
    bind: (
      dataset: string,
      name: string,
      metric: IndexedMetric,
      id?: string,
    ) => void;
    removeBinding: (id: string) => void;
    addLinked: (id: string) => void;
    unlink: (id: string) => void;
    select: (id: string, selection: IndexedSelection | null) => void;
    setAnalysis: (id: string, analysis: IndexedAnalysis | null) => void;
    setView: (id: string, view: IndexedCsvView | null) => void;
    refresh: (id: string, source: IndexedCsv) => void;
    extract: (
      id: string,
      start: number,
      count: number,
      columns: number[],
    ) => void;
  };
  tryProbe?: import("react").ComponentProps<typeof LiveViewCard>["onTrial"];
  keepStudy: import("react").ComponentProps<typeof LiveViewCard>["onKeep"];
  applyGoal: import("./GoalSeek").AcceptGoal;
  setLiveView: (id: string, view: LiveView) => void;
  traceLive: (id: string) => void;
  shareLive: (id: string) => void;
  askLive: (id: string) => void;
  investigate: (id: string) => void;
  setCsvView: (id: string, view: CsvVisualization | null) => void;
  fitCsvCurve?: (req: {
    datasetId: string;
    xColumn: number;
    yColumn: number;
    inputId: string;
    maxKnots: number;
  }) => void;
  states: DatasetStates;
  selection?: DataSelection;
  relatedIds: ReadonlySet<string>;
  symbols: Set<string>;
  hover?: string;
  selectedQuantity?: string;
  collapsed: readonly string[];
  toggle: (id: string) => void;
  choose: (s: DataSelection) => void;
  review: (id: string, columns: number[], rows: number[]) => void;
  show: (id: string) => void;
  selectQuantity: (id: string) => void;
  clear: () => void;
  follow: (relation: DatasetComputation, row: number) => void;
};
type SheetProps = {
  pinned: readonly string[];
  followNarrative: (id: string) => void;
  groups: readonly CanvasGroup[];
  page: Page;
  projection: Projection;
  original?: Projection;
  live?: Projection;
  liveGoal?: string;
  linked?: { name: string; reveal: () => void; close: () => void };
  sources: Projection["sources"];
  version: unknown;
  zoom: number;
  places: Readonly<Record<string, Point>>;
  visible: (id: string) => boolean;
  attention: {
    selected?: string;
    active?: string;
    expanded?: string;
    focusedInput?: string;
    previewInput?: string;
    trialPage?: Page;
    trialSlice?: Page;
    heldInputs?: string[];
    inspected: readonly string[];
    overlay: "none" | "dependencies" | "requirements";
    related: ReadonlySet<string>;
    quiet: boolean;
    compare: boolean;
    directEdit: boolean;
    maxWidth: number;
  };
  math: {
    trace?: {
      plan: WorksheetTrace;
      inspect: (id: string) => void;
    };
    scrubFor: (id: string) => Scrub | undefined;
    highlight?: string;
    expressionTarget?: string;
    resultTarget?: string;
    requirementTarget?: string;
  };
  editor: {
    id?: string;
    render: (id: string) => ReactNode;
    begin: (id: string, span?: { start: number; end: number }) => void;
    editReference: (id: string) => void;
    defineMissing: (name: string) => void;
  };
  actions: {
    select: (id: string, shift: boolean, clearDetail: boolean) => void;
    inspectConnections: (id: string) => void;
    closeRelationship: () => void;
    inspectSymbol: (source: string) => boolean | void;
    chooseTerm: (id: string, name: string) => void;
    inspectResult: (id: string, name: string) => void;
    setEquationDisplay: (id: string, changes: EquationDisplayEdit) => void;
    setResultUnit: (id: string, unit: string) => void;
    resizeEquation: (id: string, width: number) => void;
    navigateLink: (id: string) => void;
    traceValues: (id: string) => void;
    revealSource: (id: string) => void;
    socketDown?: (id: string, event: React.PointerEvent) => void;
  };
  data: SheetData;
  commands: SheetCommands;
};

const measurementCaption = (
  text: string,
  name: string,
  source: { raw: string; unit: string },
) => {
  try {
    return matchesMeasurementText(text, name, source.raw, source.unit)
      ? "Imported measurement"
      : "Edited assumption";
  } catch {
    // Older files may retain a units field accepted before strict unit validation.
    return "Source units need review";
  }
};

/** Only the active row measures its spare space. This is a read-only
 * annotation outside the math flow and the stack alignment measurements. */
function ZoomDetail({
  id,
  page,
  projection,
  places,
  visible,
}: Pick<SheetProps, "page" | "projection" | "places" | "visible"> & {
  id: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const detail = useMemo(
    () => worksheetZoomLinks(page, projection, id),
    [id, page, projection],
  );
  const limit = detail && worksheetZoomLimit(page, places, visible, id);
  useLayoutEffect(() => {
    const node = ref.current;
    const line = node?.previousElementSibling;
    const row = node?.parentElement;
    if (!node || !(line instanceof HTMLElement) || !row || limit === undefined)
      return;
    const measure = () => {
      const left = line.offsetLeft + line.offsetWidth + 20;
      const right = Math.min(row.clientWidth - 24, limit);
      node.style.left = left + "px";
      node.style.top = line.offsetTop + line.offsetHeight / 2 + "px";
      node.style.width = (right - left >= 90 ? right - left : 0) + "px";
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(line);
    observer.observe(row);
    return () => observer.disconnect();
  }, [limit, detail]);
  if (!detail) return null;
  return (
    <div
      ref={ref}
      className="er-zoom-detail"
      role="group"
      aria-label={detail.direction}
    >
      <span>
        {detail.direction} · {detail.links.length}
      </span>
      {detail.links.map(({ id, label, value, pass }) => (
        <span key={id} data-zoom-link={id} data-pass={pass ?? undefined}>
          {label}
          <strong>{value}</strong>
        </span>
      ))}
    </div>
  );
}

/** Render worksheet records and transient attention. Only the application intents below can edit work. */
export function WorksheetLayer({
  pinned,
  followNarrative,
  groups,
  page,
  projection: p,
  original,
  live,
  liveGoal,
  linked,
  sources,
  version,
  zoom,
  places,
  visible,
  attention,
  math,
  editor,
  actions,
  data,
  commands,
}: SheetProps) {
  const {
    selected,
    active: selectedId,
    expanded: expansionId,
    focusedInput,
    overlay,
    related,
    quiet,
    compare,
    maxWidth,
  } = attention;
  const {
    states: datasetStates,
    selection: activeData,
    relatedIds: dataRelatedIds,
    symbols: dataSymbols,
  } = data;
  const searchCtx = useContext(SearchActions);
  const highlightedId = searchCtx?.highlightedId;
  const { refs: stackRefs, calculations } = useStackAlignment(groups, zoom);
  const editing = editor.id,
    { scrubFor } = math,
    context = page.contexts.find((c) => c.id === page.active);
  // Reveal locks the selected chain. Otherwise hover is temporary and
  // leaving a row restores selection. Neither changes the document or scope.
  const [hover, setHover] = useState<string>();
  const preview =
    overlay === "none" &&
    !editing &&
    !math.trace &&
    !math.highlight &&
    !attention.inspected.length &&
    !activeData;
  const hovered =
    preview && hover && visible(hover) && p.statements.has(hover)
      ? hover
      : undefined;
  // Replacing a row with its editor need not dispatch a pointer leave.
  useEffect(() => {
    if (hover && !hovered) setHover(undefined);
  }, [hover, hovered]);
  const root = preview
    ? (hovered ?? selectedId)
    : overlay === "dependencies"
      ? (selectedId ?? expansionId)
      : undefined;
  const chain = useMemo(() => {
    if (!root) return;
    const inputs = new Set(ancestors(p, root));
    // Don't follow consumers of inputs: siblings aren't affected by this row.
    const outputs = root === selectedId ? related : affectedRows(p, [root]);
    return (id: string) =>
      id === root
        ? "root"
        : inputs.has(id)
          ? "upstream"
          : outputs.has(id)
            ? "downstream"
            : undefined;
  }, [p, root, selectedId, related]);
  const resize = useLayoutGesture({
    geometry: { at: { x: 0, y: 0 }, width: 0, height: 0 },
    zoom,
    cancelVersion: version,
    minHeight: 0,
    resizeAxis: "horizontal",
    minWidth: MIN_EQUATION_WIDTH,
    maxWidth: MAX_EQUATION_WIDTH,
    complete(geometry) {
      if (selected)
        actions.resizeEquation(selected, Math.round(geometry.width));
    },
  });
  const inputBounds = useMemo(() => {
    const map = new Map<string, { low: number; high: number }>();
    for (const prob of page.problems ?? []) {
      for (const v of prob.space.variables) {
        if (!map.has(v.id) && v.high > v.low)
          map.set(v.id, { low: v.low, high: v.high });
      }
    }
    return map;
  }, [page.problems]);
  const keyResults = useMemo(() => {
    const used = new Set<string>();
    for (const [id, bindings] of Object.entries(p.bindings))
      if (p.kinds[id] === "equation")
        for (const source of Object.values(bindings)) used.add(source);
    const keys = new Set(
      Object.keys(p.kinds).filter(
        (id) => p.kinds[id] === "equation" && !used.has(id),
      ),
    );
    for (const group of groups)
      if (group.calculation) {
        for (const id of group.members) keys.delete(id);
        for (const id of calculationHighlights(group, p).outputs) keys.add(id);
      }
    for (const id of pinned) keys.add(id);
    return keys;
  }, [p, groups, pinned]);
  const labels = useMemo(
    () =>
      Object.fromEntries(
        page.regions.map((r) => [
          r.id,
          r.data?.name ||
            p.statements.get(r.id)?.name ||
            "Unavailable reference",
        ]),
      ),
    [page.regions, p.statements],
  );
  const firstRelationByDataset = useMemo(() => {
    const index = new Map<string, DatasetComputation>();
    for (const r of page.dataRelations ?? [])
      if (!index.has(r.dataset)) index.set(r.dataset, r);
    return index;
  }, [page.dataRelations]);
  const band = zoomBand(zoom);
  return page.regions.map((region) => {
    const id = region.id,
      reading = region.indexedBinding ? bindingReading(page, id) : undefined,
      links = region.indexedAnalysis
        ? indexedLinks(page.regions, id)
        : undefined,
      at = places[id],
      s = p.statements.get(id),
      dataRelation = (page.dataRelations || []).find(
        (r) =>
          r.output === id ||
          (s?.relation !== "=" && p.statements.get(r.output)?.name === s?.name),
      ),
      dataState = dataRelation ? datasetStates[dataRelation.id] : undefined,
      error =
        dataState?.result && p.errors.get(id)?.startsWith("Define ")
          ? undefined
          : p.errors.get(id),
      q = s && p.solved.values.get(s.name),
      trialValue = s && live?.solved.values.get(s.name),
      condition = p.solved.constraints.get(id),
      trialCheck = live?.solved.constraints.get(id),
      linkedValue =
        linked &&
        live &&
        (condition
          ? condition.pass !== trialCheck?.pass
          : s?.relation === "=" && q && trialValue?.value !== q.value),
      margin =
        condition &&
        constraintMargin(
          p,
          id,
          page.regions.find((r) => r.id === p.bindings[id]?.[s!.name])
            ?.displayUnit,
        ),
      other = s && original?.solved.values.get(s.name),
      kind = p.kinds[id],
      linkedNote =
        !s && page.links?.[id] && Object.keys(page.links[id]).length > 0,
      traceRow = math.trace?.plan.rows.get(id),
      dependency = chain?.(id),
      calculation = calculations.get(id),
      description = calculation?.descriptions[id],
      hasDisplay =
        s?.relation === "=" &&
        !region.data &&
        !region.indexedCsv &&
        !region.external &&
        dataRelation?.output !== id &&
        editing !== id &&
        !traceRow,
      distant =
        band === "overview" &&
        !traceRow &&
        editing !== id &&
        !region.equationDisplay &&
        !region.equationWidth &&
        !!q &&
        !error &&
        !s?.anonymous &&
        selectedId !== id &&
        expansionId !== id &&
        math.expressionTarget !== id &&
        (overlay === "none" ||
          (overlay === "dependencies" && root && !dependency)) &&
        !math.highlight &&
        !attention.inspected.includes(id),
      setByTool = externallySet(p, id),
      overview = distant && kind === "equation" && hasDisplay,
      distantInput =
        distant &&
        kind === "quantity" &&
        hasDisplay &&
        quantityLiteral(s.expression),
      distantCheck = distant && !!condition && !condition.boundary,
      displayMode = hasDisplay
        ? // A tool sets this row, so its typed text is only a placeholder.
          setByTool
          ? "name-value"
          : (region.equationDisplay ?? (overview ? "name-value" : "full"))
        : "full",
      compact = displayMode === "value" || displayMode === "name-value",
      showName =
        (displayMode === "name-value" || displayMode === "expanded") &&
        !s?.anonymous,
      format = region.numberFormat ?? page.numberFormat,
      displayProps = {
        region,
        worksheetFormat: page.numberFormat,
        name: s?.anonymous ? undefined : s?.name,
        value: !error ? q : undefined,
        save: (changes: EquationDisplayEdit) =>
          actions.setEquationDisplay(id, changes),
      },
      width = hasDisplay
        ? ((selected === id ? resize.preview?.width : undefined) ??
          region.equationWidth)
        : undefined,
      scrub =
        !traceRow || traceRow.definition?.editable ? scrubFor(id) : undefined,
      effectiveText = p.texts[id],
      previewDependent =
        !!attention.previewInput &&
        ancestors(p, id).some(
          (input) =>
            input === attention.previewInput ||
            attention.heldInputs?.includes(input),
        );
    return (
      <section
        key={id}
        data-region-id={id}
        data-inspector-focus={highlightedId === id ? "true" : undefined}
        data-zoom-summary={overview || undefined}
        data-zoom-input={distantInput || undefined}
        data-zoom-check={distantCheck || undefined}
        data-dependency={dependency}
        data-trace-row={traceRow ? "" : undefined}
        data-kind={region.liveView ? "live-view" : kind}
        data-worksheet-role={
          kind === "quantity" && scrub
            ? "input"
            : kind === "equation"
              ? keyResults.has(id)
                ? "result"
                : "working"
              : undefined
        }
        data-equation-display={hasDisplay ? displayMode : undefined}
        data-equation-width={width}
        data-calculation-row={
          calculation && editing !== id
            ? Object.keys(calculation.descriptions).length
              ? "labelled"
              : "plain"
            : undefined
        }
        data-interaction={
          editing === id ? "editing" : selected === id ? "selected" : "idle"
        }
        className={`er-region ${editing === id ? "is-editing" : ""} ${activeData?.view === id ? "is-navigation-target" : ""} ${dataRelatedIds.has(id) || data.hover === id ? "is-data-connected" : ""} ${attention.inspected.includes(id) ? "is-connected" : ""} ${expansionId === id ? "is-investigating" : ""} ${id === attention.previewInput || attention.heldInputs?.includes(id) || previewDependent ? "er-preview-region" : ""} ${selected === id ? "is-selected" : ""} ${overlay === "dependencies" && root && !dependency && editing !== id ? "is-dimmed" : ""} ${overlay === "requirements" && kind === "constraint" ? "er-condition-focus" : ""} ${page.active !== "original" && context?.overrides[id] ? "er-overridden" : ""}`}
        style={{
          left: at.x,
          top: at.y,
          width: region.liveView?.width ?? width,
          display: visible(id) ? undefined : "none",
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) =>
          actions.select(
            id,
            e.shiftKey,
            !(e.target as Element).closest(
              "button,[role=button],.er-note,math",
            ),
          )
        }
      >
        <button
          className="er-grip"
          aria-label={`Move ${s?.name || "region"}`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
        >
          <GripVertical size={16} />
        </button>
        {hasDisplay && <EquationDisplay {...displayProps} />}
        {hasDisplay && selected === id && (
          <span
            className="er-equation-resize er-resize-handle"
            aria-hidden="true"
            title="Drag to set equation width"
            onPointerDown={(event) => {
              const box =
                event.currentTarget.parentElement!.getBoundingClientRect();
              resize.start(event, true, {
                at,
                width: box.width / zoom,
                height: 0,
              });
            }}
            onPointerMove={resize.move}
            onPointerUp={resize.finish}
            onPointerCancel={resize.cancel}
            onLostPointerCapture={resize.cancel}
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <MoveHorizontal size={14} />
          </span>
        )}
        {s && editing !== id && (
          <button
            className="er-link-handle"
            data-link-source={id}
            aria-label={`Link ${s.relation === "=" ? s.name : `requirement ${s.name}`}`}
            title="Drag to connect · click for connections"
            onClick={(e) => {
              e.stopPropagation();
              actions.inspectConnections(id);
            }}
          >
            <Link2 size={15} />
          </button>
        )}
        {selected === id &&
          editing !== id &&
          effectiveText &&
          !region.liveView &&
          commands.enabled && (
            <WorksheetCommands
              context={commands.contextFor(id)}
              quiet={quiet}
              maxWidth={maxWidth}
              dispatch={commands.dispatch}
              execute={commands.execute}
              more={(x, y) => commands.more(x, y, id)}
            />
          )}
        {expansionId === id && !focusedInput && (
          <button
            className="er-investigation-close"
            aria-label="Close relationship"
            onClick={actions.closeRelationship}
          >
            <X size={14} />
          </button>
        )}
        {description && editing !== id && (
          <span className="er-calculation-description" title={description}>
            {description}
          </span>
        )}
        {editing === id ? (
          editor.render(id)
        ) : region.indexedBinding ? (
          <button
            className="ia-live-quantity"
            aria-label={"Show source for " + region.indexedBinding.name}
            title={
              reading?.error ?? "Show the source analysis and edit this binding"
            }
            onClick={(e) => {
              e.stopPropagation();
              editor.begin(id);
            }}
          >
            <Link2 size={15} />
            <span>{region.indexedBinding.name}</span> =
            <strong>
              {reading?.error
                ? "Unavailable"
                : !reading
                  ? "Calculating…"
                  : error
                    ? "Check name"
                    : displayWorksheetValue(q, region.displayUnit, format)}
            </strong>
          </button>
        ) : region.liveView ? (
          <LiveViewCard
            region={id}
            page={attention.trialPage ?? page}
            trialBase={attention.trialPage ? page : undefined}
            trialSlice={attention.trialSlice}
            trialInput={
              attention.trialPage ? attention.previewInput : undefined
            }
            view={region.liveView}
            onChange={(view) => data.setLiveView(id, view)}
            onTrial={data.tryProbe}
            onKeep={attention.trialPage ? undefined : data.keepStudy}
            onGoal={attention.trialPage ? undefined : data.applyGoal}
            onTrace={data.traceLive}
            onShare={attention.trialPage ? undefined : () => data.shareLive(id)}
            onSelectView={() => actions.select(id, false, true)}
            onAsk={() => data.askLive(id)}
          />
        ) : region.indexedCsv ? (
          <IndexedCsvRegion
            applyFit={data.indexed.applyFit}
            page={page}
            dataset={id}
            key={region.indexedCsv.key}
            source={region.indexedCsv}
            analysis={region.indexedAnalysis}
            showAnalysis={
              data.indexed.showAnalysis?.dataset === id
                ? data.indexed.showAnalysis
                : undefined
            }
            bindings={indexedBindingViews(page, id)}
            bind={(name, metric, existing) =>
              data.indexed.bind(id, name, metric, existing)
            }
            removeBinding={data.indexed.removeBinding}
            revealBinding={data.traceLive}
            links={
              links && {
                count: links.ids.length,
                active: links.active,
                driving: links.driver === id,
                add: () => data.indexed.addLinked(id),
                unlink: () => data.indexed.unlink(id),
                select: (selection) => data.indexed.select(id, selection),
              }
            }
            saveAnalysis={(analysis) => data.indexed.setAnalysis(id, analysis)}
            view={region.indexedView}
            saveView={(view) => data.indexed.setView(id, view)}
            refresh={() => data.indexed.refresh(id, region.indexedCsv!)}
            extract={(start, count, columns) =>
              data.indexed.extract(id, start, count, columns)
            }
            collapsed={data.collapsed.includes(id)}
            toggleCollapsed={() => data.toggle(id)}
          />
        ) : region.data ? (
          <DataRegion
            investigate={() => data.investigate(id)}
            selectedRows={region.csvStudy?.selectedRows}
            savedStudy={!!region.csvStudy}
            version={version}
            view={region.csvView}
            saveView={(view) => data.setCsvView(id, view)}
            data={region.data}
            navigating={!!activeData?.relation}
            dataset={region.id}
            trace={
              firstRelationByDataset.has(id)
                ? () => data.show(firstRelationByDataset.get(id)!.output)
                : undefined
            }
            collapsed={data.collapsed.includes(id)}
            toggleCollapsed={() => data.toggle(id)}
            selection={activeData}
            choose={(rows, columns, kind) =>
              data.choose({
                dataset: region.id,
                rows,
                columns,
                kind,
              })
            }
            connect={(columns, rows) => data.review(id, columns, rows)}
            selected={data.selectedQuantity}
            bound={page.regions
              .filter((r) => r.source?.dataset === id)
              .map((r) => ({
                row: r.source!.row,
                column: r.source!.column,
                id: r.id,
                name: p.statements.get(r.id)?.name || r.id,
              }))}
            select={data.selectQuantity}
            page={page}
            curveInputs={page.regions
              .filter((r) => {
                const st = p.statements.get(r.id);
                return (
                  st &&
                  !st.anonymous &&
                  !p.errors.has(r.id) &&
                  (p.kinds[r.id] === "quantity" || p.kinds[r.id] === "equation")
                );
              })
              .map((r) => ({
                id: r.id,
                label: p.statements.get(r.id)!.name,
              }))}
            onFitCurve={
              data.fitCsvCurve
                ? (req) => data.fitCsvCurve!({ datasetId: id, ...req })
                : undefined
            }
          />
        ) : region.external ? (
          <ExternalReferenceView
            name={region.label || effectiveText}
            reference={region.external}
            edit={() => editor.editReference(id)}
          />
        ) : s ? (
          <>
            <div
              ref={stackRefs.get(id)}
              className="er-math-line"
              onPointerEnter={(event) => {
                if (preview && !event.buttons && event.pointerType !== "touch")
                  setHover(id);
              }}
              onPointerLeave={() =>
                setHover((current) => (current === id ? undefined : current))
              }
              onDoubleClick={() => editor.begin(id)}
            >
              {!compact && (
                <MathLine
                  statement={s}
                  alignLiteral={
                    !!calculation &&
                    !width &&
                    kind === "quantity" &&
                    !traceRow &&
                    !s.anonymous &&
                    quantityLiteral(s.expression)
                  }
                  text={effectiveText}
                  inputVersion={version}
                  trace={traceRow}
                  traceValues={traceRow && math.trace?.plan.values}
                  directEdit={attention.directEdit && !traceRow}
                  selectOnClick
                  inspectSymbols={(page.dataRelations || []).some(
                    (r) => r.output === id,
                  )}
                  linkSources={traceRow ? undefined : sources}
                  onSymbol={(name) => {
                    const r = (page.dataRelations || []).find(
                      (r) => r.output === id,
                    );
                    if (r) {
                      const binding = r.bindings.find(
                        (b) =>
                          (b.quantity
                            ? p.statements.get(b.quantity)?.name
                            : b.symbol) === name,
                      );
                      if (binding) {
                        data.choose({
                          dataset: r.dataset,
                          view: id,
                          rows: [],
                          columns: [binding.column],
                          kind: "series",
                        });
                        return true;
                      }
                      if (name === s.name) {
                        data.choose({
                          dataset: r.dataset,
                          view: id,
                          rows: activeData?.rows || [],
                          columns: [],
                          kind: activeData?.rows.length ? "record" : "series",
                        });
                        return true;
                      }
                    }
                    const source = sources[name]?.[0];
                    if (source) return actions.inspectSymbol(source);
                  }}
                  choose={(name) => {
                    const port =
                      traceRow?.terms[name] ??
                      (s.name === name ? traceRow?.definition : undefined);
                    if (port && math.trace) math.trace.inspect(port.id);
                    else actions.chooseTerm(id, name);
                  }}
                  scrub={scrub}
                  resolved={
                    expansionId === id && kind === "equation" ? p : undefined
                  }
                  scrubSource={scrubFor}
                  edit={(span) => editor.begin(id, span)}
                  highlight={math.highlight}
                  highlights={dataSymbols}
                  highlightExpression={math.expressionTarget === id}
                />
              )}
              {!compact &&
                !traceRow &&
                scrub &&
                quantityLiteral(s.expression) && (
                  <ScrubNumber
                    className="er-worksheet-scrub"
                    scrub={scrub}
                    name={`Adjust ${s.name}`}
                    title="Drag left or right · Shift for finer steps · Click to type"
                    edit={() => {
                      const span = sourceSpans(effectiveText)[0];
                      const sign =
                        span &&
                        effectiveText.slice(0, span.start).match(/[+−-]\s*$/);
                      editor.begin(
                        id,
                        sign
                          ? {
                              start: span.start - sign[0].length,
                              end: span.end,
                            }
                          : span,
                      );
                    }}
                  >
                    <ArrowLeftRight size={16} aria-hidden="true" />
                  </ScrubNumber>
                )}
              {dataState && kind === "equation" && (
                <button
                  className="er-data-model-result"
                  onClick={() => data.show(dataRelation!.id)}
                >
                  {dataState.pending
                    ? "Calculating measurements…"
                    : dataState.result
                      ? `${dataState.result.records.length} records · calculated`
                      : `Dataset blocked · ${dataState.error}`}
                </button>
              )}
              {displayMode === "expanded" && (
                <EquationSubstitution
                  page={page}
                  projection={p}
                  id={id}
                  choose={(name) => actions.chooseTerm(id, name)}
                  edit={() => editor.begin(id)}
                />
              )}
              {displayMode !== "formula" &&
                (compact ||
                  kind === "equation" ||
                  (kind === "quantity" &&
                    q &&
                    (!quantityLiteral(s.expression) ||
                      // The typed value already reads in its own unit.
                      (!!region.displayUnit &&
                        worksheetInputUnit(s, q).label !==
                          region.displayUnit)))) &&
                q &&
                !error && (
                  <span className="er-result-controls">
                    <span data-result-for={s.name}>
                      <FormattedQuantity
                        q={q}
                        label={region.displayUnit}
                        format={format}
                        renderUnit={
                          hasDisplay
                            ? (unit) =>
                                unit && (
                                  <EquationDisplay
                                    {...displayProps}
                                    trigger={unit}
                                  />
                                )
                            : undefined
                        }
                        renderNumber={(number) => (
                          <button
                            className={`er-result ${math.resultTarget === id ? "is-linked" : ""}`}
                            data-trace-origin={traceRow?.definition?.id}
                            aria-label={`Inspect result ${s.anonymous ? "expression" : s.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              actions.inspectResult(id, s.name);
                            }}
                          >
                            {previewDependent && (
                              <small className="er-result-preview">
                                Preview
                              </small>
                            )}
                            {showName && <MathName name={s.name} />}
                            {(!compact || showName) && "= "}
                            <span className="er-quantity-number">
                              <span>{number}</span>
                            </span>
                          </button>
                        )}
                      />
                    </span>
                    {!hasDisplay && (
                      <ResultUnitControl
                        name={s.anonymous ? "expression" : s.name}
                        value={q}
                        unit={region.displayUnit}
                        save={(unit) => actions.setResultUnit(id, unit)}
                      />
                    )}
                  </span>
                )}
              {compact && (!q || error) && (
                <span className="er-result" role="status">
                  {showName && <>{s.name} = </>}Unavailable
                </span>
              )}
              {kind === "constraint" && dataState?.result && !condition && (
                <span className="er-data-requirement-status">
                  {
                    dataState.result.records.filter((r) => r.conditions[id])
                      .length
                  }
                  /{dataState.result.records.length} records within limit
                </span>
              )}
              {condition && !error && (
                <span
                  className={`er-condition ${condition.pass ? "is-pass" : "is-fail"} ${math.requirementTarget === id ? "is-linked" : ""}`}
                  role="status"
                  title={
                    condition.boundary ??
                    (distantCheck ? margin?.text : undefined) ??
                    "This check evaluates only the authored mathematical condition."
                  }
                  aria-description={
                    condition.boundary ??
                    (distantCheck ? margin?.text : undefined)
                  }
                >
                  {condition.pass ? <Check size={14} /> : <X size={14} />}{" "}
                  {previewDependent ? "Preview · " : ""}
                  {distantCheck
                    ? condition.pass
                      ? "Met"
                      : "Unmet"
                    : condition.pass
                      ? "Satisfied"
                      : "Not satisfied"}
                  {margin && !condition.boundary && !distantCheck && (
                    <span className="er-check-distance">· {margin.text}</span>
                  )}
                  {condition.boundary && (
                    <span>
                      {q?.value === condition.bound.value
                        ? "· Equal to limit"
                        : "· Rounds to limit"}
                    </span>
                  )}
                </span>
              )}
              {page.active !== "original" &&
                other &&
                q &&
                !error &&
                Math.abs(q.value - other.value) >
                  1e-9 * Math.max(1, Math.abs(other.value)) && (
                  <span
                    className="er-corner-delta"
                    data-corner-delta=""
                    data-sign={q.value > other.value ? "up" : "down"}
                    title={`Baseline (Original): ${displayWorksheetValue(other, region.displayUnit, format)}`}
                  >
                    {q.value > other.value ? "+" : ""}
                    {Math.abs(other.value) > 1e-12
                      ? `${(((q.value - other.value) / Math.abs(other.value)) * 100).toFixed(0)}%`
                      : (q.value - other.value).toPrecision(2)}{" "}
                    vs Orig
                  </span>
                )}
              {!compact &&
                kind === "quantity" &&
                scrub &&
                q &&
                !error &&
                !trialValue && (
                  <span className="er-input-nudge" data-canvas-controls="">
                    <button
                      type="button"
                      aria-label={`Decrease ${s.name} by 5%`}
                      title="Nudge −5%"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        const step =
                          Math.abs(q.value) > 1e-12 ? q.value * -0.05 : -1;
                        scrub.explore(q.value + step);
                        scrub.finish();
                      }}
                    >
                      −
                    </button>
                    <button
                      type="button"
                      aria-label={`Increase ${s.name} by 5%`}
                      title="Nudge +5%"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        const step =
                          Math.abs(q.value) > 1e-12 ? q.value * 0.05 : 1;
                        scrub.explore(q.value + step);
                        scrub.finish();
                      }}
                    >
                      +
                    </button>
                  </span>
                )}
            </div>
            {condition && !error && margin && !compact && (
              <div
                className="er-margin-gauge"
                aria-hidden="true"
                title={margin.text}
              >
                <div className="er-margin-track">
                  <div className="er-margin-zero" />
                  <div
                    className="er-margin-fill"
                    data-pass={condition.pass ? "true" : "false"}
                    style={{
                      width:
                        Math.min(
                          50,
                          Math.max(
                            4,
                            (Math.abs(margin.quantity.value) /
                              Math.max(
                                Math.abs(condition.bound.value),
                                Math.abs(margin.quantity.value),
                                1e-9,
                              )) *
                              50,
                          ),
                        ) + "%",
                    }}
                  />
                </div>
              </div>
            )}
            {!compact &&
              kind === "quantity" &&
              q &&
              !error &&
              inputBounds.has(id) &&
              (() => {
                const b = inputBounds.get(id)!;
                const frac = Math.max(
                  0,
                  Math.min(1, (q.value - b.low) / (b.high - b.low)),
                );
                return (
                  <div className="er-input-rail" aria-hidden="true">
                    <div className="er-input-rail-track">
                      <div
                        className="er-input-rail-fill"
                        style={{ width: frac * 100 + "%" }}
                      />
                      <div
                        className="er-input-rail-dot"
                        style={{ left: frac * 100 + "%" }}
                      />
                    </div>
                  </div>
                );
              })()}
          </>
        ) : (
          <div
            className={`er-note ${kind === "draft" ? "er-draft" : ""}`}
            role={linkedNote ? "group" : "button"}
            tabIndex={0}
            aria-keyshortcuts={linkedNote ? "Enter Space" : undefined}
            aria-label={
              linkedNote
                ? "Worksheet note. Press Enter to edit."
                : effectiveText
                  ? `Edit thought: ${effectiveText}`
                  : "Write here"
            }
            onDoubleClick={() => editor.begin(id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                editor.begin(id);
              }
            }}
          >
            {effectiveText ? (
              <ReferencedNote
                page={page}
                text={effectiveText}
                links={page.links?.[id] || {}}
                projection={p}
                labelFor={(source) => labels[source] ?? "Unavailable reference"}
                previewInput={attention.previewInput}
                open={actions.navigateLink}
                trace={actions.traceValues}
              />
            ) : (
              <span>Continue writing…</span>
            )}
          </div>
        )}
        {band === "detail" &&
          preview &&
          root === id &&
          !expansionId &&
          hasDisplay &&
          !region.indexedBinding &&
          displayMode === "full" &&
          !error &&
          !!q &&
          !s.anonymous &&
          (kind === "equation" || kind === "quantity") && (
            <ZoomDetail
              id={id}
              page={page}
              projection={p}
              places={places}
              visible={visible}
            />
          )}
        {calculation?.narrative && editing !== id && (
          <CalculationNarrative
            blocks={calculation.narrative}
            row={id}
            p={p}
            page={page}
            follow={followNarrative}
          />
        )}
        {dataRelation &&
          dataState?.result &&
          activeData?.view === id &&
          ((kind === "equation" &&
            editing !== id &&
            activeData.dataset === dataRelation.dataset &&
            activeData.detail === "calculation") ||
            (kind === "constraint" && activeData.detail === "requirement")) && (
            <RecordFeedback
              page={page}
              relation={dataRelation}
              records={dataState.result.records}
              selection={activeData}
              requirement={kind === "constraint" ? id : undefined}
              clear={data.clear}
              follow={(row) => data.follow(dataRelation, row)}
            />
          )}
        {error &&
          (!region.indexedBinding || reading?.text) &&
          editing !== id && (
            <details
              className="er-region-error"
              key={error}
              onClick={(e) => e.stopPropagation()}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget))
                  e.currentTarget.open = false;
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  e.currentTarget.open = false;
                  e.currentTarget.querySelector("summary")?.focus();
                }
              }}
              onToggle={(e) => {
                if (e.currentTarget.open)
                  revealCanvasElement(
                    e.currentTarget.querySelector(".er-region-error-details"),
                    { block: "nearest", inline: "nearest" },
                  );
              }}
            >
              <summary aria-label={error} title={error}>
                !
              </summary>
              <div
                className="er-region-error-details"
                role="status"
                style={{ maxWidth }}
              >
                {error}
                {s &&
                  references(s.expression)
                    .filter((name) => !p.sources[name])
                    .slice(0, 1)
                    .map((name) => (
                      <button
                        key={name}
                        onClick={() => editor.defineMissing(name)}
                      >
                        Define {name} here <Plus size={11} />
                      </button>
                    ))}
              </div>
            </details>
          )}
        {kind === "note" &&
          !region.liveView &&
          !region.data &&
          !region.indexedCsv &&
          effectiveText &&
          editing !== id &&
          selected === id && (
            <small className="er-informal">
              Informal thought · not executable
            </small>
          )}
        {linked && linkedValue && editing !== id && (
          <span
            className="cs-trial"
            data-canvas-controls=""
            onClick={(e) => e.stopPropagation()}
          >
            <button
              aria-label={"Go to linked search " + linked.name}
              title={
                "Nominal preview from " + linked.name + " · Return to plot"
              }
              onClick={linked.reveal}
            >
              <Link2 size={13} />
              Trial ·{" "}
              {condition
                ? trialCheck?.pass
                  ? "Pass"
                  : trialCheck
                    ? "Fail"
                    : "Unresolved"
                : trialValue
                  ? displayWorksheetValue(
                      trialValue,
                      region.displayUnit,
                      format,
                    )
                  : "Unresolved"}
            </button>
            <button
              aria-label="Unlink canvas"
              title="End preview"
              onClick={linked.close}
            >
              <X size={12} />
            </button>
          </span>
        )}
        {!linked &&
          (kind === "quantity" || liveGoal === id) &&
          hasDisplay &&
          trialValue &&
          q &&
          trialValue.value !== q.value && (
            <small className="ld-trial-value" title={String(trialValue.value)}>
              Trial ·{" "}
              {displayWorksheetValue(trialValue, region.displayUnit, format)}
            </small>
          )}
        {!quiet &&
          compare &&
          page.active !== "original" &&
          other &&
          s &&
          kind === "equation" &&
          !error && (
            <small className="er-comparison">
              Original{" "}
              {displayWorksheetValue(other, region.displayUnit, format)}{" "}
              <span>
                → {context?.label}{" "}
                {displayWorksheetValue(q, region.displayUnit, format)}
              </span>
            </small>
          )}
        {!quiet && compare && page.active !== "original" && condition && (
          <small className="er-comparison">
            Original{" "}
            {original?.solved.constraints.get(id)?.pass
              ? "satisfied"
              : "not satisfied"}{" "}
            <span>
              · {context?.label}{" "}
              {condition.pass ? "satisfied" : "not satisfied"}
            </span>
          </small>
        )}
        {region.source && selected === id && (
          <button
            className="er-source-caption"
            onClick={(e) => {
              e.stopPropagation();
              actions.revealSource(region.source!.dataset);
            }}
          >
            {page.regions.find((r) => r.id === region.source!.dataset)?.data
              ?.name || "Source unavailable"}{" "}
            · row {region.source.row + 1} ·{" "}
            {measurementCaption(effectiveText, s?.name || "q", region.source)}
          </button>
        )}
        {!compact &&
          editing !== id &&
          !region.liveView &&
          !region.data &&
          !error &&
          (kind === "equation" || kind === "constraint") &&
          actions.socketDown && (
            <button
              type="button"
              className="er-out-socket"
              aria-label={`Signal socket for ${s?.name || "equation"}`}
              title="Click to plot a 2D Search Map · Drag to a guess input to close a sizing loop"
              onPointerDown={(e) => actions.socketDown!(id, e)}
              onClick={(e) => e.stopPropagation()}
            />
          )}
      </section>
    );
  });
}
