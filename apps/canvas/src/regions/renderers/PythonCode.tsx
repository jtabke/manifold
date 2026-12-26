import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { lineDiff, type DiffLine } from "../lineDiff";
import {
  approvedSource,
  editPythonSource,
  pythonModels,
  readPythonSource,
  type PythonSource,
} from "../pythonModelRunner";

/** The code that Run would approve, with its changes since the last approval. */
export function PythonCode({
  model,
  sha256,
  readOnly,
  onSaved,
}: {
  model: string;
  sha256: string;
  readOnly?: boolean;
  /** The person saved this edit and asked to run it. */
  onSaved: () => void;
}) {
  const [source, setSource] = useState<PythonSource>();
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState("");
  const runnerState = useSyncExternalStore(
    pythonModels.subscribe,
    pythonModels.get,
  );
  const approvedSha = runnerState.approved[model];
  useEffect(() => {
    let current = true;
    setError("");
    readPythonSource(model).then(
      (s) => {
        if (!current) return;
        setError("");
        setSource(s);
      },
      (e) => current && setError((e as Error).message),
    );
    return () => {
      current = false;
    };
  }, [model, sha256]);
  const before = useMemo(
    () =>
      source && approvedSha === source.sha256 ? source : approvedSource(model),
    [model, source, approvedSha, runnerState.folder, runnerState.running],
  );
  if (error && draft === undefined) return <p className="pm-say">{error}</p>;
  if (!source) return <p className="pm-say">Reading the file…</p>;

  if (draft !== undefined)
    return (
      <form
        className="pm-code"
        onKeyDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          setError("");
          editPythonSource(model, source.sha256, draft).then(
            () => {
              setDraft(undefined);
              onSaved();
            },
            (e) => setError((e as Error).message),
          );
        }}
      >
        <textarea
          aria-label={`Edit ${source.files[0].name}`}
          value={draft}
          spellCheck={false}
          rows={Math.min(24, draft.split("\n").length + 1)}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Tab" || e.shiftKey) return;
            e.preventDefault();
            const area = e.currentTarget;
            area.setRangeText(
              "    ",
              area.selectionStart,
              area.selectionEnd,
              "end",
            );
            setDraft(area.value);
          }}
        />
        {error && (
          <p className="pm-say" role="alert">
            {error}
          </p>
        )}
        <div className="pm-acts">
          <button type="submit" className="cl-try-btn">
            Save and run
          </button>
          <button
            type="button"
            className="cl-try-btn"
            onClick={() => {
              setDraft(undefined);
              setError("");
            }}
          >
            Cancel
          </button>
        </div>
      </form>
    );

  const changed = !!before && before.sha256 !== source.sha256;
  const files = source.files
    .map((f, i) => {
      const old = before?.files.find((b) => b.name === f.name)?.text;
      return {
        name: f.name,
        lines:
          changed && old !== f.text
            ? lineDiff(old ?? "", f.text)
            : f.text
                .split("\n")
                .map(
                  (text, n): DiffLine => ({ kind: "same", text, line: n + 1 }),
                ),
        changed: changed && old !== f.text,
        main: i === 0,
      };
    })
    // Files beside the model matter here only when they changed.
    .filter((f) => f.main || f.changed);
  return (
    <div className="pm-code" data-python-code="">
      {files.map((f) => (
        <div key={f.name}>
          <h5>
            {f.name}
            {f.changed ? " · changes since you last ran it" : ""}
          </h5>
          <pre tabIndex={0} aria-label={f.name}>
            {(f.changed ? around(f.lines) : f.lines).map((l, i) =>
              l === null ? (
                <span key={i} data-line="gap">
                  ⋯
                </span>
              ) : (
                <span key={i} data-line={l.kind}>
                  <i>{l.line ?? ""}</i>
                  <b>{{ same: " ", added: "+", removed: "−" }[l.kind]}</b>
                  {l.text}
                </span>
              ),
            )}
          </pre>
        </div>
      ))}
      {source.omitted > 0 && (
        <p className="pm-say">
          {source.omitted} more files beside it are too large to show.
        </p>
      )}
      {!readOnly && (
        <div className="pm-acts">
          <button
            type="button"
            className="cl-try-btn"
            data-python-edit=""
            onClick={() => setDraft(source.files[0].text)}
          >
            Edit
          </button>
        </div>
      )}
    </div>
  );
}

/** Changed lines with three lines of context; null marks a gap. */
function around(lines: readonly DiffLine[]): (DiffLine | null)[] {
  const near = lines.map((_, i) =>
    lines.slice(Math.max(0, i - 3), i + 4).some((l) => l.kind !== "same"),
  );
  return lines.flatMap((l, i) =>
    near[i] ? [l] : near[i - 1] || i === 0 ? [null] : [],
  );
}
