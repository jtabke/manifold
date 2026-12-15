import { useEffect, useId, useRef, useState } from "react";
import { Box, Link2 } from "lucide-react";
import type { RegionSession } from "../document";
import type { EditBuffers } from "../app/workspaceFiles";
import { useEditBuffer } from "../app/useEditBuffer";
import {
  insertWorksheetComponent,
  type worksheetComponent,
} from "../worksheetComponents";
import "../styles/worksheetComponent.css";

export function WorksheetComponentDialog({
  session,
  source,
  buffers,
  close,
  created,
}: {
  session: RegionSession;
  source: ReturnType<typeof worksheetComponent>;
  buffers: EditBuffers;
  close: () => void;
  created: (id: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [expected] = useState(session.document);
  const [prefix, setPrefix] = useState(source.prefix);
  const [bindings, setBindings] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector("input")?.select();
    return () => dialog.close();
  }, []);
  useEditBuffer(buffers, title, {
    read: () => JSON.stringify({ prefix, bindings }),
    finish: () => {
      setError("Place this component or cancel before changing files.");
      return false;
    },
  });
  const place = () => {
    if (session.document !== expected) {
      setError(
        "The worksheet changed. Reopen this dialog to review the latest inputs.",
      );
      return;
    }
    try {
      const result = insertWorksheetComponent(session, {
        instance: source.instance,
        revision: source.revision,
        prefix,
        bindings,
      });
      close();
      created(result.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <dialog
      className="im-component"
      ref={ref}
      data-canvas-controls=""
      onFocus={(event) => event.stopPropagation()}
      aria-labelledby={title}
      onKeyDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          place();
        }}
        onChange={() => setError("")}
      >
        <header>
          <Box size={20} aria-hidden />
          <h2 id={title}>Use {source.name} in worksheet</h2>
        </header>
        <section>
          <p>
            This folded copy uses the current revision. You can edit its
            equations independently. Linked inputs follow worksheet changes.
          </p>
          <label>
            Symbol prefix
            <input
              value={prefix}
              onChange={(event) => setPrefix(event.target.value)}
              required
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          {!!source.inputs.length && (
            <fieldset>
              <legend>Input sources</legend>
              {source.inputs.map((input) => (
                <label key={input.id}>
                  <span>
                    {input.label}{" "}
                    {input.unit !== "1" && <small>{input.unit}</small>}
                  </span>
                  <select
                    aria-label={`Worksheet source for ${input.label}`}
                    value={
                      Object.hasOwn(bindings, input.id)
                        ? bindings[input.id]
                        : ""
                    }
                    onChange={(event) => {
                      const next = { ...bindings };
                      if (event.target.value)
                        next[input.id] = event.target.value;
                      else delete next[input.id];
                      setBindings(next);
                    }}
                  >
                    <option value="">
                      {input.linkedModel
                        ? `Include ${input.linkedModel}`
                        : input.observation
                          ? "Copy CSV value"
                          : "Editable value"}{" "}
                      · {input.value}
                      {input.unit === "1" ? "" : " " + input.unit}
                    </option>
                    {!!input.choices.length && (
                      <optgroup label="Link to worksheet">
                        {input.choices.map((choice) => (
                          <option key={choice.id} value={choice.id}>
                            {choice.name} · {choice.value}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>
              ))}
            </fieldset>
          )}
          <div className="im-symbols" aria-label="Worksheet outputs">
            <Link2 size={16} aria-hidden /> Outputs
            {source.outputs.map((output) => (
              <code key={output.id}>
                {prefix + output.symbol.slice(source.prefix.length)}
              </code>
            ))}
          </div>
        </section>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit">Place component</button>
        </footer>
      </form>
    </dialog>
  );
}
