/** Locally scoped, instantiable engineering physics blocks, scoped model
 * duplication (with full polymorphic variant preservation), and non-overlapping
 * spatial auto-tidy layout. Every operation produces native Manifold equations
 * and NestedModels evaluated by one unified DAG + compiled Float64 kernel. */
import {
  parse,
  references,
  type Expression,
  type MathVersion,
} from "../notebook/math.ts";
import type { Page, Point, Region } from "./document.ts";
import { sameJson } from "./immutableJson.ts";
import {
  MODEL_ICONS,
  modelContents,
  type NestedModel,
  type SubsystemVariant,
} from "./models.ts";
import { PageEdit } from "./pageEdits.ts";
import { freeRegionPosition, positions } from "./pageLayout.ts";

function pageObstacles(page: Page) {
  const pos = positions(page);
  const hidden = new Set<string>();
  for (const m of page.models ?? []) {
    if (m.presentation?.folded) {
      for (const id of modelContents(page, m.members)) hidden.add(id);
    }
  }
  const boxes: { x: number; y: number; width: number; height: number }[] = [];
  for (const r of page.regions) {
    if (!r.liveView && hidden.has(r.id)) continue;
    const pt = pos[r.id];
    if (!pt) continue;
    boxes.push({
      x: pt.x,
      y: pt.y,
      width: r.liveView ? r.liveView.width : 580,
      height: r.liveView ? r.liveView.height + 180 : r.data ? 320 : 76,
    });
  }
  for (const m of page.models ?? []) {
    const mat = page.layout[m.id] ?? m.presentation?.at;
    if (m.presentation?.folded && mat) {
      boxes.push({
        x: mat.x,
        y: mat.y,
        width: 390,
        height: 290,
      });
    }
  }
  return boxes;
}

function nearestFreeBlockPosition(
  page: Page,
  preferred: readonly Point[],
  height = 290,
): Point {
  const obstacles = pageObstacles(page);
  let best = freeRegionPosition(preferred[0], height, obstacles);
  let bestDist = Math.hypot(best.x - preferred[0].x, best.y - preferred[0].y);
  for (const cand of preferred.slice(1)) {
    const pt = freeRegionPosition(cand, height, obstacles);
    const dist = Math.hypot(pt.x - preferred[0].x, pt.y - preferred[0].y);
    if (dist < bestDist) {
      best = pt;
      bestDist = dist;
    }
  }
  return best;
}
import { project } from "./worksheetProjection.ts";

export type PhysicsBlockPort = {
  symbol: string;
  label: string;
  defaultText: string;
  displayUnit?: string;
};

export type PhysicsBlockEquation = {
  symbol: string;
  text: string;
  displayUnit?: string;
};

export type PhysicsBlockVariantTemplate = {
  id: string;
  name: string;
  description: string;
  /** Map of local equation symbol -> full local equation text. */
  equations: Record<string, string>;
};

export type PhysicsBlockTemplate = {
  id: string;
  name: string;
  category: "Aerospace" | "Energy" | "Propulsion" | "Structures";
  summary: string;
  icon: (typeof MODEL_ICONS)[number];
  defaultPrefix: string;
  primaryOutput: string;
  inputs: PhysicsBlockPort[];
  equations: PhysicsBlockEquation[];
  outputs: string[];
  variants?: PhysicsBlockVariantTemplate[];
};

