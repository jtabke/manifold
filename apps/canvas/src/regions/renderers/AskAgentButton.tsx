import { Sparkles } from "lucide-react";
import type { Point } from "../document";

/** Opening a question never submits it or changes the user's access settings. */
export function AskAgentButton({
  name,
  ask,
}: {
  name: string;
  ask: (at: Point) => void;
}) {
  return (
    <button
      type="button"
      className="er-ask-object"
      aria-label={`Ask agent about ${name}`}
      title={`Ask agent about ${name}`}
      aria-haspopup="dialog"
      onClick={(e) => {
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        ask({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      }}
    >
      <Sparkles size={15} aria-hidden="true" />
    </button>
  );
}
