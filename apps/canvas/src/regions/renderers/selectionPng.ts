import { renderCanvasImage } from "./canvasImageStyles";
import "../styles/selectionPng.css";
import { canvasZoom } from "../interaction/canvasViewport";
import type { CommandTarget } from "../interaction/commands";

const attributes = [
  "data-region-id",
  "data-plot-id",
  "data-view-id",
  "data-data-relation-id",
  "data-model-id",
  "data-tool-id",
  "data-media-id",
  "data-block-id",
  "data-drawing-id",
];
const chrome = [
  "button:not(.er-result, .er-inline-unit, .er-response-key, .er-folded-value, .nm-object[data-folded] .nm-behavior button)",
  ".er-live-plot-controls",
  "dialog",
  "iframe",
  ".er-selection-outline",
  ".er-selection-marquee",
  ".er-selection-tools",
  ".er-grip",
  ".er-actions",
  ".er-object-actions",
  ".er-region-actions",
  ".er-link-handle",
  ".er-resize-handle",
  ".er-equation-display",
  ".er-data-result-actions",
  ".er-data-paging",
  ".er-data-link-tools",
  ".er-reference-menu",
  ".er-authoring",
  ".er-artifact-controls",
  ".er-artifact-menu",
  ".er-artifact-resize",
  ".er-point-halo",
  ".er-point-selected-mark",
  "[role=tooltip]",
].join(",");
const ratio = 2;
const padding = 16;
const maxPixels = 32_000_000;
export type PngBackground = "white" | "dark";

// html-to-image deep-clones SVGs without copying descendant styles. Resolve
// paint and text properties while the export copy still has its CSS context.
const svgStyles = [
  "color",
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "opacity",
  "visibility",
  "display",
  "vector-effect",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "letter-spacing",
  "text-anchor",
  "dominant-baseline",
  "paint-order",
];

function stageObject(node: HTMLElement, background?: PngBackground) {
  const copy = node.cloneNode(true) as HTMLElement;
  // Selection can style descendants (such as the outline on an equation's
  // math line), so removing only the object's own outline is not enough.
  copy.classList.remove("is-selected");
  copy.querySelectorAll(chrome).forEach((child) => child.remove());
  // The live radical overlay has a baked-in ink color. Use native MathML
  // for white export so both the radical and radicand inherit the new ink.
  if (background === "white")
    copy.querySelectorAll("[data-radical-painted]").forEach((radical) => {
      radical.removeAttribute("data-radical-painted");
    });
  // Keep the CSS ancestry but not the rest of the workspace.
  let stage = copy;
  for (
    let parent = node.parentElement;
    parent && parent !== document.body;
    parent = parent.parentElement
  ) {
    const ancestor = parent.cloneNode(false) as HTMLElement;
    ancestor.append(stage);
    stage = ancestor;
    if (parent.matches(".er-app")) break;
  }
  stage.dataset.pngStage = background ?? "transparent";
  stage.inert = true;
  stage.setAttribute("aria-hidden", "true");
  document.body.append(stage);
  return { stage, copy };
}

