import { useState } from "react";
import type { TrialTargetRequest } from "../assistantExploration";
import type { JointRequest } from "../jointTarget";
import type { VariationRange } from "../exploration";
import type { FocusTrialContext } from "./FocusTrial";
import { TrialTargetView } from "./TrialTargetView";
import { JointTargetView } from "./JointTargetView";
import "../styles/jointTarget.css";

export type TargetProps = {
  output: string;
  context: FocusTrialContext;
  range: VariationRange;
  setValid: (ready: boolean) => void;
};

// Keep the two searches independent while sharing the primary result value.
// The active search alone is sent to the assistant and recorded on Try.
export function TargetPanel(props: TargetProps) {
  const {
    output,
    context: { display, shelf },
  } = props;
  const saved = display.target;
  const [single, setSingle] = useState<TrialTargetRequest | undefined>(
    saved && "output" in saved && saved.output === output ? saved : undefined,
  );
  const [joint, setJoint] = useState<JointRequest | undefined>(
    saved && "goals" in saved && saved.goals[0].output === output
      ? saved
      : undefined,
  );
  const [together, switchMode] = useState(!!joint);
  function select(next: boolean) {
    if (next === together) return;
    const draft = shelf.target.current;
    if (draft && "goals" in draft) {
      setJoint(draft);
      setSingle({
        output,
        unit: draft.goals[0].unit ?? "",
        target: draft.goals[0].target,
        inputs: single?.inputs ?? [],
      });
    } else if (draft) {
      setSingle(draft);
      if (joint)
        setJoint({
          ...joint,
          goals: joint.goals.map((g, i) =>
            i === 0 ? { ...g, target: draft.target } : g,
          ),
        });
    }
    switchMode(next);
  }
  return (
    <>
      <div className="jt-mode" role="group" aria-label="Target mode">
        <button aria-pressed={!together} onClick={() => select(false)}>
          One at a time
        </button>
        <button aria-pressed={together} onClick={() => select(true)}>
          Together
        </button>
      </div>
      {together ? (
        <JointTargetView {...props} saved={joint} single={single} />
      ) : (
        <TrialTargetView {...props} saved={single} />
      )}
    </>
  );
}
