import type { Page } from "../document";
import { modelParent } from "../models";
import { CanvasSearch, SearchActions } from "./CanvasSearch";
import { Sparkles } from "lucide-react";

// The scratch probe belongs to this proposal only. It cannot save, link to
// the worksheet or change the batch the human is reviewing.
export function ProposedSearch({
  page,
  proposal,
  scope,
}: {
  page: Page;
  proposal: Page;
  scope?: string;
}) {
  return proposal.regions.map(({ id, liveView }) => {
    const panel = liveView?.panels[0];
    const at = proposal.layout[id];
    if (
      !liveView ||
      liveView.panels.length !== 1 ||
      panel?.kind !== "search" ||
      !at ||
      page.regions.some((r) => r.id === id) ||
      modelParent(proposal, id) !== scope
    )
      return null;
    return (
      <section
        key={id}
        data-proposed-id={id}
        data-canvas-controls=""
        aria-label={"Proposed search " + liveView.title}
        className="lv-card cs-proposed-search"
        data-search="true"
        style={{
          position: "absolute",
          left: at.x,
          top: at.y,
          width: liveView.width,
          height: liveView.height,
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="lv-head">
          <Sparkles size={15} />
          <strong>{liveView.title}</strong>
          <span>Preview · Apply keeps the proposed point</span>
        </div>
        <div className="lv-panel">
          <SearchActions.Provider value={undefined}>
            <CanvasSearch page={proposal} panel={panel} />
          </SearchActions.Provider>
        </div>
      </section>
    );
  });
}
