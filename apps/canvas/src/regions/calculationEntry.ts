import {
  assertCalculation,
  calculationLayout,
  groupPlacements,
  type CanvasGroup,
} from "./canvasScene.ts";
import { workspaceGeometry } from "./workspaceLayout.ts";
import type { RegionSession } from "./document.ts";
import { sourceSpans, type SourceSpan } from "./editing.ts";
import { modelParent } from "./models.ts";
import { positions, regionAdvance } from "./pageLayout.ts";
import type { Projection } from "./worksheetProjection.ts";

export type CalculationCursor = { after: string; region: string };

// Empty writers live outside the document. Project them into the stack for
// layout, then use the same insertion when a nonempty row is accepted.
export function withCalculationRow(
  group: CanvasGroup,
  cursor: CalculationCursor,
): CanvasGroup {
  const { after, region } = cursor;
  if (
    !group.calculation ||
    !group.members.includes(after) ||
    group.members.includes(region)
  )
    return group;
  const insert = (members: readonly string[]) =>
    members.flatMap((id) => (id === after ? [id, region] : [id]));
  return {
    ...group,
    members: insert(group.members),
    calculation: {
      ...group.calculation,
      sections: group.calculation.sections.map((section) =>
        section.members.includes(after)
          ? { ...section, members: insert(section.members) }
          : section,
      ),
    },
  };
}

export function calculationForEntry(
  groups: readonly CanvasGroup[],
  after: string,
) {
  return groups.find(
    (g) =>
      g.auto &&
      g.layout === "stack" &&
      g.calculation &&
      g.members.includes(after),
  );
}

function below(session: RegionSession, after: string) {
  const { x, y } = positions(session.state)[after];
  return {
    x,
    y:
      y +
      regionAdvance(session.state.regions.find((r) => r.id === after)!.text),
  };
}

export function continueCalculation(session: RegionSession, after: string) {
  const group = calculationForEntry(session.scene.groups, after);
  if (
    !group ||
    group.members.length >= 128 ||
    session.state.regions.length >= 256
  )
    return;
  return session.create(
    below(session, after),
    modelParent(session.state, after),
  );
}

export function insertCalculationRow(
  session: RegionSession,
  cursor: CalculationCursor,
) {
  const { after, region } = cursor;
  const group = calculationForEntry(session.scene.groups, after);
  if (!group || group.members.length >= 128)
    throw Error(
      "Choose a calculation with room for another row (128 maximum).",
    );
  const page = session.state;
  const row = page.regions.find((r) => r.id === region);
  if (
    !row ||
    row.data ||
    row.indexedCsv ||
    row.liveView ||
    row.indexedBinding ||
    row.external ||
    session.scene.groups.some((g) => g.members.includes(region)) ||
    modelParent(page, after) !== modelParent(page, region)
  )
    throw Error("Choose an ungrouped worksheet row in the same scope.");
  const updated = withCalculationRow(group, cursor);
  assertCalculation(updated.calculation, updated.members);
  // Persist the same row order for headless inspection and ungrouping. A
  // newly created equation's freeform coordinates must not move the stack.
  const { items } = workspaceGeometry(session, {
    scope: modelParent(page, after),
  });
  const frames = items
    .filter((r) => updated.members.includes(r.id))
    .map((r) => ({ ...r, kind: "region" as const }));
  const stack = calculationLayout(group, frames);
  if (!stack || !frames.some((f) => f.id === region))
    throw Error("Choose a saved worksheet row and calculation.");
  const placements = groupPlacements(updated, frames, stack.bounds);
  session.atomic((staged) => {
    staged.arrange(placements);
    staged.setScene((scene) => ({
      ...scene,
      groups: scene.groups.map((g) => (g.id === group.id ? updated : g)),
    }));
  });
}

/** Walk numeric source ranges in displayed stack order, including the draft.
 * Wrap once, skipping folded rows, prose and data-backed editors. */
export function calculationTabTarget(
  group: CanvasGroup,
  projection: Projection,
  current: string,
  draft: string,
  selection: SourceSpan,
  backward: boolean,
  editable: (id: string) => boolean,
) {
  const ids = backward ? [...group.members].reverse() : group.members;
  const index = ids.indexOf(current);
  for (let offset = 0; offset <= ids.length; offset++) {
    const id = ids[(index + offset) % ids.length];
    if (id !== current && (!editable(id) || !projection.statements.has(id)))
      continue;
    const spans = sourceSpans(id === current ? draft : projection.texts[id]);
    if (backward) spans.reverse();
    const span = offset
      ? spans[0]
      : spans.find((s) =>
          backward ? s.end < selection.start : s.start >= selection.end,
        );
    if (span) return { id, span };
  }
}
