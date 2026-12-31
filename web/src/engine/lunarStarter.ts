import type { EngineClient } from "./client.ts";
import type { CaseStatus, Command, DataLayer, PlaneState, SequenceStep, SymbolMeta } from "./generated/index.ts";

const DEFAULT_PLANES: [PlaneState, PlaneState, PlaneState] = [
  { visible: true, opacity: 1 },
  { visible: true, opacity: 1 },
  { visible: true, opacity: 1 },
];

type TabSpec = { id: string; name: string; lines: string[] };
interface CardSpec {
  id: string;
  name: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  tags: string[];
  count?: number;
  tabs: TabSpec[];
  symbols?: Record<string, SymbolMeta>;
  data?: DataLayer;
}

const meta = (unit?: string, opts?: Partial<SymbolMeta>): SymbolMeta => ({
  ...(unit ? { unit } : {}),
  scaleBy: "none",
  lock: "tunable",
  ...opts,
});

const radLines = (tRad: number, eps: string, density: number, areaSym: string, limit: number): string[] => [
  `T_rad = ${tRad} K`,
  "T_sink = 120 K",
  `eps = ${eps}`,
  "q_flux = eps * 5.670374e-8 W/(m^2*K^4) * (T_rad^4 - T_sink^4)",
  `${areaSym} = Q_${areaSym === "A_rad" ? "reject" : "rej"} / q_flux`,
  `mass = ${areaSym} * ${density} kg/m^2`,
  `${areaSym} <= ${limit} m^2`,
];

const mk = (
  id: string, name: string, x: number, y: number, tags: string | string[],
  tabs: TabSpec[] | [string, string[]],
  opts?: { count?: number; symbols?: Record<string, SymbolMeta>; w?: number; h?: number; data?: DataLayer },
): CardSpec => ({
  id, name, x, y, w: opts?.w, h: opts?.h, count: opts?.count, symbols: opts?.symbols, data: opts?.data,
  tags: Array.isArray(tags) ? tags : [tags],
  tabs: Array.isArray(tabs[0]) || typeof tabs[0] === "string"
    ? [{ id: `${id}-t1`, name: tabs[0] as string, lines: tabs[1] as string[] }]
    : (tabs as TabSpec[]),
});

function cardCmd(s: CardSpec): Command {
  return {
    op: "addCard",
    card: {
      id: s.id, name: s.name, revision: 0,
      bounds: { x: s.x, y: s.y, width: s.w ?? 292, height: s.h ?? 150 },
      planes: DEFAULT_PLANES, tags: s.tags, muted: false, count: s.count ?? 1,
      model: {
        tabs: s.tabs.map((t) => ({ id: t.id, name: t.name, fidelity: { kind: "equations" }, lines: t.lines })),
        activeTab: s.tabs[0].id,
        symbols: s.symbols ?? {},
        iterative: false,
      },
      ...(s.data ? { data: s.data } : {}),
      markup: [], metadata: {},
    },
  };
}

const flowCmd = (id: string, fc: string, fs: string, tc: string, ts: string): Command => ({
  op: "addLink",
  link: {
    id, kind: { type: "flow" }, muted: false,
    from: { anchor: "symbol", cardId: fc, symbol: fs },
    to: { anchor: "symbol", cardId: tc, symbol: ts },
  },
});

const caseCmd = (
  id: string, name: string, status: CaseStatus, overrides: Record<string, string> = {},
  activeCounts: Record<string, number> = {}, tabSelections: Record<string, string> = {}, author?: string,
): Command => ({
  op: "upsertCase",
  case: {
    id, name, status, ...(author ? { author } : {}), kind: { kind: "overlay" },
    overrides, tabSelections, mutedCards: [], activeCounts, addedCards: [], addedLinks: [],
  },
});

const seqCaseCmd = (id: string, name: string, steps: SequenceStep[], status: CaseStatus = "draft"): Command => ({
  op: "upsertCase",
  case: {
    id, name, status, kind: { kind: "sequence", steps },
    overrides: {}, tabSelections: {}, mutedCards: [], activeCounts: {}, addedCards: [], addedLinks: [],
  },
});