export const PHYSICS_BLOCK_LIBRARY: readonly PhysicsBlockTemplate[] = [
  {
    id: "rotor-hover",
    name: "Rotor Hover Physics",
    category: "Aerospace",
    summary:
      "Momentum-theory hover power, disk loading, and hover energy with coaxial variant",
    icon: "fan",
    defaultPrefix: "hover",
    primaryOutput: "p_hover",
    inputs: [
      {
        symbol: "gross_mass",
        label: "Gross mass",
        defaultText: "gross_mass = 125 kg",
      },
      {
        symbol: "disk_area",
        label: "Disk area",
        defaultText: "disk_area = 8.5 m^2",
      },
      {
        symbol: "rho",
        label: "Air density",
        defaultText: "rho = 1.225 kg/m^3",
      },
      {
        symbol: "hover_fm",
        label: "Figure of merit",
        defaultText: "hover_fm = 0.72",
      },
      {
        symbol: "prop_eta",
        label: "Drive efficiency",
        defaultText: "prop_eta = 0.78",
      },
      {
        symbol: "t_hover",
        label: "Hover duration",
        defaultText: "t_hover = 110 s",
      },
    ],
    equations: [
      {
        symbol: "disk_loading",
        text: "disk_loading = (gross_mass * 9.80665 m/s^2) / disk_area",
        displayUnit: "N/m^2",
      },
      {
        symbol: "p_hover",
        text: "p_hover = (gross_mass * 9.80665 m/s^2)^1.5 / (hover_fm * prop_eta * sqrt(2 * rho * disk_area))",
        displayUnit: "kW",
      },
      {
        symbol: "e_hover",
        text: "e_hover = p_hover * t_hover",
        displayUnit: "Wh",
      },
    ],
    outputs: ["p_hover", "e_hover", "disk_loading"],
    variants: [
      {
        id: "var-single",
        name: "Single / Tiltrotor",
        description: "Standard actuator-disk momentum theory hover power",
        equations: {
          p_hover:
            "p_hover = (gross_mass * 9.80665 m/s^2)^1.5 / (hover_fm * prop_eta * sqrt(2 * rho * disk_area))",
        },
      },
      {
        id: "var-coax",
        name: "Coaxial Rotor",
        description:
          "Coaxial dual-rotor interference factor (1.16× induced power, compact footprint)",
        equations: {
          p_hover:
            "p_hover = 1.16 * (gross_mass * 9.80665 m/s^2)^1.5 / (hover_fm * prop_eta * sqrt(2 * rho * disk_area))",
        },
      },
    ],
  },
  {
    id: "wing-cruise",
    name: "Fixed-Wing Cruise",
    category: "Aerospace",
    summary:
      "Lift-to-drag forward cruise power, flight time, and cruise energy budget",
    icon: "workflow",
    defaultPrefix: "cruise",
    primaryOutput: "p_cruise",
    inputs: [
      {
        symbol: "gross_mass",
        label: "Gross mass",
        defaultText: "gross_mass = 125 kg",
      },
      {
        symbol: "ld_cruise",
        label: "Cruise L/D",
        defaultText: "ld_cruise = 14",
      },
      {
        symbol: "v_cruise",
        label: "Cruise speed",
        defaultText: "v_cruise = 26 m/s",
      },
      {
        symbol: "range_m",
        label: "Cruise range",
        defaultText: "range_m = 14816 m",
      },
      {
        symbol: "prop_eta",
        label: "Propulsive eff",
        defaultText: "prop_eta = 0.80",
      },
      {
        symbol: "hotel_w",
        label: "Avionics hotel",
        defaultText: "hotel_w = 120 W",
      },
    ],
    equations: [
      {
        symbol: "p_cruise",
        text: "p_cruise = (gross_mass * 9.80665 m/s^2 * v_cruise) / (ld_cruise * prop_eta) + hotel_w",
        displayUnit: "kW",
      },
      {
        symbol: "t_cruise",
        text: "t_cruise = range_m / v_cruise",
        displayUnit: "s",
      },
      {
        symbol: "e_cruise",
        text: "e_cruise = p_cruise * t_cruise",
        displayUnit: "Wh",
      },
    ],
    outputs: ["p_cruise", "e_cruise", "t_cruise"],
  },
  {
    id: "energy-store",
    name: "Energy Store (Multi-Arch)",
    category: "Energy",
    summary:
      "Polymorphic energy storage sizing: swap live between Li-Ion Battery, Jet-A Fuel, and Series Hybrid",
    icon: "battery",
    defaultPrefix: "energy",
    primaryOutput: "m_energy",
    inputs: [
      {
        symbol: "e_mission",
        label: "Mission energy",
        defaultText: "e_mission = 1200 Wh",
      },
      {
        symbol: "p_peak",
        label: "Peak hover power",
        defaultText: "p_peak = 17 kW",
      },
      {
        symbol: "e_spec",
        label: "Pack Wh/kg",
        defaultText: "e_spec = 180 Wh/kg",
      },
      {
        symbol: "p_spec",
        label: "Pack W/kg",
        defaultText: "p_spec = 2200 W/kg",
      },
      {
        symbol: "fuel_lhv",
        label: "Fuel LHV",
        defaultText: "fuel_lhv = 12000 Wh/kg",
      },
      {
        symbol: "fuel_eta",
        label: "Thermal eff",
        defaultText: "fuel_eta = 0.24",
      },
      {
        symbol: "tank_base",
        label: "Tank hardware",
        defaultText: "tank_base = 0.55 kg",
      },
    ],
    equations: [
      {
        symbol: "m_energy_e",
        text: "m_energy_e = e_mission / e_spec",
        displayUnit: "kg",
      },
      {
        symbol: "m_energy_p",
        text: "m_energy_p = (1.15 * p_peak) / p_spec",
        displayUnit: "kg",
      },
      {
        symbol: "m_energy",
        text: "m_energy = max(m_energy_e, m_energy_p)",
        displayUnit: "kg",
      },
      {
        // Energy on board, which a power-limited pack can exceed the need for.
        symbol: "e_avail",
        text: "e_avail = m_energy * e_spec",
        displayUnit: "Wh",
      },
    ],
    outputs: ["m_energy", "m_energy_e", "m_energy_p", "e_avail"],
    variants: [
      {
        id: "var-battery",
        name: "Li-Ion Battery",
        description:
          "Dual energy-vs-C-rate sizing: max(E/e_spec, 1.15*P/p_spec)",
        equations: {
          m_energy_e: "m_energy_e = e_mission / e_spec",
          m_energy_p: "m_energy_p = (1.15 * p_peak) / p_spec",
          m_energy: "m_energy = max(m_energy_e, m_energy_p)",
          e_avail: "e_avail = m_energy * e_spec",
        },
      },
      {
        id: "var-jeta",
        name: "Jet-A Fuel",
        description: "Chemical fuel burn (LHV * thermal eff) + 8% tank mass",
        equations: {
          m_energy_e: "m_energy_e = e_mission / (fuel_lhv * fuel_eta)",
          m_energy_p: "m_energy_p = tank_base + 0.08 * m_energy_e",
          m_energy: "m_energy = m_energy_e + m_energy_p",
          e_avail: "e_avail = e_mission",
        },
      },
      {
        id: "var-hybrid",
        name: "Series Hybrid",
        description:
          "Jet-A cruise generator + high-C 5500 W/kg hover burst pack",
        equations: {
          m_energy_e:
            "m_energy_e = (0.7 * e_mission) / (fuel_lhv * fuel_eta) + tank_base",
          m_energy_p:
            "m_energy_p = max((0.35 * e_mission) / (155 Wh/kg), (1.15 * p_peak) / (5500 W/kg))",
          m_energy: "m_energy = m_energy_e + m_energy_p",
          e_avail: "e_avail = e_mission",
        },
      },
    ],
  },
  {
    id: "motor-thermal",
    name: "Motor & Thermal RC",
    category: "Propulsion",
    summary:
      "Electric drive mass, ohmic/core heat dissipation, and steady winding temperature",
    icon: "box",
    defaultPrefix: "drive",
    primaryOutput: "temp_steady",
    inputs: [
      {
        symbol: "p_shaft",
        label: "Shaft power",
        defaultText: "p_shaft = 17 kW",
      },
      {
        symbol: "motor_eta",
        label: "Motor+ESC eff",
        defaultText: "motor_eta = 0.91",
      },
      {
        symbol: "prop_p2w",
        label: "Drive kW/kg",
        defaultText: "prop_p2w = 4.5 kW/kg",
      },
      { symbol: "t_amb", label: "Ambient rise ref", defaultText: "t_amb = 25" },
      { symbol: "g_cool", label: "Thermal cond", defaultText: "g_cool = 24 W" },
    ],
    equations: [
      {
        symbol: "m_drive",
        text: "m_drive = (1.25 * p_shaft) / prop_p2w",
        displayUnit: "kg",
      },
      {
        symbol: "p_loss",
        text: "p_loss = p_shaft * (1 - motor_eta) / motor_eta",
        displayUnit: "W",
      },
      {
        symbol: "temp_steady",
        text: "temp_steady = t_amb + p_loss / g_cool",
      },
    ],
    outputs: ["temp_steady", "m_drive", "p_loss"],
    variants: [
      {
        id: "var-air",
        name: "Air-Cooled Outrunner",
        description: "Baseline forced-air BLDC outrunner & ESC thermal sizing",
        equations: {
          m_drive: "m_drive = (1.25 * p_shaft) / prop_p2w",
          temp_steady: "temp_steady = t_amb + p_loss / g_cool",
        },
      },
      {
        id: "var-axial",
        name: "Halbach Axial Flux",
        description:
          "High power-density Halbach motor (1.6x kW/kg, 1.35x cooling)",
        equations: {
          m_drive: "m_drive = (1.25 * p_shaft) / (1.6 * prop_p2w)",
          temp_steady: "temp_steady = t_amb + p_loss / (1.35 * g_cool)",
        },
      },
    ],
  },
  {
    id: "beam-stress",
    name: "Cantilever Spar Stress",
    category: "Structures",
    summary:
      "Root bending moment, outer-fiber bending stress, safety factor, and spar mass",
    icon: "scale",
    defaultPrefix: "spar",
    primaryOutput: "safety_factor",
    inputs: [
      { symbol: "load_n", label: "Tip load", defaultText: "load_n = 650 N" },
      { symbol: "span_m", label: "Half-span", defaultText: "span_m = 1.6 m" },
      {
        symbol: "width_m",
        label: "Spar width",
        defaultText: "width_m = 0.045 m",
      },
      {
        symbol: "height_m",
        label: "Spar depth",
        defaultText: "height_m = 0.065 m",
      },
      {
        symbol: "sigma_y",
        label: "Yield strength",
        defaultText: "sigma_y = 276000000 N/m^2",
      },
      {
        symbol: "rho_mat",
        label: "Material density",
        defaultText: "rho_mat = 2700 kg/m^3",
      },
    ],
    equations: [
      {
        symbol: "moment",
        text: "moment = load_n * span_m",
      },
      {
        symbol: "stress_max",
        text: "stress_max = (6 * moment) / (width_m * height_m^2)",
        displayUnit: "N/m^2",
      },
      {
        symbol: "safety_factor",
        text: "safety_factor = sigma_y / stress_max",
      },
      {
        symbol: "m_beam",
        text: "m_beam = rho_mat * width_m * height_m * span_m * 0.35",
        displayUnit: "kg",
      },
    ],
    outputs: ["safety_factor", "m_beam", "stress_max"],
    variants: [
      {
        id: "var-al6061",
        name: "6061-T6 Aluminum",
        description: "Baseline thin-wall extruded aluminum box spar",
        equations: {
          m_beam: "m_beam = rho_mat * width_m * height_m * span_m * 0.35",
          safety_factor: "safety_factor = sigma_y / stress_max",
        },
      },
      {
        id: "var-cf",
        name: "Carbon Composite",
        description: "High-modulus CFRP layup (2.2x strength, 0.59x density)",
        equations: {
          m_beam:
            "m_beam = (0.59 * rho_mat) * width_m * height_m * span_m * 0.30",
          safety_factor: "safety_factor = (2.2 * sigma_y) / stress_max",
        },
      },
    ],
  },
  {
    id: "rocket-stage",
    name: "Rocket Stage Delta-V",
    category: "Propulsion",
    summary:
      "Tsiolkovsky rocket equation with wet/dry mass ratio and propellant variants",
    icon: "layers",
    defaultPrefix: "stage",
    primaryOutput: "delta_v",
    inputs: [
      {
        symbol: "m_dry",
        label: "Stage dry mass",
        defaultText: "m_dry = 450 kg",
      },
      {
        symbol: "m_prop",
        label: "Propellant mass",
        defaultText: "m_prop = 3200 kg",
      },
      {
        symbol: "m_payload",
        label: "Payload mass",
        defaultText: "m_payload = 250 kg",
      },
      {
        symbol: "isp_s",
        label: "Specific impulse",
        defaultText: "isp_s = 348 s",
      },
    ],
    equations: [
      {
        symbol: "m_wet",
        text: "m_wet = m_dry + m_prop + m_payload",
        displayUnit: "kg",
      },
      {
        symbol: "mass_ratio",
        text: "mass_ratio = m_wet / (m_dry + m_payload)",
      },
      {
        symbol: "delta_v",
        text: "delta_v = isp_s * 9.80665 m/s^2 * ln(mass_ratio)",
        displayUnit: "m/s",
      },
    ],
    outputs: ["delta_v", "m_wet", "mass_ratio"],
    variants: [
      {
        id: "var-methalox",
        name: "LOX / Methalox",
        description: "Baseline Isp (1.0× nominal)",
        equations: {
          delta_v: "delta_v = isp_s * 9.80665 m/s^2 * ln(mass_ratio)",
        },
      },
      {
        id: "var-hydrolox",
        name: "LOX / Hydrolox",
        description:
          "High-Isp cryogenic upper stage (1.28× Isp, +18% tank dry mass)",
        equations: {
          delta_v:
            "delta_v = (1.28 * isp_s) * 9.80665 m/s^2 * ln(m_wet / (1.18 * m_dry + m_payload))",
        },
      },
    ],
  },
];

