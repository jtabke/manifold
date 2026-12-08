import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { display, type Quantity } from "../../notebook/math";
import { worksheetDisplayUnit } from "../worksheetDisplayUnit";
import "../styles/displaySettings.css";

export function DisplaySettings({
  title,
  subject,
  close,
  save,
  children,
}: {
  title: string;
  subject?: string;
  close: () => void;
  save: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [error, setError] = useState("");
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const dismiss = () => {
    // Close while the dialog is still connected so the browser can restore focus.
    dialog.current?.close();
    close();
  };
  // Use the application palette without inheriting the worksheet's zoom or typography.
  return createPortal(
    <dialog
      ref={dialog}
      className="er-display-settings"
      aria-labelledby={titleId}
      onFocus={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      <header>
        <h2 id={titleId}>{title}</h2>
        {subject && <p className="er-settings-subject">{subject}</p>}
      </header>
      <form
        onChange={() => setError("")}
        onReset={(e) => {
          e.preventDefault();
          setError("");
        }}
        onSubmit={(e) => {
          e.preventDefault();
          try {
            save();
            dismiss();
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        {children}
        {error && (
          <p className="er-settings-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" onClick={dismiss}>
            Cancel
          </button>
          <button className="er-settings-primary" type="submit">
            Apply
          </button>
        </footer>
      </form>
    </dialog>,
    document.querySelector(".er-app") ?? document.body,
  );
}

export function ResultUnitControl({
  name,
  value,
  unit,
  save,
}: {
  name: string;
  value: Quantity;
  unit?: string;
  save: (unit: string) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <>
      <button
        className="er-display-unit-button"
        aria-label={`Display units for ${name}`}
        title="Change result display units"
        onClick={(e) => {
          e.stopPropagation();
          setDraft(unit ?? "");
        }}
      >
        Units
      </button>
      {draft !== undefined && (
        <DisplaySettings
          title="Result units"
          subject={name}
          close={() => setDraft(undefined)}
          save={() => {
            if (draft.trim()) worksheetDisplayUnit(value, draft.trim());
            save(draft);
          }}
        >
          <ResultUnitFields value={value} draft={draft} setDraft={setDraft} />
        </DisplaySettings>
      )}
    </>
  );
}

export function ResultUnitFields({
  value,
  draft,
  setDraft,
}: {
  value: Quantity;
  draft: string;
  setDraft: (unit: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  let preview = display(value);
  if (draft.trim()) {
    try {
      const conversion = worksheetDisplayUnit(value, draft.trim());
      preview = `${Number(conversion.fromBase(value.value).toPrecision(6))} ${conversion.label}`;
    } catch {
      preview = "—";
    }
  }
  return (
    <>
      <label htmlFor={inputId}>Display unit</label>
      <div className="er-settings-input-row">
        <input
          ref={input}
          id={inputId}
          type="text"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          value={draft}
          maxLength={60}
          aria-describedby={`${inputId}-hint`}
          placeholder="Automatic"
          onChange={(e) => setDraft(e.target.value)}
        />
        <button
          type="reset"
          disabled={!draft}
          onClick={() => {
            setDraft("");
            input.current?.focus();
          }}
        >
          Reset unit
        </button>
      </div>
      <p id={`${inputId}-hint`} className="er-settings-hint">
        {value.dimension.every((power) => power === 0)
          ? "This result is unitless. To display a length unit such as mm, the formula must return a length."
          : "Use a compatible unit, such as mm or mm²."}
      </p>
      <div className="er-settings-preview">
        <span>Result preview</span>
        <output htmlFor={inputId}>{preview}</output>
      </div>
    </>
  );
}
