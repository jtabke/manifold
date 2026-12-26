/** Declarative System DSL parser, formatter, and applier for persisted
 * Conservation Networks (`network <id> "<name>" { ... }`).
 *
 * Acyclic module: depends only on `conservationPorts`, `immutableJson`,
 * `systemDslDomainParsers` (types), and `systemDslSymbols`. */
import {
  PHYSICAL_DOMAINS,
  resolveConservationNetworkRefs,
  type AutoSpatialCouplingSpec,
  type ConservationComponentSpec,
  type ConservationConnection,
  type ConservationLimitSpec,
  type ConservationNetworkSpec,
  type ConservationPhaseSpec,
  type ConservationPortSpec,
  type NonlinearLawSpec,
  type PhysicalBodySpec,
  type PhysicalDomain,
} from "./conservationPorts.ts";
import type { RegionSession } from "./document.ts";
import { sameJson } from "./immutableJson.ts";
import type { DomainParserContext } from "./systemDslDomainParsers.ts";

export type DslNetwork = {
  id: string;
  name: string;
  temperatureUnit?: "K" | "C";
  components: ConservationComponentSpec[];
  connections: ConservationConnection[];
  autoSpatialCoupling?: AutoSpatialCouplingSpec;
  transient?: {
    phases: ConservationPhaseSpec[];
    initialMode?: "reference" | "steady-state";
    initialEffortByPort?: Record<string, number>;
    stepsPerPhase?: number;
  };
  limits?: ConservationLimitSpec[];
  line: number;
};

const VALID_DOMAINS = new Set<string>(Object.keys(PHYSICAL_DOMAINS));

function tokenizeNetworkLine(
  line: string,
  lineNo: number,
  sourceLine: string,
  ctx: DomainParserContext,
): { kind: "word" | "string"; value: string }[] {
  const tokens: { kind: "word" | "string"; value: string }[] = [];
  let i = 0;
  while (i < line.length) {
    while (i < line.length && /\s/.test(line[i])) i++;
    if (i >= line.length) break;
    if (line[i] === '"') {
      const parsed = ctx.parseQuotedString(line, i, lineNo, sourceLine);
      tokens.push({ kind: "string", value: parsed.value });
      i = parsed.nextIndex;
      continue;
    }
    const start = i;
    while (i < line.length && !/\s/.test(line[i])) i++;
    tokens.push({ kind: "word", value: line.slice(start, i) });
  }
  return tokens;
}

function parsePortToken(
  tok: string,
  lineNo: number,
  sourceLine: string,
  ctx: DomainParserContext,
): ConservationPortSpec {
  const idx = tok.indexOf(":");
  if (idx <= 0 || idx === tok.length - 1) {
    ctx.fail(
      `Invalid port "${tok}". Expected <portId>:<domain> (e.g. a:thermal).`,
      lineNo,
      sourceLine,
    );
  }
  const id = tok.slice(0, idx);
  const domain = tok.slice(idx + 1);
  if (!VALID_DOMAINS.has(domain)) {
    ctx.fail(
      `Unknown physical domain "${domain}" in port "${tok}".`,
      lineNo,
      sourceLine,
    );
  }
  return { id, domain: domain as PhysicalDomain };
}

function parseFiniteNum(
  raw: string | undefined,
  label: string,
  lineNo: number,
  sourceLine: string,
  ctx: DomainParserContext,
): number {
  if (!raw) ctx.fail(`Missing ${label}.`, lineNo, sourceLine);
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    ctx.fail(
      `Expected finite number for ${label}, got "${raw}".`,
      lineNo,
      sourceLine,
    );
  }
  return n;
}

function parseNumOrRef(
  raw: string | undefined,
  label: string,
  lineNo: number,
  sourceLine: string,
  ctx: DomainParserContext,
): { num?: number; ref?: string } {
  if (!raw) ctx.fail(`Missing ${label}.`, lineNo, sourceLine);
  if (raw.startsWith("@")) return { ref: raw };
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    ctx.fail(
      `Expected finite number or @symbol for ${label}, got "${raw}".`,
      lineNo,
      sourceLine,
    );
  }
  return { num: n };
}

