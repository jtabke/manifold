/** Multi-domain block parsers (`catalog`, `blueprint`, `ode`, `bom`, `external`),
 * their AST types, and shared structured-token/CSV helpers for Manifold's
 * Declarative System DSL. Strictly acyclic leaf with zero imports from systemDslParser. */
import { readCsv } from "./dataSources.ts";
import type { Point } from "./document.ts";

export type DslValueOrRef =
  | { kind: "number"; value: number }
  | { kind: "ref"; ref: string };

export type DslCatalog = {
  id: string;
  label: string;
  csv: string;
  line: number;
  explicitId?: string;
  at?: Point;
};

export type DslBlueprintEnvelope = {
  width?: DslValueOrRef;
  height?: DslValueOrRef;
  label?: string;
  line: number;
};

export type DslBlueprintShape = {
  id: string;
  label: string;
  kind: "rect" | "circle" | "polygon";
  x?: DslValueOrRef;
  y?: DslValueOrRef;
  width?: DslValueOrRef;
  height?: DslValueOrRef;
  radius?: DslValueOrRef;
  rotationDeg?: DslValueOrRef;
  points?: { x: number; y: number }[];
  role?: "part" | "keepout" | "obstacle";
  color?: string;
  dragProp?: "x" | "y" | "width" | "height" | "radius";
  dragVarRef?: string;
  line: number;
};

export type DslBlueprintClearance = {
  id: string;
  label: string;
  aId: string;
  bId: string;
  minGap?: DslValueOrRef;
  line: number;
};

export type DslBlueprint = {
  id: string;
  title: string;
  preset: "parametric" | "aircraft-top" | "beam-section";
  unitLabel?: string;
  unitScale?: number;
  envelope?: DslBlueprintEnvelope;
  shapes: DslBlueprintShape[];
  clearances: DslBlueprintClearance[];
  // Aircraft-top bindings
  diskAreaRef?: string;
  wingspanRef?: string;
  wingspanM?: number;
  ldRef?: string;
  grossMassRef?: string;
  payloadMassRef?: string;
  rotorCount?: 2 | 4 | 6;
  fuselageWidthM?: number;
  fuselageLengthM?: number;
  boxWidthM?: number;
  boxLengthM?: number;
  minClearanceM?: number;
  // Beam-section bindings
  widthRef?: string;
  heightRef?: string;
  safetyFactorRef?: string;
  wallFraction?: number;
  line: number;
  explicitId?: string;
  at?: Point;
};

export type DslOdeState = {
  id: string;
  name: string;
  unit: string;
  initial?: DslValueOrRef;
  min?: DslValueOrRef;
  max?: DslValueOrRef;
  color?: string;
  line: number;
};

export type DslOdeCoupling = {
  stateId: string;
  coeff?: DslValueOrRef;
  power?: number;
  line: number;
};

export type DslOdeRate = {
  rate?: DslValueOrRef;
  rateScale?: number;
  decay?: DslValueOrRef;
  eq?: DslValueOrRef;
  stepDelta?: DslValueOrRef;
  couplings: DslOdeCoupling[];
  clampMin?: number;
  clampMax?: number;
  line: number;
};

export type DslOdePhase = {
  id: string;
  name: string;
  duration?: DslValueOrRef;
  rates: Record<string, DslOdeRate>;
  line: number;
};

export type DslOdeExport = {
  stateId: string;
  metric: "min" | "max" | "end" | "delta";
  targetRef: string;
  line: number;
};

export type DslOde = {
  id: string;
  title: string;
  states: DslOdeState[];
  phases: DslOdePhase[];
  exports: DslOdeExport[];
  line: number;
  explicitId?: string;
  at?: Point;
};

export type DslBomUse = {
  catalogRef: string;
  labelColumn?: string;
  columnBindings: Record<string, string>;
  line: number;
};

export type DslBom = {
  id: string;
  title: string;
  objectiveMode: "min" | "max";
  objectiveRef: string;
  secondaryMode?: "min" | "max";
  secondaryRef?: string;
  uses: DslBomUse[];
  continuousRefs?: string[];
  requirementRefs?: string[];
  maxCombos?: number;
  includeLiveConstraints?: boolean;
  optimizeContinuous?: boolean;
  line: number;
  explicitId?: string;
  at?: Point;
};

export type DslExternalBinding = {
  port: string;
  ref: string;
  line: number;
};

export type DslExternalDataBinding = {
  port: string;
  upstreamId: string;
  upstreamPort: string;
  line: number;
};

export type DslExternal = {
  id: string;
  title: string;
  adapterId: string;
  adapterVersion: string;
  inputs: DslExternalBinding[];
  outputs: DslExternalBinding[];
  dataInputs?: DslExternalDataBinding[];
  options?: Record<string, unknown>;
  line: number;
  explicitId?: string;
  at?: Point;
};

export type DslSourceLine = {
  lineNo: number;
  sourceLine: string;
  trimmed: string;
  commentUnit?: string;
};

export type DslParsedBlockHeader = {
  id: string;
  name?: string;
  flags: Set<string>;
  activeTarget?: string;
  explicitId?: string;
  at?: Point;
};

export type DomainParserContext = {
  nextLine: () => DslSourceLine | null;
  nextRawLine: () => string | null;
  getSourceLine: (lineNo: number) => string;
  fail: (
    message: string,
    line: number,
    sourceLine: string,
    column?: number,
  ) => never;
  parseQuotedString: (
    raw: string,
    startIndex: number,
    line: number,
    sourceLine: string,
  ) => { value: string; nextIndex: number };
  parseBlockHeader: (
    headerRest: string,
    line: number,
    sourceLine: string,
    allowedFlags: readonly string[],
    missingIdMessage: string,
  ) => DslParsedBlockHeader;
  bumpRegionCount: (line: number, sourceLine: string) => void;
};

export const DSL_IDENT_RE = /^[A-Za-z][A-Za-z0-9_-]{0,79}$/;
export const SYMBOL_REF_RE = /^@?[A-Za-z_][A-Za-z0-9_.-]{0,160}$/;
const AT_SYMBOL_REF_RE = /^@[A-Za-z_][A-Za-z0-9_.-]{0,160}$/;
const EXTERNAL_ADAPTER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const EXTERNAL_PORT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const EXTERNAL_OPT_KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const RATE_KEYWORDS = new Set(["scale", "decay", "eq", "step", "clamp"]);

const BLUEPRINT_REF_FIELDS: Record<
  string,
  | "diskAreaRef"
  | "ldRef"
  | "grossMassRef"
  | "payloadMassRef"
  | "widthRef"
  | "heightRef"
  | "safetyFactorRef"
> = {
  disk_area: "diskAreaRef",
  ld: "ldRef",
  gross_mass: "grossMassRef",
  payload_mass: "payloadMassRef",
  width: "widthRef",
  height: "heightRef",
  safety_factor: "safetyFactorRef",
};

const BLUEPRINT_POS_NUM_FIELDS: Record<
  string,
  | "wingspanM"
  | "fuselageWidthM"
  | "fuselageLengthM"
  | "boxWidthM"
  | "boxLengthM"
  | "minClearanceM"
> = {
  wingspan_m: "wingspanM",
  fuselage_width: "fuselageWidthM",
  fuselage_length: "fuselageLengthM",
  box_width: "boxWidthM",
  box_length: "boxLengthM",
  min_clearance: "minClearanceM",
};

export function formatCsvCell(cell: string): string {
  if (/[",\r\n]/.test(cell)) {
    return `"${cell.replaceAll('"', '""')}"`;
  }
  return cell;
}

export function serializeCsvTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  return [
    headers.map(formatCsvCell).join(","),
    ...rows.map((r) => r.map(formatCsvCell).join(",")),
  ].join("\n");
}

type StructuredToken =
  | { kind: "string"; value: string; col: number }
  | { kind: "bracket"; value: string; col: number }
  | { kind: "word"; value: string; col: number };

function tokenizeStructuredLine(
  ctx: DomainParserContext,
  raw: string,
  line: number,
  sourceLine: string,
): StructuredToken[] {
  const tokens: StructuredToken[] = [];
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (i >= raw.length) break;
    const col = i + 1;
    if (raw[i] === '"') {
      const str = ctx.parseQuotedString(raw, i, line, sourceLine);
      tokens.push({ kind: "string", value: str.value, col });
      i = str.nextIndex;
      continue;
    }
    if (raw[i] === "[") {
      const close = raw.indexOf("]", i + 1);
      if (close < 0) {
        ctx.fail('Unterminated "[" bracket list.', line, sourceLine, col);
      }
      tokens.push({ kind: "bracket", value: raw.slice(i + 1, close), col });
      i = close + 1;
      continue;
    }
    let j = i;
    while (
      j < raw.length &&
      !/\s/.test(raw[j]) &&
      raw[j] !== '"' &&
      raw[j] !== "["
    ) {
      j++;
    }
    tokens.push({ kind: "word", value: raw.slice(i, j), col });
    i = j;
  }
  return tokens;
}