export function listPhysicsBlocks() {
  return PHYSICS_BLOCK_LIBRARY.map((b) => ({
    id: b.id,
    name: b.name,
    category: b.category,
    summary: b.summary,
    defaultPrefix: b.defaultPrefix,
    inputs: b.inputs.map((i) => ({ symbol: i.symbol, label: i.label })),
    outputs: b.outputs,
    variants: (b.variants ?? []).map((v) => ({ id: v.id, name: v.name })),
  }));
}

function collectUsedNames(page: Page): Set<string> {
  const used = new Set<string>();
  for (const context of page.contexts) {
    const p = project(page, context.id);
    for (const name of Object.keys(p.sources)) used.add(name);
    for (const s of p.statements.values()) {
      used.add(s.name);
      for (const ref of references(s.expression)) used.add(ref);
    }
  }
  for (const region of page.regions) {
    if (region.indexedBinding) used.add(region.indexedBinding.name);
  }
  return used;
}

export function suggestScopedPrefix(
  page: Page,
  baseRaw: string,
  localNames: readonly string[],
): string {
  const used = collectUsedNames(page);
  const base =
    baseRaw
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^[^A-Za-z]+|_+$/g, "")
      .slice(0, 18)
      .toLowerCase() || "block";
  let prefix = base;
  let n = 2;
  while (localNames.some((sym) => used.has(`${prefix}_${sym}`))) {
    prefix = `${base}_${n++}`;
  }
  return prefix;
}