/** Parse a `network <id> "<name>" { ... }` block into a `DslNetwork` AST node. */
export function parseNetworkBlock(
  ctx: DomainParserContext,
  headerRest: string,
  openLine: number,
  openSourceLine: string,
): DslNetwork {
  const header = ctx.parseBlockHeader(
    headerRest,
    openLine,
    openSourceLine,
    [],
    'Expected network identifier, e.g. network thermal_rc "Thermal RC" {.',
  );
  const netId = header.id;
  const name = (header.name ?? netId).trim();
  if (!name || name.length > 160) {
    ctx.fail(
      "Network name must be 1–160 characters.",
      openLine,
      openSourceLine,
    );
  }

  let temperatureUnit: "K" | "C" | undefined;
  const components: ConservationComponentSpec[] = [];
  const connections: ConservationConnection[] = [];
  let autoSpatialCoupling: AutoSpatialCouplingSpec | undefined;
  const phases: ConservationPhaseSpec[] = [];
  let transientMeta: {
    initialMode?: "reference" | "steady-state";
    stepsPerPhase?: number;
    initialEffortByPort?: Record<string, number>;
  } | null = null;
  const limits: ConservationLimitSpec[] = [];

  for (let next = ctx.nextLine(); next; next = ctx.nextLine()) {
    const { lineNo, sourceLine, trimmed } = next;
    if (trimmed === "}") {
      return {
        id: netId,
        name,
        ...(temperatureUnit ? { temperatureUnit } : {}),
        components,
        connections,
        ...(autoSpatialCoupling ? { autoSpatialCoupling } : {}),
        ...(phases.length > 0
          ? {
              transient: {
                phases,
                ...(transientMeta?.initialMode
                  ? { initialMode: transientMeta.initialMode }
                  : {}),
                ...(transientMeta?.stepsPerPhase !== undefined
                  ? { stepsPerPhase: transientMeta.stepsPerPhase }
                  : {}),
                ...(transientMeta?.initialEffortByPort
                  ? { initialEffortByPort: transientMeta.initialEffortByPort }
                  : {}),
              },
            }
          : {}),
        ...(limits.length > 0 ? { limits } : {}),
        line: openLine,
      };
    }

    const tokens = tokenizeNetworkLine(trimmed, lineNo, sourceLine, ctx);
    if (!tokens.length) continue;
    const kw = tokens[0].value;

    if (kw === "unit") {
      const u = tokens[1]?.value;
      if (u !== "K" && u !== "C") {
        ctx.fail(
          'Expected "unit K" or "unit C" inside network block.',
          lineNo,
          sourceLine,
        );
      }
      temperatureUnit = u;
      continue;
    }

    if (kw === "ground") {
      const cid = tokens[1]?.value;
      const p0 = parsePortToken(
        tokens[2]?.value ?? "",
        lineNo,
        sourceLine,
        ctx,
      );
      let refVal: number | undefined;
      let refId: string | undefined;
      if (tokens[3]?.value === "ref") {
        const parsed = parseNumOrRef(
          tokens[4]?.value,
          "ground reference",
          lineNo,
          sourceLine,
          ctx,
        );
        refVal = parsed.num;
        refId = parsed.ref;
      }
      components.push({
        id: cid,
        kind: "ground",
        ports: [p0],
        ...(refVal !== undefined ? { referenceValue: refVal } : {}),
        ...(refId !== undefined ? { referenceValueId: refId } : {}),
      });
      continue;
    }

    if (kw === "source") {
      const cid = tokens[1]?.value;
      const srcType = tokens[2]?.value;
      if (srcType !== "effort" && srcType !== "flow") {
        ctx.fail(
          `Expected "source <id> effort|flow ..." (got "${srcType}").`,
          lineNo,
          sourceLine,
        );
      }
      const ports: ConservationPortSpec[] = [];
      let idx = 3;
      while (idx < tokens.length && tokens[idx].value !== "value") {
        ports.push(parsePortToken(tokens[idx].value, lineNo, sourceLine, ctx));
        idx++;
      }
      if (tokens[idx]?.value !== "value") {
        ctx.fail('Expected "value <num|@sym>" in source.', lineNo, sourceLine);
      }
      const parsed = parseNumOrRef(
        tokens[idx + 1]?.value,
        "source value",
        lineNo,
        sourceLine,
        ctx,
      );
      components.push({
        id: cid,
        kind: srcType === "effort" ? "effort-source" : "flow-source",
        ports,
        ...(parsed.num !== undefined ? { value: parsed.num } : {}),
        ...(parsed.ref !== undefined ? { valueId: parsed.ref } : {}),
      });
      continue;
    }

    if (kw === "resistor") {
      const cid = tokens[1]?.value;
      const p0 = parsePortToken(
        tokens[2]?.value ?? "",
        lineNo,
        sourceLine,
        ctx,
      );
      const p1 = parsePortToken(
        tokens[3]?.value ?? "",
        lineNo,
        sourceLine,
        ctx,
      );
      if (tokens[4]?.value !== "R") {
        ctx.fail('Expected "R <num|@sym>" in resistor.', lineNo, sourceLine);
      }
      const parsed = parseNumOrRef(
        tokens[5]?.value,
        "resistance",
        lineNo,
        sourceLine,
        ctx,
      );
      components.push({
        id: cid,
        kind: "resistor",
        ports: [p0, p1],
        ...(parsed.num !== undefined ? { resistance: parsed.num } : {}),
        ...(parsed.ref !== undefined ? { resistanceId: parsed.ref } : {}),
      });
      continue;
    }

    if (kw === "capacitor") {
      const cid = tokens[1]?.value;
      const p0 = parsePortToken(
        tokens[2]?.value ?? "",
        lineNo,
        sourceLine,
        ctx,
      );
      const p1 = parsePortToken(
        tokens[3]?.value ?? "",
        lineNo,
        sourceLine,
        ctx,
      );
      if (tokens[4]?.value !== "C") {
        ctx.fail('Expected "C <num|@sym>" in capacitor.', lineNo, sourceLine);
      }
      const parsed = parseNumOrRef(
        tokens[5]?.value,
        "capacitance",
        lineNo,
        sourceLine,
        ctx,
      );
      let initialDeltaEffort: number | undefined;
      if (tokens[6]?.value === "init") {
        initialDeltaEffort = parseFiniteNum(
          tokens[7]?.value,
          "initial delta effort",
          lineNo,
          sourceLine,
          ctx,
        );
      }
      components.push({
        id: cid,
        kind: "capacitor",
        ports: [p0, p1],
        ...(parsed.num !== undefined ? { capacitance: parsed.num } : {}),
        ...(parsed.ref !== undefined ? { capacitanceId: parsed.ref } : {}),
        ...(initialDeltaEffort !== undefined ? { initialDeltaEffort } : {}),
      });
      continue;
    }

    if (kw === "inductor") {
      const cid = tokens[1]?.value;
      const p0 = parsePortToken(
        tokens[2]?.value ?? "",
        lineNo,
        sourceLine,
        ctx,
      );
      const p1 = parsePortToken(
        tokens[3]?.value ?? "",
        lineNo,
        sourceLine,
        ctx,
      );
      if (tokens[4]?.value !== "L") {
        ctx.fail('Expected "L <num|@sym>" in inductor.', lineNo, sourceLine);
      }
      const parsed = parseNumOrRef(
        tokens[5]?.value,
        "inductance",
        lineNo,
        sourceLine,
        ctx,
      );
      let initialFlow: number | undefined;
      if (tokens[6]?.value === "init") {
        initialFlow = parseFiniteNum(
          tokens[7]?.value,
          "initial flow",
          lineNo,
          sourceLine,
          ctx,
        );
      }
      components.push({
        id: cid,
        kind: "inductor",
        ports: [p0, p1],
        ...(parsed.num !== undefined ? { inductance: parsed.num } : {}),
        ...(parsed.ref !== undefined ? { inductanceId: parsed.ref } : {}),
        ...(initialFlow !== undefined ? { initialFlow } : {}),
      });
      continue;
    }

    if (kw === "nonlinear") {
      const cid = tokens[1]?.value;
      const p0 = parsePortToken(
        tokens[2]?.value ?? "",
        lineNo,
        sourceLine,
        ctx,
      );
      const p1 = parsePortToken(
        tokens[3]?.value ?? "",
        lineNo,
        sourceLine,
        ctx,
      );
      const lawType = tokens[4]?.value;
      const kv = new Map<string, string>();
      for (let idx = 5; idx < tokens.length; idx++) {
        const eq = tokens[idx].value.indexOf("=");
        if (eq > 0) {
          kv.set(
            tokens[idx].value.slice(0, eq),
            tokens[idx].value.slice(eq + 1),
          );
        }
      }
      let law: NonlinearLawSpec;
      if (lawType === "power-law") {
        const coeff = parseNumOrRef(
          kv.get("coeff"),
          "coeff",
          lineNo,
          sourceLine,
          ctx,
        );
        const exp = parseFiniteNum(
          kv.get("exponent"),
          "exponent",
          lineNo,
          sourceLine,
          ctx,
        );
        law = {
          type: "power-law",
          ...(coeff.num !== undefined ? { coeff: coeff.num } : {}),
          ...(coeff.ref !== undefined ? { coeffId: coeff.ref } : {}),
          exponent: exp,
        };
      } else if (lawType === "radiation") {
        const emissivity = parseFiniteNum(
          kv.get("emissivity"),
          "emissivity",
          lineNo,
          sourceLine,
          ctx,
        );
        const area = parseNumOrRef(
          kv.get("area"),
          "area",
          lineNo,
          sourceLine,
          ctx,
        );
        law = {
          type: "radiation",
          emissivity,
          ...(area.num !== undefined ? { areaM2: area.num } : {}),
          ...(area.ref !== undefined ? { areaM2Id: area.ref } : {}),
        };
      } else if (lawType === "diode") {
        const iSat = parseFiniteNum(
          kv.get("iSat"),
          "iSat",
          lineNo,
          sourceLine,
          ctx,
        );
        const ideality = kv.has("n")
          ? parseFiniteNum(kv.get("n"), "n", lineNo, sourceLine, ctx)
          : undefined;
        const vThermal = kv.has("vt")
          ? parseFiniteNum(kv.get("vt"), "vt", lineNo, sourceLine, ctx)
          : undefined;
        law = {
          type: "diode",
          iSat,
          ...(ideality !== undefined ? { ideality } : {}),
          ...(vThermal !== undefined ? { vThermal } : {}),
        };
      } else if (lawType === "temp-resistor") {
        const r0 = parseNumOrRef(kv.get("r0"), "r0", lineNo, sourceLine, ctx);
        const alpha = parseFiniteNum(
          kv.get("alpha"),
          "alpha",
          lineNo,
          sourceLine,
          ctx,
        );
        const refEffort = kv.has("ref")
          ? parseFiniteNum(kv.get("ref"), "ref", lineNo, sourceLine, ctx)
          : undefined;
        law = {
          type: "temp-resistor",
          ...(r0.num !== undefined ? { r0: r0.num } : {}),
          ...(r0.ref !== undefined ? { r0Id: r0.ref } : {}),
          alpha,
          ...(refEffort !== undefined ? { refEffort } : {}),
        };
      } else {
        ctx.fail(
          `Unknown nonlinear law "${lawType}" on "${cid}".`,
          lineNo,
          sourceLine,
        );
      }
      components.push({
        id: cid,
        kind: "nonlinear-resistor",
        ports: [p0, p1],
        law,
      });
      continue;
    }

    if (kw === "transformer") {
      const cid = tokens[1]?.value;
      const ports: ConservationPortSpec[] = [];
      let idx = 2;
      while (idx < tokens.length && tokens[idx].value !== "ratio") {
        ports.push(parsePortToken(tokens[idx].value, lineNo, sourceLine, ctx));
        idx++;
      }
      if (tokens[idx]?.value !== "ratio") {
        ctx.fail(
          'Expected "ratio <num|@sym>" in transformer.',
          lineNo,
          sourceLine,
        );
      }
      const parsed = parseNumOrRef(
        tokens[idx + 1]?.value,
        "transformer ratio",
        lineNo,
        sourceLine,
        ctx,
      );
      components.push({
        id: cid,
        kind: "transformer",
        ports,
        ...(parsed.num !== undefined ? { ratio: parsed.num } : {}),
        ...(parsed.ref !== undefined ? { ratioId: parsed.ref } : {}),
      });
      continue;
    }

    if (kw === "body") {
      const cid = tokens[1]?.value;
      const comp = components.find((c) => c.id === cid);
      if (!comp) {
        ctx.fail(
          `body references unknown component "${cid}" (declare component first).`,
          lineNo,
          sourceLine,
        );
      }
      const rawJson = trimmed.slice(trimmed.indexOf("{"));
      try {
        comp.body = JSON.parse(rawJson) as PhysicalBodySpec;
      } catch (err) {
        ctx.fail(
          `Invalid body JSON on "${cid}": ${(err as Error).message}`,
          lineNo,
          sourceLine,
        );
      }
      continue;
    }

    if (kw === "connect") {
      const from = tokens[1]?.value;
      const arrow = tokens[2]?.value;
      const to = tokens[3]?.value;
      if (!from || arrow !== "->" || !to) {
        ctx.fail(
          'Expected "connect <comp.port> -> <comp.port>".',
          lineNo,
          sourceLine,
        );
      }
      connections.push({ from, to });
      continue;
    }

    if (kw === "spatial") {
      const sc: AutoSpatialCouplingSpec = { enabled: true };
      for (let idx = 1; idx < tokens.length; idx += 2) {
        const key = tokens[idx].value;
        const val = Number(tokens[idx + 1]?.value);
        if (!Number.isFinite(val)) {
          ctx.fail(`Invalid spatial value for "${key}".`, lineNo, sourceLine);
        }
        if (key === "max") sc.maxCouplingDistanceM = val;
        else if (key === "k") sc.airConductivityWMK = val;
        else if (key === "min") sc.minClearanceM = val;
        else ctx.fail(`Unknown spatial option "${key}".`, lineNo, sourceLine);
      }
      autoSpatialCoupling = sc;
      continue;
    }

    if (kw === "transient") {
      transientMeta = transientMeta ?? {};
      let idx = 1;
      while (idx < tokens.length) {
        const key = tokens[idx].value;
        if (key === "initial") {
          const mode = tokens[idx + 1]?.value;
          if (mode !== "reference" && mode !== "steady-state") {
            ctx.fail(
              'Expected "initial reference" or "initial steady-state".',
              lineNo,
              sourceLine,
            );
          }
          transientMeta.initialMode = mode;
          idx += 2;
        } else if (key === "steps") {
          const s = Number(tokens[idx + 1]?.value);
          if (!Number.isInteger(s) || s < 4 || s > 200) {
            ctx.fail("steps must be an integer 4..200.", lineNo, sourceLine);
          }
          transientMeta.stepsPerPhase = s;
          idx += 2;
        } else if (key === "init") {
          const pair = tokens[idx + 1]?.value ?? "";
          const eq = pair.indexOf("=");
          const val = Number(pair.slice(eq + 1));
          if (eq <= 0 || !Number.isFinite(val)) {
            ctx.fail(
              `Invalid transient init "${pair}". Expected <comp.port>=<num>.`,
              lineNo,
              sourceLine,
            );
          }
          transientMeta.initialEffortByPort =
            transientMeta.initialEffortByPort ?? {};
          transientMeta.initialEffortByPort[pair.slice(0, eq)] = val;
          idx += 2;
        } else {
          ctx.fail(`Unknown transient option "${key}".`, lineNo, sourceLine);
        }
      }
      continue;
    }

    if (kw === "phase") {
      const phId = tokens[1]?.value;
      const phName = tokens[2]?.value;
      const dur = Number(tokens[3]?.value);
      if (!phId || !phName || !Number.isFinite(dur) || dur <= 0) {
        ctx.fail(
          'Expected "phase <id> "<name>" <durationS> [scale <comp>=<factor> ...]".',
          lineNo,
          sourceLine,
        );
      }
      let sourceScale: Record<string, number> | undefined;
      for (let idx = 4; idx < tokens.length; idx++) {
        if (tokens[idx].value === "scale") continue;
        const pair = tokens[idx].value;
        const eq = pair.indexOf("=");
        const val = Number(pair.slice(eq + 1));
        if (eq <= 0 || !Number.isFinite(val)) {
          ctx.fail(
            `Invalid phase scale "${pair}". Expected <compId>=<factor>.`,
            lineNo,
            sourceLine,
          );
        }
        sourceScale = sourceScale ?? {};
        sourceScale[pair.slice(0, eq)] = val;
      }
      phases.push({
        id: phId,
        name: phName,
        durationS: dur,
        ...(sourceScale ? { sourceScale } : {}),
      });
      continue;
    }

    if (kw === "limit") {
      const limId = tokens[1]?.value;
      const limLabel = tokens[2]?.value;
      const portRef = tokens[3]?.value;
      if (!limId || !limLabel || !portRef) {
        ctx.fail(
          'Expected "limit <id> "<label>" <comp.port> [effort|flow] [min <n>] [max <n>] [scope ...]".',
          lineNo,
          sourceLine,
        );
      }
      let measure: "effort" | "flow" | undefined;
      let minVal: number | undefined;
      let maxVal: number | undefined;
      let scope: "both" | "steady-state" | "transient" | undefined;
      let idx = 4;
      while (idx < tokens.length) {
        const key = tokens[idx].value;
        if (key === "effort" || key === "flow") {
          measure = key;
          idx++;
        } else if (key === "min") {
          minVal = parseFiniteNum(
            tokens[idx + 1]?.value,
            "limit min",
            lineNo,
            sourceLine,
            ctx,
          );
          idx += 2;
        } else if (key === "max") {
          maxVal = parseFiniteNum(
            tokens[idx + 1]?.value,
            "limit max",
            lineNo,
            sourceLine,
            ctx,
          );
          idx += 2;
        } else if (key === "scope") {
          const sc = tokens[idx + 1]?.value;
          if (sc !== "both" && sc !== "steady-state" && sc !== "transient") {
            ctx.fail(`Invalid limit scope "${sc}".`, lineNo, sourceLine);
          }
          scope = sc;
          idx += 2;
        } else {
          ctx.fail(`Unknown limit option "${key}".`, lineNo, sourceLine);
        }
      }
      limits.push({
        id: limId,
        label: limLabel,
        portRef,
        ...(measure ? { measure } : {}),
        ...(minVal !== undefined ? { min: minVal } : {}),
        ...(maxVal !== undefined ? { max: maxVal } : {}),
        ...(scope ? { scope } : {}),
      });
      continue;
    }

    ctx.fail(
      `Unexpected statement inside network "${netId}": "${trimmed}".`,
      lineNo,
      sourceLine,
    );
  }
  ctx.fail(
    `Unclosed network block "${netId}" opened at line ${openLine}.`,
    openLine,
    openSourceLine,
  );
}