/** Visual-only export: never changes the document, camera or live canvas subtree. */
export async function selectionPng(
  root: HTMLElement,
  target: CommandTarget,
  zoom: number,
  background?: PngBackground,
): Promise<Blob> {
  zoom = canvasZoom(root, zoom);
  const ids = target.ids || [target.view || target.owner || target.id];
  const nodes = ids.map((id) => {
    const node =
      id &&
      root.querySelector<HTMLElement>(
        attributes
          .map((attribute) => `[${attribute}="${CSS.escape(id)}"]`)
          .join(","),
      );
    if (!node)
      throw new Error("The selected object is not visible on this canvas.");
    return node;
  });
  await document.fonts.ready;
  const bounds = nodes.map((node) => {
    const rect = node.getBoundingClientRect();
    if (!root.contains(node) || !rect.width || !rect.height)
      throw new Error("The selected object is not visible on this canvas.");
    // A fixed-width equation can wrap its result but still paint a longer
    // formula beyond the row. Include those pixels without reflowing the row.
    const width = node.hasAttribute("data-equation-display")
      ? Math.max(rect.width, node.scrollWidth * zoom)
      : rect.width;
    return {
      left: rect.left,
      top: rect.top,
      right: rect.left + width,
      bottom: rect.bottom,
      width,
      height: rect.height,
      layoutWidth: rect.width,
    };
  });
  const left = Math.min(...bounds.map((b) => b.left));
  const top = Math.min(...bounds.map((b) => b.top));
  const width = Math.ceil(
    (Math.max(...bounds.map((b) => b.right)) - left) / zoom,
  );
  const height = Math.ceil(
    (Math.max(...bounds.map((b) => b.bottom)) - top) / zoom,
  );
  if (
    !width ||
    !height ||
    width * ratio + padding * 2 > 16384 ||
    height * ratio + padding * 2 > 16384 ||
    (width * ratio + padding * 2) * (height * ratio + padding * 2) > maxPixels
  )
    throw new Error(
      "Selection is too large to export. Select fewer or closer objects.",
    );
  const canvas = document.createElement("canvas");
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context)
    throw new Error("PNG rendering is unavailable in this browser.");
  // Positioned canvas objects paint by z-index, then DOM order.
  const ordered = nodes
    .map((node, index) => ({ node, bounds: bounds[index] }))
    .filter(({ node }) => !(node instanceof SVGElement))
    .sort(
      (a, b) =>
        (Number.parseInt(getComputedStyle(a.node).zIndex) || 0) -
          (Number.parseInt(getComputedStyle(b.node).zIndex) || 0) ||
        (a.node === b.node
          ? 0
          : a.node.compareDocumentPosition(b.node) &
              Node.DOCUMENT_POSITION_FOLLOWING
            ? -1
            : 1),
    );
  for (const { node, bounds: b } of ordered) {
    const { stage, copy } = stageObject(node, background);
    try {
      for (const element of copy.querySelectorAll<SVGElement>("svg *")) {
        const computed = getComputedStyle(element);
        const resolved = svgStyles.map((name) =>
          computed.getPropertyValue(name),
        );
        svgStyles.forEach((name, i) =>
          element.style.setProperty(name, resolved[i]),
        );
      }
      const image = await renderCanvasImage(copy, {
        width: Math.ceil(b.width / zoom),
        height: Math.ceil(b.height / zoom),
        pixelRatio: ratio,
        skipAutoScale: true,
        style: {
          ...(b.layoutWidth < b.width
            ? { width: `${b.layoutWidth / zoom}px` }
            : {}),
          transform: "none",
          translate: "none",
          contentVisibility: "visible",
          position: "relative",
          left: "0",
          top: "0",
          insetBlock: "0 auto",
          insetInline: "0 auto",
          margin: "0",
          opacity: "1",
          outline: "none",
          boxShadow: "none",
        },
      });
      context.drawImage(
        image,
        Math.round(((b.left - left) / zoom) * ratio),
        Math.round(((b.top - top) / zoom) * ratio),
      );
    } finally {
      stage.remove();
    }
  }
  // Composite SVG drawing marks when capturing drawings or reference images with ink markup.
  const hasSvgTarget = nodes.some((node) => node instanceof SVGElement);
  const hasMediaTarget = nodes.some((node) =>
    node.hasAttribute("data-media-id"),
  );
  const drawingSurface = root.querySelector<SVGSVGElement>(
    "svg.drawing-surface",
  );
  const paper = root.querySelector<HTMLElement>(".er-paper");
  if ((hasSvgTarget || hasMediaTarget) && drawingSurface && paper) {
    const paperRect = paper.getBoundingClientRect();
    const worldX = (left - paperRect.left) / zoom;
    const worldY = (top - paperRect.top) / zoom;
    const svgClone = drawingSurface.cloneNode(true) as SVGSVGElement;
    svgClone
      .querySelectorAll(
        ".drawing-selection,.drawing-lasso,.drawing-resize,.drawing-focus,[data-canvas-controls]",
      )
      .forEach((el) => el.remove());
    const liveElements = [
      ...drawingSurface.querySelectorAll<SVGElement>(
        "[data-drawing-id], [data-drawing-id] *",
      ),
    ];
    const cloneElements = [
      ...svgClone.querySelectorAll<SVGElement>(
        "[data-drawing-id], [data-drawing-id] *",
      ),
    ];
    for (
      let i = 0;
      i < Math.min(liveElements.length, cloneElements.length);
      i++
    ) {
      const computed = getComputedStyle(liveElements[i]);
      svgStyles.forEach((name) =>
        cloneElements[i].style.setProperty(
          name,
          computed.getPropertyValue(name),
        ),
      );
    }
    svgClone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    svgClone.setAttribute("viewBox", `${worldX} ${worldY} ${width} ${height}`);
    svgClone.setAttribute("width", String(width * ratio));
    svgClone.setAttribute("height", String(height * ratio));
    const serialized = new XMLSerializer().serializeToString(svgClone);
    const svgBlob = new Blob([serialized], {
      type: "image/svg+xml;charset=utf-8",
    });
    const url = URL.createObjectURL(svgBlob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Drawing overlay render failed"));
        el.src = url;
      });
      context.drawImage(img, 0, 0, width * ratio, height * ratio);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  // Crop actual painted pixels, not the generous interaction hit boxes.
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let x0 = canvas.width,
    y0 = canvas.height,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if (pixels[(y * canvas.width + x) * 4 + 3]) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  }
  if (x1 < x0)
    throw new Error("The selection has no visible content to export.");
  const output = document.createElement("canvas");
  output.width = x1 - x0 + 1 + padding * 2;
  output.height = y1 - y0 + 1 + padding * 2;
  const outputContext = output.getContext("2d")!;
  if (background) {
    outputContext.fillStyle = background === "white" ? "#fff" : "#18171c";
    outputContext.fillRect(0, 0, output.width, output.height);
  }
  outputContext.drawImage(
    canvas,
    x0,
    y0,
    x1 - x0 + 1,
    y1 - y0 + 1,
    padding,
    padding,
    x1 - x0 + 1,
    y1 - y0 + 1,
  );
  return new Promise((resolve, reject) =>
    output.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error("PNG encoding failed.")),
      "image/png",
    ),
  );
}

function downloadPng(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "manifold-selection.png";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Start clipboard writing during the user gesture, even while rendering is pending. */
export async function exportSelectionPng(
  root: HTMLElement,
  target: CommandTarget,
  zoom: number,
  background?: PngBackground,
): Promise<string> {
  const png = selectionPng(root, target, zoom, background);
  if (
    background &&
    navigator.clipboard?.write &&
    typeof ClipboardItem !== "undefined"
  ) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": png }),
      ]);
      return `Copied PNG with ${background} background.`;
    } catch {
      // Reuse the same image: permissions and browser support must not lose the export.
    }
  }
  downloadPng(await png);
  return background
    ? `Clipboard unavailable. Saved PNG with ${background} background instead.`
    : "Saved transparent PNG.";
}