/** AST-verified equation rewriter that renames local symbols while preserving
 * units, scientific constants, function calls, and implicit multiplication. */
export function rewriteScopedEquation(
  rawText: string,
  renameMap: ReadonlyMap<string, string>,
  mathVersion: MathVersion = 3,
): string {
  const statement = parse(rawText, undefined, mathVersion);
  const mappedLhs = renameMap.get(statement.name) ?? statement.name;
  const tokens = [mappedLhs];
  function rewrite(e: Expression): Expression {
    if (e.kind === "number") return e;
    if (e.kind === "binary")
      return { ...e, left: rewrite(e.left), right: rewrite(e.right) };
    if (e.kind === "unary") return { ...e, expression: rewrite(e.expression) };
    const name = e.kind === "name" ? (renameMap.get(e.name) ?? e.name) : e.name;
    tokens.push(name);
    if (e.kind === "call") return { ...e, args: e.args.map(rewrite) };
    return { ...e, name };
  }
  const expected = rewrite(statement.expression);
  let cursor = 0;
  const text = rawText.replace(
    /(?:\d*\.\d+|\d+(?:\.\d*)?)(?:[eE][+−-]?\d+)?|[A-Za-z_]\w*/g,
    (token, offset: number) => {
      if (/^[\d.]/.test(token)) return token;
      const next = tokens[cursor++];
      return next !== token && /[\d.]/.test(rawText[offset - 1])
        ? " " + next
        : next;
    },
  );
  const parsed = parse(text, undefined, mathVersion);
  if (
    cursor !== tokens.length ||
    parsed.name !== mappedLhs ||
    !sameJson(parsed.expression, expected)
  ) {
    throw Error(
      `Could not safely scope equation "${rawText}". Choose another prefix.`,
    );
  }
  return text;
}

