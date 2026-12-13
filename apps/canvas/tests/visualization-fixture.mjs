import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";

// Same worksheet and measurements for the manual and agent handoff checks.
export function heater() {
  const session = new RegionSession();
  const [supply, resistance, current, power] = [
    "supply = 12 V",
    "resistance = 8 ohm",
    "current = supply / resistance",
    "power = supply * current",
    "power <= 24 W",
  ].map((text, i) => {
    const id = session.create({ x: 30, y: [50, 122, 545, 617, 194][i] });
    assert.ok(session.write(id, text).ok);
    return id;
  });
  const dataset = session.importData(
    "heater.csv",
    "supply [V],power [W]\n9,10\n12,18.1\n13,\n16,31.8",
    { x: 30, y: 275 },
  );
  const id = session.addPlot(power, supply);
  session.move(id, { x: 630, y: 80 });
  session.setPlotMathFolded(id, true);
  for (const [name, v] of [
    ["Economy", 9],
    ["Boost", 16],
  ])
    session.saveScenario(name, [
      { region: supply, text: "supply = " + v + " V" },
    ]);
  const settings = {
    low: 8,
    high: 20,
    extraOutputs: [current],
    view: {
      layout: "stacked",
      mark: "area",
      marks: { [current]: "step" },
      measurements: { dataset, xColumn: 0, yColumn: 1 },
    },
  };
  session.configurePlot(id, settings);
  return { session, dataset, id, resistance, current, power, settings };
}
