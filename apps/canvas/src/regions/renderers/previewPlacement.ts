/** Prefer nearby open paper over covering the work being explored. Measure
 * painted content, not the extra hit area to the right of each equation. */
export function previewPlacement(
  target: Element,
  width: number,
  height: number,
) {
  const canvas =
    target.closest(".er-canvas,.canvas-dashboard") ??
    document.querySelector(".er-canvas");
  if (!canvas) return;
  const view = canvas.getBoundingClientRect(),
    gap = 9;
  const minX = view.left + gap,
    maxX = view.right - width - gap;
  const minY = view.top + gap,
    maxY = view.bottom - height - gap;
  if (maxX < minX || maxY < minY) return;
  const rect = target.getBoundingClientRect();
  const obstacles = [
    rect,
    ...Array.from(
      canvas.querySelectorAll(
        ".er-region math,[data-result-for],.er-condition,.er-note,.er-data,[data-plot-id],[data-model-id],[data-view-id],[data-data-relation-id],.er-spatial-compare",
      ),
      (node) => node.getBoundingClientRect(),
    ).filter(
      (r) =>
        r.width &&
        r.height &&
        r.right > view.left &&
        r.left < view.right &&
        r.bottom > view.top &&
        r.top < view.bottom,
    ),
  ];
  const clampX = (x: number) => Math.max(minX, Math.min(maxX, x));
  const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));
  const candidates = [
    { left: clampX(rect.right + gap), top: clampY(rect.top) },
    { left: clampX(rect.left - gap - width), top: clampY(rect.top) },
    { left: clampX(rect.left), top: clampY(rect.bottom + gap) },
    { left: clampX(rect.left), top: clampY(rect.top - height - gap) },
  ];
  for (const r of obstacles) {
    for (const left of [clampX(r.right + gap), clampX(r.left - width - gap)])
      for (const top of [clampY(rect.top), minY, maxY])
        candidates.push({ left, top });
  }
  const distance = ({ left, top }: (typeof candidates)[number]) =>
    Math.hypot(left + width / 2 - rect.left, top + height / 2 - rect.top);
  return candidates
    .sort((a, b) => distance(a) - distance(b))
    .find(
      ({ left, top }) =>
        !obstacles.some(
          (r) =>
            left < r.right + gap &&
            left + width > r.left - gap &&
            top < r.bottom + gap &&
            top + height > r.top - gap,
        ),
    );
}
