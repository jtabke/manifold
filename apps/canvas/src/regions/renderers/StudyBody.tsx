import { useState, useMemo } from "react";
import { type Page, type Plot } from "../document";
import { type CsvStudy } from "../csvStudy";
import {
  type Study,
  type StudySource,
  type PlotStudy,
  linkedInstruments,
  changeSurface,
  changeInstruments,
} from "../investigations";
import { project } from "../worksheetProjection";
import {
  adjustable,
  defaultInstruments,
  instrumentsPreview,
} from "../instruments";
import { defaultSurfaceStudy } from "../surfaceStudy";
import { CsvStudyEditor } from "./CsvStudy";
import { DesignSpaceView } from "./DesignSpace";
import { suggestDesignSpace } from "../designSpaceStudy";
import { SurfaceStudyEditor } from "./SurfaceStudy";
import { InstrumentsEditor } from "./Instruments";
import { LinkedPlot } from "./LinkedPlot";
import "../styles/studyDialog.css";

type Props = {
  page: Page;
  source: StudySource;
  study: Study;
  change: (value: Study) => void;
  readOnly?: boolean;
  valid?: (ok: boolean) => void;
  dirty?: boolean;
  onSpace?: (active: boolean) => void;
};

function Responses({ page, source, study, change }: Props) {
  const plots = page.plots.filter(
    (p) => p.view?.measurements?.dataset === source.id,
  );
  if (!plots.length || !("views" in study)) return null;
  const dataPage = {
    ...page,
    regions: page.regions.map((r) =>
      r.id === source.id ? { ...r, csvStudy: study } : r,
    ),
  };
  return (
    <section className="iv-responses">
      <strong>Linked responses</strong>
      <span>
        Choose a measured point to locate its source row. Only observations
        retained on each plot appear here.
      </span>
      {plots.map((p) => (
        <div key={p.id} className="iv-response">
          <LinkedPlot
            page={dataPage}
            plot={{ ...p, view: { ...p.view, designs: undefined } }}
            contexts={[page.active]}
            onRow={(row) => change({ ...study, selectedRows: [row] })}
          />
        </div>
      ))}
    </section>
  );
}
function PlotBody({
  page,
  plot,
  study,
  change,
  valid,
  readOnly,
  dirty,
  onSpace,
}: Omit<Props, "source" | "study"> & { plot: Plot; study: PlotStudy }) {
  const [editing, edit] = useState(false);
  const [tab, setTab] = useState<"surface" | "instruments" | "space">(
    study.space ? "space" : study.surface ? "surface" : "instruments",
  );
  const surface = study.surface,
    i = study.instruments;
  const defaults = useMemo(() => defaultSurfaceStudy(page, plot), [page, plot]);
  const controls = useMemo(
    () => linkedInstruments(page, plot, study),
    [page, plot, study],
  );
  const surfacePage = useMemo(
    () => (i?.inputs ? instrumentsPreview(page, i) : page),
    [page, i],
  );
  const suggested = useMemo(() => {
    try {
      return suggestDesignSpace(page, { ...plot, study });
    } catch {
      return undefined;
    }
  }, [page, plot, study.surface]);
  const space = study.space ?? suggested;
  function setup(value: boolean) {
    edit(value);
    valid?.(!value);
    if (!value && !study.space) {
      setTab(surface ? "surface" : "instruments");
      onSpace?.(false);
    }
  }
  function choose(next: typeof tab) {
    onSpace?.(next === "space");
    if (next === "space" && !study.space) setup(true);
    if (next === "surface" && !surface && defaults) {
      const config = changeSurface(plot, study, defaults);
      change(i?.inputs ? changeInstruments(page, plot, config, i) : config);
    }
    if (next === "instruments" && !i)
      change({ ...study, instruments: defaultInstruments(page, plot) });
    setTab(next);
  }
  return (
    <>
      <div className="iv-tabs" role="group" aria-label="Investigation views">
        {(surface || (!readOnly && defaults)) && (
          <button
            disabled={dirty}
            aria-pressed={tab === "surface"}
            onClick={() => choose("surface")}
          >
            Design map
          </button>
        )}
        {(i || !readOnly) && (
          <button
            disabled={dirty}
            aria-pressed={tab === "instruments"}
            onClick={() => choose("instruments")}
          >
            Components
          </button>
        )}
        {(study.space || (!readOnly && suggested)) && (
          <button
            disabled={dirty}
            aria-pressed={tab === "space"}
            onClick={() => choose("space")}
          >
            Design space
          </button>
        )}
        {tab === "space" &&
          !readOnly &&
          study.space &&
          !editing &&
          (surface || i) && (
            <button
              className="iv-remove"
              disabled={dirty}
              onClick={() => {
                const next = { ...study };
                delete next.space;
                change(next);
                choose(surface ? "surface" : "instruments");
              }}
            >
              Remove search
            </button>
          )}
        {tab !== "space" && !readOnly && surface && i && (
          <button
            className="iv-remove"
            disabled={dirty}
            onClick={() => {
              if (tab === "surface" && controls) {
                const p = project(page);
                const inputs = Object.fromEntries(
                  Object.entries(controls.inputs ?? {}).filter(([id]) =>
                    adjustable(page, p, id),
                  ),
                );
                change({
                  ...(study.space ? { space: study.space } : {}),
                  instruments: { ...controls, inputs },
                });
                setTab("instruments");
              } else {
                change({
                  ...(study.space ? { space: study.space } : {}),
                  surface,
                });
                setTab("surface");
              }
            }}
          >
            Remove {tab === "surface" ? "map" : "components"}
          </button>
        )}
        {tab !== "space" && surface && i && (
          <small>Map and controls share one operating point</small>
        )}
      </div>
      {tab === "space" && space && (
        <DesignSpaceView
          page={page}
          space={space}
          change={(next) => {
            change({ ...study, space: next });
            edit(false);
            valid?.(true);
          }}
          editing={editing}
          setup={setup}
          hold={(active) => valid?.(!active)}
          readOnly={readOnly}
        />
      )}
      {tab === "surface" && surface && (
        <SurfaceStudyEditor
          onValidityChange={valid}
          page={surfacePage}
          plot={plot}
          study={surface}
          change={(value) => change(changeSurface(plot, study, value))}
          readOnly={readOnly}
        />
      )}
      {tab === "instruments" && controls && (
        <InstrumentsEditor
          page={page}
          plot={plot}
          instruments={controls}
          change={(value) =>
            change(changeInstruments(page, plot, study, value))
          }
          onValidityChange={valid}
          readOnly={readOnly}
        />
      )}
    </>
  );
}

export function StudyBody(props: Props) {
  const { source, study, change, readOnly } = props;
  return (
    <div className="iv-body">
      {source.kind === "csv" ? (
        <>
          <CsvStudyEditor
            data={source.data}
            study={study as CsvStudy}
            change={change}
            readOnly={readOnly}
          />
          <Responses {...props} />
        </>
      ) : (
        <PlotBody {...props} plot={source.plot} study={study as PlotStudy} />
      )}
    </div>
  );
}
