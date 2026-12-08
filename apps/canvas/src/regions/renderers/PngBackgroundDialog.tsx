import { useEffect, useId, useRef } from "react";
import type { PngBackground } from "./selectionPng";
import "../styles/displaySettings.css";

export function PngBackgroundDialog({
  close,
  choose,
}: {
  close: () => void;
  choose: (background: PngBackground) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const hint = useId();
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const dismiss = () => {
    dialog.current?.close();
    close();
  };
  const pick = (background: PngBackground) => {
    // Keep clipboard writing in the click's user activation.
    choose(background);
    dismiss();
  };
  return (
    <dialog
      ref={dialog}
      className="er-display-settings er-png-options"
      aria-labelledby={title}
      aria-describedby={hint}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      <h2 id={title}>Copy as PNG</h2>
      <p id={hint}>Choose a background for the image.</p>
      <footer>
        <button type="button" onClick={dismiss}>
          Cancel
        </button>
        <button type="button" onClick={() => pick("dark")}>
          Dark background
        </button>
        <button
          type="button"
          className="er-settings-primary"
          autoFocus
          onClick={() => pick("white")}
        >
          White background
        </button>
      </footer>
    </dialog>
  );
}
