import { useMemo } from "react";
import { ArrowDownToLine, Link2 } from "lucide-react";
import type { LiveJob } from "../liveDesign.worker";
import type { LiveAttention, LiveControls } from "./LiveDesign";
import { useLiveProbe } from "./liveDesignWork";
import { fmt } from "./designFormatting";

export type CanvasLink = {
  page: LiveJob["page"];
  name: string;
  score?: number | null;
  match?: boolean;
  passCount?: number;
  sampleCount?: number;
  deltas?: string[];
  unit?: string;
  goal: LiveJob["problem"]["space"]["objective"];
  source: NonNullable<LiveAttention["linked"]>;
  inputs: LiveJob["request"]["inputs"];
  controls: LiveControls;
  solved?: LiveJob["request"]["inputs"];
  forkAt?: (at: { x: number; y: number }) => void;
  commands?: {
    fork?: () => void;
    optimize?: () => void;
    openDrivers: () => void;
    seekWall: () => void;
    askWhy?: () => void;
  };
};

// The destination solves its own cases and Auto inputs. Keep the second
// probe independent so inspecting a comparison never moves a saved cursor.
export function useLinkedProbe(
  page: LiveJob["page"],
  problem: LiveJob["problem"],
  request?: LiveJob["request"],
) {
  const job = useMemo(
    () => request && { page, problem, request },
    [page, problem, request],
  );
  const probe = useLiveProbe(job);
  const result = probe?.reading?.result;
  const goals = [problem.space.objective, ...(problem.space.objectives ?? [])];
  const i = goals.findIndex((g) => g.id === request?.objective);
  return {
    score: result?.point.scores[i],
    goal: goals[i],
    match: result?.match,
    status:
      probe?.error ??
      (!result
        ? "Solving…"
        : result.point.pass == null
          ? "Unresolved"
          : result.match
            ? "Pass"
            : result.point.pass
              ? "Miss"
              : "Check failed"),
  };
}

export function LinkedProbe({
  link,
  reading,
  unit,
  sharedCount,
  partial,
  adopt,
}: {
  link: CanvasLink;
  reading: ReturnType<typeof useLinkedProbe>;
  unit: string;
  sharedCount?: number;
  partial?: boolean;
  adopt: () => void;
}) {
  const { goal, score, match, status } = reading;
  const delta =
    score != null &&
    link.score != null &&
    goal.id === link.goal.id &&
    goal.mode === link.goal.mode &&
    goal.target === link.goal.target
      ? score - link.score
      : undefined;
  return (
    <div className="cs-linked-reading">
      <Link2 size={14} />
      <span
        title={
          partial
            ? "Shared model inputs projected across different plot axes. Each study solves its own Auto inputs and cases."
            : "Shared coordinates projected onto this plot. Each study solves its own Auto inputs and cases."
        }
      >
        From {link.name}
        {partial && sharedCount ? ` · ${sharedCount} shared` : ""}
      </span>
      <strong data-match={match}>
        {score != null && fmt(score) + " " + unit + " · "}
        {status}
      </strong>
      {delta !== undefined && (
        <span title="Score difference from the linked plot at these coordinates">
          Δ {delta > 0 ? "+" : ""}
          {fmt(delta)} {unit}
        </span>
      )}
      <button
        type="button"
        aria-label="Use linked coordinates"
        title="Move this probe to the linked axes and keep this study’s other settings"
        onClick={adopt}
      >
        <ArrowDownToLine size={14} />
        Use point
      </button>
    </div>
  );
}
