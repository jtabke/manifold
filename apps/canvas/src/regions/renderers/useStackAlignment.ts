import { useLayoutEffect, useMemo } from "react";
import type { CanvasGroup } from "../canvasScene";

type Calculation = NonNullable<CanvasGroup["calculation"]>;
const columns = ["--lhs-inset", "--result-inset", "--number-inset"] as const;

/** Align independently editable regions without changing their world positions.
 * Measure intrinsic spans, never the extra space we inserted last time. */
export function useStackAlignment(
  groups: readonly CanvasGroup[],
  zoom: number,
) {
  const layout = useMemo(() => {
    const refs = new Map<string, (node: HTMLDivElement | null) => void>();
    const stacks: Map<string, HTMLElement>[] = [];
    const calculations = new Map<string, Calculation>();
    for (const group of groups) {
      if (!group.auto || group.layout !== "stack" || group.collapsed) continue;
      const stack = new Map<string, HTMLElement>();
      stacks.push(stack);
      for (const id of group.members) {
        if (group.calculation) calculations.set(id, group.calculation);
        refs.set(id, (node) => {
          if (node) stack.set(id, node);
          else {
            const line = stack.get(id);
            if (line) for (const key of columns) line.style.removeProperty(key);
            stack.delete(id);
          }
        });
      }
    }
    return { stacks, refs, calculations };
  }, [groups]);
  useLayoutEffect(() => {
    if (!layout.stacks.length) return;
    function align() {
      const writes: (() => void)[] = [];
      for (const stack of layout.stacks) {
        const rows = Array.from(stack, ([id, line]) => {
          const math = line.querySelector(":scope > math");
          const relation = math?.querySelector(":scope > mrow > mo");
          const box = math?.getBoundingClientRect();
          const lhs =
            relation && box
              ? relation.getBoundingClientRect().left - box.left
              : 0;
          const pad = math?.querySelector("[data-literal-pad]");
          const literal = pad?.nextElementSibling?.querySelector("mn");
          const scalar =
            literal && !literal.closest("mfrac")
              ? literal.getBoundingClientRect().right -
                pad!.nextElementSibling!.getBoundingClientRect().left
              : 0;
          const result =
            layout.calculations.has(id) &&
            line.parentElement?.matches(
              '[data-equation-display="full"]:not([data-equation-width])',
            )
              ? line.querySelector(".er-quantity-number > span")
              : null;
          const number = result?.getBoundingClientRect().width ?? 0;
          const rhs = box && number && !pad ? box.width - lhs : 0;
          return { line, pad, lhs, rhs, number, scalar };
        });
        const max = (key: "lhs" | "rhs" | "number" | "scalar") =>
          Math.max(0, ...rows.map((r) => r[key]));
        const left = max("lhs"),
          right = max("rhs"),
          digits = max("number"),
          inputs = max("scalar");
        for (const row of rows)
          writes.push(() => {
            const gaps = [
              row.lhs ? left - row.lhs : 0,
              row.rhs ? right - row.rhs : 0,
              row.number ? digits - row.number : 0,
            ];
            columns.forEach((column, i) => {
              const px =
                gaps[i] > 0.1 ? `${(gaps[i] / zoom).toFixed(1)}px` : "";
              if (row.line.style.getPropertyValue(column) !== px)
                row.line.style.setProperty(column, px);
            });
            if (row.pad) {
              const width = `${(row.scalar ? (inputs - row.scalar) / zoom : 0).toFixed(1)}px`;
              if (row.pad.getAttribute("width") !== width)
                row.pad.setAttribute("width", width);
            }
          });
      }
      for (const write of writes) write();
    }
    align();
    document.fonts.addEventListener("loadingdone", align);
    return () => document.fonts.removeEventListener("loadingdone", align);
  });
  return layout;
}
