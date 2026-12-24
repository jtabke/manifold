/** 1-Click Starter Engineering Workbenches built purely from Manifold's
 * validated scoped Physics Block Library, live 2D Blueprints, and Mission
 * Timeline strips. Zero mock data; every template is immediately editable,
 * undoable, and closed-loop ready. */
import weatherStation from "../../../../docs/examples/weather-station.edits.json" with { type: "json" };
import { editCanvas } from "./assistantCanvasEdits.ts";
import type { RegionSession } from "./document.ts";

export type StarterWorkbenchId =
  | "weather-station"
  | "evtol-trade"
  | "power-inverter"
  | "rocket-stages"
  | "drive-spar";

export type StarterWorkbenchMeta = {
  id: StarterWorkbenchId;
  title: string;
  subtitle: string;
};

export const STARTER_WORKBENCHES: readonly StarterWorkbenchMeta[] = [
  {
    id: "weather-station",
    title: "Remote weather station",
    subtitle: "Which battery and panel last the winter?",
  },
  {
    id: "evtol-trade",
    title: "Drone or electric aircraft",
    subtitle: "Battery, hybrid or fuel for a given range?",
  },
  {
    id: "power-inverter",
    title: "Power inverter",
    subtitle: "Which parts survive a hot day at full load?",
  },
  {
    id: "rocket-stages",
    title: "Two-stage rocket",
    subtitle: "Can it reach orbit with this payload?",
  },
  {
    id: "drive-spar",
    title: "Motor and wing spar",
    subtitle: "Does the motor stay cool and the spar hold?",
  },
];

