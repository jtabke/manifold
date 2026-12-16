import { useMemo, useState } from "react";
import { Columns2, X } from "lucide-react";
import { scenarioConnections } from "../worksheetProjection";
import { compareScenarios } from "../designScenarios";
import type { RegionSession } from "../document";
import "../styles/designComparison.css";
export type DesignPair = { left: string; right: string };

export function DesignComparison({
  session,
  pair,
  setPair,
  editing,
}: {
  session: RegionSession;
  pair: DesignPair;
  setPair: (value?: DesignPair) => void;
  editing: () => boolean;
}) {
  const page = session.state;
  const [error, setError] = useState("");
  const [confirmation, confirm] = useState<typeof session.document>();
  const { rows } = useMemo(
    () => compareScenarios(page, pair.left, pair.right),
    [page, pair],
  );
  const label = (id: string) => page.contexts.find((c) => c.id === id)?.label;
  const promote = () => {
    if (editing()) {
      setError(
        "Finish the current edit or exploration before promoting a design.",
      );
      return;
    }
    if (confirmation !== session.document) {
      confirm(session.document);
      setError("");
      return;
    }
    try {
      session.promoteScenario(pair.right);
      setPair();
    } catch (e) {
      setError((e as Error).message);
      confirm(undefined);
    }
  };
  return (
    <section
      className="design-comparison"
      role="region"
      aria-label="Compare designs"
      data-canvas-controls=""
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          setPair();
        }
      }}
    >
      <header>
        <Columns2 size={16} />
        <strong>Compare designs</strong>
        <button aria-label="Close design comparison" onClick={() => setPair()}>
          <X size={16} />
        </button>
      </header>
      <div className="design-values">
        <table>
          <thead>
            <tr>
              <th>Quantity</th>
              {(["left", "right"] as const).map((side) => (
                <th key={side}>
                  <select
                    value={pair[side]}
                    aria-label={
                      side === "left" ? "First design" : "Second design"
                    }
                    onChange={(e) => {
                      const id = e.target.value;
                      const other = side === "left" ? "right" : "left";
                      setPair(
                        id === pair[other]
                          ? { left: pair.right, right: pair.left }
                          : { ...pair, [side]: id },
                      );
                      confirm(undefined);
                      setError("");
                    }}
                  >
                    {page.contexts.map((c) => (
                      <option value={c.id} key={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <th scope="row">{row.label}</th>
                {[row.left, row.right].map((cell, i) => (
                  <td
                    key={i}
                    title={cell.assignment || cell.error}
                    data-pass={cell.pass}
                  >
                    {cell.value}
                    {cell.margin && <small>{cell.margin}</small>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p>These designs have the same worksheet values.</p>}
      </div>
      <p>Working design · {label(page.active)}</p>
      {error && <p role="alert">{error}</p>}
      {pair.right !== "original" && (
        <footer>
          {scenarioConnections(page, pair.right).length ? (
            <p>
              Use the scenario selector to work with these connections.
              Promotion to Original only copies input values.
            </p>
          ) : confirmation === session.document ? (
            <>
              <p>
                Replace Original’s inputs with <b>{label(pair.right)}</b> and
                switch to Original? The saved alternative will remain.
              </p>
              <button onClick={() => confirm(undefined)}>Cancel</button>
              <button onClick={promote}>Confirm promotion</button>
            </>
          ) : (
            <button
              title={"Use " + label(pair.right) + " as Original"}
              onClick={promote}
            >
              Promote to Original
            </button>
          )}
        </footer>
      )}
    </section>
  );
}
