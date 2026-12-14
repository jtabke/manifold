import type { DesignSpace } from "./designSpaceInputs.ts";

/** Eligible indices arrive in primary rank order. Work in loss coordinates
 * so that smaller is always better, without mixing quantities or weighting. */
export function designFrontier(
  ranked: number[],
  points: { scores: (number | null)[] }[],
  goals: DesignSpace["objective"][],
): number[] {
  if (!ranked.length) return [];
  const primary = points[ranked[0]].scores[0];
  if (goals.length === 1)
    return ranked.filter((i) => points[i].scores[0] === primary);
  const losses = goals.map(({ mode }, j) =>
    Float64Array.from(ranked, (i) =>
      mode === "max" ? -points[i].scores[j]! : points[i].scores[j]!,
    ),
  );
  if (goals.length === 2) {
    // Sweep primary ties together. Keep every copy of the best pair if
    // the secondary improves strictly on all earlier primary groups.
    const [x, y] = losses;
    const frontier: number[] = [];
    let best = Infinity;
    for (let begin = 0; begin < ranked.length; ) {
      let end = begin + 1,
        low = y[begin];
      while (end < ranked.length && x[begin] === x[end])
        low = Math.min(low, y[end++]);
      if (low < best) {
        for (let i = begin; i < end; i++)
          if (y[i] === low) frontier.push(ranked[i]);
        best = low;
      }
      begin = end;
    }
    return frontier;
  }

  // More dimensions can make every sample a trade-off. Compare 32 possible
  // dominators at once, retaining only two masks per point. In a sorted
  // sweep, all earlier groups are better, the current group ties exactly.
  const n = ranked.length;
  const orders = losses.map((loss) =>
    Uint32Array.from(ranked, (_, i) => i).sort((a, b) => loss[a] - loss[b]),
  );
  const dominated = new Uint8Array(n);
  const noWorse = new Int32Array(n),
    better = new Int32Array(n);
  for (let start = 0; start < n; start += 32) {
    noWorse.fill(-1);
    better.fill(0);
    for (let j = 0; j < goals.length; j++) {
      const order = orders[j],
        loss = losses[j];
      let earlier = 0;
      for (let begin = 0; begin < n; ) {
        let end = begin,
          equal = 0;
        while (end < n && loss[order[end]] === loss[order[begin]]) {
          const bit = order[end++] - start;
          if (bit >= 0 && bit < 32) equal |= 1 << bit;
        }
        for (let i = begin; i < end; i++) {
          noWorse[order[i]] &= earlier | equal;
          better[order[i]] |= earlier;
        }
        earlier |= equal;
        begin = end;
      }
    }
    for (let i = 0; i < n; i++) if (noWorse[i] & better[i]) dominated[i] = 1;
  }
  return ranked.filter((_, i) => !dominated[i]);
}