/** Export a persisted `ConservationNetworkSpec` to canonical, deterministic System DSL lines. */
export function formatNetworkDsl(
  net: ConservationNetworkSpec,
  atSymbolRef: (regionId: string) => string,
): string {
  const fmtVal = (num?: number, id?: string): string =>
    id ? atSymbolRef(id) : String(Object.is(num ?? 0, -0) ? 0 : (num ?? 0));
  const fmtPorts = (ports: readonly ConservationPortSpec[]) =>
    ports.map((p) => `${p.id}:${p.domain}`).join(" ");

  const lines: string[] = [`network ${net.id} ${JSON.stringify(net.name)} {`];
  if (net.temperatureUnit) {
    lines.push(`  unit ${net.temperatureUnit}`);
  }
  for (const comp of net.components) {
    if (comp.kind === "ground") {
      const hasRef =
        comp.referenceValue !== undefined ||
        comp.referenceValueId !== undefined;
      const tail = hasRef
        ? ` ref ${fmtVal(comp.referenceValue, comp.referenceValueId)}`
        : "";
      lines.push(`  ground ${comp.id} ${fmtPorts(comp.ports)}${tail}`);
    } else if (comp.kind === "effort-source" || comp.kind === "flow-source") {
      const kindWord = comp.kind === "effort-source" ? "effort" : "flow";
      lines.push(
        `  source ${comp.id} ${kindWord} ${fmtPorts(comp.ports)} value ${fmtVal(comp.value, comp.valueId)}`,
      );
    } else if (comp.kind === "resistor") {
      lines.push(
        `  resistor ${comp.id} ${fmtPorts(comp.ports)} R ${fmtVal(comp.resistance, comp.resistanceId)}`,
      );
    } else if (comp.kind === "capacitor") {
      const initTail =
        comp.initialDeltaEffort !== undefined
          ? ` init ${comp.initialDeltaEffort}`
          : "";
      lines.push(
        `  capacitor ${comp.id} ${fmtPorts(comp.ports)} C ${fmtVal(comp.capacitance, comp.capacitanceId)}${initTail}`,
      );
    } else if (comp.kind === "inductor") {
      const initTail =
        comp.initialFlow !== undefined ? ` init ${comp.initialFlow}` : "";
      lines.push(
        `  inductor ${comp.id} ${fmtPorts(comp.ports)} L ${fmtVal(comp.inductance, comp.inductanceId)}${initTail}`,
      );
    } else if (comp.kind === "nonlinear-resistor") {
      const law = comp.law;
      let lawStr: string;
      if (law.type === "power-law") {
        lawStr = `power-law coeff=${fmtVal(law.coeff, law.coeffId)} exponent=${law.exponent}`;
      } else if (law.type === "radiation") {
        lawStr = `radiation emissivity=${law.emissivity} area=${fmtVal(law.areaM2, law.areaM2Id)}`;
      } else if (law.type === "diode") {
        lawStr = `diode iSat=${law.iSat}${law.ideality !== undefined ? ` n=${law.ideality}` : ""}${law.vThermal !== undefined ? ` vt=${law.vThermal}` : ""}`;
      } else {
        lawStr = `temp-resistor r0=${fmtVal(law.r0, law.r0Id)} alpha=${law.alpha}${law.refEffort !== undefined ? ` ref=${law.refEffort}` : ""}`;
      }
      lines.push(`  nonlinear ${comp.id} ${fmtPorts(comp.ports)} ${lawStr}`);
    } else if (comp.kind === "transformer") {
      lines.push(
        `  transformer ${comp.id} ${fmtPorts(comp.ports)} ratio ${fmtVal(comp.ratio, comp.ratioId)}`,
      );
    }
    if (comp.body) {
      lines.push(`  body ${comp.id} ${JSON.stringify(comp.body)}`);
    }
  }
  for (const conn of net.connections) {
    lines.push(`  connect ${conn.from} -> ${conn.to}`);
  }
  if (net.autoSpatialCoupling?.enabled) {
    const parts: string[] = [];
    if (net.autoSpatialCoupling.maxCouplingDistanceM !== undefined)
      parts.push(`max ${net.autoSpatialCoupling.maxCouplingDistanceM}`);
    if (net.autoSpatialCoupling.airConductivityWMK !== undefined)
      parts.push(`k ${net.autoSpatialCoupling.airConductivityWMK}`);
    if (net.autoSpatialCoupling.minClearanceM !== undefined)
      parts.push(`min ${net.autoSpatialCoupling.minClearanceM}`);
    lines.push(`  spatial${parts.length ? " " + parts.join(" ") : ""}`);
  }
  if (net.transient) {
    const trParts: string[] = [];
    if (net.transient.initialMode)
      trParts.push(`initial ${net.transient.initialMode}`);
    if (net.transient.stepsPerPhase !== undefined)
      trParts.push(`steps ${net.transient.stepsPerPhase}`);
    if (net.transient.initialEffortByPort) {
      for (const [k, v] of Object.entries(net.transient.initialEffortByPort)) {
        trParts.push(`init ${k}=${v}`);
      }
    }
    if (trParts.length) lines.push(`  transient ${trParts.join(" ")}`);
    for (const ph of net.transient.phases) {
      const scales = ph.sourceScale
        ? Object.entries(ph.sourceScale)
            .map(([k, v]) => `${k}=${v}`)
            .join(" ")
        : "";
      lines.push(
        `  phase ${ph.id} ${JSON.stringify(ph.name)} ${ph.durationS}${scales ? ` scale ${scales}` : ""}`,
      );
    }
  }
  for (const lim of net.limits ?? []) {
    const parts: string[] = [
      `limit ${lim.id} ${JSON.stringify(lim.label)} ${lim.portRef}`,
    ];
    if (lim.measure) parts.push(lim.measure);
    if (lim.min !== undefined) parts.push(`min ${lim.min}`);
    if (lim.max !== undefined) parts.push(`max ${lim.max}`);
    if (lim.scope) parts.push(`scope ${lim.scope}`);
    lines.push(`  ${parts.join(" ")}`);
  }
  lines.push("}");
  return lines.join("\n");
}