export function populateStarterWorkbench(
  session: RegionSession,
  id: StarterWorkbenchId,
) {
  session.atomic((s) => {
    if (id === "weather-station") {
      s.renameDocument("Remote weather station");
      editCanvas(s, {
        expectedDocumentId: s.document.id,
        edits: weatherStation.edits,
      });
      return;
    }
    if (id === "evtol-trade") {
      s.renameDocument("eVTOL Multi-Architecture Workbench");
      const hover = s.instantiatePhysicsBlock({
        templateId: "rotor-hover",
        prefix: "hover",
        name: "Rotor Hover Physics",
        at: { x: 40, y: 56 },
      });
      const cruise = s.instantiatePhysicsBlock({
        templateId: "wing-cruise",
        prefix: "cruise",
        name: "Fixed-Wing Cruise",
        bindings: { gross_mass: hover.inputs.gross_mass },
        at: { x: 40, y: 468 },
      });
      const eTotalId = s.create({ x: 380, y: 56 });
      s.write(eTotalId, "e_total = (hover_e_hover + cruise_e_cruise) * 1.15");
      s.setResultDisplayUnit(eTotalId, "Wh");

      const energy = s.instantiatePhysicsBlock({
        templateId: "energy-store",
        prefix: "energy",
        name: "Energy Store (Multi-Arch)",
        bindings: {
          e_mission: eTotalId,
          p_peak: hover.outputs.p_hover,
        },
        at: { x: 380, y: 145 },
      });

      // Close the mass loop: a heavier energy store must raise gross mass.
      const add = (text: string, y: number) => {
        const rid = s.create({ x: 345, y });
        s.write(rid, text);
        return rid;
      };
      const payloadId = add("m_payload = 60 kg", 510);
      add("empty_fraction = 0.45", 570);
      add("m_empty = empty_fraction * hover_gross_mass", 630);
      const grossId = add(
        "m_gross = m_payload + m_empty + energy_m_energy",
        690,
      );
      s.write(hover.inputs.gross_mass, "hover_gross_mass = 125.009 kg");
      s.setSizingClosure({
        name: "Gross mass balance",
        inputId: hover.inputs.gross_mass,
        targetId: grossId,
        tolerance: 1e-6,
      });

      s.createLiveView(
        {
          title: "Parametric 2D Aircraft Blueprint",
          width: 540,
          height: 390,
          columns: 1,
          panels: [
            {
              id: `panel-bp-${crypto.randomUUID().slice(0, 6)}`,
              title: "Top-Down General Arrangement (Live)",
              kind: "blueprint",
              blueprint: {
                preset: "aircraft-top",
                diskAreaId: hover.inputs.disk_area,
                ldId: cruise.inputs.ld_cruise,
                grossMassId: hover.inputs.gross_mass,
                rotorCount: 2,
                boxWidthM: 6.2,
                boxLengthM: 3.8,
                minClearanceM: 0.12,
              },
            },
          ],
        },
        { x: 1030, y: 56 },
      );

      s.createLiveView(
        {
          title: "Chained Mission Timeline · Transient SoC / V / Thermal",
          width: 760,
          height: 410,
          columns: 1,
          panels: [
            {
              id: `panel-mis-${crypto.randomUUID().slice(0, 6)}`,
              title: "5-Segment VTOL Mission",
              kind: "mission",
              mission: {
                energyStore: "battery",
                massId: hover.inputs.gross_mass,
                payloadId,
                capacityWhId: energy.outputs.e_avail,
                hoverPowerId: hover.outputs.p_hover,
                cruisePowerId: cruise.outputs.p_cruise,
                cruiseSpeedId: cruise.inputs.v_cruise,
                nominalVoltageV: 400,
                internalResistanceOhm: 0.34,
                minVoltageV: 350,
                minSocPct: 15,
                ambientTempC: 25,
                maxTempC: 105,
                motorEta: 0.9,
                motorThermalMassJPerK: 2600,
                motorCoolingWPerK: 16,
                segments: [
                  {
                    id: "s1",
                    name: "Takeoff Hover",
                    kind: "hover",
                    durationS: 60,
                  },
                  {
                    id: "s2",
                    name: "Outbound Loaded",
                    kind: "cruise",
                    distanceM: 14816,
                  },
                  {
                    id: "s3",
                    name: "Payload Drop",
                    kind: "drop",
                    durationS: 20,
                  },
                  {
                    id: "s4",
                    name: "Return Cruise",
                    kind: "return",
                    distanceM: 3704,
                  },
                  {
                    id: "s5",
                    name: "Landing Hover",
                    kind: "hover",
                    durationS: 50,
                  },
                ],
              },
            },
          ],
        },
        { x: 1030, y: 468 },
      );
      return;
    }

    if (id === "rocket-stages") {
      s.renameDocument("2-Stage Orbital Launcher Delta-V");
      const stg2 = s.instantiatePhysicsBlock({
        templateId: "rocket-stage",
        prefix: "stage2",
        name: "Stage 2 · Upper Stage",
        at: { x: 40, y: 60 },
      });
      s.instantiatePhysicsBlock({
        templateId: "rocket-stage",
        prefix: "stage1",
        name: "Stage 1 · Booster",
        bindings: { m_payload: stg2.outputs.m_wet },
        at: { x: 450, y: 60 },
      });
      const dvTot = s.create({ x: 40, y: 380 });
      s.write(dvTot, "delta_v_total = stage1_delta_v + stage2_delta_v");
      s.setResultDisplayUnit(dvTot, "m/s");
      const gate = s.create({ x: 40, y: 460 });
      s.write(gate, "delta_v_total >= 9300 m/s");
      return;
    }

    if (id === "power-inverter") {
      s.renameDocument("1U Power Inverter Workbench");
      const add = (text: string, x: number, y: number) => {
        const rid = s.create({ x, y });
        s.write(rid, text);
        return rid;
      };
      const rdsId = add("r_ds = 0.008 ohm", 40, 48);
      const costFetId = add("c_fet = 14", 40, 104);
      const rthBaseId = add("r_th_base = 0.55 K/W", 40, 160);
      const costSinkId = add("c_sink = 28", 40, 232);
      const sinkWId = add("w_sink = 80 mm", 40, 288);
      const fanRId = add("r_fan = 30 mm", 40, 344);
      add("i_load = 65 A", 40, 400);
      const tAmbId = add("t_amb = 25", 40, 456);

      add("p_loss = i_load^2 * r_ds + 8 W", 390, 48);
      add(
        "r_th_eff = r_th_base * (80 mm / w_sink) * (30 mm / r_fan)",
        390,
        114,
      );
      const tJuncId = add(
        "t_junc = t_amb + (p_loss * r_th_eff) / (1 K)",
        390,
        192,
      );
      const totalCostId = add(
        "c_total = c_fet + c_sink + 0.15 * (w_sink / (1 mm))",
        390,
        270,
      );
      const tGateId = add("t_junc <= 95", 390, 352);
      // The temperature curve uses the worksheet's own heat loss and resistance.
      add("c_th = 45 J/K", 545, 865);
      const heatRateId = add("heat_rate = p_loss / c_th", 545, 950);
      const coolingRateId = add(
        "cooling_rate = 1 / (r_th_eff * c_th)",
        545,
        1040,
      );

      const fetCsvId = s.importData(
        "MOSFET Catalog",
        [
          "Part,r_ds,c_fet",
          "Si-Budget-12m,0.012,8",
          "SiC-Mid-6m,0.006,18",
          "GaN-Pro-3m,0.003,32",
        ].join("\n"),
        { x: 40, y: 530 },
      );
      const sinkCsvId = s.importData(
        "Heatsink Catalog",
        [
          "Profile,r_th_base,c_sink",
          "Extruded-Std,0.75,18",
          "Skived-Cu,0.42,42",
        ].join("\n"),
        { x: 40, y: 785 },
      );
      s.importData(
        "Bench Thermal Telemetry",
        [
          "i_load,t_meas",
          "20,34.36",
          "35,41.78",
          "50,53.26",
          "65,68.78",
          "80,88.36",
        ].join("\n"),
        { x: 545, y: 530 },
      );

      s.createLiveView(
        {
          title: "1U Inverter Enclosure (Parametric 2D)",
          width: 560,
          height: 365,
          columns: 1,
          panels: [
            {
              id: `panel-bp-${crypto.randomUUID().slice(0, 6)}`,
              title: "Heatsink + Blower Packaging",
              kind: "blueprint",
              blueprint: {
                preset: "parametric",
                unitLabel: "mm",
                unitScale: 1000,
                envelope: { label: "1U Chassis", width: 220, height: 120 },
                shapes: [
                  {
                    id: "heatsink",
                    label: "Heatsink",
                    kind: "rect",
                    x: -36,
                    y: 0,
                    widthId: sinkWId,
                    height: 76,
                    color: "#38bdf8",
                    dragVarId: sinkWId,
                    dragProp: "width",
                  },
                  {
                    id: "fan",
                    label: "Blower",
                    kind: "circle",
                    x: 54,
                    y: 0,
                    radiusId: fanRId,
                    role: "keepout",
                    dragVarId: fanRId,
                    dragProp: "radius",
                  },
                ],
                clearances: [
                  {
                    id: "clr-hs-fan",
                    label: "Heatsink–Fan Gap",
                    aId: "heatsink",
                    bId: "fan",
                    minGap: 10,
                  },
                  {
                    id: "clr-hs-box",
                    label: "Chassis Wall",
                    aId: "heatsink",
                    bId: "envelope",
                    minGap: 8,
                  },
                ],
              },
            },
          ],
        },
        { x: 1060, y: 48 },
      );

      s.createLiveView(
        {
          title: "Inverter Thermal & SoC Duty Cycle",
          width: 560,
          height: 375,
          columns: 1,
          panels: [
            {
              id: `panel-ss-${crypto.randomUUID().slice(0, 6)}`,
              title: "Surge → Continuous → Cooldown ODE",
              kind: "mission",
              mission: {
                mode: "state-space",
                energyStore: "battery",
                segments: [],
                states: [
                  {
                    id: "temp",
                    name: "Junction",
                    unit: "°C",
                    initialId: tAmbId,
                    max: 95,
                    color: "#f59e0b",
                  },
                  {
                    id: "soc",
                    name: "Pack SoC",
                    unit: "%",
                    initial: 100,
                    min: 20,
                    color: "#10b981",
                  },
                ],
                phases: [
                  {
                    id: "ph-surge",
                    name: "Peak Surge",
                    durationS: 90,
                    rates: {
                      temp: {
                        rateId: heatRateId,
                        rateScale: 1.8,
                        decayId: coolingRateId,
                        eqId: tAmbId,
                      },
                      soc: { rate: -0.25 },
                    },
                  },
                  {
                    id: "ph-nom",
                    name: "Continuous",
                    durationS: 240,
                    rates: {
                      temp: {
                        rateId: heatRateId,
                        decayId: coolingRateId,
                        eqId: tAmbId,
                      },
                      soc: { rate: -0.1 },
                    },
                  },
                  {
                    id: "ph-cool",
                    name: "Cooldown",
                    durationS: 120,
                    rates: {
                      temp: {
                        rateId: heatRateId,
                        rateScale: 0.05,
                        decayId: coolingRateId,
                        eqId: tAmbId,
                      },
                      soc: { rate: 0 },
                    },
                  },
                ],
              },
            },
          ],
        },
        { x: 1060, y: 438 },
      );

      s.createLiveView(
        {
          title: "Discrete BOM Synthesizer (MOSFET × Heatsink)",
          width: 600,
          height: 445,
          columns: 1,
          panels: [
            {
              id: `panel-syn-${crypto.randomUUID().slice(0, 6)}`,
              title: "Pareto BOM Frontier",
              kind: "synthesizer",
              synthesizer: {
                objectiveId: totalCostId,
                objectiveMode: "min",
                secondaryId: tJuncId,
                secondaryMode: "min",
                catalogs: [
                  {
                    datasetId: fetCsvId,
                    labelColumn: "Part",
                    columnBindings: { r_ds: rdsId, c_fet: costFetId },
                  },
                  {
                    datasetId: sinkCsvId,
                    labelColumn: "Profile",
                    columnBindings: {
                      r_th_base: rthBaseId,
                      c_sink: costSinkId,
                    },
                  },
                ],
                continuousInputIds: [sinkWId],
                requirementIds: [tGateId],
                optimizeContinuous: true,
                includeLiveConstraints: true,
              },
            },
          ],
        },
        { x: 1650, y: 48 },
      );

      // Add Hot-Ambient 58°C corner scenario out of the box!
      s.saveScenario(
        "Hot-Ambient 58°C",
        [{ region: tAmbId, text: "t_amb = 58" }],
        { inherit: true },
      );
      return;
    }

    // drive-spar
    s.renameDocument("Electro-Thermal Drive & Spar Workbench");
    s.instantiatePhysicsBlock({
      templateId: "motor-thermal",
      prefix: "drive",
      name: "Motor & Thermal RC",
      at: { x: 40, y: 60 },
    });
    const spar = s.instantiatePhysicsBlock({
      templateId: "beam-stress",
      prefix: "spar",
      name: "Cantilever Spar Stress",
      at: { x: 450, y: 60 },
    });
    const gate = s.create({ x: 40, y: 380 });
    s.write(gate, "spar_safety_factor >= 1.5");
    s.createLiveView(
      {
        title: "Parametric Spar Cross-Section",
        width: 480,
        height: 310,
        columns: 1,
        panels: [
          {
            id: `panel-beam-${crypto.randomUUID().slice(0, 6)}`,
            title: "Box Spar Section (Live)",
            kind: "blueprint",
            blueprint: {
              preset: "beam-section",
              widthId: spar.inputs.width_m,
              heightId: spar.inputs.height_m,
              safetyFactorId: spar.outputs.safety_factor,
              wallFraction: 0.16,
            },
          },
        ],
      },
      { x: 860, y: 60 },
    );
  });
  return STARTER_WORKBENCHES.find((w) => w.id === id)?.title ?? id;
}
