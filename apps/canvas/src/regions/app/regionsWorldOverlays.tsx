import type { Dispatch, RefObject, SetStateAction } from "react";
import { ArrowUpRight, Link2, X } from "lucide-react";
import { display, type Quantity } from "../../notebook/math";
import type { Artifact, ArtifactFocus } from "../artifacts";
import { placeDataResult } from "../dataFeedback";
import type {
  ConnectionEdit,
  Page,
  Point,
  RegionSession,
  project,
} from "../document";
import {
  canvasScroll as viewportScroll,
  revealCanvasElement,
  scrollCanvasTo,
} from "../interaction/canvasViewport";
import {
  plotChoiceLabel,
  type connectionChoices,
  type plotChoices,
} from "../linking";
import { CanvasConnectionPopover } from "../renderers/CanvasConnectionPopover";
import { DatasetReview, type DataSelection } from "../renderers/DatasetViews";
import type { CanvasFrame } from "../selection";

export type RegionsLinkTarget = {
  region?: string;
  artifact?: string;
  view?: string;
  symbol?: string;
  unsupported?: string;
};

export type RegionsLinkDrag = {
  source: string;
  start: Point;
  end: Point;
  target?: RegionsLinkTarget;
};

export type RegionsLinkMenu = {
  source: string;
  at: Point;
  mode: "actions" | "inspect" | "review" | "choose" | "plot";
  target?: RegionsLinkTarget;
};

export type RegionsLinkReview = {
  label: string;
  edit?: ConnectionEdit;
  artifact?: Artifact;
  error?: string;
};

export type RegionsDataDrag = {
  start: Point;
  end: Point;
  target?: string;
};

export type RegionsDataReview = {
  dataset: string;
  columns: number[];
  rows: number[];
  output?: string;
  at: Point;
  kind?: DataSelection["kind"];
};

export interface RegionsWorldOverlaysProps {
  width: number;
  height: number;
  zoom: number;
  page: Page;
  p: ReturnType<typeof project>;
  accepted: ReturnType<typeof project>;
  session: RegionSession;
  canvas: RefObject<HTMLDivElement | null>;
  guideLayer: RefObject<HTMLDivElement | null>;
  marqueeElement: RefObject<HTMLDivElement | null>;
  places: Record<string, Point>;
  contexts: Page["contexts"];
  artifacts: Artifact[];
  linkDrag: RegionsLinkDrag | undefined;
  linkFrame: CanvasFrame | undefined;
  linkReview: RegionsLinkReview | undefined;
  linkMenu: RegionsLinkMenu | undefined;
  setLinkMenu: Dispatch<SetStateAction<RegionsLinkMenu | undefined>>;
  menuChoices: ReturnType<typeof plotChoices>;
  menuSource:
    | ReturnType<ReturnType<typeof project>["statements"]["get"]>
    | undefined;
  connectChoices: ReturnType<typeof connectionChoices>;
  connectionPreview:
    | {
        error: string | undefined;
        value: Quantity | undefined;
        kind: string | undefined;
      }
    | undefined;
  connectionNodes: { id: string; relation: string }[];
  createLivePlot: (output: string, input: string, at?: Point) => void;
  acceptConnection: () => void;
  openValueTrace: (id: string, symbol?: string) => void;
  navigateLink: (source: string) => void;
  setArtifactFocus: Dispatch<SetStateAction<ArtifactFocus | undefined>>;
  fresh: (at?: Point, initialText?: string) => void;
  setDraft: (text: string) => void;
  setDraftLinks: (links: Record<string, string>) => void;
  setSelectionSpan: (
    selection: { start: number; end: number } | undefined,
  ) => void;
  inspectConnections: (source: string, at?: Point) => void;
  selectedFrames: CanvasFrame[];
  marquee: boolean;
  overlay: "none" | "dependencies" | "requirements";
  trialsExpand: boolean;
  dependencyEdges: { from: string; to: string; name: string }[];
  selectedId: string | undefined;
  related: Set<string>;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  setTerm: Dispatch<SetStateAction<string | undefined>>;
  dataDrag: RegionsDataDrag | undefined;
  dataReview: RegionsDataReview | undefined;
  setDataReview: Dispatch<SetStateAction<RegionsDataReview | undefined>>;
  readCanvasFrames: (ids?: ReadonlySet<string>) => CanvasFrame[];
  setAreaSelection: Dispatch<SetStateAction<string | undefined>>;
  setDataSelection: Dispatch<SetStateAction<DataSelection | undefined>>;
  setMessage: (text: string) => void;
}

