import { useEffect, useMemo, useRef, useState } from "react";
import type { Page } from "../document";
import type { LiveView } from "../liveView";
import { downloadLiveReport, liveReport } from "../shareStudy";
import "../styles/displaySettings.css";

export function ShareLiveView({
  page,
  view,
  close,
  stale,
}: {
  page: Page;
  view: LiveView;
  close: () => void;
  stale: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const report = useMemo(() => liveReport(page, view), [page, view]);
  const { regions, contexts } = report.page;
  const tables = regions.flatMap((r) => (r.data ? [r.data.name] : []));
  const [error, message] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <dialog
      className="er-display-settings"
      ref={dialog}
      aria-label="Share live view"
      data-canvas-controls=""
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <h2>Share live view</h2>
      <p className="er-settings-subject">
        {view.title} · {view.panels.length} panels
      </p>
      <p>
        Download an interactive HTML file that works offline. It includes saved
        settings, selected records and the linked worksheet definitions.
        Temporary probes reset to their saved positions.
      </p>
      {tables.length > 0 && (
        <p>Includes every row of {tables.join(", ")}, even when filtered.</p>
      )}
      <details>
        <summary>Review included data</summary>
        <p>{contexts.map((c) => c.label).join(" · ")}</p>
        <ul
          style={{ overflowWrap: "anywhere", maxHeight: 195, overflow: "auto" }}
        >
          {regions.map((r) => (
            <li key={r.id}>{r.data?.name ?? r.text}</li>
          ))}
        </ul>
      </details>
      {(stale || error) && (
        <p role="alert">
          {stale
            ? "The worksheet changed. Reopen Share to review the latest version."
            : error}
        </p>
      )}
      <footer>
        <button onClick={close}>Cancel</button>
        <button
          className="er-settings-primary"
          disabled={stale || busy}
          onClick={async () => {
            try {
              setBusy(true);
              await downloadLiveReport(report);
              close();
            } catch (e) {
              message((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Download HTML
        </button>
      </footer>
    </dialog>
  );
}
