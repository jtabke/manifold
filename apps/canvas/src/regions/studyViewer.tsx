import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { Page } from "./document";
import { sourceOf, studyTitle, type Study } from "./investigations";
import "./styles/regions.css";
import { StudyBody } from "./renderers/StudyBody";
import "./styles/studyViewer.css";

const snapshot: { page: Page; id: string; study: Study } = JSON.parse(
  document.getElementById("study-data")!.textContent!,
);
const { page, id } = snapshot,
  source = sourceOf(page, id);
const title = studyTitle(page, source);
document.title = title + " · Manifold";
function Report() {
  const [study, setStudy] = useState(snapshot.study);
  const [reset, restart] = useState(0);
  return (
    <article>
      <div className="report-heading">
        <div>
          <small>
            Manifold · {page.title || "Interactive investigation"} ·{" "}
            {page.contexts[0].label}
          </small>
          <h1>{title}</h1>
        </div>
        <button
          onClick={() => {
            setStudy(snapshot.study);
            restart(reset + 1);
          }}
        >
          Reset view
        </button>
      </div>
      <StudyBody
        key={reset}
        source={source}
        page={page}
        study={study}
        change={setStudy}
        readOnly
      />
      <p>Interactive snapshot · Changes stay in this window.</p>
    </article>
  );
}
createRoot(document.getElementById("root")!).render(<Report />);
