import type { EngineClient } from "./client.ts";
import type { CaseStatus, Command, PlaneState, SymbolMeta } from "./generated/index.ts";

export const DEFAULT_PLANES: [PlaneState, PlaneState, PlaneState] = [
  { visible: true, opacity: 1 },
  { visible: true, opacity: 1 },
  { visible: true, opacity: 1 },
];

interface CardSpec {
  id: string;
  name: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  tags: string[];
  count?: number;
  tabs: Array<{ id: string; name: string; lines: string[] }>;
  symbols?: Record<string, SymbolMeta>;
}

function cardCmd(s: CardSpec): Command {
  return {
    op: "addCard",
    card: {
      id: s.id,
      name: s.name,
      revision: 0,
      bounds: { x: s.x, y: s.y, width: s.w ?? 292, height: s.h ?? 150 },
      planes: DEFAULT_PLANES,
      tags: s.tags,
      muted: false,
      count: s.count ?? 1,
      model: {
        tabs: s.tabs.map((t) => ({ id: t.id, name: t.name, fidelity: { kind: "equations" }, lines: t.lines })),
        activeTab: s.tabs[0].id,
        symbols: s.symbols ?? {},
        iterative: false,
      },
      markup: [],
      metadata: {},
    },
  };
}

function flowCmd(id: string, fromCard: string, fromSym: string, toCard: string, toSym: string): Command {
  return {
    op: "addLink",
    link: {
      id,
      kind: { type: "flow" },
      from: { anchor: "symbol", cardId: fromCard, symbol: fromSym },
      to: { anchor: "symbol", cardId: toCard, symbol: toSym },
      muted: false,
    },
  };
}

function caseCmd(
  id: string,
  name: string,
  status: CaseStatus,
  overrides: Record<string, string> = {},
  activeCounts: Record<string, number> = {},
  tabSelections: Record<string, string> = {},
  author?: string,
): Command {
  return {
    op: "upsertCase",
    case: {
      id,
      name,
      status,
      ...(author ? { author } : {}),
      kind: { kind: "overlay" },
      overrides,
      tabSelections,
      mutedCards: [],
      activeCounts,
      addedCards: [],
      addedLinks: [],
    },
  };
}

/**
 * Seeds a 4-card Lunar South Pole Base architecture study (4x Kilopower FSP +
 * Vertical Solar Array + 120 VDC Bus + Thermal Radiator + 3 Cases).
 */
