/** Declarative System DSL parser, compiler and formatter for energy-store missions
 * (`mission <id> "<title>" { ... }`), the segment-based counterpart of `ode`.
 *
 * Acyclic module: depends only on mission types and the shared parser context. */
import type { Point } from "./document.ts";
import type {
  MissionProfileSpec,
  MissionSegmentKind,
  MissionSegmentSpec,
} from "./missionProfile.ts";
import type { DomainParserContext } from "./systemDslDomainParsers.ts";

type RefField =
  | "massId"
  | "payloadId"
  | "capacityWhId"
  | "fuelMassId"
  | "hoverPowerId"
  | "cruisePowerId"
  | "cruiseSpeedId";
type NumField =
  | "initialMassKg"
  | "capacityWh"
  | "fuelMassKg"
  | "fuelLhvWhPerKg"
  | "fuelEta"
  | "nominalVoltageV"
  | "internalResistanceOhm"
  | "minVoltageV"
  | "minSocPct"
  | "ambientTempC"
  | "maxTempC"
  | "motorEta"
  | "motorThermalMassJPerK"
  | "motorCoolingWPerK";
type SegmentNumField =
  | "durationS"
  | "distanceM"
  | "speedMps"
  | "powerW"
  | "powerScale"
  | "payloadDropKg"
  | "coolingFactor";

/** Keyword -> worksheet reference and/or number, in canonical output order. */
const FIELDS: readonly [string, { ref?: RefField; num?: NumField }][] = [
  ["mass", { ref: "massId", num: "initialMassKg" }],
  ["payload", { ref: "payloadId" }],
  ["capacity", { ref: "capacityWhId", num: "capacityWh" }],
  ["fuel", { ref: "fuelMassId", num: "fuelMassKg" }],
  ["hover_power", { ref: "hoverPowerId" }],
  ["cruise_power", { ref: "cruisePowerId" }],
  ["cruise_speed", { ref: "cruiseSpeedId" }],
  ["fuel_lhv", { num: "fuelLhvWhPerKg" }],
  ["fuel_eta", { num: "fuelEta" }],
  ["nominal_voltage", { num: "nominalVoltageV" }],
  ["internal_resistance", { num: "internalResistanceOhm" }],
  ["min_voltage", { num: "minVoltageV" }],
  ["min_soc", { num: "minSocPct" }],
  ["ambient_temp", { num: "ambientTempC" }],
  ["max_temp", { num: "maxTempC" }],
  ["motor_eta", { num: "motorEta" }],
  ["motor_thermal_mass", { num: "motorThermalMassJPerK" }],
  ["motor_cooling", { num: "motorCoolingWPerK" }],
];
const FIELD_BY_KEY = new Map(FIELDS);
const SEGMENT_FIELDS: readonly [string, SegmentNumField][] = [
  ["duration", "durationS"],
  ["distance", "distanceM"],
  ["speed", "speedMps"],
  ["power", "powerW"],
  ["power_scale", "powerScale"],
  ["drop", "payloadDropKg"],
  ["cooling", "coolingFactor"],
];
const SEGMENT_BY_KEY = new Map(SEGMENT_FIELDS);
const KINDS: readonly MissionSegmentKind[] = [
  "hover",
  "climb",
  "cruise",
  "drop",
  "return",
  "loiter",
];
const STORES = ["battery", "fuel", "hybrid"] as const;
const IDENT = /^[A-Za-z][A-Za-z0-9_-]{0,79}$/;
const REF = /^@[A-Za-z_][A-Za-z0-9_.-]{0,160}$/;

export type DslMission = {
  id: string;
  title: string;
  energyStore: MissionProfileSpec["energyStore"];
  refs: { field: RefField; ref: string; line: number }[];
  numbers: Partial<Record<NumField, number>>;
  segments: (Omit<MissionSegmentSpec, "powerId"> & {
    powerRef?: string;
    line: number;
  })[];
  line: number;
  explicitId?: string;
  at?: Point;
};

type Token = { text: string; quoted: boolean };

