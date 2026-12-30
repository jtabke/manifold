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

/**
 * Seeds a complex 22-card, 5-subsystem, 26-link Lunar South Pole Outpost
 * architecture for stress-testing semantic zoom, subsystem hulls, and
 * inter-subsystem flow bundling.
 */
export function seedFullOutpost(engine: EngineClient): void {
  type Spec = {
    id: string;
    name: string;
    x: number;
    y: number;
    tag: string;
    count?: number;
    tab: string;
    lines: string[];
    symbols?: Record<string, { unit?: string; busOp?: "sum"; rollup?: "sum"; scaleBy: "none" | "activeCount" | "installedCount"; lock: "tunable" | "sacred" }>;
  };

  const specs: Spec[] = [
    // === POWER SUBSYSTEM (5 cards, left column) ===
    {
      id: "pwr-fsp",
      name: "Kilopower FSP (4×)",
      x: 40, y: 60, tag: "power", count: 4, tab: "10 kWe Unit",
      lines: ["P_out = 10 ± 0.4 kW", "Q_core = 30 kW", "mass = 1500 kg"],
      symbols: {
        P_out: { unit: "kW", scaleBy: "activeCount", lock: "tunable" },
        Q_core: { unit: "kW", scaleBy: "activeCount", lock: "tunable" },
        mass: { unit: "kg", rollup: "sum", scaleBy: "installedCount", lock: "tunable" },
      },
    },
    {
      id: "pwr-vsat",
      name: "Vertical Solar Towers (2×)",
      x: 40, y: 245, tag: "power", count: 2, tab: "VSAT 12 kW",
      lines: ["sun_frac = 1", "P_out = 12 kW * sun_frac", "mass = 420 kg"],
      symbols: {
        P_out: { unit: "kW", scaleBy: "activeCount", lock: "tunable" },
        mass: { unit: "kg", rollup: "sum", scaleBy: "installedCount", lock: "tunable" },
      },
    },
    {
      id: "pwr-batt",
      name: "Regenerative Fuel Cell",
      x: 40, y: 430, tag: "power", count: 1, tab: "RFC Bank",
      lines: ["P_discharge = 8 kW", "E_store = 2400 kWh", "mass = 980 kg"],
      symbols: { mass: { unit: "kg", rollup: "sum", scaleBy: "none", lock: "tunable" } },
    },
    {
      id: "pwr-pmad",
      name: "120 VDC Main PMAD Bus",
      x: 400, y: 150, tag: "power", count: 1, tab: "Bus Balance",
      lines: ["eta_bus = 0.94", "P_avail = P_gen * eta_bus", "Q_loss = P_gen * (1 - eta_bus)", "P_avail >= 48 kW"],
      symbols: { P_gen: { unit: "kW", busOp: "sum", scaleBy: "none", lock: "sacred" } },
    },
    {
      id: "pwr-pdu",
      name: "28 VDC Avionics PDU",
      x: 400, y: 365, tag: "power", count: 1, tab: "Step-Down",
      lines: ["P_av = 0.14 * P_in", "Q_pdu = 0.08 * P_av", "P_av >= 5.5 kW"],
      symbols: { P_in: { unit: "kW", scaleBy: "none", lock: "tunable" } },
    },

    // === ECLSS / HABITAT SUBSYSTEM (5 cards, top-center) ===
    {
      id: "hab-shell",
      name: "Pressurized Habitat Core",
      x: 840, y: 40, tag: "eclss", count: 1, tab: "4-Crew Module",
      lines: ["crew = 4", "P_hab = 0.28 * P_in", "Q_met = crew * 0.14 kW", "P_hab >= 12 kW"],
      symbols: { P_in: { unit: "kW", scaleBy: "none", lock: "tunable" } },
    },
    {
      id: "hab-o2",
      name: "OGS Water Electrolysis",
      x: 1200, y: 40, tag: "eclss", count: 1, tab: "O2 Loop",
      lines: ["O2_gen = 0.84 kg * crew", "P_ogs = 2.6 kW", "O2_gen >= 3.2 kg"],
      symbols: { crew: { scaleBy: "none", lock: "tunable" } },
    },
    {
      id: "hab-co2",
      name: "CDRA CO2 Scrubber",
      x: 840, y: 235, tag: "eclss", count: 1, tab: "4-Bed Zeolite",
      lines: ["CO2_rem = 1.05 kg * crew", "Q_cdra = 1.8 kW", "CO2_rem >= 4.0 kg"],
      symbols: { crew: { scaleBy: "none", lock: "tunable" } },
    },
    {
      id: "hab-water",
      name: "WPA Water Recovery",
      x: 1200, y: 235, tag: "eclss", count: 1, tab: "94% Closure",
      lines: ["eta_rec = 0.94", "H2O_net = 18 kg * eta_rec", "H2O_net >= 16 kg"],
    },
    {
      id: "hab-airlock",
      name: "EVA Dust-Tolerant Airlock",
      x: 1020, y: 425, tag: "eclss", count: 1, tab: "Suitport",
      lines: ["P_eva = 1.4 kW", "O2_loss = 0.12 kg", "O2_loss <= 0.25 kg"],
    },

    // === THERMAL CONTROL SUBSYSTEM (4 cards, top-right) ===
    {
      id: "thm-loop",
      name: "Dual-Loop Ammonia ATCS",
      x: 1650, y: 60, tag: "thermal", count: 1, tab: "Heat Bus",
      lines: ["T_loop = 285 K", "P_pump = 1.2 kW", "Q_total <= 55 kW"],
      symbols: { Q_total: { unit: "kW", busOp: "sum", scaleBy: "none", lock: "sacred" } },
    },
    {
      id: "thm-hx",
      name: "Interloop Heat Exchanger",
      x: 1650, y: 255, tag: "thermal", count: 1, tab: "Plate-Fin",
      lines: ["eps_hx = 0.88", "Q_xfer = Q_in * eps_hx", "dT_hx = 8 K"],
      symbols: { Q_in: { unit: "kW", scaleBy: "none", lock: "tunable" } },
    },
    {
      id: "thm-rad",
      name: "Deployable Radiator Wings (2×)",
      x: 2010, y: 120, tag: "thermal", count: 2, tab: "330 K Emissive",
      lines: ["q_flux = 0.42 kW", "A_req = Q_rej / q_flux", "A_req <= 62"],
      symbols: { Q_rej: { unit: "kW", scaleBy: "none", lock: "tunable" } },
    },
    {
      id: "thm-mli",
      name: "Cryo MLI & Sunshield",
      x: 2010, y: 315, tag: "thermal", count: 1, tab: "40-Layer",
      lines: ["Q_leak = 0.65 kW", "mass = 185 kg", "Q_leak <= 1.0 kW"],
      symbols: { mass: { unit: "kg", rollup: "sum", scaleBy: "none", lock: "tunable" } },
    },

    // === ISRU PROPELLANT SUBSYSTEM (4 cards, bottom-center) ===
    {
      id: "isru-exc",
      name: "Regolith Excavator Rover (2×)",
      x: 840, y: 690, tag: "isru", count: 2, tab: "Bucket Drum",
      lines: ["m_reg = 120 kg", "P_exc = 3.2 kW", "m_reg >= 200 kg"],
      symbols: {
        m_reg: { unit: "kg", scaleBy: "activeCount", lock: "tunable" },
        P_exc: { unit: "kW", scaleBy: "activeCount", lock: "tunable" },
      },
    },
    {
      id: "isru-kiln",
      name: "Carbothermal Reduction Kiln",
      x: 1200, y: 690, tag: "isru", count: 1, tab: "1650 C Reactor",
      lines: ["yield_o2 = 0.14", "m_o2 = m_in * yield_o2", "Q_kiln = 14 kW", "m_o2 >= 30 kg"],
      symbols: { m_in: { unit: "kg", scaleBy: "none", lock: "tunable" } },
    },
    {
      id: "isru-liq",
      name: "LOX Cryocooler & Liquefier",
      x: 840, y: 895, tag: "isru", count: 1, tab: "90 K Pulse-Tube",
      lines: ["P_cryo = 6.5 kW", "Q_cryo = 7.8 kW", "T_lox = 90 K"],
    },
    {
      id: "isru-tank",
      name: "Zero-Boiloff LOX Depot",
      x: 1200, y: 895, tag: "isru", count: 1, tab: "20 t Tank",
      lines: ["boiloff = 0.04 kg", "m_stored = m_o2 - boiloff", "m_stored >= 28 kg"],
      symbols: { m_o2: { unit: "kg", scaleBy: "none", lock: "tunable" } },
    },

    // === COMMS & AVIONICS SUBSYSTEM (4 cards, bottom-right) ===
    {
      id: "com-ka",
      name: "Ka-Band High-Gain Dish",
      x: 1650, y: 690, tag: "comms", count: 1, tab: "Direct-to-Earth",
      lines: ["P_tx = 0.25 kW", "rate_dl = 150", "rate_dl >= 100"],
    },
    {
      id: "com-relay",
      name: "LunarNet Optical Relay",
      x: 2010, y: 690, tag: "comms", count: 1, tab: "1550 nm Laser",
      lines: ["P_opt = 0.18 kW", "rate_opt = 620", "rate_opt >= 500"],
    },
    {
      id: "com-gnc",
      name: "PNT Timing & Beacon Array",
      x: 1650, y: 880, tag: "comms", count: 1, tab: "CSAC Clock",
      lines: ["P_pnt = 0.32 kW", "pos_err = 1.8 m", "pos_err <= 5 m"],
    },
    {
      id: "com-fsw",
      name: "Fault-Tolerant Flight Comp",
      x: 2010, y: 880, tag: "comms", count: 1, tab: "TMR Rad-Hard",
      lines: ["P_fsw = 0.45 kW", "Q_av = 0.45 kW", "cpu_margin = 42", "cpu_margin >= 30"],
    },
  ];

  const links: Array<[string, string, string, string]> = [
    // Intra-Power
    ["pwr-fsp", "P_out", "pwr-pmad", "P_gen"],
    ["pwr-vsat", "P_out", "pwr-pmad", "P_gen"],
    ["pwr-batt", "P_discharge", "pwr-pmad", "P_gen"],
    ["pwr-pmad", "P_avail", "pwr-pdu", "P_in"],
    // Power -> ECLSS
    ["pwr-pmad", "P_avail", "hab-shell", "P_in"],
    // Power -> Thermal (waste heat)
    ["pwr-pmad", "Q_loss", "thm-loop", "Q_total"],
    ["pwr-pdu", "Q_pdu", "thm-loop", "Q_total"],
    // Intra-ECLSS
    ["hab-shell", "crew", "hab-o2", "crew"],
    ["hab-shell", "crew", "hab-co2", "crew"],
    // ECLSS -> Thermal
    ["hab-shell", "Q_met", "thm-loop", "Q_total"],
    ["hab-co2", "Q_cdra", "thm-loop", "Q_total"],
    // Intra-Thermal
    ["thm-loop", "Q_total", "thm-hx", "Q_in"],
    ["thm-hx", "Q_xfer", "thm-rad", "Q_rej"],
    ["thm-mli", "Q_leak", "thm-loop", "Q_total"],
    // Intra-ISRU
    ["isru-exc", "m_reg", "isru-kiln", "m_in"],
    ["isru-kiln", "m_o2", "isru-tank", "m_o2"],
    // ISRU -> Thermal
    ["isru-kiln", "Q_kiln", "thm-loop", "Q_total"],
    ["isru-liq", "Q_cryo", "thm-loop", "Q_total"],
    // Power -> ISRU & Comms
    ["pwr-pmad", "P_avail", "isru-kiln", "Q_kiln"],
    ["pwr-pdu", "P_av", "com-ka", "P_tx"],
    ["pwr-pdu", "P_av", "com-fsw", "P_fsw"],
    // Comms -> Thermal
    ["com-fsw", "Q_av", "thm-loop", "Q_total"],
    // Intra-Comms
    ["com-fsw", "P_fsw", "com-gnc", "P_pnt"],
    ["com-ka", "rate_dl", "com-relay", "rate_opt"],
  ];

  engine.dispatch({
    expectedRevision: engine.revision(),
    summary: "Seed 22-card 5-subsystem Lunar South Pole Outpost",
    commands: [
      ...specs.map((s) => ({
        op: "addCard" as const,
        card: {
          id: s.id,
          name: s.name,
          revision: 0,
          bounds: { x: s.x, y: s.y, width: 292, height: 150 },
          planes: DEFAULT_PLANES,
          tags: [s.tag],
          muted: false,
          count: s.count ?? 1,
          model: {
            tabs: [{ id: `${s.id}-t1`, name: s.tab, fidelity: { kind: "equations" as const }, lines: s.lines }],
            activeTab: `${s.id}-t1`,
            symbols: s.symbols ?? {},
            iterative: false,
          },
          markup: [],
          metadata: {},
        },
      })),
      ...links.map(([fromCard, fromSym, toCard, toSym], idx) => ({
        op: "addLink" as const,
        link: {
          id: `ol-${idx + 1}`,
          kind: { type: "flow" as const },
          from: { anchor: "symbol" as const, cardId: fromCard, symbol: fromSym },
          to: { anchor: "symbol" as const, cardId: toCard, symbol: toSym },
          muted: false,
        },
      })),
      {
        op: "upsertCase",
        case: {
          id: "nominal",
          name: "Nominal Day",
          status: "adopted",
          kind: { kind: "overlay" },
          overrides: {},
          tabSelections: {},
          mutedCards: [],
          activeCounts: {},
          addedCards: [],
          addedLinks: [],
        },
      },
      {
        op: "upsertCase",
        case: {
          id: "night-eclipse",
          name: "336h Eclipse + FSP N-1",
          status: "draft",
          kind: { kind: "overlay" },
          overrides: { "pwr-vsat.sun_frac": "0" },
          tabSelections: {},
          mutedCards: [],
          activeCounts: { "pwr-fsp": 3, "isru-exc": 1 },
          addedCards: [],
          addedLinks: [],
        },
      },
    ],
  });
}
