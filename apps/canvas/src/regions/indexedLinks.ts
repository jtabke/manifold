import type { Page, Point, Region } from "./document.ts";
import type { PageEdit } from "./pageEdits.ts";
import { sameJson } from "./immutableJson.ts";
import { positions, regionAdvance } from "./pageLayout.ts";
import { remapAnalysis, type IndexedAnalysis } from "./indexedAnalysis.ts";
import type { IndexedCsv } from "./indexedCsv.ts";
import {
  validateIndexedSelection,
  type IndexedFilter,
} from "./indexedSelection.ts";

type Links = { ids: string[]; driver?: string; active?: IndexedFilter };

/** Sharing a file alone never opts a card into cross-filtering. The driver
 * keeps its full context, and every peer evaluates the same source predicate. */
export function indexedLinks(regions: readonly Region[], id: string): Links {
  const link = regions.find((r) => r.id === id)?.indexedLink;
  const peers = regions.filter((r) =>
    link ? r.indexedLink === link : r.id === id,
  );
  const driver = peers.find((r) => r.indexedSelection);
  const ids = peers.map((r) => r.id);
  if (!driver) return { ids };
  return {
    ids,
    driver: driver.id,
    active: {
      analysis: driver.indexedAnalysis!,
      selection: driver.indexedSelection!,
    },
  };
}

/** Validate cross-region invariants even when individual records came from
 * the validation cache. A change in any peer can invalidate the group. */
export function validateIndexedLinks(regions: readonly Region[]) {
  const groups = new Map<string, Region[]>();
  for (const region of regions) {
    const {
      indexedLink: link,
      indexedSelection: selection,
      indexedCsv,
      indexedAnalysis,
    } = region;
    if (link === undefined) {
      if (selection === undefined) continue;
      if (
        !indexedCsv ||
        !indexedAnalysis ||
        (!indexedAnalysis.model &&
          !regions.some((r) => r.indexedBinding?.dataset === region.id))
      )
        throw Error(
          "A standalone selection requires a model or a bound CSV quantity.",
        );
      validateIndexedSelection(indexedCsv, indexedAnalysis, selection);
      continue;
    }
    if (
      !indexedCsv ||
      !indexedAnalysis ||
      typeof link !== "string" ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
        link,
      )
    )
      throw Error("Invalid linked CSV analysis.");
    if (selection !== undefined)
      validateIndexedSelection(indexedCsv, indexedAnalysis, selection);
    const peers = groups.get(link);
    if (peers) peers.push(region);
    else groups.set(link, [region]);
  }
  for (const peers of groups.values()) {
    if (
      peers.length < 2 ||
      peers.some((r) => !sameJson(r.indexedCsv, peers[0].indexedCsv))
    )
      throw Error("Linked analyses must share the same CSV snapshot.");
    if (peers.filter((r) => r.indexedSelection).length > 1)
      throw Error("Only one linked analysis can drive a selection.");
  }
}

export function detachIndexedLink(region: Region) {
  delete region.indexedLink;
  delete region.indexedSelection;
}

export function unlinkAnalysis(edit: PageEdit, id: string) {
  const { ids } = indexedLinks(edit.page.regions, id);
  if (ids.length < 2) throw Error("Choose a linked analysis.");
  // A pair dissolves together. Larger groups only lose the chosen card.
  for (const peer of ids)
    if (peer === id || ids.length === 2) detachIndexedLink(edit.region(peer)!);
}

export function detailAnalysis({
  columns,
  join,
  model,
  derive,
  filters,
}: IndexedAnalysis): IndexedAnalysis {
  return {
    columns,
    ...(join && { join }),
    ...(model && { model }),
    ...(derive && { derive }),
    ...(filters && { filters }),
  };
}

type Frame = Point & { id: string; width: number; height: number };

function estimatedFrames(page: Page): Frame[] {
  const places = positions(page);
  return [
    ...page.regions.map((r) => ({
      id: r.id,
      ...places[r.id],
      width: r.liveView?.width ?? r.equationWidth ?? 565,
      height: r.liveView?.height ?? (r.data ? 470 : regionAdvance(r.text)),
    })),
    ...page.plots.map((p) => ({
      id: p.id,
      ...places[p.id],
      width: p.width,
      height: p.height,
    })),
    ...(page.dataRelations ?? []).map((r) => ({
      id: r.id,
      ...places[r.id],
      width: 550,
      height: 470,
    })),
  ];
}

/** Keep both views visible when there is room. Reserve space for the
 * selection banner, chart and toolbar even when a card is still loading. */
export function linkedPosition(
  page: Page,
  id: string,
  frames: Frame[] = estimatedFrames(page),
  viewport = { left: 0, right: Infinity },
): Point {
  const width = 565,
    height = 560,
    gap = 36;
  const sources = new Set(
    page.regions.filter((r) => r.indexedCsv).map((r) => r.id),
  );
  const available = frames.some((f) => f.id === id)
    ? frames
    : estimatedFrames(page);
  const boxes = available
    .map((f) =>
      sources.has(f.id)
        ? {
            ...f,
            width: Math.max(width, f.width),
            height: Math.max(height, f.height + 56),
          }
        : f,
    )
    .sort((a, b) => a.y - b.y);
  const anchor = boxes.find((f) => f.id === id);
  if (!anchor) throw Error("Choose a saved indexed CSV analysis.");
  const below = (x: number) => {
    let y = anchor.y;
    for (const f of boxes)
      if (
        x + width + gap > f.x &&
        x < f.x + f.width + gap &&
        y + height + gap > f.y &&
        y < f.y + f.height + gap
      )
        y = f.y + f.height + gap;
    return { x, y };
  };
  const spots = [anchor.x + anchor.width + gap, anchor.x - width - gap]
    .filter((x) => x >= viewport.left + 16 && x + width + 16 <= viewport.right)
    .map(below);
  spots.push(below(anchor.x));
  return spots.sort((a, b) => a.y - b.y)[0];
}

export function refreshIndexedRegion(region: Region, next: IndexedCsv) {
  const previous = region.indexedCsv!,
    view = region.indexedView;
  if (view) {
    const x = next.headers.indexOf(previous.headers[view.x]),
      y = next.headers.indexOf(previous.headers[view.y]);
    if (x < 0 || y < 0 || view.start > next.rows) delete region.indexedView;
    else
      region.indexedView = {
        x,
        y,
        start: view.start,
        end:
          view.end === previous.rows
            ? next.rows
            : Math.min(view.end, next.rows),
      };
  }
  if (region.indexedAnalysis)
    region.indexedAnalysis = remapAnalysis(
      region.indexedAnalysis,
      previous,
      next,
    );
  // A row number in a replacement file need not represent the same observation.
  delete region.indexedSelection;
  region.indexedCsv = next;
  region.text = "Data · " + next.name;
}