export function seedLunarBase(engine: EngineClient): void {
  const cards: CardSpec[] = [
    {
      id: "fsp", name: "Kilopower FSP (4×)", x: 70, y: 120, h: 124, tags: ["power", "phase-1"], count: 4,
      tabs: [
        { id: "fsp-10", name: "10 kWe Baseline", lines: ["P_out = 10 ± 0.5 kW", "mass = 1500 kg"] },
        { id: "fsp-12", name: "12 kWe Uprated", lines: ["P_out = 12 ± 0.4 kW", "mass = 1650 kg"] },
      ],
      symbols: {
        P_out: { unit: "kW", scaleBy: "activeCount", lock: "tunable" },
        mass: { unit: "kg", rollup: "sum", scaleBy: "installedCount", lock: "tunable" },
      },
    },
    {
      id: "solar", name: "Vertical Solar Array", x: 70, y: 296, h: 146, tags: ["power", "phase-1"],
      tabs: [{ id: "vsa-15", name: "VSAT 15 kW", lines: ["sun_frac = 1", "P_out = 15 kW * sun_frac", "mass = 450 kg"] }],
      symbols: { mass: { unit: "kg", rollup: "sum", scaleBy: "none", lock: "tunable" } },
    },
    {
      id: "bus", name: "120 VDC Power Bus", x: 465, y: 168, w: 312, h: 168, tags: ["power", "habitat"],
      tabs: [{ id: "bus-v1", name: "Bus Balance", lines: ["P_load = 34 kW", "Q_reject = 0.35 * P_bus", "P_net = P_bus - P_load", "P_bus >= P_load"] }],
      symbols: {
        P_bus: { unit: "kW", busOp: "sum", scaleBy: "none", lock: "sacred" },
        P_net: { unit: "kW", scaleBy: "none", lock: "tunable" },
      },
    },
    {
      id: "radiator", name: "Thermal Radiator", x: 880, y: 158, w: 312, h: 186, tags: ["thermal", "phase-1"],
      tabs: [{ id: "rad-v1", name: "Deployable Wing", lines: ["T_rad = 330 K", "q_flux = 420 W/m^2", "A_rad = Q_reject / q_flux", "mass = A_rad * 7.5 kg/m^2", "A_rad <= 55 m^2"] }],
      symbols: {
        Q_reject: { unit: "kW", scaleBy: "none", lock: "tunable" },
        mass: { unit: "kg", rollup: "sum", scaleBy: "none", lock: "tunable" },
      },
    },
  ];

  engine.dispatch({
    expectedRevision: engine.revision(),
    summary: "Seed Lunar South Pole Base trade study",
    commands: [
      ...cards.map(cardCmd),
      flowCmd("l1", "fsp", "P_out", "bus", "P_bus"),
      flowCmd("l2", "solar", "P_out", "bus", "P_bus"),
      flowCmd("l3", "bus", "Q_reject", "radiator", "Q_reject"),
      caseCmd("nominal", "Nominal", "adopted"),
      caseCmd("night-n1", "336h Night + Reactor-Out", "draft", { "solar.sun_frac": "0" }, { fsp: 3 }),
      caseCmd("uprated-night", "Uprated 12kWe (Night N-1)", "proposed", { "solar.sun_frac": "0" }, { fsp: 3 }, { fsp: "fsp-12" }, "agent"),
    ],
  });
}

/**
 * Seeds a complex 22-card, 5-subsystem, 24-link Lunar South Pole Outpost
 * architecture for stress-testing semantic zoom, subsystem hulls, and auto-organize.
 */