function seedDoc(engine: EngineClient, summary: string, cards: CardSpec[], commands: Command[]): void {
  engine.dispatch({ expectedRevision: engine.revision(), summary, commands: [...cards.map(cardCmd), ...commands] });
}

/** 4-card Lunar South Pole Base architecture study (FSP + Solar + Bus + Radiator + 3 Cases). */
export function seedLunarBase(engine: EngineClient): void {
  const massSum = meta("kg", { rollup: "sum" });
  const cards: CardSpec[] = [
    mk("fsp", "Kilopower FSP (4×)", 70, 110, ["power", "phase-1"], [
      { id: "fsp-10", name: "10 kWe Baseline", lines: ["P_out = 10 ± 0.5 kW", "mass = 1500 kg"] },
      { id: "fsp-12", name: "12 kWe Uprated", lines: ["P_out = 12 ± 0.4 kW", "mass = 1650 kg"] },
    ], {
      h: 132, count: 4,
      symbols: { P_out: meta("kW", { scaleBy: "activeCount" }), mass: meta("kg", { rollup: "sum", scaleBy: "installedCount" }) },
    }),
    mk("solar", "Vertical Solar Array", 70, 296, ["power", "phase-1"], [
      { id: "vsa-15", name: "VSAT 15 kW", lines: ["sun_frac = 1", "P_peak = 15 ± 0.6 kW", "P_out = P_peak * sun_frac", "mass = 450 kg"] },
      { id: "vsa-22", name: "VSAT 22 kW Wing", lines: ["sun_frac = 1", "P_peak = 22 ± 0.8 kW", "P_out = P_peak * sun_frac", "mass = 640 kg"] },
    ], { h: 164, symbols: { P_out: meta("kW"), mass: massSum } }),
    mk("bus", "120 VDC Power Bus", 465, 156, ["power", "habitat"], [{
      id: "bus-v1", name: "Bus Balance",
      lines: ["eta_bus = 0.94 ± 0.015", "P_load = 31 kW", "P_avail = P_bus * eta_bus", "Q_reject = 0.35 * P_bus", "P_net = P_avail - P_load", "P_avail >= P_load"],
    }], {
      w: 320, h: 196,
      symbols: { P_bus: meta("kW", { busOp: "sum", lock: "sacred" }), eta_bus: meta(undefined, { lock: "sacred" }), P_load: meta("kW"), P_net: meta("kW") },
    }),
    mk("radiator", "Thermal Radiator", 880, 136, ["thermal", "phase-1"], [
      { id: "rad-v1", name: "Deployable Wing", lines: radLines(330, "0.88 ± 0.03", 7.5, "A_rad", 55) },
      { id: "rad-cc", name: "Carbon-Carbon 370 K", lines: radLines(370, "0.90 ± 0.02", 14.5, "A_rad", 55) },
      { id: "rad-lite", name: "Ultralight 310 K", lines: radLines(310, "0.85 ± 0.03", 4.8, "A_rad", 55) },
    ], { w: 344, h: 232, symbols: { Q_reject: meta("kW"), T_rad: meta("K"), eps: meta(), mass: massSum } }),
  ];

  seedDoc(engine, "Seed Lunar South Pole Base trade study", cards, [
    flowCmd("l1", "fsp", "P_out", "bus", "P_bus"),
    flowCmd("l2", "solar", "P_out", "bus", "P_bus"),
    flowCmd("l3", "bus", "Q_reject", "radiator", "Q_reject"),
    caseCmd("nominal", "Nominal", "adopted"),
    caseCmd("night-n1", "336h Night + Reactor-Out", "draft", { "solar.sun_frac": "0" }, { fsp: 3 }),
    caseCmd("uprated-night", "Uprated 12kWe (Night N-1)", "proposed", { "solar.sun_frac": "0" }, { fsp: 3 }, { fsp: "fsp-12" }, "agent"),
    seqCaseCmd("lunar-cycle", "28-Day Cycle", [
      { caseId: "phase-dawn", durationS: 72 * 3600, label: "Dawn Warmup" },
      { caseId: "nominal", durationS: 264 * 3600, label: "Midday Peak" },
      { caseId: "phase-eclipse", durationS: 240 * 3600, label: "Eclipse Nominal" },
      { caseId: "night-n1", durationS: 96 * 3600, label: "Eclipse N-1 Fault" },
    ]),
    caseCmd("phase-dawn", "Dawn Warmup", "draft", { "solar.sun_frac": "0.5", "bus.P_load": "24 kW" }),
    caseCmd("phase-eclipse", "Eclipse Nominal", "draft", { "solar.sun_frac": "0" }),
  ]);
}

