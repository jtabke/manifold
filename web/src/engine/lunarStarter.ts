import type { EngineClient } from "./client.ts";
import type { PlaneState } from "./generated/index.ts";

export const DEFAULT_PLANES: [PlaneState, PlaneState, PlaneState] = [
  { visible: true, opacity: 1 },
  { visible: true, opacity: 1 },
  { visible: true, opacity: 1 },
];

/**
 * Seeds a real Lunar South Pole Base architecture study (4x Kilopower FSP +
 * Vertical Solar Array + 120 VDC Bus + Thermal Radiator + 3 Cases).
 */
export function seedLunarBase(engine: EngineClient): void {
  engine.dispatch({
    expectedRevision: engine.revision(),
    summary: "Seed Lunar South Pole Base trade study",
    commands: [
      {
        op: "addCard",
        card: {
          id: "fsp",
          name: "Kilopower FSP (4×)",
          revision: 0,
          bounds: { x: 70, y: 120, width: 292, height: 124 },
          planes: DEFAULT_PLANES,
          tags: ["power", "phase-1"],
          muted: false,
          count: 4,
          model: {
            tabs: [
              {
                id: "fsp-10",
                name: "10 kWe Baseline",
                fidelity: { kind: "equations" },
                lines: ["P_out = 10 ± 0.5 kW", "mass = 1500 kg"],
              },
              {
                id: "fsp-12",
                name: "12 kWe Uprated",
                fidelity: { kind: "equations" },
                lines: ["P_out = 12 ± 0.4 kW", "mass = 1650 kg"],
              },
            ],
            activeTab: "fsp-10",
            symbols: {
              P_out: { unit: "kW", scaleBy: "activeCount", lock: "tunable" },
              mass: { unit: "kg", rollup: "sum", scaleBy: "installedCount", lock: "tunable" },
            },
            iterative: false,
          },
          markup: [],
          metadata: {},
        },
      },
      {
        op: "addCard",
        card: {
          id: "solar",
          name: "Vertical Solar Array",
          revision: 0,
          bounds: { x: 70, y: 296, width: 292, height: 146 },
          planes: DEFAULT_PLANES,
          tags: ["power", "phase-1"],
          muted: false,
          count: 1,
          model: {
            tabs: [
              {
                id: "vsa-15",
                name: "VSAT 15 kW",
                fidelity: { kind: "equations" },
                lines: ["sun_frac = 1", "P_out = 15 kW * sun_frac", "mass = 450 kg"],
              },
            ],
            activeTab: "vsa-15",
            symbols: {
              mass: { unit: "kg", rollup: "sum", scaleBy: "none", lock: "tunable" },
            },
            iterative: false,
          },
          markup: [],
          metadata: {},
        },
      },
      {
        op: "addCard",
        card: {
          id: "bus",
          name: "120 VDC Power Bus",
          revision: 0,
          bounds: { x: 465, y: 168, width: 312, height: 168 },
          planes: DEFAULT_PLANES,
          tags: ["power", "habitat"],
          muted: false,
          count: 1,
          model: {
            tabs: [
              {
                id: "bus-v1",
                name: "Bus Balance",
                fidelity: { kind: "equations" },
                lines: [
                  "P_load = 34 kW",
                  "Q_reject = 0.35 * P_bus",
                  "P_net = P_bus - P_load",
                  "P_bus >= P_load",
                ],
              },
            ],
            activeTab: "bus-v1",
            symbols: {
              P_bus: { unit: "kW", busOp: "sum", scaleBy: "none", lock: "sacred" },
              P_net: { unit: "kW", scaleBy: "none", lock: "tunable" },
            },
            iterative: false,
          },
          markup: [],
          metadata: {},
        },
      },
      {
        op: "addCard",
        card: {
          id: "rad",
          name: "Thermal Radiator",
          revision: 0,
          bounds: { x: 895, y: 158, width: 316, height: 190 },
          planes: DEFAULT_PLANES,
          tags: ["thermal", "habitat"],
          muted: false,
          count: 1,
          model: {
            tabs: [
              {
                id: "deployable",
                name: "Deployable Wing",
                fidelity: { kind: "equations" },
                lines: [
                  "T_rad = 330 K",
                  "q_flux = 420 W/m^2",
                  "A_rad = Q_reject / q_flux",
                  "mass = A_rad * 7.5 kg/m^2",
                  "A_rad <= 55 m^2",
                ],
              },
            ],
            activeTab: "deployable",
            symbols: {
              A_rad: { unit: "m^2", scaleBy: "none", lock: "tunable" },
              mass: { unit: "kg", rollup: "sum", scaleBy: "none", lock: "tunable" },
            },
            iterative: false,
          },
          markup: [],
          metadata: {},
        },
      },
      {
        op: "addLink",
        link: {
          id: "l-fsp-bus",
          from: { anchor: "symbol", cardId: "fsp", symbol: "P_out" },
          to: { anchor: "symbol", cardId: "bus", symbol: "P_bus" },
          kind: { type: "flow" },
          muted: false,
          waypoints: [],
        },
      },
      {
        op: "addLink",
        link: {
          id: "l-solar-bus",
          from: { anchor: "symbol", cardId: "solar", symbol: "P_out" },
          to: { anchor: "symbol", cardId: "bus", symbol: "P_bus" },
          kind: { type: "flow" },
          muted: false,
          waypoints: [],
        },
      },
      {
        op: "addLink",
        link: {
          id: "l-bus-rad",
          from: { anchor: "symbol", cardId: "bus", symbol: "Q_reject" },
          to: { anchor: "symbol", cardId: "rad", symbol: "Q_reject" },
          kind: { type: "flow" },
          muted: false,
          waypoints: [],
        },
      },
      {
        op: "upsertCase",
        case: {
          id: "night-n1",
          name: "336h Night + Reactor-Out",
          status: "draft",
          kind: { kind: "overlay" },
          overrides: { "solar.sun_frac": "0" },
          tabSelections: {},
          mutedCards: [],
          activeCounts: { fsp: 3 },
          addedCards: [],
          addedLinks: [],
        },
      },
      {
        op: "upsertCase",
        case: {
          id: "uprated-night",
          name: "Uprated 12kWe (Night N-1)",
          status: "proposed",
          author: "agent",
          kind: { kind: "overlay" },
          overrides: { "solar.sun_frac": "0" },
          tabSelections: { fsp: "fsp-12" },
          mutedCards: [],
          activeCounts: { fsp: 3 },
          addedCards: [],
          addedLinks: [],
        },
      },
    ],
  });
}
