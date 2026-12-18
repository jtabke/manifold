/** 1-Click Starter Engineering Workbenches built purely from Manifold's
 * validated scoped Physics Block Library, live 2D Blueprints, and Mission
 * Timeline strips. Zero mock data; every template is immediately editable,
 * undoable, and closed-loop ready. */
import type { RegionSession } from "./document.ts";

export type StarterWorkbenchId = "evtol-trade" | "rocket-stages" | "drive-spar";

export type StarterWorkbenchMeta = {
  id: StarterWorkbenchId;
  title: string;
  subtitle: string;
  badge: string;
};

export const STARTER_WORKBENCHES: readonly StarterWorkbenchMeta[] = [
  {
    id: "evtol-trade",
    title: "eVTOL / Drone Trade",
    subtitle: "Hover + Cruise + Multi-Arch Energy + 2D CAD Blueprint + Mission",
    badge: "Aerospace",
  },
  {
    id: "rocket-stages",
    title: "2-Stage Rocket Δv",
    subtitle: "Scoped Stage 1 + Stage 2 side-by-side + Orbital Δv Gate",
    badge: "Propulsion",
  },
  {
    id: "drive-spar",
    title: "Drive + Spar CAD",
    subtitle: "Motor Thermal RC + Cantilever Spar + 2D Beam Cross-Section",
    badge: "Structures",
  },
];

export function populateStarterWorkbench(
  session: RegionSession,
  id: StarterWorkbenchId,
) {
  session.atomic((s) => {
    if (id === "evtol-trade") {
      s.renameDocument("eVTOL Multi-Architecture Workbench");
      const hover = s.instantiatePhysicsBlock({
        templateId: "rotor-hover",
        prefix: "hover",
        name: "Rotor Hover Physics",
        at: { x: 40, y: 60 },
      });
      const cruise = s.instantiatePhysicsBlock({
        templateId: "wing-cruise",
        prefix: "cruise",
        name: "Fixed-Wing Cruise",
        bindings: { gross_mass: hover.inputs.gross_mass },
        at: { x: 40, y: 440 },
      });
      const eTotalId = s.create({ x: 440, y: 60 });
      s.write(eTotalId, "e_total = (hover_e_hover + cruise_e_cruise) * 1.15");
      s.setResultDisplayUnit(eTotalId, "Wh");

      s.instantiatePhysicsBlock({
        templateId: "energy-store",
        prefix: "energy",
        name: "Energy Store (Multi-Arch)",
        bindings: {
          e_mission: eTotalId,
          p_peak: hover.outputs.p_hover,
        },
        at: { x: 440, y: 150 },
      });

      s.createLiveView(
        {
          title: "Parametric 2D Aircraft Blueprint",
          width: 580,
          height: 430,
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
        { x: 1020, y: 60 },
      );

      s.createLiveView(
        {
          title: "Chained Mission Timeline · Transient SoC / V / Thermal",
          width: 820,
          height: 440,
          columns: 1,
          panels: [
            {
              id: `panel-mis-${crypto.randomUUID().slice(0, 6)}`,
              title: "5-Segment VTOL Mission",
              kind: "mission",
              mission: {
                energyStore: "battery",
                massId: hover.inputs.gross_mass,
                capacityWhId: eTotalId,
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
                    payloadDropKg: 60,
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
        { x: 1020, y: 520 },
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
