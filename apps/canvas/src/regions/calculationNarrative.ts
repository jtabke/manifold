import type { CanvasGroup } from "./canvasScene.ts";

export const narrativeKinds = [
  "explanation",
  "assumption",
  "conclusion",
  "citation",
] as const;
export type NarrativeBlock = Readonly<{
  row: string;
  kind: (typeof narrativeKinds)[number];
  text: string;
  /** One-based {{1}}, {{2}}, … in prose index stable worksheet row IDs. */
  values?: readonly string[];
  target?: string;
}>;
export const valueToken = /\{\{([1-8])\}\}/g;
export function assertNarrative(value: unknown, members: readonly string[]) {
  if (!Array.isArray(value)) throw Error("Provide an ordered narrative array.");
  const counts = new Map<string, number>();
  for (const block of value) {
    if (
      !block ||
      typeof block !== "object" ||
      Array.isArray(block) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(block)) ||
      Object.keys(block).some(
        (k) => !["row", "kind", "text", "values", "target"].includes(k),
      ) ||
      !members.includes(block.row) ||
      !narrativeKinds.includes(block.kind) ||
      typeof block.text !== "string" ||
      !block.text.trim() ||
      block.text.length > 800 ||
      /\p{Cc}/u.test(block.text.replaceAll("\n", "")) ||
      ("target" in block &&
        (typeof block.target !== "string" ||
          !/^[a-z][a-zA-Z0-9-]{0,100}$/.test(block.target)))
    )
      throw Error(
        "Each narrative needs a group row, kind and 1–800 characters of text.",
      );
    const count = (counts.get(block.row) ?? 0) + 1;
    if (count > 8) throw Error("Use up to eight narrative blocks per row.");
    counts.set(block.row, count);
    const values = "values" in block ? block.values : [];
    const used = new Set(
      Array.from((block.text as string).matchAll(valueToken), (m) =>
        Number(m[1]),
      ),
    );
    if (
      !Array.isArray(values) ||
      values.length > 8 ||
      used.size !== values.length ||
      values.some((id, i) => !members.includes(id) || !used.has(i + 1)) ||
      /\{\{|\}\}/.test(block.text.replace(valueToken, ""))
    )
      throw Error(
        "Use {{1}}, {{2}}, … once or more for each selected group quantity.",
      );
  }
}

/** Preserve prose, never silently rebind a quantity when rows leave a group. */
export function retainNarrative(
  block: NarrativeBlock,
  members: readonly string[],
): NarrativeBlock {
  return filterValues(block, (id) => members.includes(id));
}
export function filterValues(
  block: NarrativeBlock,
  keep: (id: string, index: number) => boolean,
): NarrativeBlock {
  if (!block.values || block.values.every(keep)) return block;
  const indices: number[] = [];
  const values = block.values.filter((id, i) => {
    if (!keep(id, i)) return false;
    indices.push(i + 1);
    return true;
  });
  return {
    ...block,
    values,
    text: block.text.replace(valueToken, (_, n) => {
      const i = indices.indexOf(Number(n));
      return i < 0 ? "—" : `{{${i + 1}}}`;
    }),
  };
}
export function unlinkNarrative(
  group: CanvasGroup,
  removed: ReadonlySet<string>,
): CanvasGroup {
  const c = group.calculation;
  if (!c?.narrative?.some((b) => b.target && removed.has(b.target)))
    return group;
  const narrative = c.narrative.map(({ target, ...block }) =>
    target && !removed.has(target) ? { ...block, target } : block,
  );
  return { ...group, calculation: { ...c, narrative } };
}