function parseFiniteNumberToken(
  ctx: DomainParserContext,
  tok: StructuredToken | undefined,
  line: number,
  sourceLine: string,
  label: string,
  opts?: {
    positive?: boolean;
    nonNegative?: boolean;
    integer?: boolean;
    min?: number;
    max?: number;
  },
): number {
  if (!tok || tok.kind !== "word") {
    ctx.fail(
      `Expected numeric value for ${label}.`,
      line,
      sourceLine,
      tok?.col ?? 1,
    );
  }
  const n = Number(tok.value);
  if (!Number.isFinite(n)) {
    ctx.fail(
      `Expected finite number for ${label}, got "${tok.value}".`,
      line,
      sourceLine,
      tok.col,
    );
  }
  if (opts?.integer && !Number.isSafeInteger(n)) {
    ctx.fail(
      `Expected integer for ${label}, got "${tok.value}".`,
      line,
      sourceLine,
      tok.col,
    );
  }
  if (opts?.positive && n <= 0) {
    ctx.fail(
      `${label} must be a positive finite number, got "${tok.value}".`,
      line,
      sourceLine,
      tok.col,
    );
  }
  if (opts?.nonNegative && n < 0) {
    ctx.fail(
      `${label} must be a non-negative finite number, got "${tok.value}".`,
      line,
      sourceLine,
      tok.col,
    );
  }
  if (opts?.min !== undefined && n < opts.min) {
    ctx.fail(
      `${label} must be >= ${opts.min}, got "${tok.value}".`,
      line,
      sourceLine,
      tok.col,
    );
  }
  if (opts?.max !== undefined && n > opts.max) {
    ctx.fail(
      `${label} must be <= ${opts.max}, got "${tok.value}".`,
      line,
      sourceLine,
      tok.col,
    );
  }
  return n;
}

function parseValueOrRef(
  ctx: DomainParserContext,
  tok: StructuredToken | undefined,
  line: number,
  sourceLine: string,
  label: string,
  opts?: { positive?: boolean; nonNegative?: boolean },
): DslValueOrRef {
  if (!tok || tok.kind !== "word") {
    ctx.fail(
      `Expected number or @symbol for ${label}.`,
      line,
      sourceLine,
      tok?.col ?? 1,
    );
  }
  if (tok.value.startsWith("@")) {
    if (!AT_SYMBOL_REF_RE.test(tok.value)) {
      ctx.fail(
        `Invalid symbol reference "${tok.value}" for ${label}.`,
        line,
        sourceLine,
        tok.col,
      );
    }
    return { kind: "ref", ref: tok.value };
  }
  const value = parseFiniteNumberToken(ctx, tok, line, sourceLine, label, opts);
  return { kind: "number", value };
}

function parseSymbolRefToken(
  ctx: DomainParserContext,
  tok: StructuredToken | undefined,
  line: number,
  sourceLine: string,
  label: string,
): string {
  if (!tok || tok.kind !== "word" || !SYMBOL_REF_RE.test(tok.value)) {
    ctx.fail(
      `Expected symbol reference (e.g. @sym) for ${label}${tok ? `, got "${tok.value}"` : ""}.`,
      line,
      sourceLine,
      tok?.col ?? 1,
    );
  }
  return tok.value;
}

function parsePointList(
  ctx: DomainParserContext,
  bracketContent: string,
  line: number,
  sourceLine: string,
  col: number,
): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  const trimmed = bracketContent.trim();
  if (!trimmed) {
    ctx.fail(
      "Polygon points list cannot be empty (requires 3 to 64 vertices).",
      line,
      sourceLine,
      col,
    );
  }
  let pos = 0;
  const pairRe =
    /\s*\(\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*,\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*\)\s*/y;
  while (pos < trimmed.length) {
    pairRe.lastIndex = pos;
    const m = pairRe.exec(trimmed);
    if (!m) {
      ctx.fail(
        `Invalid polygon vertex near "${trimmed.slice(pos, pos + 24)}". Expected "(x, y)" coordinate pairs.`,
        line,
        sourceLine,
        col,
      );
    }
    const x = Number(m[1]);
    const y = Number(m[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      ctx.fail(
        "Polygon vertex coordinates must be finite numbers.",
        line,
        sourceLine,
        col,
      );
    }
    points.push({ x, y });
    pos = pairRe.lastIndex;
    if (pos < trimmed.length) {
      if (trimmed[pos] !== ",") {
        ctx.fail(
          `Expected "," between polygon vertices near "${trimmed.slice(pos, pos + 20)}".`,
          line,
          sourceLine,
          col,
        );
      }
      pos++;
      while (pos < trimmed.length && /\s/.test(trimmed[pos])) pos++;
    }
  }
  if (points.length < 3 || points.length > 64) {
    ctx.fail(
      `Polygon requires 3 to 64 vertices, got ${points.length}.`,
      line,
      sourceLine,
      col,
    );
  }
  return points;
}

function parseCsvItemsLine(
  ctx: DomainParserContext,
  raw: string,
  line: number,
  sourceLine: string,
): { items: string[]; singleQuoted: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) {
    ctx.fail("Expected comma-separated values.", line, sourceLine);
  }
  const items: string[] = [];
  let i = 0;
  let allSingleQuoted = true;
  while (i < trimmed.length) {
    while (i < trimmed.length && /\s/.test(trimmed[i])) i++;
    if (i >= trimmed.length) break;
    if (trimmed[i] === '"') {
      const str = ctx.parseQuotedString(trimmed, i, line, sourceLine);
      items.push(str.value);
      i = str.nextIndex;
      while (i < trimmed.length && /\s/.test(trimmed[i])) i++;
      if (i < trimmed.length) {
        if (trimmed[i] !== ",") {
          ctx.fail(
            `Expected "," between catalog values near "${trimmed.slice(i, i + 20)}".`,
            line,
            sourceLine,
            i + 1,
          );
        }
        i++;
      }
    } else {
      allSingleQuoted = false;
      const comma = trimmed.indexOf(",", i);
      const end = comma < 0 ? trimmed.length : comma;
      items.push(trimmed.slice(i, end).trim());
      i = comma < 0 ? trimmed.length : comma + 1;
    }
  }
  return { items, singleQuoted: allSingleQuoted && items.length === 1 };
}

function findCharOutsideQuotes(raw: string, target: string): number {
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === target) return i;
  }
  return -1;
}

function parseBomColumnBindings(
  ctx: DomainParserContext,
  raw: string,
  bindings: Record<string, string>,
  line: number,
  sourceLine: string,
): void {
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && /[\s,]/.test(raw[i])) i++;
    if (i >= raw.length) break;
    if (raw[i] !== '"') {
      ctx.fail(
        `Expected quoted CSV column name in BOM binding near "${raw.slice(i, i + 24)}".`,
        line,
        sourceLine,
        i + 1,
      );
    }
    const colStr = ctx.parseQuotedString(raw, i, line, sourceLine);
    const colName = colStr.value;
    if (!colName.trim()) {
      ctx.fail(
        "CSV column name in BOM binding cannot be empty.",
        line,
        sourceLine,
        i + 1,
      );
    }
    i = colStr.nextIndex;
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (raw.slice(i, i + 2) !== "->") {
      ctx.fail(
        `Expected "->" after column "${colName}" in BOM binding.`,
        line,
        sourceLine,
        i + 1,
      );
    }
    i += 2;
    while (i < raw.length && /\s/.test(raw[i])) i++;
    let end = i;
    while (end < raw.length && !/[\s,]/.test(raw[end])) end++;
    const ref = raw.slice(i, end);
    if (!ref || !SYMBOL_REF_RE.test(ref)) {
      ctx.fail(
        `Expected @symbol target after "->" for column "${colName}"${ref ? `, got "${ref}"` : ""}.`,
        line,
        sourceLine,
        i + 1,
      );
    }
    if (Object.hasOwn(bindings, colName)) {
      ctx.fail(
        `Duplicate column binding "${colName}" in BOM use block.`,
        line,
        sourceLine,
        i + 1,
      );
    }
    bindings[colName] = ref;
    i = end;
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (i < raw.length) {
      if (raw[i] !== ",") {
        ctx.fail(
          `Expected "," between BOM column bindings near "${raw.slice(i, i + 20)}".`,
          line,
          sourceLine,
          i + 1,
        );
      }
      i++;
    }
  }
}