function tokenize(
  ctx: DomainParserContext,
  raw: string,
  line: number,
  sourceLine: string,
): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < raw.length) {
    if (/\s/.test(raw[i])) i++;
    else if (raw[i] === '"') {
      const parsed = ctx.parseQuotedString(raw, i, line, sourceLine);
      tokens.push({ text: parsed.value, quoted: true });
      i = parsed.nextIndex;
    } else {
      const start = i;
      while (i < raw.length && !/[\s"]/.test(raw[i])) i++;
      tokens.push({ text: raw.slice(start, i), quoted: false });
    }
  }
  return tokens;
}

export function parseMissionBlock(
  ctx: DomainParserContext,
  headerRest: string,
  openLine: number,
  openSourceLine: string,
): DslMission {
  const header = ctx.parseBlockHeader(
    headerRest,
    openLine,
    openSourceLine,
    [],
    'Expected mission identifier, e.g. mission delivery "Delivery Flight" {.',
  );
  const title = (header.name ?? header.id).trim();
  if (!title || title.length > 160)
    ctx.fail(
      "Mission title must be 1–160 characters.",
      openLine,
      openSourceLine,
    );
  const mission: DslMission = {
    id: header.id,
    title,
    energyStore: "battery",
    refs: [],
    numbers: {},
    segments: [],
    line: openLine,
    ...(header.explicitId ? { explicitId: header.explicitId } : {}),
    ...(header.at ? { at: header.at } : {}),
  };
  let hasEnergy = false;
  for (let next = ctx.nextLine(); next; next = ctx.nextLine()) {
    const { lineNo, sourceLine, trimmed } = next;
    const fail = (message: string): never =>
      ctx.fail(message, lineNo, sourceLine);
    if (trimmed === "}") {
      if (!hasEnergy)
        ctx.fail(
          `Mission "${header.id}" requires "energy battery", "energy fuel" or "energy hybrid".`,
          openLine,
          openSourceLine,
        );
      if (!mission.segments.length)
        ctx.fail(
          `Mission "${header.id}" requires at least one segment.`,
          openLine,
          openSourceLine,
        );
      ctx.bumpRegionCount(openLine, openSourceLine);
      return mission;
    }
    const tokens = tokenize(ctx, trimmed, lineNo, sourceLine);
    const key = tokens[0].quoted ? "" : tokens[0].text;
    const number = (token: Token | undefined, label: string): number => {
      const value = token && !token.quoted ? Number(token.text) : NaN;
      return Number.isFinite(value)
        ? value
        : fail(`Expected a finite number for ${label}.`);
    };
    if (key === "energy") {
      const store = STORES.find((s) => s === tokens[1]?.text);
      if (hasEnergy) fail(`Duplicate energy in mission "${header.id}".`);
      if (!store || tokens.length !== 2)
        fail("Choose energy battery, fuel or hybrid.");
      mission.energyStore = store!;
      hasEnergy = true;
      continue;
    }
    if (key === "segment") {
      const [, id, name, kindToken] = tokens;
      const kind = KINDS.find((k) => k === kindToken?.text);
      if (!id?.text || !name?.quoted || !kind)
        fail(
          `Expected: segment <id> "<name>" <${KINDS.join("|")}> [duration s] [distance m] [speed m/s] [power W|@symbol] [power_scale n] [drop kg] [cooling n].`,
        );
      if (mission.segments.some((s) => s.id === id.text))
        fail(`Duplicate segment "${id.text}" in mission "${header.id}".`);
      const segment: DslMission["segments"][number] = {
        id: id.text,
        name: name.text,
        kind: kind!,
        line: lineNo,
      };
      for (let i = 4; i < tokens.length; i += 2) {
        const word = tokens[i].text;
        const value = tokens[i + 1];
        const field = tokens[i].quoted ? undefined : SEGMENT_BY_KEY.get(word);
        if (!field) fail(`Unknown segment field "${word}".`);
        if (word === "power" && value && REF.test(value.text)) {
          if (segment.powerRef) fail("Duplicate segment power reference.");
          segment.powerRef = value.text;
        } else {
          if (segment[field!] !== undefined)
            fail(`Duplicate segment field "${word}".`);
          segment[field!] = number(value, `segment ${word}`);
        }
      }
      mission.segments.push(segment);
      continue;
    }
    const field = FIELD_BY_KEY.get(key);
    if (!field || tokens.length !== 2)
      fail(
        `Unexpected statement inside mission "${header.id}": "${trimmed}". Expected energy, segment, or one of ${FIELDS.map(([name]) => name).join(", ")}.`,
      );
    const { ref, num } = field!;
    if (!tokens[1].quoted && REF.test(tokens[1].text)) {
      if (!ref) fail(`${key} takes a number, not a reference.`);
      if (mission.refs.some((r) => r.field === ref))
        fail(`Duplicate ${key} reference in mission "${header.id}".`);
      mission.refs.push({ field: ref!, ref: tokens[1].text, line: lineNo });
    } else {
      if (!num) fail(`${key} takes a worksheet reference such as @symbol.`);
      if (mission.numbers[num!] !== undefined)
        fail(`Duplicate ${key} value in mission "${header.id}".`);
      mission.numbers[num!] = number(tokens[1], key);
    }
  }
  return ctx.fail(
    `Unclosed mission block "${header.id}" opened at line ${openLine}.`,
    openLine,
    openSourceLine,
  );
}

export function compileMissionSpec(
  mission: DslMission,
  resolve: (ref: string, line: number) => string,
): MissionProfileSpec {
  return {
    energyStore: mission.energyStore,
    ...Object.fromEntries(
      mission.refs.map((r) => [r.field, resolve(r.ref, r.line)]),
    ),
    ...mission.numbers,
    segments: mission.segments.map(({ powerRef, line, ...segment }) => ({
      ...segment,
      ...(powerRef ? { powerId: resolve(powerRef, line) } : {}),
    })),
  };
}

/** Body lines of a `mission` block. */
export function formatMissionBody(
  spec: MissionProfileSpec,
  symbol: (regionId: string) => string,
): string[] {
  const num = (n: number) => String(Object.is(n, -0) ? 0 : n);
  const lines = [`  energy ${spec.energyStore}`];
  for (const [key, { ref, num: field }] of FIELDS) {
    const id = ref && spec[ref];
    if (id !== undefined) lines.push(`  ${key} ${symbol(id)}`);
    const value = field && spec[field];
    if (value !== undefined) lines.push(`  ${key} ${num(value)}`);
  }
  for (const s of spec.segments) {
    const parts = [
      "segment",
      IDENT.test(s.id) ? s.id : JSON.stringify(s.id),
      JSON.stringify(s.name),
      s.kind,
    ];
    if (s.powerId !== undefined) parts.push(`power ${symbol(s.powerId)}`);
    for (const [key, field] of SEGMENT_FIELDS) {
      const value = s[field];
      if (value !== undefined) parts.push(`${key} ${num(value)}`);
    }
    lines.push(`  ${parts.join(" ")}`);
  }
  return lines;
}
