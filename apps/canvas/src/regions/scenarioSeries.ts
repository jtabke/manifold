import { unitLabel } from "../notebook/math.ts";
import type { Page, Plot } from "./document.ts";
import {
  plotOutputs,
  responseQuantity,
  sameResponseUnits,
} from "./responsePlot.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { project } from "./worksheetProjection.ts";

/** Evaluate at each design's own operating point. No sampling, model execution
 * or active-scenario change. A failed or unresolved check never becomes a pass. */
export function scenarioSeries(page: Page, plot: Plot) {
  const contexts = page.contexts.map(({ id, label }) => {
    const p = project(page, id);
    const checks = new Map<string, boolean | null>();
    for (const [key, statement] of p.statements) {
      if (p.kinds[key] !== "constraint") continue;
      const source = p.bindings[key]?.[statement.name];
      if (!source) continue;
      const pass = p.errors.has(key)
        ? null
        : (p.solved.constraints.get(key)?.pass ?? null);
      const prev = checks.get(source);
      checks.set(
        source,
        prev === false || pass === false ? false : prev === null ? null : pass,
      );
    }
    return { id, label, p, checks };
  });
  const active = project(page);
  const regions = new Map(page.regions.map((r) => [r.id, r]));
  return plotOutputs(plot).map((id) => {
    const statement = active.statements.get(id);
    const label =
      statement && !statement.anonymous
        ? statement.name
        : active.texts[id] || id;
    const axis =
      responseQuantity(active, id) ??
      contexts.map((c) => responseQuantity(c.p, id)).find(Boolean);
    const pref =
      axis && preferredWorksheetUnit(axis, regions.get(id)?.displayUnit);
    const unit = pref?.label ?? (axis ? unitLabel(axis) : "");
    const values = contexts.map(({ id: scenario, label, p, checks }) => {
      const q = responseQuantity(p, id);
      const n =
        q && sameResponseUnits(axis, q)
          ? (pref?.fromBase(q.value) ??
            (q.absolute ? q.value - 273.15 : q.value))
          : undefined;
      const value = n !== undefined && Number.isFinite(n) ? n : null;
      return {
        scenario,
        label,
        value,
        pass: value === null ? null : (checks.get(id) ?? null),
      };
    });
    return { id, label, unit, values };
  });
}