export function parseCatalogBlock(
  ctx: DomainParserContext,
  headerRest: string,
  openLine: number,
  openSourceLine: string,
): DslCatalog {
  const header = ctx.parseBlockHeader(
    headerRest,
    openLine,
    openSourceLine,
    [],
    'Expected catalog identifier, e.g. catalog motors "BLDC Motors" {.',
  );
  const catalogId = header.id;
  const label = (header.name ?? catalogId).trim();
  if (!label || label.length > 160) {
    ctx.fail(
      "Catalog label must be 1–160 characters.",
      openLine,
      openSourceLine,
    );
  }

  let rawCsv: string | undefined;
  let headerLine: string | undefined;
  let headerCount = 0;
  let rawHeaderMode = false;
  const dataLines: string[] = [];

  for (let next = ctx.nextLine(); next; next = ctx.nextLine()) {
    const { lineNo, sourceLine, trimmed } = next;
    if (trimmed === "}") {
      const csv =
        rawCsv !== undefined
          ? rawCsv
          : headerLine !== undefined
            ? [headerLine, ...dataLines].join("\n")
            : "";
      if (!csv.trim()) {
        ctx.fail(
          `Catalog "${catalogId}" must define csv """...""" or headers + row lines.`,
          openLine,
          openSourceLine,
        );
      }
      try {
        readCsv({ name: label, csv });
      } catch (err) {
        ctx.fail(
          `Invalid CSV in catalog "${catalogId}": ${(err as Error).message}`,
          openLine,
          openSourceLine,
        );
      }
      ctx.bumpRegionCount(openLine, openSourceLine);
      return {
        id: catalogId,
        label,
        csv,
        line: openLine,
        ...(header.explicitId ? { explicitId: header.explicitId } : {}),
        ...(header.at ? { at: header.at } : {}),
      };
    }

    if (/^csv\s+"""/.test(trimmed)) {
      if (
        rawCsv !== undefined ||
        headerLine !== undefined ||
        dataLines.length
      ) {
        ctx.fail(
          `Catalog "${catalogId}" cannot define multiple CSV blocks or mix csv """...""" with headers/row.`,
          lineNo,
          sourceLine,
        );
      }
      const afterOpen = trimmed.replace(/^csv\s+"""/, "");
      if (afterOpen.endsWith('"""') && afterOpen.length >= 3) {
        rawCsv = afterOpen.slice(0, -3).trim();
        continue;
      }
      if (afterOpen.trim().length > 0) {
        ctx.fail(
          'Expected newline after opening csv """ in catalog block.',
          lineNo,
          sourceLine,
        );
      }
      const csvLines: string[] = [];
      let closed = false;
      for (
        let line = ctx.nextRawLine();
        line !== null;
        line = ctx.nextRawLine()
      ) {
        if (line.trim() === '"""') {
          closed = true;
          break;
        }
        csvLines.push(line);
      }
      if (!closed) {
        ctx.fail(
          `Unclosed csv """...""" block in catalog "${catalogId}" opened at line ${lineNo}.`,
          lineNo,
          sourceLine,
        );
      }
      const nonEmpty = csvLines.filter((l) => l.trim().length > 0);
      const minIndent = nonEmpty.length
        ? Math.min(
            ...nonEmpty.map((l) => {
              const m = l.match(/^[ \t]*/);
              return m ? m[0].length : 0;
            }),
          )
        : 0;
      rawCsv = nonEmpty.map((l) => l.slice(minIndent)).join("\n");
      continue;
    }

    if (/^headers\s+/.test(trimmed)) {
      if (rawCsv !== undefined) {
        ctx.fail(
          `Catalog "${catalogId}" cannot mix headers with csv """...""".`,
          lineNo,
          sourceLine,
        );
      }
      if (headerLine !== undefined) {
        ctx.fail(
          `Duplicate headers line in catalog "${catalogId}".`,
          lineNo,
          sourceLine,
        );
      }
      const parsedHeaders = parseCsvItemsLine(
        ctx,
        trimmed.slice("headers".length),
        lineNo,
        sourceLine,
      );
      if (parsedHeaders.singleQuoted && parsedHeaders.items[0].includes(",")) {
        headerLine = parsedHeaders.items[0];
        rawHeaderMode = true;
        headerCount = headerLine.split(",").length;
      } else {
        headerLine = parsedHeaders.items.map(formatCsvCell).join(",");
        headerCount = parsedHeaders.items.length;
      }
      continue;
    }

    if (/^row\s+/.test(trimmed)) {
      if (rawCsv !== undefined) {
        ctx.fail(
          `Catalog "${catalogId}" cannot mix row with csv """...""".`,
          lineNo,
          sourceLine,
        );
      }
      if (headerLine === undefined) {
        ctx.fail(
          `Catalog "${catalogId}" requires a "headers" line before "row".`,
          lineNo,
          sourceLine,
        );
      }
      const parsedRow = parseCsvItemsLine(
        ctx,
        trimmed.slice("row".length),
        lineNo,
        sourceLine,
      );
      if (parsedRow.singleQuoted && (rawHeaderMode || headerCount > 1)) {
        dataLines.push(parsedRow.items[0]);
      } else {
        dataLines.push(parsedRow.items.map(formatCsvCell).join(","));
      }
      continue;
    }

    ctx.fail(
      `Unexpected statement inside catalog "${catalogId}": "${trimmed}". Expected csv """...""", headers, or row.`,
      lineNo,
      sourceLine,
    );
  }
  ctx.fail(
    `Unclosed catalog block "${catalogId}" opened at line ${openLine}.`,
    openLine,
    openSourceLine,
  );
}