export type InstantiatePhysicsBlockRequest = {
  templateId: string;
  prefix?: string;
  name?: string;
  at?: Point;
  /** Optional map of local input symbol -> existing worksheet region ID to wire immediately. */
  bindings?: Record<string, string>;
};

export type ScopedBlockResult = {
  page: Page;
  modelId: string;
  prefix: string;
  name: string;
  inputs: Record<string, string>;
  outputs: Record<string, string>;
  members: string[];
};

/** Instantiate a Starter Physics Library template as a locally scoped,
 * folded NestedModel with collision-free prefixed equations and variants. */
export function planInstantiatePhysicsBlock(
  page: Page,
  req: InstantiatePhysicsBlockRequest,
): ScopedBlockResult {
  const template = PHYSICS_BLOCK_LIBRARY.find((t) => t.id === req.templateId);
  if (!template) {
    throw Error(
      `Unknown physics block "${req.templateId}". Available: ${PHYSICS_BLOCK_LIBRARY.map((t) => t.id).join(", ")}`,
    );
  }
  const allLocal = [
    ...template.inputs.map((i) => i.symbol),
    ...template.equations.map((e) => e.symbol),
  ];
  const prefix = req.prefix?.trim()
    ? req.prefix.trim()
    : suggestScopedPrefix(page, template.defaultPrefix, allLocal);
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(prefix)) {
    throw Error(
      "Start the block prefix with a letter and use letters, numbers, or underscores.",
    );
  }
  const used = collectUsedNames(page);
  for (const sym of allLocal) {
    if (used.has(`${prefix}_${sym}`)) {
      throw Error(
        `Symbol "${prefix}_${sym}" already exists on the worksheet. Choose another prefix.`,
      );
    }
  }

  const renameMap = new Map<string, string>(
    allLocal.map((sym) => [sym, `${prefix}_${sym}`]),
  );
  const before = project(page);
  const edit = new PageEdit(page);
  const nextPage = edit.page;
  nextPage.regions = [...nextPage.regions];
  nextPage.layout = { ...nextPage.layout };
  const anchor =
    req.at ??
    nearestFreeBlockPosition(nextPage, [
      { x: 640, y: 100 },
      { x: 1060, y: 100 },
    ]);

  const symToId = new Map<string, string>();
  const inputs: Record<string, string> = {};
  const outputs: Record<string, string> = {};
  const members: string[] = [];
  let rowY = anchor.y;

  const createRow = (
    text: string,
    displayUnit?: string,
    link?: { alias: string; sourceId: string },
  ) => {
    const id = `r-${crypto.randomUUID()}`;
    const region: Region = {
      id,
      text,
      mathVersion: 3,
      ...(displayUnit ? { displayUnit } : {}),
    };
    nextPage.regions.push(region);
    nextPage.layout[id] = { x: anchor.x, y: rowY };
    if (link) {
      edit.links(id)[link.alias] = link.sourceId;
    }
    rowY += 76;
    members.push(id);
    return id;
  };

  for (const inp of template.inputs) {
    const scopedName = renameMap.get(inp.symbol)!;
    const boundSourceId = req.bindings?.[inp.symbol];
    let text = rewriteScopedEquation(inp.defaultText, renameMap, 3);
    let link: { alias: string; sourceId: string } | undefined;
    if (boundSourceId) {
      const srcStmt = before.statements.get(boundSourceId);
      if (!srcStmt || before.errors.has(boundSourceId)) {
        throw Error(
          `Cannot bind input "${inp.symbol}" to unresolved source "${boundSourceId}".`,
        );
      }
      text = `${scopedName} := ${srcStmt.name}`;
      link = { alias: srcStmt.name, sourceId: boundSourceId };
    }
    const id = createRow(text, inp.displayUnit, link);
    symToId.set(inp.symbol, id);
    inputs[inp.symbol] = id;
  }

  for (const eq of template.equations) {
    const text = rewriteScopedEquation(eq.text, renameMap, 3);
    const id = createRow(text, eq.displayUnit);
    symToId.set(eq.symbol, id);
    if (template.outputs.includes(eq.symbol)) {
      outputs[eq.symbol] = id;
    }
  }

  // Build scoped polymorphic variants (complete member equation maps)
  const variants: SubsystemVariant[] | undefined = template.variants?.map(
    (v) => {
      const equations: Record<string, string> = {};
      for (const [sym, eqText] of Object.entries(v.equations)) {
        const rid = symToId.get(sym);
        if (rid) equations[rid] = rewriteScopedEquation(eqText, renameMap, 3);
      }
      return {
        id: v.id,
        name: v.name,
        description: v.description,
        equations,
      };
    },
  );

  const modelId = `model-${crypto.randomUUID()}`;
  const modelName = (req.name?.trim() || `${template.name} (${prefix})`).slice(
    0,
    80,
  );
  const model: NestedModel = {
    id: modelId,
    name: modelName,
    members,
    inputs: template.inputs.map((i) => inputs[i.symbol]),
    outputs: template.outputs.map((sym) => outputs[sym]),
    ...(variants?.length ? { variants, activeVariant: variants[0].id } : {}),
    presentation: {
      folded: true,
      icon: template.icon,
      at: anchor,
      primaryOutput:
        outputs[template.primaryOutput] ?? outputs[template.outputs[0]],
    },
  };
  nextPage.models = [...(nextPage.models ?? []), model];
  nextPage.layout[modelId] = anchor;

  const after = project(nextPage);
  for (const id of members) {
    const err = after.errors.get(id);
    if (err) {
      throw Error(`Block "${modelName}" failed validation: ${err}`);
    }
  }

  return {
    page: nextPage,
    modelId,
    prefix,
    name: modelName,
    inputs,
    outputs,
    members,
  };
}

