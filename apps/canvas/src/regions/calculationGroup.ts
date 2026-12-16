import {
  assertCalculation,
  calculationForMembers,
  calculationLayout,
  groupPlacements,
  type Calculation,
  type CanvasGroup,
} from "./canvasScene.ts";
import type { Page, RegionSession } from "./document.ts";
import { drawings } from "./drawing.ts";
import { modelParent } from "./models.ts";
import { workspaceGeometry } from "./workspaceLayout.ts";
import { composeWorkspace } from "./composeWorkspace.ts";
import { frameBounds, type CanvasFrame } from "./selection.ts";
import { ancestors, project, type Projection } from "./worksheetProjection.ts";

export function canArrangeCalculation(p: Projection, ids: readonly string[]) {
  return (
    ids.length >= 2 &&
    ids.length <= 128 &&
    new Set(ids).size === ids.length &&
    ids.every((id) => p.statements.has(id))
  );
}

function sectionName(p: Projection, id: string) {
  return p.kinds[id] === "quantity"
    ? "Inputs"
    : p.kinds[id] === "constraint"
      ? "Checks"
      : "Calculations";
}

export function defaultCalculation(
  page: Page,
  members: readonly string[],
): Calculation {
  const p = project(page);
  const sections: { id: string; name: string; members: string[] }[] = [];
  for (const member of members) {
    const name = sectionName(p, member);
    if (sections.at(-1)?.name !== name) {
      const count = sections.filter((s) => s.name === name).length;
      sections.push({
        id: name.toLowerCase() + (count ? `-${count + 1}` : ""),
        name,
        members: [],
      });
    }
    sections.at(-1)!.members.push(member);
  }
  return { sections, descriptions: {} };
}

export function setCalculationGroup(
  session: RegionSession,
  groupId: string,
  calculation: unknown,
  name?: unknown,
  collapsed?: unknown,
) {
  const page = session.state;
  const group = session.scene.groups.find((g) => g.id === groupId);
  // A later edit or context switch can make an authored row a note or draft.
  // Keep its section controls usable even when it is no longer an equation.
  if (
    !group ||
    !group.auto ||
    group.layout !== "stack" ||
    (!group.calculation && !canArrangeCalculation(project(page), group.members))
  )
    throw Error(
      "Choose an automatic stack of worksheet equations, inputs or checks.",
    );
  const scope = modelParent(page, group.members[0]);
  if (group.members.some((id) => modelParent(page, id) !== scope))
    throw Error("Choose equations from one worksheet scope.");
  assertCalculation(calculation, group.members);
  if (calculation.important?.length) {
    const p = project(page);
    for (const id of calculation.important)
      if (
        p.statements.get(id)?.relation !== "=" &&
        !group.calculation?.important?.includes(id)
      )
        throw Error("Choose an input or result to star.");
  }
  const next = { ...group.calculation, ...calculation };
  if (next.narrative?.length) {
    const targets = new Set([
      ...page.regions.map((r) => r.id),
      ...page.plots.map((p) => p.id),
      ...drawings(session.document).map((d) => d.id),
    ]);
    const p = project(page);
    for (const b of next.narrative) {
      if (b.target && !targets.has(b.target))
        throw Error("Choose an existing worksheet, plot or drawing reference.");
      for (const id of b.values ?? []) {
        // Allow an existing live value to go temporarily unresolved after edits or scenario changes.
        if (
          p.statements.get(id)?.relation !== "=" &&
          !group.calculation?.narrative?.some((old) => old.values?.includes(id))
        )
          throw Error("Choose a group quantity to insert a live value.");
      }
    }
  }
  if (
    name !== undefined &&
    (typeof name !== "string" ||
      !name.trim() ||
      name.length > 80 ||
      /[\p{Cc}\u2028\u2029]/u.test(name))
  )
    throw Error("Use a single-line calculation name of 1–80 characters.");
  if (collapsed !== undefined && typeof collapsed !== "boolean")
    throw Error("Collapsed must be boolean.");
  const updated = {
    ...group,
    ...(collapsed !== undefined && { collapsed }),
    name: name === undefined ? group.name : name.trim(),
    calculation: structuredClone(next),
  };
  session.setScene((scene) => ({
    ...scene,
    groups: scene.groups.map((g) => (g.id === groupId ? updated : g)),
  }));
}

