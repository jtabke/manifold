import { useState } from "react";
import { createRoot } from "react-dom/client";
import { LiveViewCard } from "./renderers/LiveViewCard";
import type { LiveView } from "./liveView";
import type { Page } from "./document";
import { sourceOf, studyTitle, type Study } from "./investigations";
import "./styles/regions.css";
import { StudyBody } from "./renderers/StudyBody";
import "./styles/studyViewer.css";

const snapshot:
  | { page: Page; id: string; study: Study }
  | { page: Page; view: LiveView } = JSON.parse(
  document.getElementById("study-data")!.textContent!,
);
const { page } = snapshot;
const source = "id" in snapshot ? sourceOf(page, snapshot.id) : undefined;
const title =
  "view" in snapshot ? snapshot.view.title : studyTitle(page, source!);
document.title = title + " · Manifold";
function Report() {
  const [report, setReport] = useState(snapshot);
  const [reset, restart] = useState(0);
  return (
    <article>
      <div className="report-heading">
        <div>
          <small>
            Manifold · {page.title || "Interactive investigation"} ·{" "}
            {page.contexts.find((c) => c.id === page.active)?.label}
          </small>
          <h1>{title}</h1>
        </div>
        <button
          onClick={() => {
            setReport(snapshot);
            restart(reset + 1);
          }}
        >
          Reset view
        </button>
      </div>
      {"view" in report ? (
        <LiveViewCard
          key={reset}
          page={page}
          view={report.view}
          readOnly
          onChange={(view) => setReport({ page, view })}
        />
      ) : (
        <StudyBody
          key={reset}
          source={source!}
          page={page}
          study={report.study}
          change={(study) => setReport({ ...report, study })}
          readOnly
        />
      )}
      <p>Interactive snapshot · Changes stay in this window.</p>
    </article>
  );
}
createRoot(document.getElementById("root")!).render(<Report />);
