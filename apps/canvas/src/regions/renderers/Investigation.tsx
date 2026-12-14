import { useState, useRef, useEffect } from "react";
import { ChartNetwork, Download, Sparkles, X } from "lucide-react";
import type { Page } from "../document";
import {
  type Study,
  sourceOf,
  studyTitle,
  suggestedStudy,
  studyAssignments,
  validateStudy,
} from "../investigations";
import { evaluateDesignSpace } from "../designSpace";
import { StudyBody } from "./StudyBody";
import { downloadInvestigation } from "../shareStudy";

type Props = {
  page: Page;
  id: string;
  save: (
    study: Study | null,
    name?: string,
    pin?: boolean,
    spaceTab?: boolean,
  ) => void;
  ask: (at: { x: number; y: number }) => void;
  close: () => void;
  stale: boolean;
};
export function Investigation({ page, id, save, ask, close, stale }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [source] = useState(() => sourceOf(page, id));
  const [study, setStudy] = useState<Study | undefined>(source.study);
  const [spaceTab, spaceActive] = useState(
    !!(source.kind === "plot" && source.study?.space),
  );
  const [status, message] = useState("");
  const [valid, validity] = useState(true);
  const [name, setName] = useState<string>();
  const [sharing, share] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, refresh] = useState(0);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  let current = study,
    error = "",
    canKeep = false;
  try {
    current ??= suggestedStudy(page, source);
    validateStudy(page, source, current);
    if (source.kind === "plot" && !("views" in current)) {
      if (spaceTab && current.space) {
        try {
          const result = evaluateDesignSpace(page, current.space);
          canKeep =
            !!result.points[current.space.selected ?? result.ranked[0]]?.pass &&
            valid;
        } catch {
          canKeep = false;
        }
      } else if (!spaceTab) {
        const inputs = studyAssignments(page, source.plot, current);
        canKeep =
          inputs.length > 0 &&
          inputs.every(
            (a) => !page.regions.find((r) => r.id === a.region)?.source,
          );
      }
    }
  } catch (e) {
    error = (e as Error).message;
  }
  const disabled = !!error || !valid || stale || !current || busy;
  const update = (s: Study) => {
    message("");
    setStudy(s);
  };
  const commit = (
    next: Study | null,
    at?: { x: number; y: number },
    pin = false,
  ) => {
    try {
      save(next, next && canKeep ? name : undefined, pin, spaceTab);
      close();
      if (at) ask(at);
    } catch (e) {
      message((e as Error).message);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="iv-dialog"
      aria-label="Investigation"
      data-canvas-controls=""
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onFocus={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="iv-heading">
        <ChartNetwork size={19} />
        <strong>{studyTitle(page, source)}</strong>
        <span>Investigation</span>
        <button
          onClick={() => share(!sharing)}
          aria-expanded={sharing}
          disabled={disabled}
        >
          <Download size={15} />
          Share
        </button>
        <button aria-label="Close investigation" onClick={close}>
          <X size={17} />
        </button>
      </div>
      {sharing && (
        <div className="iv-share">
          <span>
            Save an interactive HTML file that opens offline. It includes the
            current preview, linked equations and the full source table for CSV
            views. Review before sharing.
          </span>
          <button
            disabled={disabled}
            onClick={async () => {
              setBusy(true);
              message("");
              try {
                await downloadInvestigation(page, id, current!);
                share(false);
                message("Interactive copy downloaded.");
              } catch (e) {
                message((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Download HTML
          </button>
        </div>
      )}
      <div className="iv-scroll">
        {current && !error ? (
          <StudyBody
            key={version}
            onSpace={(active) => {
              spaceActive(active);
              setName(undefined);
            }}
            source={source}
            page={page}
            study={current}
            change={update}
            valid={validity}
            dirty={!valid}
          />
        ) : (
          <p role="alert">
            {error}{" "}
            <button
              onClick={() => {
                setStudy(undefined);
                spaceActive(false);
                validity(true);
                refresh(version + 1);
              }}
            >
              Reset preview
            </button>
          </p>
        )}
      </div>
      <div className="iv-foot">
        {source.study && (
          <button
            disabled={stale || busy || !valid}
            onClick={() => commit(null)}
          >
            Remove investigation
          </button>
        )}
        {canKeep &&
          (name === undefined ? (
            <button onClick={() => setName("")}>Keep as design</button>
          ) : (
            <label>
              <input
                autoFocus
                maxLength={80}
                aria-label="New design name"
                placeholder="New design name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <button
                aria-label="Skip design"
                onClick={() => setName(undefined)}
              >
                <X size={14} />
              </button>
            </label>
          ))}
        <small role="status">
          {stale
            ? "The worksheet changed. Reopen the investigation."
            : status ||
              (!valid
                ? "Apply or discard pending changes."
                : spaceTab
                  ? "Sampled search · Worksheet unchanged"
                  : "Preview · Inputs stay unchanged")}
        </small>
        <button onClick={close}>Cancel</button>
        <button
          className="iv-ask"
          title="Save and open a question about this selection"
          aria-label="Save and ask agent"
          disabled={disabled || (canKeep && name !== undefined && !name.trim())}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            commit(current!, { x: rect.left, y: rect.top });
          }}
        >
          <Sparkles size={15} />
          <span>Save &amp; ask</span>
        </button>
        {source.kind === "plot" && (
          <button
            title="Save the investigation and add its controls to a new live view"
            disabled={
              disabled || (canKeep && name !== undefined && !name.trim())
            }
            onClick={() => commit(current!, undefined, true)}
          >
            Pin to canvas
          </button>
        )}
        <button
          className="iv-apply"
          disabled={disabled || (canKeep && name !== undefined && !name.trim())}
          onClick={() => commit(current!)}
        >
          Save investigation
        </button>
      </div>
    </dialog>
  );
}