/** 22-card, 5-subsystem Lunar South Pole Outpost architecture for semantic zoom & Pareto exploration. */
export function seedFullOutpost(engine: EngineClient): void {
  const massSum = meta("kg", { rollup: "sum" });
  const massInst = meta("kg", { rollup: "sum", scaleBy: "installedCount" });
  const m = (
    id: string, name: string, x: number, y: number, tag: string, tab: string, lines: string[],
    count = 1, symbols?: Record<string, SymbolMeta>, w?: number, h?: number,
  ) => mk(id, name, x, y, tag, [tab, lines], { count, symbols: { mass: massSum, ...symbols }, w, h });

  const specs: CardSpec[] = [
    // POWER (5)
    m("pwr-fsp", "Kilopower FSP (4×)", 40, 60, "power", "10 kWe Unit", ["P_out = 10 ± 0.4 kW", "Q_core = 30 kW", "mass = 1500 kg"], 4,
      { P_out: meta("kW", { scaleBy: "activeCount" }), Q_core: meta("kW", { scaleBy: "activeCount" }), mass: massInst }),
    m("pwr-vsat", "Vertical Solar Towers (2×)", 40, 245, "power", "VSAT 12 kW", ["sun_frac = 1", "P_out = 12 kW * sun_frac", "mass = 420 kg"], 2,
      { P_out: meta("kW", { scaleBy: "activeCount" }), mass: massInst }),
    m("pwr-batt", "Regenerative Fuel Cell", 40, 430, "power", "RFC Bank", ["P_discharge = 8 kW", "E_store = 2400 kWh", "mass = 980 kg"]),
    m("pwr-pmad", "120 VDC Main PMAD Bus", 400, 150, "power", "Bus Balance",
      ["eta_bus = 0.94 ± 0.015", "P_avail = P_gen * eta_bus", "Q_loss = P_gen * (1 - eta_bus)", "mass = 320 kg", "P_avail >= 48 kW"],
      1, { P_gen: meta("kW", { busOp: "sum", lock: "sacred" }) }, 310, 176),
    m("pwr-pdu", "28 VDC Avionics PDU", 400, 365, "power", "Step-Down",
      ["P_av = 0.14 * P_in", "Q_pdu = 0.08 * P_av", "mass = 115 kg", "P_av >= 5.5 kW"], 1, { P_in: meta("kW") }),
    // ECLSS (5)
    m("hab-shell", "Pressurized Habitat Core", 840, 40, "eclss", "4-Crew Module",
      ["crew = 4", "P_hab = 0.28 * P_in", "Q_met = crew * 0.14 kW", "mass = 4200 kg", "P_hab >= 12 kW"], 1, { P_in: meta("kW") }, 300, 172),
    m("hab-o2", "OGS Water Electrolysis", 1200, 40, "eclss", "O2 Loop",
      ["O2_gen = 0.84 kg * crew", "P_ogs = 2.6 kW", "mass = 340 kg", "O2_gen >= 3.2 kg"], 1, { crew: meta() }),
    m("hab-co2", "CDRA CO2 Scrubber", 840, 235, "eclss", "4-Bed Zeolite",
      ["CO2_rem = 1.05 kg * crew", "Q_cdra = 1.8 kW", "mass = 260 kg", "CO2_rem >= 4.0 kg"], 1, { crew: meta() }),
    m("hab-water", "WPA Water Recovery", 1200, 235, "eclss", "94% Closure",
      ["eta_rec = 0.94", "H2O_net = 4.5 kg * crew * eta_rec", "Q_wpa = 0.9 kW", "mass = 310 kg", "H2O_net >= 16 kg"], 1, { crew: meta() }, 300, 172),
    m("hab-airlock", "EVA Dust-Tolerant Airlock", 1020, 425, "eclss", "Suitport",
      ["P_eva = 1.4 kW", "Q_eva = 0.6 kW", "O2_loss = 0.035 * O2_supply", "mass = 680 kg", "O2_loss <= 0.25 kg"], 1, { O2_supply: meta("kg") }, 300, 172),
    // THERMAL (4)
    m("thm-loop", "Dual-Loop Ammonia ATCS", 1650, 60, "thermal", "Heat Bus",
      ["T_loop = 285 K", "P_pump = 1.2 kW", "mass = 410 kg", "Q_total <= 55 kW"], 1, { Q_total: meta("kW", { busOp: "sum", lock: "sacred" }) }),
    m("thm-hx", "Interloop Heat Exchanger", 1650, 255, "thermal", "Plate-Fin",
      ["eps_hx = 0.88", "Q_xfer = Q_in * eps_hx", "dT_hx = 8 K", "mass = 195 kg"], 1, { Q_in: meta("kW") }),
    m("thm-rad", "Deployable Radiator Wings (2×)", 2010, 90, "thermal", "330 K Emissive",
      radLines(330, "0.88 ± 0.03", 6.5, "A_req", 62), 2, { Q_rej: meta("kW"), T_rad: meta("K") }, 344, 224),
    m("thm-mli", "Cryo MLI & Sunshield", 2010, 350, "thermal", "40-Layer", ["Q_leak = 0.65 kW", "mass = 185 kg", "Q_leak <= 1.0 kW"]),
    // ISRU (4)
    m("isru-exc", "Regolith Excavator Rover (2×)", 840, 690, "isru", "Bucket Drum", ["m_reg = 120 kg", "P_exc = 3.2 kW", "mass = 460 kg", "m_reg >= 100 kg"], 2,
      { m_reg: meta("kg", { scaleBy: "activeCount" }), P_exc: meta("kW", { scaleBy: "activeCount" }), mass: massInst }),
    m("isru-kiln", "Carbothermal Reduction Kiln", 1200, 690, "isru", "1650 C Reactor",
      ["yield_o2 = 0.14", "m_o2 = m_in * yield_o2", "Q_kiln = 14 kW", "mass = 780 kg", "m_o2 >= 30 kg"], 1, { m_in: meta("kg"), P_bus: meta("kW") }, 300, 172),
    m("isru-liq", "LOX Cryocooler & Liquefier", 840, 895, "isru", "90 K Pulse-Tube",
      ["eta_liq = 0.96", "m_lox = m_gas * eta_liq", "P_cryo = 6.5 kW", "Q_cryo = 7.8 kW", "T_lox = 90 K", "mass = 520 kg"], 1, { m_gas: meta("kg") }, 300, 186),
    m("isru-tank", "Zero-Boiloff LOX Depot", 1200, 895, "isru", "20 t Tank",
      ["boiloff = 0.04 kg", "m_stored = m_o2 - boiloff", "mass = 1150 kg", "m_stored >= 28 kg"], 1, { m_o2: meta("kg") }),
    // COMMS (4)
    m("com-ka", "Ka-Band High-Gain Dish", 1650, 690, "comms", "Direct-to-Earth",
      ["P_tx = 0.25 kW", "rate_dl = 150", "mass = 68 kg", "rate_dl >= 100"], 1, { P_bus: meta("kW") }),
    m("com-relay", "LunarNet Optical Relay", 2010, 690, "comms", "1550 nm Laser",
      ["P_opt = 0.18 kW", "rate_opt = 620", "rate_total = rate_opt + rate_dte", "mass = 52 kg", "rate_opt >= 500"], 1, { rate_dte: meta() }, 300, 172),
    m("com-gnc", "PNT Timing & Beacon Array", 1650, 880, "comms", "CSAC Clock",
      ["P_pnt = 0.32 kW", "pos_err = 1.8 m", "mass = 38 kg", "pos_err <= 5 m"], 1, { P_bus: meta("kW") }),
    m("com-fsw", "Fault-Tolerant Flight Comp", 2010, 880, "comms", "TMR Rad-Hard",
      ["P_fsw = 0.45 kW", "Q_av = P_fsw", "cpu_margin = 42", "mass = 45 kg", "cpu_margin >= 30"], 1, { P_bus: meta("kW") }, 300, 172),
  ];

  const links: Array<[string, string, string, string]> = [
    ["pwr-fsp", "P_out", "pwr-pmad", "P_gen"], ["pwr-vsat", "P_out", "pwr-pmad", "P_gen"],
    ["pwr-batt", "P_discharge", "pwr-pmad", "P_gen"], ["pwr-pmad", "P_avail", "pwr-pdu", "P_in"],
    ["pwr-pmad", "P_avail", "hab-shell", "P_in"], ["pwr-pmad", "P_avail", "isru-kiln", "P_bus"],
    ["pwr-pmad", "Q_loss", "thm-loop", "Q_total"], ["pwr-pdu", "Q_pdu", "thm-loop", "Q_total"],
    ["pwr-pdu", "P_av", "com-ka", "P_bus"], ["pwr-pdu", "P_av", "com-gnc", "P_bus"],
    ["pwr-pdu", "P_av", "com-fsw", "P_bus"], ["hab-shell", "crew", "hab-o2", "crew"],
    ["hab-shell", "crew", "hab-co2", "crew"], ["hab-shell", "crew", "hab-water", "crew"],
    ["hab-o2", "O2_gen", "hab-airlock", "O2_supply"], ["hab-shell", "Q_met", "thm-loop", "Q_total"],
    ["hab-co2", "Q_cdra", "thm-loop", "Q_total"], ["hab-water", "Q_wpa", "thm-loop", "Q_total"],
    ["hab-airlock", "Q_eva", "thm-loop", "Q_total"], ["thm-loop", "Q_total", "thm-hx", "Q_in"],
    ["thm-hx", "Q_xfer", "thm-rad", "Q_rej"], ["thm-mli", "Q_leak", "thm-loop", "Q_total"],
    ["isru-exc", "m_reg", "isru-kiln", "m_in"], ["isru-kiln", "m_o2", "isru-liq", "m_gas"],
    ["isru-liq", "m_lox", "isru-tank", "m_o2"], ["isru-kiln", "Q_kiln", "thm-loop", "Q_total"],
    ["isru-liq", "Q_cryo", "thm-loop", "Q_total"], ["com-fsw", "Q_av", "thm-loop", "Q_total"],
    ["com-ka", "rate_dl", "com-relay", "rate_dte"],
  ];

  seedDoc(engine, "Seed 22-card 5-subsystem Lunar South Pole Outpost", specs, [
    ...links.map(([fc, fs, tc, ts], i) => flowCmd(`ol-${i + 1}`, fc, fs, tc, ts)),
    caseCmd("nominal", "Nominal Day", "adopted"),
    caseCmd("night-eclipse", "336h Eclipse + FSP N-1", "draft",
      { "pwr-vsat.sun_frac": "0", "thm-rad.T_rad": "295 K" }, { "pwr-fsp": 3, "isru-exc": 1 }),
  ]);
}

