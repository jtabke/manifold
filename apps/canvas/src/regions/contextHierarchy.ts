/** Unified cascading Context Hierarchy projection (Inherited / Overridden here) over worksheet scenarios. */
import type { Page } from "./document.ts";
import { project } from "./worksheetProjection.ts";

export type ContextOverrideStatus = "inherited" | "overridden";

export type ContextQuantityState = Readonly<{
  regionId: string;
  symbol: string;
  status: ContextOverrideStatus;
  baselineText: string;
  overrideText?: string;
}>;

export type ContextNode = Readonly<{
  id: string;
  name: string;
  isBaseline: boolean;
  isActive: boolean;
  inheritsFrom: string | null;
  overrideCount: number;
  inheritedCount: number;
  quantities: readonly ContextQuantityState[];
}>;

export type ContextHierarchySummary = Readonly<{
  activeId: string;
  baselineId: string;
  contexts: readonly ContextNode[];
}>;

/** Project baseline + operating corners / scenarios into one uniform Inherited vs. Overridden-here hierarchy. */
export function summarizeContextHierarchy(page: Page): ContextHierarchySummary {
  const baseline = page.contexts[0];
  const baselineId = baseline?.id ?? page.active;
  const projection = project(page);

  const assignable = page.regions
    .map((region) => {
      const stmt = projection.statements.get(region.id);
      if (!stmt || stmt.relation !== "=") return null;
      return {
        regionId: region.id,
        symbol: stmt.name,
        baselineText: region.text,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const contexts: ContextNode[] = page.contexts.map((ctx, index) => {
    const isBaseline = index === 0;
    const overrides = ctx.overrides ?? {};
    const quantities: ContextQuantityState[] = assignable.map((item) => {
      const hasOverride =
        !isBaseline && Object.hasOwn(overrides, item.regionId);
      return {
        regionId: item.regionId,
        symbol: item.symbol,
        status: hasOverride ? "overridden" : "inherited",
        baselineText: item.baselineText,
        ...(hasOverride ? { overrideText: overrides[item.regionId] } : {}),
      };
    });
    const overrideCount = quantities.filter(
      (q) => q.status === "overridden",
    ).length;
    return {
      id: ctx.id,
      name: ctx.label,
      isBaseline,
      isActive: ctx.id === page.active,
      inheritsFrom: isBaseline ? null : baselineId,
      overrideCount,
      inheritedCount: quantities.length - overrideCount,
      quantities,
    };
  });

  return Object.freeze({
    activeId: page.active,
    baselineId,
    contexts: Object.freeze(contexts),
  });
}
