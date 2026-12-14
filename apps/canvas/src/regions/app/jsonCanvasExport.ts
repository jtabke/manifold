import { byteLength, type Document } from "@manifold/foundation";
import { documentFilename } from "../documentTitle.ts";
import { positions, regionAdvance } from "../pageLayout.ts";
import { canvasPage } from "./canvasDocument.ts";

const MAX_BYTES = 2 * 1024 * 1024;
const PREFIX = '{"nodes":[';
const SUFFIX = '],"edges":[]}';

function pixel(value: number) {
  const rounded = Math.round(value);
  if (!Number.isSafeInteger(rounded))
    throw Error("Worksheet position or size is outside the JSON Canvas range.");
  return rounded;
}

/** Display authored text literally, including Markdown and Obsidian embed syntax. */
function literalMarkdown(text: string) {
  let length = 3;
  for (const match of text.matchAll(/~{3,}/g))
    length = Math.max(length, match[0].length + 1);
  const fence = "~".repeat(length);
  return `${fence}\n${text}\n${fence}`;
}

/** A deterministic visual projection of the accepted worksheet, not a native archive. */
export function exportJsonCanvas(document: Document) {
  const page = canvasPage(document);
  const layout = positions(page);
  const nested = new Set(page.models?.flatMap((model) => model.members));
  const nodes: string[] = [];
  let byteCount = PREFIX.length + SUFFIX.length;
  for (const region of page.regions) {
    if (
      nested.has(region.id) ||
      region.interfaceHidden ||
      region.liveView ||
      region.data ||
      region.indexedCsv ||
      region.source ||
      region.external ||
      !region.text.trim()
    )
      continue;
    const { x, y } = layout[region.id];
    const node = JSON.stringify({
      id: `region:${region.id}`,
      type: "text",
      x: pixel(x),
      y: pixel(y),
      width: pixel(region.equationWidth ?? 500),
      height: pixel(regionAdvance(region.text) - 16),
      text: literalMarkdown(region.text),
    });
    byteCount += byteLength(node) + (nodes.length ? 1 : 0);
    if (byteCount > MAX_BYTES)
      throw Error("JSON Canvas export exceeds the 2 MiB file limit.");
    nodes.push(node);
  }
  return Object.freeze({
    text: PREFIX + nodes.join(",") + SUFFIX,
    filename: documentFilename(page.title, "canvas"),
    byteLength: byteCount,
    nodeCount: nodes.length,
    omittedRegionCount: page.regions.length - nodes.length,
  });
}
