import type { Point } from "./document.ts";

export type LayoutRole =
  | "input"
  | "response"
  | "result"
  | "check"
  | "detail"
  | "obstacle";
export type LayoutItem = Point & {
  id: string;
  width: number;
  height: number;
  role: LayoutRole;
  fixed: boolean;
};

const gutter = 40;
const gap = 24;
const columnWidth = (column: LayoutItem[]) =>
  Math.max(0, ...column.map((item) => item.width));
const columnHeight = (column: LayoutItem[]) =>
  column.reduce((sum, item) => sum + item.height + gap, 0);
const totalWidth = (columns: LayoutItem[][]) =>
  columns.reduce(
    (sum, column, i) => sum + columnWidth(column) + (i ? gutter : 0),
    0,
  );

/** Only fixed geometry and source order influence placement. Reapplying a
 * composition therefore doesn't depend on where the previous preview put it. */
export function composeWorkspace(
  items: readonly LayoutItem[],
  { origin, width }: { origin: Point; width: number },
): Record<string, Point> {
  const fixed = items.filter((item) => item.fixed || item.role === "obstacle");
  const leftFirst = [...fixed].sort((a, b) => a.x - b.x);
  const topFirst = fixed.sort((a, b) => a.y - b.y);
  const movable = (role: LayoutRole) =>
    items.filter((item) => !item.fixed && item.role === role);
  const inputs = movable("input");
  const responses = movable("response");
  const readings = [...movable("result"), ...movable("check")];
  let columns = [inputs, responses, readings].filter((column) => column.length);
  if (columns.length === 3 && totalWidth(columns) > width) {
    // With room for two columns, put results under the shorter one that
    // can accommodate them. This keeps long input lists from burying checks.
    const underInputs = [[...inputs, ...readings], responses];
    const underResponses = [inputs, [...responses, ...readings]];
    columns =
      totalWidth(underInputs) > width ||
      (totalWidth(underResponses) <= width &&
        columnHeight(responses) < columnHeight(inputs))
        ? underResponses
        : underInputs;
  }
  if (totalWidth(columns) > width)
    columns = [[...inputs, ...responses, ...readings]];

  const placements: [string, Point][] = [];
  function stack(
    column: LayoutItem[],
    left: number,
    top: number,
    spare: number,
  ) {
    if (!column.length) return { x: left, bottom: top };
    const w = columnWidth(column);
    // Spend spare horizontal room before dropping a lane below a tall
    // obstacle. Reserve enough width for every column still to come.
    const height = columnHeight(column);
    let x = left;
    for (const box of leftFirst) {
      if (box.x >= x + w + gap) break;
      if (box.y >= top + height || box.y + box.height + gap <= top) continue;
      x = Math.max(x, box.x + box.width + gap);
      if (x > left + spare) {
        x = left;
        break;
      }
    }
    let y = top;
    for (const item of column) {
      // Sorted by top, so any new obstruction below this item will be
      // visited later in the same pass. Each lane starts at its own top.
      for (const box of topFirst) {
        if (box.y >= y + item.height + gap) break;
        if (box.x >= x + item.width + gap || box.x + box.width + gap <= x)
          continue;
        y = Math.max(y, box.y + box.height + gap);
      }
      placements.push([item.id, { x, y }]);
      y += item.height + gap;
    }
    return { x, bottom: y };
  }

  let left = origin.x;
  let bottom = origin.y;
  let spare = Math.max(0, width - totalWidth(columns));
  for (const column of columns) {
    const lane = stack(column, left, origin.y, spare);
    spare -= lane.x - left;
    left = lane.x + columnWidth(column) + gutter;
    bottom = Math.max(bottom, lane.bottom);
  }
  const details = movable("detail");
  stack(details, origin.x, bottom, Math.max(0, width - columnWidth(details)));
  return Object.fromEntries(placements);
}