/** 6-card Robotics Harmonic Actuator Drive trade study showcasing inline CSV lookup() & affine °C thermal stack. */
export function seedActuatorDrive(engine: EngineClient): void {
  const massG = meta("g", { rollup: "sum" });
  const busSyms = { V_bus: meta("V"), I_rms: meta("A"), f_sw: meta("kHz"), mass: massG };
  const stageLines = (part: string): string[] => [
    `R_ds = lookup("fet_cat", "${part}", "R_ds")`,
    `Q_g = lookup("fet_cat", "${part}", "Q_g")`,
    `cost = lookup("fet_cat", "${part}", "cost")`,
    `mass = lookup("fet_cat", "${part}", "mass")`,
    "I_gate = 0.25 A",
    "P_cond = 3 * I_rms^2 * R_ds",
    "P_sw = 0.5 * V_bus * I_rms * f_sw * (Q_g / I_gate)",
    "P_inv = P_cond + P_sw",
  ];
  const hsLines = (rTh: number, massVal: number): string[] => [
    "T_amb = 35 degC", `R_th = ${rTh} K/W`, "T_j = T_amb + P_loss * R_th", `mass = ${massVal} g`, "T_j <= 125 degC",
  ];

  const cards: CardSpec[] = [
    mk("fet_cat", "OTS Power Stage Catalog", 60, 70, "power-stage",
      [{ id: "cat-v1", name: "Catalog Info", lines: ["n_parts = 3", "V_rating = 80 V"] }], {
        w: 310, h: 144,
        data: {
          asset: "", keyColumn: "part",
          columns: [{ name: "part" }, { name: "R_ds", unit: "mOhm" }, { name: "Q_g", unit: "C" }, { name: "cost" }, { name: "mass", unit: "g" }],
          inlineCsv: [
            "part,R_ds [mOhm],Q_g [C],cost,mass [g]",
            "STD-FET,18.0,62e-9,4.50,24",
            "PRO-GaN,6.5,14e-9,14.80,16",
            "ULTRA-SiC,3.8,22e-9,26.00,19",
          ].join("\n"),
        },
      }),
    mk("bus-supply", "48V Bus & FOC Controller", 60, 265, "power-stage",
      [{ id: "bus-v1", name: "48V Nominal", lines: ["V_bus = 48 ± 2.4 V", "I_rms = 22 A", "f_sw = 40 kHz", "mass = 85 g"] }],
      { w: 310, h: 168, symbols: busSyms }),
    mk("inverter", "3-Phase Inverter Stage", 455, 120, "power-stage", [
      { id: "std-fet", name: "STD-FET", lines: stageLines("STD-FET") },
      { id: "pro-gan", name: "PRO-GaN", lines: stageLines("PRO-GaN") },
      { id: "ultra-sic", name: "ULTRA-SiC", lines: stageLines("ULTRA-SiC") },
    ], { w: 344, h: 228, symbols: { ...busSyms, cost: meta(undefined, { rollup: "sum" }) } }),
    mk("thermal", "Power Stage Thermal Stack", 880, 120, "thermal", [
      { id: "hs-al", name: "Al Extrusion 3.2 K/W", lines: hsLines(3.2, 95) },
      { id: "hs-cu", name: "Copper Plate 2.1 K/W", lines: hsLines(2.1, 165) },
    ], { w: 316, h: 186, symbols: { P_loss: meta("W"), R_th: meta("K/W"), mass: massG } }),
    mk("motor", "BLDC Winding & Torque", 455, 400, "electromechanical", [{
      id: "mot-v1", name: "Frameless Outrunner",
      lines: ["K_t = 0.115 Nm / (1 A)", "R_w = 0.18 ± 0.02 ohm", "T_motor = K_t * I_rms", "P_cu = 1.5 * I_rms^2 * R_w", "mass = 420 g"],
    }], { w: 344, h: 176, symbols: { I_rms: meta("A"), mass: massG } }),
    mk("gearbox", "100:1 Harmonic Drive", 880, 400, "electromechanical", [{
      id: "hd-100", name: "CSD-25 100:1",
      lines: ["ratio = 100", "eta_gear = 0.84 ± 0.02", "T_out = T_motor * ratio * eta_gear", "mass = 540 g", "T_out >= 180 Nm"],
    }], { w: 316, h: 176, symbols: { T_motor: meta("Nm"), mass: massG } }),
  ];

  const links: Array<[string, string, string, string]> = [
    ["fet_cat", "V_rating", "inverter", "V_rating"], ["bus-supply", "V_bus", "inverter", "V_bus"],
    ["bus-supply", "I_rms", "inverter", "I_rms"], ["bus-supply", "f_sw", "inverter", "f_sw"],
    ["inverter", "P_inv", "thermal", "P_loss"], ["bus-supply", "I_rms", "motor", "I_rms"],
    ["motor", "T_motor", "gearbox", "T_motor"],
  ];

  seedDoc(engine, "Seed Robotics Harmonic Actuator Drive trade study", cards, [
    ...links.map(([fc, fs, tc, ts], i) => flowCmd(`al-${i + 1}`, fc, fs, tc, ts)),
    caseCmd("nominal", "STD-FET (Baseline)", "adopted"),
    caseCmd("pro-gan", "PRO-GaN Upgrade", "proposed", {}, {}, { inverter: "pro-gan" }, "agent"),
    caseCmd("ultra-sic", "ULTRA-SiC Peak", "draft", { "bus-supply.I_rms": "28 A" }, {}, { inverter: "ultra-sic" }),
  ]);
}