export function seedFullOutpost(engine: EngineClient): void {
  const mk = (
    id: string, name: string, x: number, y: number, tag: string, tab: string, lines: string[],
    count = 1, symbols?: Record<string, SymbolMeta>,
  ): CardSpec => ({
    id, name, x, y, tags: [tag], count, tabs: [{ id: `${id}-t1`, name: tab, lines }], symbols,
  });

  const specs: CardSpec[] = [
    // POWER (5)
    mk("pwr-fsp", "Kilopower FSP (4×)", 40, 60, "power", "10 kWe Unit", ["P_out = 10 ± 0.4 kW", "Q_core = 30 kW", "mass = 1500 kg"], 4, {
      P_out: { unit: "kW", scaleBy: "activeCount", lock: "tunable" },
      Q_core: { unit: "kW", scaleBy: "activeCount", lock: "tunable" },
      mass: { unit: "kg", rollup: "sum", scaleBy: "installedCount", lock: "tunable" },
    }),
    mk("pwr-vsat", "Vertical Solar Towers (2×)", 40, 245, "power", "VSAT 12 kW", ["sun_frac = 1", "P_out = 12 kW * sun_frac", "mass = 420 kg"], 2, {
      P_out: { unit: "kW", scaleBy: "activeCount", lock: "tunable" },
      mass: { unit: "kg", rollup: "sum", scaleBy: "installedCount", lock: "tunable" },
    }),
    mk("pwr-batt", "Regenerative Fuel Cell", 40, 430, "power", "RFC Bank", ["P_discharge = 8 kW", "E_store = 2400 kWh", "mass = 980 kg"], 1, {
      mass: { unit: "kg", rollup: "sum", scaleBy: "none", lock: "tunable" },
    }),
    mk("pwr-pmad", "120 VDC Main PMAD Bus", 400, 150, "power", "Bus Balance", ["eta_bus = 0.94", "P_avail = P_gen * eta_bus", "Q_loss = P_gen * (1 - eta_bus)", "P_avail >= 48 kW"], 1, {
      P_gen: { unit: "kW", busOp: "sum", scaleBy: "none", lock: "sacred" },
    }),
    mk("pwr-pdu", "28 VDC Avionics PDU", 400, 365, "power", "Step-Down", ["P_av = 0.14 * P_in", "Q_pdu = 0.08 * P_av", "P_av >= 5.5 kW"], 1, {
      P_in: { unit: "kW", scaleBy: "none", lock: "tunable" },
    }),
    // ECLSS (5)
    mk("hab-shell", "Pressurized Habitat Core", 840, 40, "eclss", "4-Crew Module", ["crew = 4", "P_hab = 0.28 * P_in", "Q_met = crew * 0.14 kW", "P_hab >= 12 kW"], 1, { P_in: { unit: "kW", scaleBy: "none", lock: "tunable" } }),
    mk("hab-o2", "OGS Water Electrolysis", 1200, 40, "eclss", "O2 Loop", ["O2_gen = 0.84 kg * crew", "P_ogs = 2.6 kW", "O2_gen >= 3.2 kg"], 1, { crew: { scaleBy: "none", lock: "tunable" } }),
    mk("hab-co2", "CDRA CO2 Scrubber", 840, 235, "eclss", "4-Bed Zeolite", ["CO2_rem = 1.05 kg * crew", "Q_cdra = 1.8 kW", "CO2_rem >= 4.0 kg"], 1, { crew: { scaleBy: "none", lock: "tunable" } }),
    mk("hab-water", "WPA Water Recovery", 1200, 235, "eclss", "94% Closure", ["eta_rec = 0.94", "H2O_net = 18 kg * eta_rec", "H2O_net >= 16 kg"]),
    mk("hab-airlock", "EVA Dust-Tolerant Airlock", 1020, 425, "eclss", "Suitport", ["P_eva = 1.4 kW", "O2_loss = 0.12 kg", "O2_loss <= 0.25 kg"]),
    // THERMAL (4)
    mk("thm-loop", "Dual-Loop Ammonia ATCS", 1650, 60, "thermal", "Heat Bus", ["T_loop = 285 K", "P_pump = 1.2 kW", "Q_total <= 55 kW"], 1, { Q_total: { unit: "kW", busOp: "sum", scaleBy: "none", lock: "sacred" } }),
    mk("thm-hx", "Interloop Heat Exchanger", 1650, 255, "thermal", "Plate-Fin", ["eps_hx = 0.88", "Q_xfer = Q_in * eps_hx", "dT_hx = 8 K"], 1, { Q_in: { unit: "kW", scaleBy: "none", lock: "tunable" } }),
    mk("thm-rad", "Deployable Radiator Wings (2×)", 2010, 120, "thermal", "330 K Emissive", ["q_flux = 0.42 kW", "A_req = Q_rej / q_flux", "A_req <= 62"], 2, { Q_rej: { unit: "kW", scaleBy: "none", lock: "tunable" } }),
    mk("thm-mli", "Cryo MLI & Sunshield", 2010, 315, "thermal", "40-Layer", ["Q_leak = 0.65 kW", "mass = 185 kg", "Q_leak <= 1.0 kW"], 1, { mass: { unit: "kg", rollup: "sum", scaleBy: "none", lock: "tunable" } }),
    // ISRU (4)
    mk("isru-exc", "Regolith Excavator Rover (2×)", 840, 690, "isru", "Bucket Drum", ["m_reg = 120 kg", "P_exc = 3.2 kW", "m_reg >= 200 kg"], 2, {
      m_reg: { unit: "kg", scaleBy: "activeCount", lock: "tunable" },
      P_exc: { unit: "kW", scaleBy: "activeCount", lock: "tunable" },
    }),
    mk("isru-kiln", "Carbothermal Reduction Kiln", 1200, 690, "isru", "1650 C Reactor", ["yield_o2 = 0.14", "m_o2 = m_in * yield_o2", "Q_kiln = 14 kW", "m_o2 >= 30 kg"], 1, { m_in: { unit: "kg", scaleBy: "none", lock: "tunable" } }),
    mk("isru-liq", "LOX Cryocooler & Liquefier", 840, 895, "isru", "90 K Pulse-Tube", ["P_cryo = 6.5 kW", "Q_cryo = 7.8 kW", "T_lox = 90 K"]),
    mk("isru-tank", "Zero-Boiloff LOX Depot", 1200, 895, "isru", "20 t Tank", ["boiloff = 0.04 kg", "m_stored = m_o2 - boiloff", "m_stored >= 28 kg"], 1, { m_o2: { unit: "kg", scaleBy: "none", lock: "tunable" } }),
    // COMMS (4)
    mk("com-ka", "Ka-Band High-Gain Dish", 1650, 690, "comms", "Direct-to-Earth", ["P_tx = 0.25 kW", "rate_dl = 150", "rate_dl >= 100"]),
    mk("com-relay", "LunarNet Optical Relay", 2010, 690, "comms", "1550 nm Laser", ["P_opt = 0.18 kW", "rate_opt = 620", "rate_opt >= 500"]),
    mk("com-gnc", "PNT Timing & Beacon Array", 1650, 880, "comms", "CSAC Clock", ["P_pnt = 0.32 kW", "pos_err = 1.8 m", "pos_err <= 5 m"]),
    mk("com-fsw", "Fault-Tolerant Flight Comp", 2010, 880, "comms", "TMR Rad-Hard", ["P_fsw = 0.45 kW", "Q_av = 0.45 kW", "cpu_margin = 42", "cpu_margin >= 30"]),
  ];

  const links: Array<[string, string, string, string]> = [
    ["pwr-fsp", "P_out", "pwr-pmad", "P_gen"],
    ["pwr-vsat", "P_out", "pwr-pmad", "P_gen"],
    ["pwr-batt", "P_discharge", "pwr-pmad", "P_gen"],
    ["pwr-pmad", "P_avail", "pwr-pdu", "P_in"],
    ["pwr-pmad", "P_avail", "hab-shell", "P_in"],
    ["pwr-pmad", "Q_loss", "thm-loop", "Q_total"],
    ["pwr-pdu", "Q_pdu", "thm-loop", "Q_total"],
    ["hab-shell", "crew", "hab-o2", "crew"],
    ["hab-shell", "crew", "hab-co2", "crew"],
    ["hab-shell", "Q_met", "thm-loop", "Q_total"],
    ["hab-co2", "Q_cdra", "thm-loop", "Q_total"],
    ["thm-loop", "Q_total", "thm-hx", "Q_in"],
    ["thm-hx", "Q_xfer", "thm-rad", "Q_rej"],
    ["thm-mli", "Q_leak", "thm-loop", "Q_total"],
    ["isru-exc", "m_reg", "isru-kiln", "m_in"],
    ["isru-kiln", "m_o2", "isru-tank", "m_o2"],
    ["isru-kiln", "Q_kiln", "thm-loop", "Q_total"],
    ["isru-liq", "Q_cryo", "thm-loop", "Q_total"],
    ["pwr-pmad", "P_avail", "isru-kiln", "Q_kiln"],
    ["pwr-pdu", "P_av", "com-ka", "P_tx"],
    ["pwr-pdu", "P_av", "com-fsw", "P_fsw"],
    ["com-fsw", "Q_av", "thm-loop", "Q_total"],
    ["com-fsw", "P_fsw", "com-gnc", "P_pnt"],
    ["com-ka", "rate_dl", "com-relay", "rate_opt"],
  ];

  engine.dispatch({
    expectedRevision: engine.revision(),
    summary: "Seed 22-card 5-subsystem Lunar South Pole Outpost",
    commands: [
      ...specs.map(cardCmd),
      ...links.map(([fc, fs, tc, ts], i) => flowCmd(`ol-${i + 1}`, fc, fs, tc, ts)),
      caseCmd("nominal", "Nominal Day", "adopted"),
      caseCmd("night-eclipse", "336h Eclipse + FSP N-1", "draft", { "pwr-vsat.sun_frac": "0" }, { "pwr-fsp": 3, "isru-exc": 1 }),
    ],
  });
}
