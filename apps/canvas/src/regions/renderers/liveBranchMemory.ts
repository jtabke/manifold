import { canonical } from "@manifold/foundation";
import { sameJson } from "../immutableJson";
import type { Page } from "../document";
import type { EngineeringProblem } from "../engineeringProblems";
import type { BranchState } from "../liveBranches";
import { validateDiscoveryView } from "../savedDiscovery";
import { hashDocument } from "../documentHash";
import { semanticKey } from "../worksheetProjection";
import { workspaceStorage } from "../workspaceStorage";
import { validateLiveRequest } from "../liveDesign";
import { adaptiveCapacity } from "../adaptiveSampling";

// A personal working copy per tab. A saved discovery always wins on explicit
// Rerun. Never restore a cached result or apply an edit to the document.
const key = (id: string) => workspaceStorage("manifold.live.v1." + id);
export function branchStorage(page: Page, p: EngineeringProblem, id?: string) {
  const entry = p.discoveries?.find((e) => e.id === id);
  const stamp = hashDocument(
    canonical(
      JSON.parse(
        JSON.stringify([
          page.active,
          semanticKey(page),
          p.space,
          p.limits,
          p.stress,
          p.system,
          entry,
        ]),
      ),
    ),
  );
  const slot = key(p.id + "." + (id ?? "working"));
  return {
    load(): BranchState | undefined {
      try {
        const saved = JSON.parse(sessionStorage.getItem(slot) ?? "null");
        if (saved?.stamp !== stamp) return;
        const { live, view } = saved;
        if (typeof live.stress !== "boolean" || (live.stress && !p.stress))
          return;
        validateLiveRequest(
          live,
          p.space,
          live.stress,
          adaptiveCapacity(p.space, live.stress ? p.stress : undefined),
        );
        validateDiscoveryView(view, live, p.space);
        // Parent identity comes from the document, never from session storage.
        if (!sameJson(view.parent, entry?.view?.parent)) return;
        return { live, view };
      } catch {
        return;
      }
    },
    write({ live, view }: BranchState) {
      try {
        sessionStorage.setItem(slot, JSON.stringify({ live, view, stamp }));
        sessionStorage.setItem(key(p.id), id ?? "");
        sessionStorage.setItem(key("recent"), p.id);
      } catch {
        /* Saving an explicit checkpoint still works with site storage off. */
      }
    },
  };
}
export function lastStudy(page: Page) {
  try {
    const id = sessionStorage.getItem(key("recent"));
    return page.problems?.find((p) => p.id === id)?.id;
  } catch {
    return;
  }
}
export function lastBranch(p: EngineeringProblem) {
  try {
    const id = sessionStorage.getItem(key(p.id));
    return id === null && p.discoveries?.length === 1 && p.discoveries[0].view
      ? p.discoveries[0]
      : p.discoveries?.find((d) => d.id === id);
  } catch {
    return;
  }
}