export function parseBlueprintBlock(
  ctx: DomainParserContext,
  headerRest: string,
  openLine: number,
  openSourceLine: string,
): DslBlueprint {
  const header = ctx.parseBlockHeader(
    headerRest,
    openLine,
    openSourceLine,
    [],
    'Expected blueprint identifier, e.g. blueprint pkg "Module Packaging" {.',
  );
  const bpId = header.id;
  const title = (header.name ?? bpId).trim();
  if (!title || title.length > 160) {
    ctx.fail(
      "Blueprint title must be 1–160 characters.",
      openLine,
      openSourceLine,
    );
  }

  const bp: DslBlueprint = {
    id: bpId,
    title,
    preset: "parametric",
    shapes: [],
    clearances: [],
    line: openLine,
    ...(header.explicitId ? { explicitId: header.explicitId } : {}),
    ...(header.at ? { at: header.at } : {}),
  };
  let presetExplicit = false;
  const seenShapes = new Set<string>();
  const seenClearances = new Set<string>();

  for (let next = ctx.nextLine(); next; next = ctx.nextLine()) {
    const { lineNo, sourceLine, trimmed } = next;
    if (trimmed === "}") {
      if (bp.preset === "parametric") {
        if (bp.shapes.length < 1 || bp.shapes.length > 24) {
          ctx.fail(
            `Parametric blueprint "${bpId}" requires 1 to 24 shapes (got ${bp.shapes.length}).`,
            openLine,
            openSourceLine,
          );
        }
        if (bp.clearances.length > 24) {
          ctx.fail(
            `Parametric blueprint "${bpId}" supports up to 24 clearances.`,
            openLine,
            openSourceLine,
          );
        }
        for (const clr of bp.clearances) {
          if (!seenShapes.has(clr.aId)) {
            ctx.fail(
              `Clearance "${clr.id}" references unknown shape "${clr.aId}".`,
              clr.line,
              ctx.getSourceLine(clr.line),
            );
          }
          if (clr.bId !== "envelope" && !seenShapes.has(clr.bId)) {
            ctx.fail(
              `Clearance "${clr.id}" references unknown target "${clr.bId}".`,
              clr.line,
              ctx.getSourceLine(clr.line),
            );
          }
          if (clr.bId === "envelope" && !bp.envelope) {
            ctx.fail(
              `Clearance "${clr.id}" targets "envelope" but no envelope is defined in blueprint "${bpId}".`,
              clr.line,
              ctx.getSourceLine(clr.line),
            );
          }
        }
      } else if (
        bp.shapes.length > 0 ||
        bp.clearances.length > 0 ||
        bp.envelope
      ) {
        ctx.fail(
          `Blueprint "${bpId}" with preset "${bp.preset}" cannot contain parametric shapes, clearances, or envelope.`,
          openLine,
          openSourceLine,
        );
      }
      ctx.bumpRegionCount(openLine, openSourceLine);
      return bp;
    }

    const tokens = tokenizeStructuredLine(ctx, trimmed, lineNo, sourceLine);
    const kw = tokens[0]?.kind === "word" ? tokens[0].value : "";

    if (kw === "preset") {
      if (presetExplicit) {
        ctx.fail(
          `Duplicate "preset" in blueprint "${bpId}".`,
          lineNo,
          sourceLine,
        );
      }
      const val = tokens[1]?.kind === "word" ? tokens[1].value : "";
      if (
        val !== "parametric" &&
        val !== "aircraft-top" &&
        val !== "beam-section"
      ) {
        ctx.fail(
          `Invalid blueprint preset "${val}". Expected parametric, aircraft-top, or beam-section.`,
          lineNo,
          sourceLine,
        );
      }
      if (tokens.length > 2) {
        ctx.fail(
          `Unexpected trailing token "${tokens[2].value}" after preset.`,
          lineNo,
          sourceLine,
          tokens[2].col,
        );
      }
      bp.preset = val;
      presetExplicit = true;
      continue;
    }

    if (kw === "unit") {
      const labelTok = tokens[1];
      if (
        !labelTok ||
        labelTok.kind !== "string" ||
        !labelTok.value.trim() ||
        labelTok.value.length > 24
      ) {
        ctx.fail(
          'Expected short quoted unit label, e.g. unit "mm" scale 1000.',
          lineNo,
          sourceLine,
        );
      }
      bp.unitLabel = labelTok.value;
      let idx = 2;
      if (idx < tokens.length) {
        if (tokens[idx].kind !== "word" || tokens[idx].value !== "scale") {
          ctx.fail(
            `Expected "scale <n>" after unit label, got "${tokens[idx].value}".`,
            lineNo,
            sourceLine,
            tokens[idx].col,
          );
        }
        bp.unitScale = parseFiniteNumberToken(
          ctx,
          tokens[idx + 1],
          lineNo,
          sourceLine,
          "unit scale",
          { positive: true },
        );
        idx += 2;
      }
      if (idx < tokens.length) {
        ctx.fail(
          `Unexpected trailing token "${tokens[idx].value}" in unit directive.`,
          lineNo,
          sourceLine,
          tokens[idx].col,
        );
      }
      continue;
    }

    if (kw === "envelope") {
      if (bp.envelope) {
        ctx.fail(
          `Duplicate "envelope" in blueprint "${bpId}".`,
          lineNo,
          sourceLine,
        );
      }
      const env: DslBlueprintEnvelope = { line: lineNo };
      let idx = 1;
      while (idx < tokens.length) {
        const tok = tokens[idx];
        if (tok.kind === "string") {
          if (!tok.value.trim() || tok.value.length > 160) {
            ctx.fail(
              "Envelope label must be 1–160 characters.",
              lineNo,
              sourceLine,
              tok.col,
            );
          }
          env.label = tok.value;
          idx++;
          continue;
        }
        if (
          tok.kind === "word" &&
          (tok.value === "width" || tok.value === "height")
        ) {
          env[tok.value] = parseValueOrRef(
            ctx,
            tokens[idx + 1],
            lineNo,
            sourceLine,
            `envelope ${tok.value}`,
            { positive: true },
          );
          idx += 2;
          continue;
        }
        if (tok.kind === "word" && tok.value === "label") {
          const lbl = tokens[idx + 1];
          if (
            !lbl ||
            lbl.kind !== "string" ||
            !lbl.value.trim() ||
            lbl.value.length > 160
          ) {
            ctx.fail(
              "Expected quoted label after envelope label.",
              lineNo,
              sourceLine,
              tok.col,
            );
          }
          env.label = lbl.value;
          idx += 2;
          continue;
        }
        ctx.fail(
          `Unexpected token "${tok.value}" in envelope directive.`,
          lineNo,
          sourceLine,
          tok.col,
        );
      }
      if (!env.width && !env.height) {
        ctx.fail(
          'Envelope requires width and/or height, e.g. envelope width 120 height 100 "Chassis".',
          lineNo,
          sourceLine,
        );
      }
      bp.envelope = env;
      continue;
    }

    if (kw === "rect" || kw === "circle" || kw === "polygon") {
      const idTok = tokens[1];
      if (!idTok || idTok.kind !== "word" || !DSL_IDENT_RE.test(idTok.value)) {
        ctx.fail(
          `Expected shape identifier after "${kw}".`,
          lineNo,
          sourceLine,
          idTok?.col ?? 1,
        );
      }
      const shapeId = idTok.value;
      if (shapeId === "envelope") {
        ctx.fail(
          'Shape ID cannot be reserved name "envelope".',
          lineNo,
          sourceLine,
          idTok.col,
        );
      }
      if (seenShapes.has(shapeId)) {
        ctx.fail(
          `Duplicate shape "${shapeId}" in blueprint "${bpId}".`,
          lineNo,
          sourceLine,
          idTok.col,
        );
      }
      if (bp.shapes.length >= 24) {
        ctx.fail(
          `Blueprint "${bpId}" supports up to 24 shapes.`,
          lineNo,
          sourceLine,
        );
      }
      let idx = 2;
      let shapeLabel = shapeId;
      if (tokens[idx]?.kind === "string") {
        shapeLabel = tokens[idx].value;
        if (!shapeLabel.trim() || shapeLabel.length > 128) {
          ctx.fail(
            "Shape label must be 1–128 characters.",
            lineNo,
            sourceLine,
            tokens[idx].col,
          );
        }
        idx++;
      }
      const shape: DslBlueprintShape = {
        id: shapeId,
        label: shapeLabel,
        kind: kw,
        line: lineNo,
      };
      while (idx < tokens.length) {
        const tok = tokens[idx];
        if (tok.kind !== "word") {
          ctx.fail(
            `Unexpected token "${tok.value}" in ${kw} "${shapeId}".`,
            lineNo,
            sourceLine,
            tok.col,
          );
        }
        const prop = tok.value;
        if (prop === "x" || prop === "y") {
          shape[prop] = parseValueOrRef(
            ctx,
            tokens[idx + 1],
            lineNo,
            sourceLine,
            `${shapeId}.${prop}`,
          );
          idx += 2;
        } else if ((prop === "width" || prop === "height") && kw === "rect") {
          shape[prop] = parseValueOrRef(
            ctx,
            tokens[idx + 1],
            lineNo,
            sourceLine,
            `${shapeId}.${prop}`,
            { positive: true },
          );
          idx += 2;
        } else if (prop === "radius" && kw === "circle") {
          shape.radius = parseValueOrRef(
            ctx,
            tokens[idx + 1],
            lineNo,
            sourceLine,
            `${shapeId}.radius`,
            { positive: true },
          );
          idx += 2;
        } else if ((prop === "rot" || prop === "rotation") && kw !== "circle") {
          shape.rotationDeg = parseValueOrRef(
            ctx,
            tokens[idx + 1],
            lineNo,
            sourceLine,
            `${shapeId}.rot`,
          );
          idx += 2;
        } else if (prop === "points" && kw === "polygon") {
          const ptsTok = tokens[idx + 1];
          if (!ptsTok || ptsTok.kind !== "bracket") {
            ctx.fail(
              `Expected points [(x1,y1), (x2,y2), ...] in polygon "${shapeId}".`,
              lineNo,
              sourceLine,
              tok.col,
            );
          }
          shape.points = parsePointList(
            ctx,
            ptsTok.value,
            lineNo,
            sourceLine,
            ptsTok.col,
          );
          idx += 2;
        } else if (prop === "role") {
          const roleTok = tokens[idx + 1];
          const roleVal = roleTok?.kind === "word" ? roleTok.value : "";
          if (
            roleVal !== "part" &&
            roleVal !== "keepout" &&
            roleVal !== "obstacle"
          ) {
            ctx.fail(
              `Invalid shape role "${roleVal}". Expected part, keepout, or obstacle.`,
              lineNo,
              sourceLine,
              roleTok?.col ?? tok.col,
            );
          }
          shape.role = roleVal;
          idx += 2;
        } else if (prop === "color") {
          const colorTok = tokens[idx + 1];
          if (
            !colorTok ||
            colorTok.kind !== "string" ||
            !colorTok.value.trim() ||
            colorTok.value.length > 32
          ) {
            ctx.fail(
              'Expected quoted color string, e.g. color "#38bdf8".',
              lineNo,
              sourceLine,
              colorTok?.col ?? tok.col,
            );
          }
          shape.color = colorTok.value;
          idx += 2;
        } else if (prop === "drag") {
          const dragPropTok = tokens[idx + 1];
          const dp = dragPropTok?.kind === "word" ? dragPropTok.value : "";
          if (
            dp !== "x" &&
            dp !== "y" &&
            dp !== "width" &&
            dp !== "height" &&
            dp !== "radius"
          ) {
            ctx.fail(
              `Invalid drag property "${dp}". Expected x, y, width, height, or radius.`,
              lineNo,
              sourceLine,
              dragPropTok?.col ?? tok.col,
            );
          }
          shape.dragProp = dp;
          shape.dragVarRef = parseSymbolRefToken(
            ctx,
            tokens[idx + 2],
            lineNo,
            sourceLine,
            `${shapeId}.drag`,
          );
          idx += 3;
        } else {
          ctx.fail(
            `Unknown property "${prop}" in ${kw} "${shapeId}".`,
            lineNo,
            sourceLine,
            tok.col,
          );
        }
      }
      if (kw === "polygon" && !shape.points) {
        ctx.fail(
          `Polygon "${shapeId}" requires points [(x1,y1), (x2,y2), ...].`,
          lineNo,
          sourceLine,
        );
      }
      seenShapes.add(shapeId);
      bp.shapes.push(shape);
      continue;
    }

    if (kw === "clearance") {
      const idTok = tokens[1];
      if (!idTok || idTok.kind !== "word" || !DSL_IDENT_RE.test(idTok.value)) {
        ctx.fail(
          "Expected clearance identifier after clearance.",
          lineNo,
          sourceLine,
          idTok?.col ?? 1,
        );
      }
      const clrId = idTok.value;
      if (seenClearances.has(clrId)) {
        ctx.fail(
          `Duplicate clearance "${clrId}" in blueprint "${bpId}".`,
          lineNo,
          sourceLine,
          idTok.col,
        );
      }
      let idx = 2;
      let clrLabel = clrId;
      if (tokens[idx]?.kind === "string") {
        clrLabel = tokens[idx].value;
        if (!clrLabel.trim() || clrLabel.length > 128) {
          ctx.fail(
            "Clearance label must be 1–128 characters.",
            lineNo,
            sourceLine,
            tokens[idx].col,
          );
        }
        idx++;
      }
      const aTok = tokens[idx];
      const arrowTok = tokens[idx + 1];
      const bTok = tokens[idx + 2];
      if (
        !aTok ||
        aTok.kind !== "word" ||
        !DSL_IDENT_RE.test(aTok.value) ||
        !arrowTok ||
        arrowTok.kind !== "word" ||
        arrowTok.value !== "<->" ||
        !bTok ||
        bTok.kind !== "word" ||
        !DSL_IDENT_RE.test(bTok.value)
      ) {
        ctx.fail(
          `Expected "<a> <-> <b>" in clearance "${clrId}".`,
          lineNo,
          sourceLine,
          aTok?.col ?? 1,
        );
      }
      idx += 3;
      let minGap: DslValueOrRef | undefined;
      while (idx < tokens.length) {
        const tok = tokens[idx];
        if (tok.kind === "word" && tok.value === "min") {
          minGap = parseValueOrRef(
            ctx,
            tokens[idx + 1],
            lineNo,
            sourceLine,
            `clearance "${clrId}" min`,
            { nonNegative: true },
          );
          idx += 2;
          continue;
        }
        ctx.fail(
          `Unexpected token "${tok.value}" in clearance "${clrId}".`,
          lineNo,
          sourceLine,
          tok.col,
        );
      }
      seenClearances.add(clrId);
      bp.clearances.push({
        id: clrId,
        label: clrLabel,
        aId: aTok.value,
        bId: bTok.value,
        ...(minGap ? { minGap } : {}),
        line: lineNo,
      });
      continue;
    }

    // Aircraft-top & Beam-section bindings
    if (tokens.length === 2) {
      if (Object.hasOwn(BLUEPRINT_REF_FIELDS, kw)) {
        bp[BLUEPRINT_REF_FIELDS[kw]] = parseSymbolRefToken(
          ctx,
          tokens[1],
          lineNo,
          sourceLine,
          kw,
        );
        continue;
      }
      if (Object.hasOwn(BLUEPRINT_POS_NUM_FIELDS, kw)) {
        bp[BLUEPRINT_POS_NUM_FIELDS[kw]] = parseFiniteNumberToken(
          ctx,
          tokens[1],
          lineNo,
          sourceLine,
          kw,
          { positive: true },
        );
        continue;
      }
      if (kw === "wingspan") {
        const v = parseValueOrRef(
          ctx,
          tokens[1],
          lineNo,
          sourceLine,
          "wingspan",
          {
            positive: true,
          },
        );
        if (v.kind === "ref") bp.wingspanRef = v.ref;
        else bp.wingspanM = v.value;
        continue;
      }
      if (kw === "rotors") {
        const rc = parseFiniteNumberToken(
          ctx,
          tokens[1],
          lineNo,
          sourceLine,
          "rotors",
          { integer: true },
        );
        if (rc !== 2 && rc !== 4 && rc !== 6) {
          ctx.fail(
            `Blueprint rotors must be 2, 4, or 6, got "${rc}".`,
            lineNo,
            sourceLine,
            tokens[1].col,
          );
        }
        bp.rotorCount = rc;
        continue;
      }
      if (kw === "wall_fraction") {
        const wf = parseFiniteNumberToken(
          ctx,
          tokens[1],
          lineNo,
          sourceLine,
          "wall_fraction",
          { positive: true },
        );
        if (wf >= 0.49) {
          ctx.fail(
            `Blueprint wall_fraction must be between 0 and 0.49, got "${wf}".`,
            lineNo,
            sourceLine,
            tokens[1].col,
          );
        }
        bp.wallFraction = wf;
        continue;
      }
    }

    ctx.fail(
      `Unexpected statement inside blueprint "${bpId}": "${trimmed}".`,
      lineNo,
      sourceLine,
    );
  }
  ctx.fail(
    `Unclosed blueprint block "${bpId}" opened at line ${openLine}.`,
    openLine,
    openSourceLine,
  );
}

