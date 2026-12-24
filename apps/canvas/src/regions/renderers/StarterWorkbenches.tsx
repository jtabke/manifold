import { useState } from "react";
import { ArrowUp, CloudSun, Compass, Layers, Rocket, Zap } from "lucide-react";
import {
  STARTER_WORKBENCHES,
  type StarterWorkbenchId,
} from "../starterWorkbenches";

type Props = {
  onAsk: (question: string) => void;
  onSelect: (id: StarterWorkbenchId) => void;
  onOpenPalette: () => void;
};

/** Non-blocking bottom-center Starter Workbench Strip shown only on an empty
 * canvas so engineers can launch a complete multi-physics workspace in 1 click
 * or click anywhere on the canvas to start writing equations. */
export function StarterWorkbenches({ onAsk, onSelect, onOpenPalette }: Props) {
  const [question, setQuestion] = useState("");
  const iconFor = (id: StarterWorkbenchId) =>
    id === "weather-station" ? (
      <CloudSun size={15} />
    ) : id === "evtol-trade" ? (
      <Compass size={15} />
    ) : id === "power-inverter" ? (
      <Zap size={15} />
    ) : id === "rocket-stages" ? (
      <Rocket size={15} />
    ) : (
      <Layers size={15} />
    );

  return (
    <aside
      className="sw-gallery"
      role="region"
      aria-label="Starter engineering workbenches"
      data-starter-gallery=""
      data-canvas-controls=""
      onPointerDown={(e) => e.stopPropagation()}
    >
      <form
        className="sw-ask"
        onSubmit={(e) => {
          e.preventDefault();
          if (question.trim()) onAsk(question.trim());
        }}
      >
        <label htmlFor="sw-question">What are you trying to decide?</label>
        <div>
          <textarea
            id="sw-question"
            rows={1}
            value={question}
            maxLength={5000}
            placeholder="Which battery and solar panel does a remote weather station need?"
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
                return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
          />
          <button type="submit" disabled={!question.trim()}>
            <ArrowUp size={16} aria-hidden="true" />
            Work it out
          </button>
        </div>
      </form>
      <div className="sw-head">
        <span>Or open an example</span>
        <button
          type="button"
          className="sw-palette-btn"
          onClick={onOpenPalette}
        >
          <kbd>Shift+A</kbd> Quick Add
        </button>
      </div>
      <div className="sw-cards">
        {STARTER_WORKBENCHES.map((item) => (
          <button
            key={item.id}
            type="button"
            className="sw-card"
            onClick={() => onSelect(item.id)}
          >
            <div className="sw-card-top">
              {iconFor(item.id)}
              <strong>{item.title}</strong>
            </div>
            <small>{item.subtitle}</small>
          </button>
        ))}
      </div>
    </aside>
  );
}