/** Preserve reading order among ready peers. A dependency can pass through
 * a row outside the selection; it must not be moved or added to the group. */
function calculationOrder(p: Projection, rows: CanvasFrame[]) {
  const rank = (id: string) =>
    p.kinds[id] === "quantity" ? 0 : p.kinds[id] === "constraint" ? 2 : 1;
  const remaining = new Map(
    rows
      .sort((a, b) => rank(a.id) - rank(b.id) || a.y - b.y || a.x - b.x)
      .map(({ id }) => [id, ancestors(p, id)]),
  );
  const order: string[] = [];
  while (remaining.size) {
    const next = [...remaining].find(([, dependencies]) =>
      dependencies.every((source) => !remaining.has(source)),
    );
    if (!next)
      throw Error(
        "Resolve circular dependencies before arranging this calculation.",
      );
    order.push(next[0]);
    remaining.delete(next[0]);
  }
  return order;
}

export function arrangeCalculation(
  session: RegionSession,
  ids: readonly string[],
  context?: unknown,
) {
  const page = session.state,
    p = project(page);
  if (!canArrangeCalculation(p, ids))
    throw Error("Select 2–128 distinct worksheet equations, inputs or checks.");
  const scope = modelParent(page, ids[0]);
  if (ids.some((id) => modelParent(page, id) !== scope))
    throw Error("Choose equations from one worksheet scope.");
  const selected = new Set(ids);
  const groups = session.scene.groups;
  const existing = groups.find((g) => g.members.some((id) => selected.has(id)));
  if (
    existing &&
    (existing.members.length !== ids.length ||
      existing.members.some((id) => !selected.has(id)))
  )
    throw Error(
      "Select exactly one complete group or ungroup its members first.",
    );

  // Save world coordinates even for headless edits. The existing automatic
  // stack reflows from measured heights when rendered (including expansion).
  const { items, width, standalone, stacks } = workspaceGeometry(session, {
    scope,
    context,
  });
  const rows = items
    .filter((row) => selected.has(row.id))
    .map((row) => ({ ...row, kind: "region" as const }));
  if (rows.length !== ids.length || rows.some((row) => row.folded))
    throw Error("Show all selected equations before arranging them.");
  const members = calculationOrder(p, rows);
  const group: CanvasGroup = {
    id: existing?.id ?? `group-${crypto.randomUUID()}`,
    name: existing?.name ?? "Calculation",
    layout: "stack",
    auto: true,
    members,
    calculation:
      (existing && calculationForMembers(members, [existing])) ??
      defaultCalculation(page, members),
  };
  const bounds = frameBounds(rows)!;
  // Place the entire stack as one box so an intervening obstacle never
  // separates the rows. Reserve space for the existing group header.
  const header = 40;
  const size = calculationLayout(group, rows)!.bounds;
  const prior = stacks.find((s) => s.id === group.id);
  const stack = {
    id: group.id,
    role: "input" as const,
    fixed: false,
    x: bounds.x - 12,
    y: prior?.y ?? Math.max(4, bounds.y - header),
    width: size.width + 24,
    height: header + size.height + 12,
  };
  const obstacles = [
    ...stacks.filter((s) => s.id !== group.id),
    ...standalone
      .filter((item) => !selected.has(item.id) && !item.folded)
      .map((item) => ({ ...item, fixed: true })),
  ];
  const top = composeWorkspace([...obstacles, stack], { origin: stack, width })[
    group.id
  ];
  const placements = groupPlacements(group, rows, {
    x: top.x + 12,
    y: top.y + header,
  });
  session.atomic((draft) => {
    draft.arrange(placements);
    draft.setScene((scene) => ({
      ...scene,
      groups: existing
        ? groups.map((g) => (g.id === existing.id ? group : g))
        : [...groups, group],
    }));
  });
}