function parseOdePhaseBlock(
  ctx: DomainParserContext,
  headerRest: string,
  odeId: string,
  openLine: number,
  openSourceLine: string,
): DslOdePhase {
  if (!headerRest.trimEnd().endsWith("{")) {
    ctx.fail(
      'Expected opening "{" at end of phase header.',
      openLine,
      openSourceLine,
    );
  }
  const tokens = tokenizeStructuredLine(
    ctx,
    headerRest.trimEnd().slice(0, -1).trim(),
    openLine,
    openSourceLine,
  );
  const idTok = tokens[0];
  if (!idTok || idTok.kind !== "word" || !DSL_IDENT_RE.test(idTok.value)) {
    ctx.fail(
      'Expected phase identifier, e.g. phase boost "Peak Load" duration 60 {.',
      openLine,
      openSourceLine,
    );
  }
  const phaseId = idTok.value;
  let idx = 1;
  let phaseName = phaseId;
  if (tokens[idx]?.kind === "string") {
    phaseName = tokens[idx].value;
    if (!phaseName.trim() || phaseName.length > 80) {
      ctx.fail(
        "Phase name must be 1–80 characters.",
        openLine,
        openSourceLine,
        tokens[idx].col,
      );
    }
    idx++;
  }
  let duration: DslValueOrRef | undefined;
  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (tok.kind === "word" && tok.value === "duration") {
      duration = parseValueOrRef(
        ctx,
        tokens[idx + 1],
        openLine,
        openSourceLine,
        `phase "${phaseId}" duration`,
        { nonNegative: true },
      );
      idx += 2;
      continue;
    }
    ctx.fail(
      `Unexpected token "${tok.value}" in phase "${phaseId}" header.`,
      openLine,
      openSourceLine,
      tok.col,
    );
  }

  const rates: Record<string, DslOdeRate> = {};
  const seenRateStates = new Set<string>();

  for (let next = ctx.nextLine(); next; next = ctx.nextLine()) {
    const { lineNo, sourceLine, trimmed } = next;
    if (trimmed === "}") {
      return {
        id: phaseId,
        name: phaseName,
        ...(duration ? { duration } : {}),
        rates,
        line: openLine,
      };
    }

    if (/^duration\s+/.test(trimmed)) {
      const toks = tokenizeStructuredLine(ctx, trimmed, lineNo, sourceLine);
      if (toks.length !== 2) {
        ctx.fail("Expected duration <val|@sym>.", lineNo, sourceLine);
      }
      duration = parseValueOrRef(
        ctx,
        toks[1],
        lineNo,
        sourceLine,
        `phase "${phaseId}" duration`,
        { nonNegative: true },
      );
      continue;
    }

    if (/^rate\s+/.test(trimmed)) {
      const toks = tokenizeStructuredLine(ctx, trimmed, lineNo, sourceLine);
      const stateTok = toks[1];
      if (
        !stateTok ||
        stateTok.kind !== "word" ||
        !DSL_IDENT_RE.test(stateTok.value)
      ) {
        ctx.fail(
          `Expected state identifier after "rate" in phase "${phaseId}".`,
          lineNo,
          sourceLine,
        );
      }
      const sid = stateTok.value;
      if (seenRateStates.has(sid)) {
        ctx.fail(
          `Duplicate rate rule for state "${sid}" in phase "${phaseId}".`,
          lineNo,
          sourceLine,
          stateTok.col,
        );
      }
      seenRateStates.add(sid);
      const entry: DslOdeRate = rates[sid] ?? { couplings: [], line: lineNo };
      entry.line = lineNo;
      let ti = 2;
      if (
        ti < toks.length &&
        toks[ti].kind === "word" &&
        !RATE_KEYWORDS.has(toks[ti].value)
      ) {
        entry.rate = parseValueOrRef(
          ctx,
          toks[ti],
          lineNo,
          sourceLine,
          `${phaseId}.${sid}.rate`,
        );
        ti++;
      }
      while (ti < toks.length) {
        const tok = toks[ti];
        if (tok.kind !== "word") {
          ctx.fail(
            `Unexpected token "${tok.value}" in rate rule for "${sid}".`,
            lineNo,
            sourceLine,
            tok.col,
          );
        }
        if (tok.value === "scale") {
          entry.rateScale = parseFiniteNumberToken(
            ctx,
            toks[ti + 1],
            lineNo,
            sourceLine,
            `${phaseId}.${sid}.scale`,
          );
          ti += 2;
        } else if (tok.value === "decay") {
          entry.decay = parseValueOrRef(
            ctx,
            toks[ti + 1],
            lineNo,
            sourceLine,
            `${phaseId}.${sid}.decay`,
            { nonNegative: true },
          );
          ti += 2;
        } else if (tok.value === "eq") {
          entry.eq = parseValueOrRef(
            ctx,
            toks[ti + 1],
            lineNo,
            sourceLine,
            `${phaseId}.${sid}.eq`,
          );
          ti += 2;
        } else if (tok.value === "step") {
          entry.stepDelta = parseValueOrRef(
            ctx,
            toks[ti + 1],
            lineNo,
            sourceLine,
            `${phaseId}.${sid}.step`,
          );
          ti += 2;
        } else if (tok.value === "clamp") {
          const rangeTok = toks[ti + 1];
          if (
            !rangeTok ||
            rangeTok.kind !== "word" ||
            !rangeTok.value.includes("..")
          ) {
            ctx.fail(
              `Expected clamp <min>..<max> in rate rule for "${sid}".`,
              lineNo,
              sourceLine,
              rangeTok?.col ?? tok.col,
            );
          }
          const parts = rangeTok.value.split("..");
          if (parts.length !== 2) {
            ctx.fail(
              `Invalid clamp range "${rangeTok.value}". Expected <min>..<max>.`,
              lineNo,
              sourceLine,
              rangeTok.col,
            );
          }
          const [loRaw, hiRaw] = parts;
          let lo: number | undefined;
          let hi: number | undefined;
          if (loRaw !== "" && loRaw !== "-inf") {
            lo = Number(loRaw);
            if (!Number.isFinite(lo)) {
              ctx.fail(
                `Invalid clamp lower bound "${loRaw}".`,
                lineNo,
                sourceLine,
                rangeTok.col,
              );
            }
          }
          if (hiRaw !== "" && hiRaw !== "inf" && hiRaw !== "+inf") {
            hi = Number(hiRaw);
            if (!Number.isFinite(hi)) {
              ctx.fail(
                `Invalid clamp upper bound "${hiRaw}".`,
                lineNo,
                sourceLine,
                rangeTok.col,
              );
            }
          }
          if (lo === undefined && hi === undefined) {
            ctx.fail(
              `Clamp range "${rangeTok.value}" must specify at least one finite bound.`,
              lineNo,
              sourceLine,
              rangeTok.col,
            );
          }
          if (lo !== undefined && hi !== undefined && lo > hi) {
            ctx.fail(
              `Clamp lower bound (${lo}) cannot exceed upper bound (${hi}).`,
              lineNo,
              sourceLine,
              rangeTok.col,
            );
          }
          entry.clampMin = lo;
          entry.clampMax = hi;
          ti += 2;
        } else {
          ctx.fail(
            `Unknown rate option "${tok.value}" for state "${sid}". Expected scale, decay, eq, step, or clamp.`,
            lineNo,
            sourceLine,
            tok.col,
          );
        }
      }
      rates[sid] = entry;
      continue;
    }

    if (/^couple\s+/.test(trimmed)) {
      const m = trimmed.match(
        /^couple\s+([A-Za-z][A-Za-z0-9_-]{0,79})\s*\+=\s*([^\s*]+)\s*\*\s*([A-Za-z][A-Za-z0-9_-]{0,79})(?:\s*\^\s*([^\s]+))?$/,
      );
      if (!m) {
        ctx.fail(
          `Invalid couple rule "${trimmed}". Expected: couple <stateId> += <coeff|@sym> * <srcStateId>[^<power>].`,
          lineNo,
          sourceLine,
        );
      }
      const [, targetStateId, rawCoeff, srcStateId, rawPower] = m;
      const coeff = parseValueOrRef(
        ctx,
        { kind: "word", value: rawCoeff, col: 1 },
        lineNo,
        sourceLine,
        `${phaseId}.${targetStateId}.couple coeff`,
      );
      let power: number | undefined;
      if (rawPower !== undefined) {
        const p = Number(rawPower);
        if (!Number.isFinite(p) || Math.abs(p) > 20) {
          ctx.fail(
            `Coupling power must be finite within [-20, 20], got "${rawPower}".`,
            lineNo,
            sourceLine,
          );
        }
        power = p;
      }
      if (!rates[targetStateId]) {
        rates[targetStateId] = { couplings: [], line: lineNo };
      }
      if (rates[targetStateId].couplings.length >= 48) {
        ctx.fail(
          `Phase "${phaseId}" state "${targetStateId}" supports up to 48 couplings.`,
          lineNo,
          sourceLine,
        );
      }
      rates[targetStateId].couplings.push({
        stateId: srcStateId,
        coeff,
        ...(power !== undefined ? { power } : {}),
        line: lineNo,
      });
      continue;
    }

    ctx.fail(
      `Unexpected statement inside phase "${phaseId}" of ode "${odeId}": "${trimmed}". Expected rate or couple.`,
      lineNo,
      sourceLine,
    );
  }
  ctx.fail(
    `Unclosed phase block "${phaseId}" in ode "${odeId}" opened at line ${openLine}.`,
    openLine,
    openSourceLine,
  );
}