export function RegionsWorldOverlays({
  width,
  height,
  zoom,
  page,
  p,
  accepted,
  session,
  canvas,
  guideLayer,
  marqueeElement,
  places,
  contexts,
  artifacts,
  linkDrag,
  linkFrame,
  linkReview,
  linkMenu,
  setLinkMenu,
  menuChoices,
  menuSource,
  connectChoices,
  connectionPreview,
  connectionNodes,
  createLivePlot,
  acceptConnection,
  openValueTrace,
  navigateLink,
  setArtifactFocus,
  fresh,
  setDraft,
  setDraftLinks,
  setSelectionSpan,
  inspectConnections,
  selectedFrames,
  marquee,
  overlay,
  trialsExpand,
  dependencyEdges,
  selectedId,
  related,
  setSelected,
  setTerm,
  dataDrag,
  dataReview,
  setDataReview,
  readCanvasFrames,
  setAreaSelection,
  setDataSelection,
  setMessage,
}: RegionsWorldOverlaysProps) {
  return (
    <>
      {linkDrag && (
        <svg
          className="er-link-drag"
          width={width}
          height={height}
          aria-hidden="true"
        >
          <path
            d={`M ${linkDrag.start.x} ${linkDrag.start.y} C ${linkDrag.start.x + 70} ${linkDrag.start.y}, ${linkDrag.end.x - 70} ${linkDrag.end.y}, ${linkDrag.end.x} ${linkDrag.end.y}`}
          />
          <circle cx={linkDrag.start.x} cy={linkDrag.start.y} r={4 / zoom} />
          <circle cx={linkDrag.end.x} cy={linkDrag.end.y} r={4 / zoom} />
        </svg>
      )}
      {linkDrag && linkFrame && (
        <div
          className={`er-link-target ${linkReview?.error ? "is-invalid" : ""}`}
          style={{
            left: linkFrame.x - 5,
            top: linkFrame.y - 5,
            width: linkFrame.width + 10,
            height: linkFrame.height + 10,
          }}
        />
      )}
      {linkDrag && (
        <div
          className="er-link-hint"
          style={{
            left: linkDrag.end.x + 16 / zoom,
            top: linkDrag.end.y + 18 / zoom,
            transform: `scale(${1 / zoom})`,
          }}
        >
          {linkReview?.error || linkReview?.label || "Release for actions"}
        </div>
      )}
      {linkMenu?.mode === "plot" && (
        <CanvasConnectionPopover
          at={linkMenu.at}
          zoom={zoom}
          label="Choose a response to plot"
        >
          <header>
            <strong>Choose a response to plot</strong>
            <button
              aria-label="Close plot choices"
              onClick={() => setLinkMenu(undefined)}
            >
              <X size={15} />
            </button>
          </header>
          {menuChoices.map((choice, index) => (
            <button
              className="er-link-row"
              key={`${choice.output}:${choice.input}`}
              autoFocus={index === 0}
              onClick={() => createLivePlot(choice.output, choice.input)}
            >
              {plotChoiceLabel(accepted, choice)}
            </button>
          ))}
        </CanvasConnectionPopover>
      )}
      {linkMenu && linkMenu.mode !== "plot" && (
        <CanvasConnectionPopover
          at={linkMenu.at}
          zoom={zoom}
          label={
            linkMenu.mode === "review"
              ? "Review connection"
              : linkMenu.mode === "inspect"
                ? "Connections"
                : "Link actions"
          }
        >
          <header>
            <Link2 size={16} />
            <strong>
              {linkMenu.mode === "review"
                ? "Connect"
                : menuSource?.name || "Connections"}
            </strong>
            <button
              aria-label="Close connections"
              onClick={() => setLinkMenu(undefined)}
            >
              <X size={15} />
            </button>
          </header>
          {linkMenu.mode === "choose" ? (
            <div className="er-connect-pick">
              <p>Use {menuSource?.name}…</p>
              {connectChoices.map(({ edit, symbol }) => (
                <button
                  className="er-link-row"
                  key={`${edit.target}-${symbol || "binding"}`}
                  onClick={() =>
                    setLinkMenu({
                      ...linkMenu,
                      source:
                        edit.kind === "constrain" ? edit.target : edit.source,
                      mode: "review",
                      target: {
                        region:
                          edit.kind === "constrain" ? edit.source : edit.target,
                        symbol,
                      },
                    })
                  }
                >
                  <span>{edit.label}</span>
                  <ArrowUpRight size={13} />
                </button>
              ))}
              {!connectChoices.length && (
                <small>
                  No compatible destinations on this page. Add an equation with
                  a missing input, or select another source.
                </small>
              )}
            </div>
          ) : linkMenu.mode === "review" ? (
            <>
              <p>{linkReview?.label}</p>
              <span className="er-link-kind">
                {linkReview?.edit?.kind === "reference"
                  ? "Reference · definition identity"
                  : linkReview?.edit?.kind === "compute"
                    ? "Binding · replace an assumption"
                    : linkReview?.edit?.kind === "constrain"
                      ? "Requirement binding"
                      : "Visualization binding"}
              </span>
              {linkReview?.error ? (
                <p className="er-link-error" role="status">
                  {linkReview.error}
                </p>
              ) : (
                <>
                  {linkReview?.edit && (
                    <div className="er-link-change">
                      <s>{accepted.texts[linkReview.edit.target]}</s>
                      <code>{linkReview.edit.text}</code>
                    </div>
                  )}
                  {connectionPreview?.error && (
                    <small className="er-link-unresolved">
                      {connectionPreview.error} Units will be checked when the
                      remaining inputs are defined.
                    </small>
                  )}
                  {connectionPreview?.value && (
                    <p className="er-link-value">
                      Result · {display(connectionPreview.value)}
                    </p>
                  )}
                  <small>
                    {contexts.find((c) => c.id === page.active)?.label}
                    {linkReview?.artifact && !linkReview.edit
                      ? " · Plot binding"
                      : " · Calculation change"}
                  </small>
                  <footer>
                    <button onClick={() => setLinkMenu(undefined)}>
                      Cancel
                    </button>
                    <button
                      className="er-link-apply"
                      onClick={acceptConnection}
                    >
                      Apply connection
                    </button>
                  </footer>
                </>
              )}
            </>
          ) : (
            <>
              {linkMenu.mode === "inspect" && (
                <>
                  <p className="er-link-definition">
                    {accepted.texts[linkMenu.source]}
                  </p>
                  {menuSource && (
                    <button
                      className="er-link-row"
                      onClick={() => openValueTrace(linkMenu.source)}
                    >
                      Trace values <ArrowUpRight size={14} />
                    </button>
                  )}
                  {connectionNodes.map((node) => (
                    <button
                      className="er-link-row"
                      key={node.id}
                      onClick={() => navigateLink(node.id)}
                    >
                      <small>{node.relation}</small>
                      <span>{accepted.texts[node.id]}</span>
                      <ArrowUpRight size={14} />
                    </button>
                  ))}
                  {artifacts
                    .filter(
                      (a) =>
                        a.input === linkMenu.source ||
                        a.output === linkMenu.source ||
                        a.requirement === linkMenu.source,
                    )
                    .map((a) => (
                      <button
                        className="er-link-row"
                        key={a.id}
                        onClick={() => {
                          revealCanvasElement(
                            document.querySelector(`[data-view-id="${a.id}"]`),
                            {
                              block: "nearest",
                              inline: "nearest",
                            },
                          );
                          setArtifactFocus({
                            id: a.id,
                            view: a.id,
                            target:
                              a.requirement === linkMenu.source
                                ? "requirement"
                                : a.input === linkMenu.source
                                  ? "input"
                                  : "expression",
                          });
                          setLinkMenu(undefined);
                        }}
                      >
                        <small>Visualized by</small>
                        <span>
                          {accepted.statements.get(a.output)?.name} vs{" "}
                          {accepted.statements.get(a.input)?.name}
                        </span>
                        <ArrowUpRight size={14} />
                      </button>
                    ))}
                  {!connectionNodes.length &&
                    !artifacts.some(
                      (a) =>
                        a.input === linkMenu.source ||
                        a.output === linkMenu.source ||
                        a.requirement === linkMenu.source,
                    ) && <small>No connected objects yet.</small>}
                </>
              )}
              {linkMenu.mode === "actions" &&
                menuChoices.map((choice) => (
                  <button
                    className="er-link-row"
                    key={`${choice.output}-${choice.input}`}
                    onClick={() =>
                      createLivePlot(choice.output, choice.input, linkMenu.at)
                    }
                  >
                    <span>Plot {plotChoiceLabel(accepted, choice)}</span>
                    <ArrowUpRight size={14} />
                  </button>
                ))}
              {linkMenu.mode === "actions" && menuSource?.relation === "=" && (
                <button
                  className="er-link-row"
                  onClick={() => {
                    const source = linkMenu.source,
                      name = menuSource.name;
                    let result = `R_${name}`,
                      serial = 2;
                    while (accepted.sources[result])
                      result = `R_${name}_${serial++}`;
                    const at = linkMenu.at;
                    fresh(at);
                    setDraft(`${result} = ${name}`);
                    setDraftLinks({ [name]: source });
                    setSelectionSpan({
                      start: 0,
                      end: result.length,
                    });
                  }}
                >
                  <span>Use in an equation</span>
                  <ArrowUpRight size={14} />
                </button>
              )}
              {linkMenu.mode === "actions" && (
                <button
                  className="er-link-row"
                  onClick={() =>
                    inspectConnections(linkMenu.source, linkMenu.at)
                  }
                >
                  <span>Inspect connections</span>
                  <ArrowUpRight size={14} />
                </button>
              )}
            </>
          )}
        </CanvasConnectionPopover>
      )}
      <div ref={guideLayer} aria-hidden="true" />
      {selectedFrames
        .filter((frame) => frame.kind !== "drawing")
        .map((frame) => (
          <div
            key={frame.id}
            data-selection-object={frame.id}
            className="er-selection-outline"
            aria-hidden="true"
            style={{
              left: frame.x - 6 / zoom,
              top: frame.y - 6 / zoom,
              width: frame.width + 12 / zoom,
              height: frame.height + 12 / zoom,
              borderWidth: 1.5 / zoom,
            }}
          />
        ))}
      {marquee && (
        <div
          ref={marqueeElement}
          className="er-selection-marquee"
          aria-hidden="true"
          style={{ left: 0, top: 0, borderWidth: 1 / zoom }}
        />
      )}

      {overlay === "dependencies" && !trialsExpand && (
        <svg
          className="er-dependencies"
          width={width}
          height={height}
          aria-label="Dependency overlay"
        >
          <defs>
            <marker
              id="er-arrow"
              markerWidth="5"
              markerHeight="5"
              refX="4"
              refY="2.5"
              orient="auto"
            >
              <path d="M0,0 L5,2.5 L0,5" />
            </marker>
          </defs>
          {dependencyEdges
            .filter(
              (edge) =>
                !selectedId || (related.has(edge.from) && related.has(edge.to)),
            )
            .map((edge) => {
              const a = places[edge.from],
                b = places[edge.to],
                x = Math.min(a.x, b.x) - 28;
              return (
                <g
                  key={`${edge.from}-${edge.to}`}
                  onClick={() => {
                    setSelected(edge.to);
                    setTerm(edge.name);
                  }}
                >
                  <path
                    d={`M${a.x - 8},${a.y + 20} C${x - 45},${a.y + 20} ${x - 45},${b.y + 20} ${b.x - 8},${b.y + 20}`}
                    markerEnd="url(#er-arrow)"
                  />
                  <title>
                    {edge.name} supplies{" "}
                    {p.kinds[edge.to] === "constraint" ? "requirement on " : ""}
                    {p.statements.get(edge.to)?.name}
                  </title>
                </g>
              );
            })}
        </svg>
      )}
      {dataDrag && (
        <svg
          className="er-data-drag"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            pointerEvents: "none",
            zIndex: 35,
          }}
        >
          <path
            d={`M${dataDrag.start.x},${dataDrag.start.y} L${dataDrag.end.x},${dataDrag.end.y}`}
            stroke="#7b62a3"
            strokeWidth="2"
            strokeDasharray="5 4"
          />
          <text x={dataDrag.end.x + 12} y={dataDrag.end.y - 12}>
            Connect paired columns
          </text>
        </svg>
      )}
      {dataReview && (
        <DatasetReview
          key={JSON.stringify(dataReview)}
          page={page}
          {...dataReview}
          close={() => setDataReview(undefined)}
          define={(row, column, name, unit) => {
            const dataset = dataReview.dataset,
              at = places[dataset];
            const frames = readCanvasFrames();
            const spot = {
              x: at.x,
              y:
                (frames.find((f) => f.id === dataset)?.height || 250) +
                at.y +
                45,
            };
            for (const f of frames)
              if (
                f.id !== dataset &&
                spot.x < f.x + f.width &&
                spot.x + 500 > f.x &&
                spot.y < f.y + f.height &&
                spot.y + 80 > f.y
              )
                spot.y = f.y + f.height + 25;
            const id = session.quantityFromCell(
              dataset,
              row,
              column,
              name,
              unit,
              spot,
            );
            setSelected(id);
            setAreaSelection(id);
            setDataReview(undefined);
          }}
          accept={(relation, placement, review) => {
            try {
              const frames = readCanvasFrames(),
                anchorId =
                  placement === "source" ? relation.dataset : relation.output,
                at =
                  places[anchorId] || places[relation.dataset] || dataReview.at,
                anchor = frames.find((f) => f.id === anchorId) || {
                  id: anchorId,
                  kind: "region" as const,
                  x: at.x,
                  y: at.y,
                  width: 500,
                  height: placement === "source" ? 250 : 70,
                };
              const spot = placeDataResult(
                placement === "model"
                  ? {
                      ...anchor,
                      height: Math.max(anchor.height, 280),
                    }
                  : anchor,
                frames,
                (viewportScroll(canvas.current).x +
                  (canvas.current?.clientWidth || 1200)) /
                  zoom,
              );
              const id = session.bindDataset(relation, spot, review);
              // The review may scroll while focusing its controls. Bring
              // the new view back into the same visible working context.
              requestAnimationFrame(() => {
                const node = canvas.current;
                const result = node?.querySelector<HTMLElement>(
                  `[data-data-relation-id="${id}"]`,
                );
                revealCanvasElement(result, {
                  block: "nearest",
                  inline: "nearest",
                });
                if (!node || !result) return;
                // Leave space for the contextual relationship trail so
                // the equation beside this plot remains readable too.
                const rect = result.getBoundingClientRect();
                const margin = Math.min(
                  100,
                  Math.max(0, node.clientHeight - rect.height - 20),
                );
                const top = rect.top - node.getBoundingClientRect().top;
                if (top < margin)
                  scrollCanvasTo(node, {
                    top: viewportScroll(node).y - (margin - top),
                  });
              });
              setDataReview(undefined);
              setSelected(id);
              setDataSelection({
                dataset: relation.dataset,
                rows:
                  relation.scope.kind === "records" ? relation.scope.rows : [],
                columns: relation.bindings.map((b) => b.column),
                kind: relation.scope.kind === "records" ? "record" : "series",
              });
            } catch (e) {
              setMessage((e as Error).message);
            }
          }}
        />
      )}
    </>
  );
}
