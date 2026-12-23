export type DiffLine = Readonly<{
  kind: "same" | "added" | "removed";
  text: string;
  /** Line number in the new text; absent for removed lines. */
  line?: number;
}>;

/** Line changes between two texts, by longest common subsequence. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const same = (text: string, line: number): DiffLine => ({
    kind: "same",
    text,
    line,
  });
  const middle: DiffLine[] = [];
  if (x.length * y.length > 4_000_000) {
    // Too large to align; show it as replaced.
    middle.push(
      ...x.map((text): DiffLine => ({ kind: "removed", text })),
      ...y.map(
        (text, i): DiffLine => ({ kind: "added", text, line: start + i + 1 }),
      ),
    );
  } else {
    const w = y.length + 1;
    const length = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--)
        length[i * w + j] =
          x[i] === y[j]
            ? length[(i + 1) * w + j + 1] + 1
            : Math.max(length[(i + 1) * w + j], length[i * w + j + 1]);
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length)
      if (i < x.length && j < y.length && x[i] === y[j]) {
        middle.push(same(y[j], start + j + 1));
        i++;
        j++;
      } else if (
        i < x.length &&
        (j === y.length || length[(i + 1) * w + j] >= length[i * w + j + 1])
      )
        middle.push({ kind: "removed", text: x[i++] });
      else {
        middle.push({ kind: "added", text: y[j], line: start + j + 1 });
        j++;
      }
  }
  return [
    ...b.slice(0, start).map((text, i) => same(text, i + 1)),
    ...middle,
    ...b
      .slice(b.length - end)
      .map((text, i) => same(text, b.length - end + i + 1)),
  ];
}