export function parseOdeBlock(
  ctx: DomainParserContext,
  headerRest: string,
  openLine: number,
  openSourceLine: string,
): DslOde {
  const header = ctx.parseBlockHeader(
    headerRest,
    openLine,
    openSourceLine,
    [],
    'Expected ode identifier, e.g. ode thermal "Thermal Transient" {.',
  );
  const odeId = header.id;
  const title = (header.name ?? odeId).trim();
  if (!title || title.length > 160) {
    ctx.fail("ODE title must be 1–160 characters.", openLine, openSourceLine);
  }

  const states: DslOdeState[] = [];
  const phases: DslOdePhase[] = [];
  const exportsList: DslOdeExport[] = [];
  const seenStates = new Set<string>();
  const seenPhases = new Set<string>();

  for (let next = ctx.nextLine(); next; next = ctx.nextLine()) {
    const { lineNo, sourceLine, trimmed } = next;
    if (trimmed === "}") {
      if (states.length < 1 || states.length > 24) {
        ctx.fail(
          `ODE "${odeId}" requires 1 to 24 states (got ${states.length}).`,
          openLine,
          openSourceLine,
        );
      }
      if (phases.length < 1 || phases.length > 32) {
        ctx.fail(
          `ODE "${odeId}" requires 1 to 32 phases (got ${phases.length}).`,
          openLine,
          openSourceLine,
        );
      }
      for (const ph of phases) {
        for (const [sid, r] of Object.entries(ph.rates)) {
          if (!seenStates.has(sid)) {
            ctx.fail(
              `Phase "${ph.id}" references unknown state "${sid}" in ode "${odeId}".`,
              r.line,
              ctx.getSourceLine(r.line),
            );
          }
          for (const cp of r.couplings) {
            if (!seenStates.has(cp.stateId)) {
              ctx.fail(
                `Coupling in phase "${ph.id}" references unknown source state "${cp.stateId}" in ode "${odeId}".`,
                cp.line,
                ctx.getSourceLine(cp.line),
              );
            }
          }
        }
      }
      for (const ex of exportsList) {
        if (!seenStates.has(ex.stateId)) {
          ctx.fail(
            `Export binding references unknown state "${ex.stateId}" in ode "${odeId}".`,
            ex.line,
            ctx.getSourceLine(ex.line),
          );
        }
      }
      ctx.bumpRegionCount(openLine, openSourceLine);
      return {
        id: odeId,
        title,
        states,
        phases,
        exports: exportsList,
        line: openLine,
        ...(header.explicitId ? { explicitId: header.explicitId } : {}),
        ...(header.at ? { at: header.at } : {}),
      };
    }

    if (/^state\s+/.test(trimmed)) {
      const toks = tokenizeStructuredLine(ctx, trimmed, lineNo, sourceLine);
      const idTok = toks[1];
      if (!idTok || idTok.kind !== "word" || !DSL_IDENT_RE.test(idTok.value)) {
        ctx.fail(
          'Expected state identifier, e.g. state tdie "Die Temp" unit "°C" init 40.',
          lineNo,
          sourceLine,
        );
      }
      const sid = idTok.value;
      if (seenStates.has(sid)) {
        ctx.fail(
          `Duplicate state "${sid}" in ode "${odeId}".`,
          lineNo,
          sourceLine,
          idTok.col,
        );
      }
      if (states.length >= 24) {
        ctx.fail(
          `ODE "${odeId}" supports up to 24 states.`,
          lineNo,
          sourceLine,
        );
      }
      let ti = 2;
      let stateName = sid;
      if (toks[ti]?.kind === "string") {
        stateName = toks[ti].value;
        if (!stateName.trim() || stateName.length > 64) {
          ctx.fail(
            "State name must be 1–64 characters.",
            lineNo,
            sourceLine,
            toks[ti].col,
          );
        }
        ti++;
      }
      const st: DslOdeState = {
        id: sid,
        name: stateName,
        unit: "",
        line: lineNo,
      };
      while (ti < toks.length) {
        const tok = toks[ti];
        if (tok.kind !== "word") {
          ctx.fail(
            `Unexpected token "${tok.value}" in state "${sid}".`,
            lineNo,
            sourceLine,
            tok.col,
          );
        }
        if (tok.value === "unit") {
          const uTok = toks[ti + 1];
          if (!uTok || uTok.kind !== "string" || uTok.value.length > 24) {
            ctx.fail(
              'Expected quoted unit string (<= 24 chars), e.g. unit "°C".',
              lineNo,
              sourceLine,
              uTok?.col ?? tok.col,
            );
          }
          st.unit = uTok.value;
          ti += 2;
        } else if (tok.value === "init" || tok.value === "initial") {
          st.initial = parseValueOrRef(
            ctx,
            toks[ti + 1],
            lineNo,
            sourceLine,
            `${sid}.init`,
          );
          ti += 2;
        } else if (tok.value === "min" || tok.value === "max") {
          st[tok.value] = parseValueOrRef(
            ctx,
            toks[ti + 1],
            lineNo,
            sourceLine,
            `${sid}.${tok.value}`,
          );
          ti += 2;
        } else if (tok.value === "color") {
          const cTok = toks[ti + 1];
          if (
            !cTok ||
            cTok.kind !== "string" ||
            !cTok.value.trim() ||
            cTok.value.length > 32
          ) {
            ctx.fail(
              'Expected quoted color string, e.g. color "#f59e0b".',
              lineNo,
              sourceLine,
              cTok?.col ?? tok.col,
            );
          }
          st.color = cTok.value;
          ti += 2;
        } else {
          ctx.fail(
            `Unknown state option "${tok.value}" in state "${sid}". Expected unit, init, min, max, or color.`,
            lineNo,
            sourceLine,
            tok.col,
          );
        }
      }
      if (
        st.min?.kind === "number" &&
        st.max?.kind === "number" &&
        st.min.value > st.max.value
      ) {
        ctx.fail(
          `State "${sid}" min (${st.min.value}) cannot exceed max (${st.max.value}).`,
          lineNo,
          sourceLine,
        );
      }
      seenStates.add(sid);
      states.push(st);
      continue;
    }

    if (/^phase\s+/.test(trimmed)) {
      if (phases.length >= 32) {
        ctx.fail(
          `ODE "${odeId}" supports up to 32 phases.`,
          lineNo,
          sourceLine,
        );
      }
      const ph = parseOdePhaseBlock(
        ctx,
        trimmed.slice("phase".length).trim(),
        odeId,
        lineNo,
        sourceLine,
      );
      if (seenPhases.has(ph.id)) {
        ctx.fail(
          `Duplicate phase "${ph.id}" in ode "${odeId}".`,
          lineNo,
          sourceLine,
        );
      }
      seenPhases.add(ph.id);
      phases.push(ph);
      continue;
    }

    if (/^export\s+/.test(trimmed)) {
      const m = trimmed.match(
        /^export\s+([A-Za-z][A-Za-z0-9_-]{0,79})\.([A-Za-z]+)\s*->\s*(@?[A-Za-z_][A-Za-z0-9_.-]{0,160})$/,
      );
      if (!m) {
        ctx.fail(
          `Invalid export binding "${trimmed}". Expected: export <stateId>.<min|max|end|delta> -> @sym.`,
          lineNo,
          sourceLine,
        );
      }
      const [, stateId, metric, targetRef] = m;
      if (
        metric !== "min" &&
        metric !== "max" &&
        metric !== "end" &&
        metric !== "delta"
      ) {
        ctx.fail(
          `Invalid export metric "${metric}". Expected min, max, end, or delta.`,
          lineNo,
          sourceLine,
        );
      }
      if (exportsList.length >= 24) {
        ctx.fail(
          `ODE "${odeId}" supports up to 24 export bindings.`,
          lineNo,
          sourceLine,
        );
      }
      exportsList.push({ stateId, metric, targetRef, line: lineNo });
      continue;
    }

    ctx.fail(
      `Unexpected statement inside ode "${odeId}": "${trimmed}". Expected state, phase, or export.`,
      lineNo,
      sourceLine,
    );
  }
  ctx.fail(
    `Unclosed ode block "${odeId}" opened at line ${openLine}.`,
    openLine,
    openSourceLine,
  );
}