export type DuplicateScopedModelRequest = {
  modelId: string;
  prefix?: string;
  name?: string;
  at?: Point;
};

/** Clone an existing NestedModel into an independent locally-scoped instance
 * with collision-free prefixed symbols, rewireable input aliases, and remapped
 * polymorphic variants. Both instances evaluate live side-by-side! */
export function planDuplicateScopedModel(
  page: Page,
  req: DuplicateScopedModelRequest,
): ScopedBlockResult {
  const sourceModel = page.models?.find((m) => m.id === req.modelId);
  if (!sourceModel)
    throw Error("Choose an existing subsystem block to duplicate.");

  const inside = modelContents(page, sourceModel.members);
  const memberRegions = page.regions.filter(
    (r) => inside.has(r.id) && !r.liveView && !r.data,
  );
  if (!memberRegions.length) {
    throw Error("This subsystem block has no equations to duplicate.");
  }

  const p = project(page);
  const localSymbols: string[] = [];
  const oldIdToLocalName = new Map<string, string>();
  for (const r of memberRegions) {
    const st = p.statements.get(r.id);
    if (!st || st.anonymous) continue;
    localSymbols.push(st.name);
    oldIdToLocalName.set(r.id, st.name);
  }

  // External inputs referenced by internal members become rewireable local alias ports
  const externalInputIds = new Set<string>();
  for (const r of memberRegions) {
    const bindings = p.bindings[r.id] ?? {};
    for (const srcId of Object.values(bindings)) {
      if (!inside.has(srcId)) externalInputIds.add(srcId);
    }
  }
  const externalAliasSymbols: string[] = [];
  const extIdToSym = new Map<string, string>();
  for (const extId of externalInputIds) {
    const st = p.statements.get(extId);
    if (!st || st.anonymous) continue;
    externalAliasSymbols.push(st.name);
    extIdToSym.set(extId, st.name);
  }

  // If all internal symbols already share a common 2+ char scoped prefix (e.g. "batt_"),
  // strip it before applying the new instance prefix so clones become "jeta_m_energy"
  // instead of "jeta_batt_m_energy"!
  let stripPrefix = "";
  if (localSymbols.length >= 2) {
    const firstUnder = localSymbols[0].indexOf("_");
    if (firstUnder >= 2) {
      const cand = localSymbols[0].slice(0, firstUnder + 1);
      if (
        localSymbols.every((s) => s.startsWith(cand) && s.length > cand.length)
      ) {
        stripPrefix = cand;
      }
    }
  }
  const baseOf = (sym: string) =>
    stripPrefix && sym.startsWith(stripPrefix)
      ? sym.slice(stripPrefix.length)
      : sym;

  const allLocalNames = [
    ...new Set([...localSymbols, ...externalAliasSymbols]),
  ];
  const baseNamesForCollision = allLocalNames.map(baseOf);
  const prefix = req.prefix?.trim()
    ? req.prefix.trim()
    : suggestScopedPrefix(page, sourceModel.name, baseNamesForCollision);
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(prefix)) {
    throw Error(
      "Start the instance prefix with a letter and use letters, numbers, or underscores.",
    );
  }
  const used = collectUsedNames(page);
  for (const sym of baseNamesForCollision) {
    if (used.has(`${prefix}_${sym}`)) {
      throw Error(
        `Symbol "${prefix}_${sym}" already exists on the worksheet. Choose another prefix.`,
      );
    }
  }

  const renameMap = new Map<string, string>(
    allLocalNames.map((sym) => [sym, `${prefix}_${baseOf(sym)}`]),
  );

  const edit = new PageEdit(page);
  const nextPage = edit.page;
  nextPage.regions = [...nextPage.regions];
  nextPage.layout = { ...nextPage.layout };
  const pos = positions(page);
  const baseAt = page.layout[sourceModel.id] ??
    sourceModel.presentation?.at ??
    pos[memberRegions[0].id] ?? { x: 640, y: 100 };
  const anchor =
    req.at ??
    nearestFreeBlockPosition(nextPage, [
      { x: baseAt.x, y: baseAt.y + 300 },
      { x: baseAt.x + 410, y: baseAt.y },
    ]);

  const oldToNewId = new Map<string, string>();
  const members: string[] = [];
  const inputs: Record<string, string> = {};
  const outputs: Record<string, string> = {};
  let rowY = anchor.y;

  // 1. Create rewireable local alias ports for external inputs so the clone starts
  // live-wired to the current model AND can be rewired independently!
  const newInputIds: string[] = [];
  for (const [extId, extName] of extIdToSym) {
    const scopedAlias = renameMap.get(extName)!;
    const newId = `r-${crypto.randomUUID()}`;
    const extRegion = page.regions.find((r) => r.id === extId);
    nextPage.regions.push({
      id: newId,
      text: `${scopedAlias} := ${extName}`,
      mathVersion: 3,
      ...(extRegion?.displayUnit ? { displayUnit: extRegion.displayUnit } : {}),
    });
    nextPage.layout[newId] = { x: anchor.x, y: rowY };
    edit.links(newId)[extName] = extId;
    rowY += 72;
    members.push(newId);
    newInputIds.push(newId);
    inputs[extName] = newId;
  }

  // 2. Clone every internal member equation with AST-verified scoped symbols
  for (const r of memberRegions) {
    const newId = `r-${crypto.randomUUID()}`;
    oldToNewId.set(r.id, newId);
    const mv = (r.mathVersion ?? 3) as MathVersion;
    const text = oldIdToLocalName.has(r.id)
      ? rewriteScopedEquation(p.texts[r.id] ?? r.text, renameMap, mv)
      : r.text;
    nextPage.regions.push({
      id: newId,
      text,
      ...(r.mathVersion
        ? { mathVersion: r.mathVersion }
        : { mathVersion: 3 as const }),
      ...(r.displayUnit ? { displayUnit: r.displayUnit } : {}),
      ...(r.numberFormat ? { numberFormat: r.numberFormat } : {}),
      ...(r.label ? { label: r.label } : {}),
    });
    nextPage.layout[newId] = { x: anchor.x, y: rowY };
    rowY += 76;
    members.push(newId);
    const localName = oldIdToLocalName.get(r.id);
    if (localName) {
      if (sourceModel.inputs.includes(r.id)) {
        inputs[localName] = newId;
        newInputIds.push(newId);
      }
      if (sourceModel.outputs.includes(r.id)) {
        outputs[localName] = newId;
      }
    }
  }

  // 3. Preserve and remap all polymorphic variants onto the cloned member IDs & symbols
  const variants: SubsystemVariant[] | undefined = sourceModel.variants?.map(
    (v) => {
      const mappedEqs: Record<string, string> = {};
      for (const [oldRid, eqText] of Object.entries(v.equations)) {
        const newRid = oldToNewId.get(oldRid);
        if (!newRid) continue;
        mappedEqs[newRid] = rewriteScopedEquation(eqText, renameMap, 3);
      }
      return {
        id: v.id,
        name: v.name,
        ...(v.description ? { description: v.description } : {}),
        equations: mappedEqs,
      };
    },
  );

  const newOutputs = sourceModel.outputs
    .map((id) => oldToNewId.get(id))
    .filter((id): id is string => !!id);
  const newPrimary = sourceModel.presentation?.primaryOutput
    ? oldToNewId.get(sourceModel.presentation.primaryOutput)
    : newOutputs[0];

  const modelId = `model-${crypto.randomUUID()}`;
  const modelName = (
    req.name?.trim() || `${sourceModel.name} (${prefix})`
  ).slice(0, 80);
  const clonedModel: NestedModel = {
    id: modelId,
    name: modelName,
    members,
    inputs: [...new Set(newInputIds)],
    outputs: newOutputs.length ? newOutputs : members.slice(-1),
    ...(variants?.length
      ? { variants, activeVariant: sourceModel.activeVariant ?? variants[0].id }
      : {}),
    presentation: {
      folded: true,
      ...(sourceModel.presentation?.icon
        ? { icon: sourceModel.presentation.icon }
        : {}),
      ...(sourceModel.presentation?.shape
        ? { shape: sourceModel.presentation.shape }
        : {}),
      at: anchor,
      ...(newPrimary ? { primaryOutput: newPrimary } : {}),
    },
  };
  nextPage.models = [...(nextPage.models ?? []), clonedModel];
  nextPage.layout[modelId] = anchor;

  const after = project(nextPage);
  for (const id of members) {
    const err = after.errors.get(id);
    if (err) {
      throw Error(`Duplicated block "${modelName}" failed validation: ${err}`);
    }
  }

  return {
    page: nextPage,
    modelId,
    prefix,
    name: modelName,
    inputs,
    outputs,
    members,
  };
}