/** Resolve symbol references in parsed `DslNetwork` nodes and apply them onto `staged`. */
export function applyNetworks(
  staged: RegionSession,
  networks: readonly DslNetwork[],
  resolveRef: (ref: string) => string | null,
  patch?: { updated: string[]; added: string[] },
): number {
  let unchanged = 0;
  for (const net of networks) {
    const rawSpec: ConservationNetworkSpec = {
      id: net.id,
      name: net.name,
      ...(net.temperatureUnit ? { temperatureUnit: net.temperatureUnit } : {}),
      components: net.components,
      connections: net.connections,
      ...(net.autoSpatialCoupling
        ? { autoSpatialCoupling: net.autoSpatialCoupling }
        : {}),
      ...(net.transient ? { transient: net.transient } : {}),
      ...(net.limits ? { limits: net.limits } : {}),
    };
    const spec = resolveConservationNetworkRefs(rawSpec, (ref) => {
      const resolved = resolveRef(ref);
      if (!resolved) {
        throw Error(
          `DSL line ${net.line}: could not resolve network reference "${ref}".`,
        );
      }
      return resolved;
    });

    const existing = (staged.state.networks ?? []).find(
      (n) => n.id === spec.id,
    );
    if (existing && patch) {
      if (sameJson(existing, spec)) {
        unchanged++;
      } else {
        staged.setConservationNetwork(spec);
        patch.updated.push(`network:${spec.id}`);
      }
    } else {
      staged.setConservationNetwork(spec);
      patch?.added.push(`network:${spec.id}`);
    }
  }
  return unchanged;
}