export function parseBomBlock(
  ctx: DomainParserContext,
  headerRest: string,
  openLine: number,
  openSourceLine: string,
): DslBom {
  const header = ctx.parseBlockHeader(
    headerRest,
    openLine,
    openSourceLine,
    [],
    'Expected bom identifier, e.g. bom trade "BOM Synthesizer" {.',
  );
  const bomId = header.id;
  const title = (header.name ?? bomId).trim();
  if (!title || title.length > 160) {
    ctx.fail("BOM title must be 1–160 characters.", openLine, openSourceLine);
  }

  let objectiveMode: "min" | "max" | undefined;
  let objectiveRef: string | undefined;
  let secondaryMode: "min" | "max" | undefined;
  let secondaryRef: string | undefined;
  const uses: DslBomUse[] = [];
  let continuousRefs: string[] | undefined;
  let requirementRefs: string[] | undefined;
  let maxCombos: number | undefined;
  let includeLiveConstraints: boolean | undefined;
  let optimizeContinuous: boolean | undefined;

  for (let next = ctx.nextLine(); next; next = ctx.nextLine()) {
    const { lineNo, sourceLine, trimmed } = next;
    if (trimmed === "}") {
      if (!objectiveMode || !objectiveRef) {
        ctx.fail(
          `BOM "${bomId}" requires an "objective min|max @sym" declaration.`,
          openLine,
          openSourceLine,
        );
      }
      if (uses.length < 1 || uses.length > 6) {
        ctx.fail(
          `BOM "${bomId}" requires 1 to 6 "use <catalogId> { ... }" declarations (got ${uses.length}).`,
          openLine,
          openSourceLine,
        );
      }
      ctx.bumpRegionCount(openLine, openSourceLine);
      return {
        id: bomId,
        title,
        objectiveMode,
        objectiveRef,
        ...(secondaryMode && secondaryRef
          ? { secondaryMode, secondaryRef }
          : {}),
        uses,
        ...(continuousRefs ? { continuousRefs } : {}),
        ...(requirementRefs ? { requirementRefs } : {}),
        ...(maxCombos !== undefined ? { maxCombos } : {}),
        ...(includeLiveConstraints !== undefined
          ? { includeLiveConstraints }
          : {}),
        ...(optimizeContinuous !== undefined ? { optimizeContinuous } : {}),
        line: openLine,
        ...(header.explicitId ? { explicitId: header.explicitId } : {}),
        ...(header.at ? { at: header.at } : {}),
      };
    }

    if (/^(?:objective|secondary)\s+/.test(trimmed)) {
      const toks = tokenizeStructuredLine(ctx, trimmed, lineNo, sourceLine);
      const kind = toks[0].value;
      const mode = toks[1]?.kind === "word" ? toks[1].value : "";
      if (mode !== "min" && mode !== "max") {
        ctx.fail(
          `Expected "min" or "max" after ${kind}, got "${mode}".`,
          lineNo,
          sourceLine,
          toks[1]?.col ?? 1,
        );
      }
      const ref = parseSymbolRefToken(ctx, toks[2], lineNo, sourceLine, kind);
      if (toks.length > 3) {
        ctx.fail(
          `Unexpected trailing token "${toks[3].value}" in ${kind}.`,
          lineNo,
          sourceLine,
          toks[3].col,
        );
      }
      if (kind === "objective") {
        if (objectiveRef) {
          ctx.fail(
            `Duplicate "objective" in bom "${bomId}".`,
            lineNo,
            sourceLine,
          );
        }
        objectiveMode = mode;
        objectiveRef = ref;
      } else {
        if (secondaryRef) {
          ctx.fail(
            `Duplicate "secondary" in bom "${bomId}".`,
            lineNo,
            sourceLine,
          );
        }
        secondaryMode = mode;
        secondaryRef = ref;
      }
      continue;
    }

    if (/^use\s+/.test(trimmed)) {
      if (uses.length >= 6) {
        ctx.fail(
          `BOM "${bomId}" supports up to 6 catalog sources.`,
          lineNo,
          sourceLine,
        );
      }
      const openBrace = findCharOutsideQuotes(trimmed, "{");
      if (openBrace < 0) {
        ctx.fail('Expected "{" in BOM "use" declaration.', lineNo, sourceLine);
      }
      const headToks = tokenizeStructuredLine(
        ctx,
        trimmed.slice("use".length, openBrace).trim(),
        lineNo,
        sourceLine,
      );
      const catRef = parseSymbolRefToken(
        ctx,
        headToks[0],
        lineNo,
        sourceLine,
        "catalog ID",
      );
      let labelColumn: string | undefined;
      if (headToks.length > 1) {
        if (
          headToks.length !== 3 ||
          headToks[1].kind !== "word" ||
          headToks[1].value !== "label" ||
          headToks[2].kind !== "string" ||
          !headToks[2].value.trim()
        ) {
          ctx.fail(
            'Expected optional label "<col>" before "{" in BOM use declaration.',
            lineNo,
            sourceLine,
          );
        }
        labelColumn = headToks[2].value;
      }

      const afterBrace = trimmed.slice(openBrace + 1).trim();
      const columnBindings: Record<string, string> = {};
      if (afterBrace.length > 0) {
        const closeBrace = findCharOutsideQuotes(afterBrace, "}");
        if (
          closeBrace < 0 ||
          afterBrace.slice(closeBrace + 1).trim().length > 0
        ) {
          ctx.fail(
            'Expected closing "}" on single-line BOM use declaration.',
            lineNo,
            sourceLine,
          );
        }
        parseBomColumnBindings(
          ctx,
          afterBrace.slice(0, closeBrace),
          columnBindings,
          lineNo,
          sourceLine,
        );
      } else {
        let closed = false;
        for (let inner = ctx.nextLine(); inner; inner = ctx.nextLine()) {
          if (inner.trimmed === "}") {
            closed = true;
            break;
          }
          parseBomColumnBindings(
            ctx,
            inner.trimmed,
            columnBindings,
            inner.lineNo,
            inner.sourceLine,
          );
        }
        if (!closed) {
          ctx.fail(
            `Unclosed "use ${catRef}" block in bom "${bomId}" opened at line ${lineNo}.`,
            lineNo,
            sourceLine,
          );
        }
      }
      if (Object.keys(columnBindings).length === 0) {
        ctx.fail(
          `BOM "use ${catRef}" must bind at least one CSV column to a worksheet @symbol.`,
          lineNo,
          sourceLine,
        );
      }
      uses.push({
        catalogRef: catRef,
        ...(labelColumn ? { labelColumn } : {}),
        columnBindings,
        line: lineNo,
      });
      continue;
    }

    const listMatch = trimmed.match(/^(continuous|require)\s+([\s\S]+)$/);
    if (listMatch) {
      const [, listKind, rawList] = listMatch;
      const items = rawList
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (!items.length || items.some((s) => !SYMBOL_REF_RE.test(s))) {
        ctx.fail(
          `Invalid ${listKind} list in bom "${bomId}"; use comma-separated @symbol references.`,
          lineNo,
          sourceLine,
        );
      }
      if (listKind === "continuous") {
        continuousRefs = [...(continuousRefs ?? []), ...items];
        if (continuousRefs.length > 12) {
          ctx.fail(
            `BOM "${bomId}" supports up to 12 continuous inputs.`,
            lineNo,
            sourceLine,
          );
        }
      } else {
        requirementRefs = [...(requirementRefs ?? []), ...items];
        if (requirementRefs.length > 64) {
          ctx.fail(
            `BOM "${bomId}" supports up to 64 requirement constraints.`,
            lineNo,
            sourceLine,
          );
        }
      }
      continue;
    }

    const toks = tokenizeStructuredLine(ctx, trimmed, lineNo, sourceLine);
    if (toks.length === 2 && toks[0].kind === "word") {
      const key = toks[0].value;
      if (key === "max_combos") {
        maxCombos = parseFiniteNumberToken(
          ctx,
          toks[1],
          lineNo,
          sourceLine,
          "max_combos",
          {
            integer: true,
            min: 1,
            max: 10000,
          },
        );
        continue;
      }
      if (key === "live_constraints" || key === "optimize_continuous") {
        const val = toks[1].kind === "word" ? toks[1].value : "";
        if (val !== "true" && val !== "false") {
          ctx.fail(
            `Expected true or false for ${key}, got "${val}".`,
            lineNo,
            sourceLine,
            toks[1].col,
          );
        }
        if (key === "live_constraints") includeLiveConstraints = val === "true";
        else optimizeContinuous = val === "true";
        continue;
      }
    }

    ctx.fail(
      `Unexpected statement inside bom "${bomId}": "${trimmed}".`,
      lineNo,
      sourceLine,
    );
  }
  ctx.fail(
    `Unclosed bom block "${bomId}" opened at line ${openLine}.`,
    openLine,
    openSourceLine,
  );
}