/** Smart non-overlapping spatial Auto-Tidy layout across 3 clean engineering zones:
 * Zone 1 (x=40): Inputs, Gates & Constants
 * Zone 2 (x=640): Folded Subsystem Blocks (grouped by dependency depth)
 * Zone 3 (right of subsystems): Live Search Maps, Crossovers, Decision Matrices & Missions */
export function planAutoTidyCanvas(page: Page): {
  page: Page;
  movedCount: number;
} {
  const next = structuredClone(page);
  const hiddenMembers = new Set<string>();
  for (const m of next.models ?? []) {
    if (m.presentation?.folded) {
      for (const id of modelContents(next, m.members)) hiddenMembers.add(id);
    }
  }

  let movedCount = 0;
  const pos = positions(next);
  const ptOf = (id: string) => next.layout[id] ?? pos[id] ?? { x: 0, y: 0 };
  const moveRegion = (r: Region, x: number, y: number) => {
    const nx = Math.round(x);
    const ny = Math.round(y);
    const cur = ptOf(r.id);
    if (cur.x !== nx || cur.y !== ny) {
      next.layout[r.id] = { x: nx, y: ny };
      movedCount++;
    }
  };

  // Semantic 4-Zone Engineering Studio Auto-Tidy:
  // Col 1 (x=40): Inputs & Constants | Col 2 (x=390): Derived Equations & Gates
  // Below Col 1-2: CSV Catalogs & Bench Data (2-up) | Right (x=1055): Subsystems & Live Cards
  const isInputRegion = (r: Region): boolean => {
    if (r.data || r.liveView) return false;
    try {
      const st = parse(r.text, r.id, r.mathVersion ?? 1);
      return (
        !!st &&
        !("comparison" in st) &&
        !st.anonymous &&
        references(st.expression).length === 0
      );
    } catch {
      return false;
    }
  };
  const looseRows = next.regions
    .filter((r) => !r.liveView && !hiddenMembers.has(r.id))
    .sort((a, b) => ptOf(a.id).y - ptOf(b.id).y || ptOf(a.id).x - ptOf(b.id).x);
  const inputRows = looseRows.filter((r) => isInputRegion(r));
  const modelRows = looseRows.filter((r) => !r.data && !isInputRegion(r));
  const dataRows = looseRows.filter((r) => !!r.data);

  let yInputs = 48;
  for (const r of inputRows) {
    moveRegion(r, 40, yInputs);
    yInputs += r.text.includes("/") ? 72 : 56;
  }

  let yModel = 48;
  const modelX = inputRows.length ? 390 : 40;
  for (const r of modelRows) {
    moveRegion(r, modelX, yModel);
    yModel += r.text.includes("/") ? 78 : 66;
  }

  const dataStartY =
    Math.max(yInputs, yModel) + (inputRows.length || modelRows.length ? 26 : 0);
  dataRows.forEach((r, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    moveRegion(r, 40 + col * 505, dataStartY + row * 255);
  });

  // Zone 2: Folded Subsystem Blocks arranged cleanly in columns of max 3 blocks
  const foldedModels = (next.models ?? []).filter(
    (m) => m.presentation?.folded,
  );
  const modelColW = 415;
  const modelRowH = 290;
  const leftZoneRight =
    dataRows.length >= 2
      ? 1055
      : modelRows.length
        ? 940
        : looseRows.length
          ? 560
          : 40;
  const zone2StartX = leftZoneRight;
  let maxZone2Right = zone2StartX;
  foldedModels.forEach((m, idx) => {
    const col = Math.floor(idx / 3);
    const row = idx % 3;
    const mx = zone2StartX + col * modelColW;
    const my = 48 + row * modelRowH;
    const prev = next.layout[m.id] ?? m.presentation?.at;
    if (!prev || prev.x !== mx || prev.y !== my) {
      m.presentation = {
        ...m.presentation,
        folded: true,
        at: { x: mx, y: my },
      };
      next.layout[m.id] = { x: mx, y: my };
      movedCount++;
    }
    maxZone2Right = Math.max(maxZone2Right, mx + modelColW);
  });

  // Zone 3: LiveView cards (Search cards on row 1, Blueprint/Mission/Synthesizer packed cleanly)
  const liveCards = next.regions.filter((r) => !!r.liveView);
  const searchCards = liveCards
    .filter((r) => r.liveView!.panels.some((p) => p.kind === "search"))
    .sort((a, b) => ptOf(a.id).x - ptOf(b.id).x || ptOf(a.id).y - ptOf(b.id).y);
  const otherCards = liveCards
    .filter((r) => !r.liveView!.panels.some((p) => p.kind === "search"))
    .sort((a, b) => ptOf(a.id).x - ptOf(b.id).x || ptOf(a.id).y - ptOf(b.id).y);

  const zone3X = foldedModels.length ? maxZone2Right + 36 : leftZoneRight;
  const GAP = 30;
  let sx = zone3X;
  let searchRowBottom = 48;
  for (const card of searchCards) {
    moveRegion(card, sx, 48);
    sx += card.liveView!.width + GAP;
    searchRowBottom = Math.max(
      searchRowBottom,
      48 + card.liveView!.height + 140,
    );
  }

  // Pack 2D Blueprint, ODE Duty Cycle, BOM Synthesizer, and other live views cleanly in columns of 2
  let oy = searchCards.length ? searchRowBottom + GAP : 48;
  let colX = zone3X;
  let colY = oy;
  let colW = 0;
  otherCards.forEach((card, idx) => {
    const w = card.liveView!.width;
    const h = card.liveView!.height;
    if (idx > 0 && idx % 2 === 0) {
      colX += colW + GAP;
      colY = oy;
      colW = 0;
    }
    moveRegion(card, colX, colY);
    colY += h + GAP;
    colW = Math.max(colW, w);
  });

  return { page: next, movedCount };
}
