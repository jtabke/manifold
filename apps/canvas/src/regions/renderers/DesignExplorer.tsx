import { useEffect, useMemo, useRef, useState } from "react";
import { ChartNoAxesCombined, X } from "lucide-react";
import type { Page } from "../document";
import {
  designSpaceOptions,
  evaluateDesignSpace,
  type DesignSpace,
} from "../designSpace";
import { designProblem } from "../designExplorer";
import { suggestDesignSpace } from "../designSpaceStudy";
import { designPlotHost, suggestWorksheetSpace } from "../designExplorerSetup";
import { DesignSetup } from "./DesignSetup";
import { ExplorerResults } from "./ExplorerResults";
import "../styles/designWorkbench.css";

type Target = string | { output: string; input: string };
type Props = {
  page: Page;
  source?: string;
  stale: boolean;
  save: (target: Target, space: DesignSpace, name?: string) => void;
  close: () => void;
};
type Options = ReturnType<typeof designSpaceOptions>;

export function DesignExplorer(props: Props) {
  const { page, source, close } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const options = useMemo(() => designSpaceOptions(page), [page]);
  const [id, setId] = useState(
    () =>
      page.plots.find((p) => p.id === source)?.id ??
      page.plots.find((p) => p.study?.space)?.id ??
      page.plots[0]?.id ??
      "",
  );
  const [dirty, mark] = useState(false);
  const [switchTo, request] = useState<string>();
  const choose = (next: string) => {
    setId(next);
    mark(false);
    request(undefined);
  };
  const name = (id: string) =>
    options.outputs.find((o) => o.id === id)?.name ?? "Unresolved";
  return (
    <dialog
      className="iv-dialog dw"
      ref={dialog}
      aria-label="Design Explorer"
      data-canvas-controls=""
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onFocus={(e) => e.stopPropagation()}
    >
      <header className="dw-header">
        <ChartNoAxesCombined size={21} />
        <strong>Design Explorer</strong>
        {!!page.plots.length && (
          <select
            aria-label="Design study"
            value={id}
            onChange={(e) =>
              dirty ? request(e.target.value) : choose(e.target.value)
            }
          >
            {page.plots.map((p, i) => (
              <option key={p.id} value={p.id}>
                {p.study?.space ? "Study" : "Plot"} {i + 1} · {name(p.output)} /{" "}
                {name(p.input)}
              </option>
            ))}
            <option value="">New worksheet study</option>
          </select>
        )}
        <button aria-label="Close Design Explorer" onClick={close}>
          <X size={17} />
        </button>
      </header>
      {switchTo !== undefined && (
        <div role="alert" className="dw-row dw-notice">
          Discard this preview and switch studies?
          <button onClick={() => choose(switchTo)}>Discard and switch</button>
          <button onClick={() => request(undefined)}>Stay</button>
        </div>
      )}
      {props.stale && (
        <div role="alert" className="dw-notice">
          The worksheet changed. Reopen Design Explorer to use the latest
          values.
        </div>
      )}
      <Study
        key={id}
        {...props}
        options={options}
        id={id}
        mark={() => mark(true)}
      />
    </dialog>
  );
}

function Study({
  page,
  source,
  options,
  id,
  mark,
  save,
  close,
  stale,
}: Props & { options: Options; id: string; mark: () => void }) {
  const plot = page.plots.find((p) => p.id === id);
  const [space, setSpace] = useState(plot?.study?.space);
  const [editing, edit] = useState(!space);
  const [error, report] = useState("");
  const [start] = useState(() => {
    if (plot) {
      try {
        const suggested = suggestDesignSpace(page, plot);
        if (suggested) return suggested;
      } catch {
        /* A stale plot can still host a new worksheet search. */
      }
    }
    return suggestWorksheetSpace(page, options, source);
  });
  const calculation = useMemo(() => {
    if (!space) return;
    try {
      return {
        problem: designProblem(page, space),
        result: evaluateDesignSpace(page, space),
      };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [space, page]);
  const target = useMemo(
    () => id || (space && designPlotHost(page, space)),
    [page, id, space],
  );
  const run = (s: DesignSpace) => {
    mark();
    report("");
    setSpace(s);
    edit(false);
  };
  if (editing || !calculation?.problem) {
    const setup = calculation?.problem?.space ?? start;
    return (
      <div className="dw-setup ds" onChange={mark}>
        <h2>Define the design problem</h2>
        {calculation?.error && (
          <p role="alert">
            {calculation.error} Review the suggested replacement below.
          </p>
        )}
        {setup ? (
          <>
            <p>
              Search a preview of the current worksheet.{" "}
              {id
                ? "Saving updates this plot’s design study."
                : "Saving adds a linked response plot to the canvas."}
            </p>
            <DesignSetup
              page={page}
              options={options}
              initial={setup}
              run={run}
              cancel={() => (calculation?.problem ? edit(false) : close())}
            />
          </>
        ) : (
          <p>
            Add an editable input and an equation to the worksheet first. For
            example, enter <code>length = 2 m</code> and{" "}
            <code>area = length^2</code> in separate regions.
          </p>
        )}
      </div>
    );
  }
  return (
    <>
      {error && (
        <div className="dw-notice" role="alert">
          {error}
        </div>
      )}
      <ExplorerResults
        problem={calculation.problem}
        result={calculation.result}
        stale={stale}
        newPlot={!id}
        edit={(s) => {
          setSpace(s);
          report("");
          edit(true);
        }}
        change={run}
        mark={mark}
        save={(s, name) => {
          try {
            if (!target)
              throw Error(
                "To save a new study, include a calculated goal or a variable used by a worksheet equation.",
              );
            save(target, s, name);
            close();
          } catch (e) {
            report((e as Error).message);
          }
        }}
      />
    </>
  );
}