export function parseExternalBlock(
  ctx: DomainParserContext,
  headerRest: string,
  openLine: number,
  openSourceLine: string,
): DslExternal {
  const header = ctx.parseBlockHeader(
    headerRest,
    openLine,
    openSourceLine,
    [],
    'Expected external identifier, e.g. external isa_node "ISA Atmosphere" {.',
  );
  const extId = header.id;
  const title = (header.name ?? extId).trim();
  if (!title || title.length > 160) {
    ctx.fail(
      "External title must be 1–160 characters.",
      openLine,
      openSourceLine,
    );
  }

  let adapterId: string | undefined;
  let adapterVersion: string | undefined;
  const inputs: DslExternalBinding[] = [];
  const outputs: DslExternalBinding[] = [];
  const dataInputs: DslExternalDataBinding[] = [];
  const seenInputs = new Set<string>();
  const seenOutputs = new Set<string>();
  const seenDataInputs = new Set<string>();
  const options: Record<string, unknown> = {};
  let hasOptions = false;

  for (let next = ctx.nextLine(); next; next = ctx.nextLine()) {
    const { lineNo, sourceLine, trimmed } = next;
    if (trimmed === "}") {
      if (!adapterId || !adapterVersion) {
        ctx.fail(
          `External "${extId}" requires an 'adapter "<id>" version "<ver>"' declaration.`,
          openLine,
          openSourceLine,
        );
      }
      ctx.bumpRegionCount(openLine, openSourceLine);
      return {
        id: extId,
        title,
        adapterId,
        adapterVersion,
        inputs,
        outputs,
        ...(dataInputs.length ? { dataInputs } : {}),
        ...(hasOptions ? { options } : {}),
        line: openLine,
        ...(header.explicitId ? { explicitId: header.explicitId } : {}),
        ...(header.at ? { at: header.at } : {}),
      };
    }

    if (/^adapter\s+/.test(trimmed)) {
      if (adapterId !== undefined) {
        ctx.fail(
          `Duplicate "adapter" declaration in external "${extId}".`,
          lineNo,
          sourceLine,
        );
      }
      const toks = tokenizeStructuredLine(ctx, trimmed, lineNo, sourceLine);
      if (
        toks.length !== 4 ||
        toks[0].kind !== "word" ||
        toks[0].value !== "adapter" ||
        toks[1].kind !== "string" ||
        toks[2].kind !== "word" ||
        toks[2].value !== "version" ||
        toks[3].kind !== "string"
      ) {
        ctx.fail(
          `Invalid adapter declaration "${trimmed}". Expected: adapter "<adapterId>" version "<version>".`,
          lineNo,
          sourceLine,
        );
      }
      const rawAdapterId = toks[1].value;
      const rawVersion = toks[3].value.trim();
      if (!EXTERNAL_ADAPTER_RE.test(rawAdapterId)) {
        ctx.fail(
          `Invalid external adapter ID "${rawAdapterId}".`,
          lineNo,
          sourceLine,
          toks[1].col,
        );
      }
      if (
        !rawVersion ||
        rawVersion.length > 64 ||
        /[\x00-\x1f\x7f]/.test(rawVersion)
      ) {
        ctx.fail(
          `Invalid external adapter version "${toks[3].value}".`,
          lineNo,
          sourceLine,
          toks[3].col,
        );
      }
      adapterId = rawAdapterId;
      adapterVersion = rawVersion;
      continue;
    }

    if (/^(?:in|out)\s+/.test(trimmed)) {
      const isIn = trimmed.startsWith("in");
      const pattern = isIn
        ? /^in\s+([A-Za-z0-9][A-Za-z0-9._-]{0,63})\s*=\s*(@?[A-Za-z_][A-Za-z0-9_.-]{0,160})$/
        : /^out\s+([A-Za-z0-9][A-Za-z0-9._-]{0,63})\s*->\s*(@?[A-Za-z_][A-Za-z0-9_.-]{0,160})$/;
      const m = trimmed.match(pattern);
      const kind = isIn ? "input" : "output";
      if (!m || !EXTERNAL_PORT_RE.test(m[1])) {
        ctx.fail(
          `Invalid external ${kind} binding "${trimmed}". Expected: ${isIn ? "in <port> = @sym" : "out <port> -> @sym"}.`,
          lineNo,
          sourceLine,
        );
      }
      const [, port, ref] = m;
      const seen = isIn ? seenInputs : seenOutputs;
      const list = isIn ? inputs : outputs;
      if (seen.has(port)) {
        ctx.fail(
          `Duplicate ${kind} port "${port}" in external "${extId}".`,
          lineNo,
          sourceLine,
        );
      }
      if (list.length >= 64) {
        ctx.fail(
          `External "${extId}" supports at most 64 ${kind} bindings.`,
          lineNo,
          sourceLine,
        );
      }
      seen.add(port);
      list.push({ port, ref, line: lineNo });
      continue;
    }

    if (/^data_in\s+/.test(trimmed)) {
      const m = trimmed.match(
        /^data_in\s+([A-Za-z0-9][A-Za-z0-9._-]{0,63})\s*=\s*([A-Za-z][A-Za-z0-9_-]{0,79})\.([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/,
      );
      if (!m || !EXTERNAL_PORT_RE.test(m[1]) || !EXTERNAL_PORT_RE.test(m[3])) {
        ctx.fail(
          `Invalid external data binding "${trimmed}". Expected: data_in <port> = <externalId>.<upstreamPort>.`,
          lineNo,
          sourceLine,
        );
      }
      const [, port, upstreamId, upstreamPort] = m;
      if (seenDataInputs.has(port)) {
        ctx.fail(
          `Duplicate data input port "${port}" in external "${extId}".`,
          lineNo,
          sourceLine,
        );
      }
      seenDataInputs.add(port);
      dataInputs.push({ port, upstreamId, upstreamPort, line: lineNo });
      continue;
    }

    if (/^opt\s+/.test(trimmed)) {
      const m = trimmed.match(
        /^opt\s+([A-Za-z_][A-Za-z0-9_.-]{0,63})\s*=\s*([\s\S]+)$/,
      );
      if (!m || !EXTERNAL_OPT_KEY_RE.test(m[1])) {
        ctx.fail(
          `Invalid external option "${trimmed}". Expected: opt <key> = <JSON literal>.`,
          lineNo,
          sourceLine,
        );
      }
      const [, key, rawVal] = m;
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        ctx.fail(
          `Reserved option key "${key}" is not allowed in external "${extId}".`,
          lineNo,
          sourceLine,
        );
      }
      if (Object.hasOwn(options, key)) {
        ctx.fail(
          `Duplicate option "${key}" in external "${extId}".`,
          lineNo,
          sourceLine,
        );
      }
      let parsedVal: unknown;
      try {
        parsedVal = JSON.parse(rawVal.trim());
      } catch (err) {
        ctx.fail(
          `Invalid JSON value for option "${key}": ${(err as Error).message}`,
          lineNo,
          sourceLine,
        );
      }
      options[key] = parsedVal;
      hasOptions = true;
      continue;
    }

    ctx.fail(
      `Unexpected statement inside external "${extId}": "${trimmed}". Expected adapter, in, out, or opt.`,
      lineNo,
      sourceLine,
    );
  }
  ctx.fail(
    `Unclosed external block "${extId}" opened at line ${openLine}.`,
    openLine,
    openSourceLine,
  );
}
