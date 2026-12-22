/** Tokenizer, recursive-descent parser, AST types, and shared formatting helpers
 * for Manifold's Declarative System DSL. */
import { parse, references, type Statement } from "../notebook/math.ts";
import { readCsv } from "./dataSources.ts";
import { MAX_PAGE_REGIONS, type Point, type Region } from "./document.ts";

export const MAX_DSL_BYTES = 1024 * 1024; // 1 MiB

export type DslDiagnostic = {
  line: number;
  column?: number;
  message: string;
  sourceLine?: string;
};

export class SystemDslError extends Error {
  readonly line: number;
  readonly column?: number;
  readonly sourceLine?: string;
  readonly diagnostics: readonly DslDiagnostic[];

  constructor(
    message: string,
    line: number,
    column?: number,
    sourceLine?: string,
    diagnostics?: readonly DslDiagnostic[],
  ) {
    super(
      line > 0
        ? `DSL error at line ${line}: ${message}`
        : `DSL error: ${message}`,
    );
    this.name = "SystemDslError";
    this.line = line;
    this.column = column;
    this.sourceLine = sourceLine;
    this.diagnostics = diagnostics ?? [{ line, column, message, sourceLine }];
  }
}

export type DslNote = {
  kind: "note";
  text: string;
  line: number;
  id?: string;
  at?: Point;
};

export type DslEquation = {
  kind: "input" | "eq" | "check";
  symbol: string;
  relation: Statement["relation"];
  text: string;
  displayUnit?: string;
  line: number;
  id?: string;
  at?: Point;
};

export type DslVariantEquation = {
  symbol: string;
  text: string;
  line: number;
};

export type DslVariant = {
  id: string;
  name: string;
  description?: string;
  equations: DslVariantEquation[];
  active?: boolean;
  line: number;
};

export type DslSubsystem = {
  id: string;
  name: string;
  folded?: boolean;
  explicitInputs?: string[];
  explicitOutputs?: string[];
  notes: DslNote[];
  statements: DslEquation[];
  subsystems: DslSubsystem[];
  variants: DslVariant[];
  activeVariant?: string;
  line: number;
  explicitId?: string;
  at?: Point;
};

export type DslCornerOverride = {
  ref: string;
  symbol: string;
  text: string;
  line: number;
};

export type DslCorner = {
  id: string;
  label: string;
  active?: boolean;
  overrides: DslCornerOverride[];
  line: number;
  explicitId?: string;
};

export type DslClosure = {
  id: string;
  name?: string;
  guess: string;
  target: string;
  tolerance?: number;
  maxIterations?: number;
  damping?: number;
  enabled?: boolean;
  line: number;
  explicitId?: string;
};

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

export type DslExternal = {
  id: string;
  title: string;
  adapterId: string;
  adapterVersion: string;
  inputs: DslExternalBinding[];
  outputs: DslExternalBinding[];
  options?: Record<string, unknown>;
  line: number;
  explicitId?: string;
  at?: Point;
};

export type ParsedSystemDsl = {
  title?: string;
  notes: DslNote[];
  statements: DslEquation[];
  subsystems: DslSubsystem[];
  corners: DslCorner[];
  closures: DslClosure[];
  catalogs: DslCatalog[];
  blueprints: DslBlueprint[];
  odes: DslOde[];
  boms: DslBom[];
  externals: DslExternal[];
};

const SAFE_ID_RE = /^[a-z][a-z0-9-]{0,99}$/;
export const DSL_IDENT_RE = /^[A-Za-z][A-Za-z0-9_-]{0,79}$/;
const SYMBOL_REF_RE = /^@?[A-Za-z_][A-Za-z0-9_.-]{0,160}$/;
const RESERVED_IDS = new Set(["constructor", "prototype"]);
const STRING_ESCAPES: Record<string, string> = {
  '"': '"',
  "\\": "\\",
  n: "\n",
  r: "\r",
  t: "\t",
};

function fail(
  message: string,
  line: number,
  sourceLine: string,
  column = 1,
): never {
  throw new SystemDslError(message, line, column, sourceLine);
}

export function slugifyId(raw: string, fallback = "item"): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 48);
  return cleaned || fallback;
}

export function toSafeCanvasId(raw: string, prefix: string): string {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);
  const candidate =
    normalized && SAFE_ID_RE.test(normalized) && !RESERVED_IDS.has(normalized)
      ? normalized
      : `${prefix}-${normalized.replace(/^[^a-z0-9]+/, "") || "item"}`.slice(
          0,
          99,
        );
  return SAFE_ID_RE.test(candidate) ? candidate : `${prefix}-item`;
}

export function uniqueSlug(base: string, used: Set<string>): string {
  let candidate = base;
  let idx = 2;
  while (used.has(candidate)) {
    candidate = `${base}_${idx++}`;
  }
  used.add(candidate);
  return candidate;
}

export function uniqueSafeId(
  base: string,
  used: Set<string>,
  prefix: string,
): string {
  const root = toSafeCanvasId(base, prefix);
  let candidate = root;
  let idx = 2;
  while (used.has(candidate) || RESERVED_IDS.has(candidate)) {
    candidate = `${root.slice(0, 92)}-${idx++}`;
  }
  used.add(candidate);
  return candidate;
}

export function escapeDslString(value: string): string {
  return JSON.stringify(value);
}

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

export function normalizeMathText(text: string): string {
  // Normalize leading `sym := expr` to canonical `sym = expr` while preserving RHS
  return text.trim().replace(/^([A-Za-z_][A-Za-z_0-9]*)\s*:=\s*/, "$1 = ");
}

export function stripAssignmentLhs(text: string): string {
  return text.replace(/^[A-Za-z_][A-Za-z_0-9]*\s*=\s*/, "");
}

export function isExportableRegion(r: Region): boolean {
  return !(
    r.data ||
    r.indexedCsv ||
    r.external ||
    r.liveView ||
    r.indexedBinding
  );
}

function parseQuotedString(
  raw: string,
  startIndex: number,
  line: number,
  sourceLine: string,
): { value: string; nextIndex: number } {
  if (raw[startIndex] !== '"') {
    fail(
      'Expected opening double quote `"`.',
      line,
      sourceLine,
      startIndex + 1,
    );
  }
  let i = startIndex + 1;
  let out = "";
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === "\\") {
      if (i + 1 >= raw.length) {
        fail(
          "Unterminated escape sequence in string literal.",
          line,
          sourceLine,
          i + 1,
        );
      }
      const next = raw[i + 1];
      const mapped = STRING_ESCAPES[next];
      if (mapped === undefined) {
        fail(
          `Unsupported escape sequence "\\${next}" in string literal.`,
          line,
          sourceLine,
          i + 1,
        );
      }
      out += mapped;
      i += 2;
      continue;
    }
    if (ch === '"') return { value: out, nextIndex: i + 1 };
    out += ch;
    i++;
  }
  fail("Unterminated string literal.", line, sourceLine, startIndex + 1);
}

/** Strip trailing `# ...` or `// ...` comments outside quoted strings.
 * Also extracts `// unit: <unit>` inline unit annotations if present. */
function splitLineComment(rawLine: string): {
  code: string;
  commentUnit?: string;
} {
  let inString = false;
  let escaped = false;
  let commentIndex = -1;
  let commentBody = "";
  for (let i = 0; i < rawLine.length; i++) {
    const ch = rawLine[i];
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
    if (ch === "#") {
      commentIndex = i;
      commentBody = rawLine.slice(i + 1).trim();
      break;
    }
    if (ch === "/" && rawLine[i + 1] === "/") {
      commentIndex = i;
      commentBody = rawLine.slice(i + 2).trim();
      break;
    }
  }
  if (commentIndex < 0) return { code: rawLine };
  const code = rawLine.slice(0, commentIndex);
  const unitMatch = commentBody.match(
    /^unit\s*:\s*([^\s#;]+(?:\s*\/\s*[^\s#;]+)?)\s*$/i,
  );
  return {
    code,
    ...(unitMatch ? { commentUnit: unitMatch[1].trim() } : {}),
  };
}

type ExtractedAnnotations = {
  body: string;
  unit?: string;
  id?: string;
  at?: Point;
};

/** Extract trailing `@unit(...)`, `@id(...)`, `@at(x, y)` annotations from a statement or block header. */
function extractAnnotations(
  raw: string,
  line: number,
  sourceLine: string,
  allowUnit: boolean,
): ExtractedAnnotations {
  let text = raw.trimEnd();
  let unit: string | undefined;
  let id: string | undefined;
  let at: Point | undefined;

  while (true) {
    const match = text.match(/(?:^|\s+)@(unit|id|at)\(([^()]*)\)\s*$/);
    if (!match) {
      const bad = text.match(/(?:^|\s+)@([A-Za-z_][A-Za-z0-9_]*)\b/);
      if (bad && !text.trim().startsWith("note ")) {
        const afterAt = text.slice(bad.index!).trim();
        if (afterAt.startsWith("@")) {
          fail(
            `Malformed or unsupported annotation "${afterAt}". Supported annotations are @unit(...), @id(...), and @at(x, y).`,
            line,
            sourceLine,
            (bad.index ?? 0) + 1,
          );
        }
      }
      break;
    }
    const [, kind, argRaw] = match;
    const arg = argRaw.trim();
    const col = match.index! + 1;
    if (kind === "unit") {
      if (!allowUnit) {
        fail(
          "@unit(...) is only allowed on input and eq statements.",
          line,
          sourceLine,
          col,
        );
      }
      if (!arg || arg.length > 60) {
        fail(
          "Provide a non-empty display unit up to 60 characters inside @unit(...).",
          line,
          sourceLine,
          col,
        );
      }
      unit = arg;
    } else if (kind === "id") {
      if (!arg || !SAFE_ID_RE.test(arg)) {
        fail(
          `Invalid @id("${arg}"). IDs must match /^[a-z][a-z0-9-]{0,99}$/.`,
          line,
          sourceLine,
          col,
        );
      }
      id = arg;
    } else if (kind === "at") {
      const parts = arg.split(",").map((s) => s.trim());
      if (parts.length !== 2) {
        fail(
          "Expected @at(x, y) with two finite numeric coordinates.",
          line,
          sourceLine,
          col,
        );
      }
      const x = Number(parts[0]);
      const y = Number(parts[1]);
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        Math.abs(x) > 1e6 ||
        Math.abs(y) > 1e6
      ) {
        fail(
          `Coordinates in @at(${arg}) must be finite numbers within ±1,000,000.`,
          line,
          sourceLine,
          col,
        );
      }
      at = { x, y };
    }
    text = text.slice(0, match.index!).trimEnd();
  }

  return { body: text, unit, id, at };
}

function parseMathStatement(
  kind: "input" | "eq" | "check",
  rawExpr: string,
  line: number,
  sourceLine: string,
): Statement {
  const expr = rawExpr.trim();
  if (!expr) fail(`Missing expression after "${kind}".`, line, sourceLine);
  let stmt: Statement;
  try {
    stmt = parse(expr, undefined, 3);
  } catch (err) {
    fail(
      `Invalid math expression in ${kind}: ${(err as Error).message}`,
      line,
      sourceLine,
    );
  }
  if (kind === "check" && stmt.relation === "=") {
    fail(
      `A check statement must use an inequality operator (<=, >=, <, >), got "${expr}".`,
      line,
      sourceLine,
    );
  }
  if (kind !== "check" && stmt.relation !== "=") {
    fail(
      `An ${kind} statement must use "=" or ":=", got "${stmt.relation}".`,
      line,
      sourceLine,
    );
  }
  return stmt;
}

function parseBlockHeader(
  headerRest: string,
  line: number,
  sourceLine: string,
  allowedFlags: readonly string[],
  missingIdMessage: string,
): {
  id: string;
  name?: string;
  flags: Set<string>;
  activeTarget?: string;
  explicitId?: string;
  at?: Point;
} {
  const idMatch = headerRest.match(/^([A-Za-z][A-Za-z0-9_-]{0,79})(.*)$/);
  if (!idMatch) fail(missingIdMessage, line, sourceLine);
  const [, id, rest] = idMatch;

  let cursor = 0;
  while (cursor < rest.length && /\s/.test(rest[cursor])) cursor++;
  let name: string | undefined;
  if (rest[cursor] === '"') {
    const parsed = parseQuotedString(rest, cursor, line, sourceLine);
    name = parsed.value;
    cursor = parsed.nextIndex;
  }
  const tail = rest.slice(cursor).trim();
  if (!tail.endsWith("{")) {
    fail(
      'Expected opening "{" at end of block header.',
      line,
      sourceLine,
      sourceLine.length,
    );
  }
  const ann = extractAnnotations(
    tail.slice(0, -1).trim(),
    line,
    sourceLine,
    false,
  );
  const tokens = ann.body ? ann.body.split(/\s+/).filter(Boolean) : [];
  const flags = new Set<string>();
  let activeTarget: string | undefined;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (
      tok === "active" &&
      allowedFlags.includes("active-arg") &&
      i + 1 < tokens.length
    ) {
      activeTarget = tokens[++i];
      if (!DSL_IDENT_RE.test(activeTarget)) {
        fail(
          `Invalid active variant identifier "${activeTarget}".`,
          line,
          sourceLine,
        );
      }
      continue;
    }
    if (!allowedFlags.includes(tok)) {
      fail(`Unexpected token "${tok}" in block header.`, line, sourceLine);
    }
    flags.add(tok);
  }
  return {
    id,
    name,
    flags,
    activeTarget,
    explicitId: ann.id,
    at: ann.at,
  };
}

type StructuredToken =
  | { kind: "string"; value: string; col: number }
  | { kind: "bracket"; value: string; col: number }
  | { kind: "word"; value: string; col: number };

function tokenizeStructuredLine(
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
      const str = parseQuotedString(raw, i, line, sourceLine);
      tokens.push({ kind: "string", value: str.value, col });
      i = str.nextIndex;
      continue;
    }
    if (raw[i] === "[") {
      const close = raw.indexOf("]", i + 1);
      if (close < 0) {
        fail('Unterminated "[" bracket list.', line, sourceLine, col);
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

const AT_SYMBOL_REF_RE = /^@[A-Za-z_][A-Za-z0-9_.-]{0,160}$/;

function parseFiniteNumberToken(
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
    fail(
      `Expected numeric value for ${label}.`,
      line,
      sourceLine,
      tok?.col ?? 1,
    );
  }
  const n = Number(tok.value);
  if (!Number.isFinite(n)) {
    fail(
      `Expected finite number for ${label}, got "${tok.value}".`,
      line,
      sourceLine,
      tok.col,
    );
  }
  if (opts?.integer && !Number.isSafeInteger(n)) {
    fail(
      `Expected integer for ${label}, got "${tok.value}".`,
      line,
      sourceLine,
      tok.col,
    );
  }
  if (opts?.positive && n <= 0) {
    fail(
      `${label} must be a positive finite number, got "${tok.value}".`,
      line,
      sourceLine,
      tok.col,
    );
  }
  if (opts?.nonNegative && n < 0) {
    fail(
      `${label} must be a non-negative finite number, got "${tok.value}".`,
      line,
      sourceLine,
      tok.col,
    );
  }
  if (opts?.min !== undefined && n < opts.min) {
    fail(
      `${label} must be >= ${opts.min}, got "${tok.value}".`,
      line,
      sourceLine,
      tok.col,
    );
  }
  if (opts?.max !== undefined && n > opts.max) {
    fail(
      `${label} must be <= ${opts.max}, got "${tok.value}".`,
      line,
      sourceLine,
      tok.col,
    );
  }
  return n;
}

function parseValueOrRef(
  tok: StructuredToken | undefined,
  line: number,
  sourceLine: string,
  label: string,
  opts?: { positive?: boolean; nonNegative?: boolean },
): DslValueOrRef {
  if (!tok || tok.kind !== "word") {
    fail(
      `Expected number or @symbol for ${label}.`,
      line,
      sourceLine,
      tok?.col ?? 1,
    );
  }
  if (tok.value.startsWith("@")) {
    if (!AT_SYMBOL_REF_RE.test(tok.value)) {
      fail(
        `Invalid symbol reference "${tok.value}" for ${label}.`,
        line,
        sourceLine,
        tok.col,
      );
    }
    return { kind: "ref", ref: tok.value };
  }
  const value = parseFiniteNumberToken(tok, line, sourceLine, label, opts);
  return { kind: "number", value };
}

function parseSymbolRefToken(
  tok: StructuredToken | undefined,
  line: number,
  sourceLine: string,
  label: string,
): string {
  if (!tok || tok.kind !== "word" || !SYMBOL_REF_RE.test(tok.value)) {
    fail(
      `Expected symbol reference (e.g. @sym) for ${label}${tok ? `, got "${tok.value}"` : ""}.`,
      line,
      sourceLine,
      tok?.col ?? 1,
    );
  }
  return tok.value;
}

function parsePointList(
  bracketContent: string,
  line: number,
  sourceLine: string,
  col: number,
): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  const trimmed = bracketContent.trim();
  if (!trimmed) {
    fail(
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
      fail(
        `Invalid polygon vertex near "${trimmed.slice(pos, pos + 24)}". Expected "(x, y)" coordinate pairs.`,
        line,
        sourceLine,
        col,
      );
    }
    const x = Number(m[1]);
    const y = Number(m[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      fail(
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
        fail(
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
    fail(
      `Polygon requires 3 to 64 vertices, got ${points.length}.`,
      line,
      sourceLine,
      col,
    );
  }
  return points;
}

function parseCsvItemsLine(
  raw: string,
  line: number,
  sourceLine: string,
): { items: string[]; singleQuoted: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) {
    fail("Expected comma-separated values.", line, sourceLine);
  }
  const items: string[] = [];
  let i = 0;
  let allSingleQuoted = true;
  while (i < trimmed.length) {
    while (i < trimmed.length && /\s/.test(trimmed[i])) i++;
    if (i >= trimmed.length) break;
    if (trimmed[i] === '"') {
      const str = parseQuotedString(trimmed, i, line, sourceLine);
      items.push(str.value);
      i = str.nextIndex;
      while (i < trimmed.length && /\s/.test(trimmed[i])) i++;
      if (i < trimmed.length) {
        if (trimmed[i] !== ",") {
          fail(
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
      fail(
        `Expected quoted CSV column name in BOM binding near "${raw.slice(i, i + 24)}".`,
        line,
        sourceLine,
        i + 1,
      );
    }
    const colStr = parseQuotedString(raw, i, line, sourceLine);
    const colName = colStr.value;
    if (!colName.trim()) {
      fail(
        "CSV column name in BOM binding cannot be empty.",
        line,
        sourceLine,
        i + 1,
      );
    }
    i = colStr.nextIndex;
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (raw.slice(i, i + 2) !== "->") {
      fail(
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
      fail(
        `Expected @symbol target after "->" for column "${colName}"${ref ? `, got "${ref}"` : ""}.`,
        line,
        sourceLine,
        i + 1,
      );
    }
    if (Object.hasOwn(bindings, colName)) {
      fail(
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
        fail(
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

/** Parse Manifold Declarative System DSL with strict validation and line-numbered errors. */
export function parseSystemDsl(source: string): ParsedSystemDsl {
  if (typeof source !== "string") {
    throw new SystemDslError("DSL source must be a string.", 0);
  }
  if (
    source.length > MAX_DSL_BYTES ||
    new TextEncoder().encode(source).byteLength > MAX_DSL_BYTES
  ) {
    throw new SystemDslError(
      `DSL source exceeds maximum size of ${MAX_DSL_BYTES} bytes (1 MiB).`,
      0,
    );
  }

  const rawLines = source.replace(/\r\n?/g, "\n").split("\n");
  let index = 0;

  const nextLine = () => {
    while (index < rawLines.length) {
      const lineNo = index + 1;
      const sourceLine = rawLines[index++];
      const { code, commentUnit } = splitLineComment(sourceLine);
      const trimmed = code.trim();
      if (trimmed) return { lineNo, sourceLine, trimmed, commentUnit };
    }
    return null;
  };

  const parsed: ParsedSystemDsl = {
    notes: [],
    statements: [],
    subsystems: [],
    corners: [],
    closures: [],
    catalogs: [],
    blueprints: [],
    odes: [],
    boms: [],
    externals: [],
  };
  let regionCount = 0;
  let subsystemCount = 0;

  const seenSubsystems = new Set<string>();
  const seenCorners = new Set<string>();
  const seenClosures = new Set<string>();
  const seenCatalogs = new Set<string>();
  const seenBlueprints = new Set<string>();
  const seenOdes = new Set<string>();
  const seenBoms = new Set<string>();
  const seenExternals = new Set<string>();

  function bumpRegionCount(line: number, sourceLine: string) {
    if (++regionCount > MAX_PAGE_REGIONS) {
      fail(
        `Workspace exceeds the maximum of ${MAX_PAGE_REGIONS} regions.`,
        line,
        sourceLine,
      );
    }
  }

  function parseNoteStatement(
    rest: string,
    line: number,
    sourceLine: string,
  ): DslNote {
    const ann = extractAnnotations(rest, line, sourceLine, false);
    const trimmed = ann.body.trim();
    if (!trimmed.startsWith('"')) {
      fail(
        'Expected quoted text after "note", e.g. note "Assumptions".',
        line,
        sourceLine,
      );
    }
    const str = parseQuotedString(trimmed, 0, line, sourceLine);
    const trailing = trimmed.slice(str.nextIndex).trim();
    if (trailing) {
      fail(
        `Unexpected trailing tokens after note text: "${trailing}".`,
        line,
        sourceLine,
        str.nextIndex + 1,
      );
    }
    if (!str.value.trim()) fail("Note text cannot be empty.", line, sourceLine);
    if (str.value.length > 5000) {
      fail(
        "Note text exceeds maximum length of 5,000 characters.",
        line,
        sourceLine,
      );
    }
    bumpRegionCount(line, sourceLine);
    return {
      kind: "note",
      text: str.value,
      line,
      ...(ann.id ? { id: ann.id } : {}),
      ...(ann.at ? { at: ann.at } : {}),
    };
  }

  function parseEquationLine(
    kind: "input" | "eq" | "check",
    rest: string,
    commentUnit: string | undefined,
    line: number,
    sourceLine: string,
  ): DslEquation {
    const ann = extractAnnotations(rest, line, sourceLine, kind !== "check");
    const displayUnit =
      ann.unit ?? (kind !== "check" ? commentUnit : undefined);
    const stmt = parseMathStatement(kind, ann.body, line, sourceLine);
    bumpRegionCount(line, sourceLine);
    return {
      kind,
      symbol: stmt.name,
      relation: stmt.relation,
      text: normalizeMathText(ann.body),
      ...(displayUnit ? { displayUnit } : {}),
      line,
      ...(ann.id ? { id: ann.id } : {}),
      ...(ann.at ? { at: ann.at } : {}),
    };
  }

  function parseVariantBlock(
    headerRest: string,
    openLine: number,
    openSourceLine: string,
  ): DslVariant {
    const header = parseBlockHeader(
      headerRest,
      openLine,
      openSourceLine,
      ["active"],
      'Expected variant identifier, e.g. variant natural "Natural Convection" {.',
    );
    const varId = header.id;
    const name = (header.name ?? varId).trim();
    if (!name || name.length > 80) {
      fail("Variant name must be 1–80 characters.", openLine, openSourceLine);
    }
    const equations: DslVariantEquation[] = [];
    const seenSymbols = new Set<string>();
    let description: string | undefined;

    for (let next = nextLine(); next; next = nextLine()) {
      const { lineNo, sourceLine, trimmed } = next;
      if (trimmed === "}") {
        if (!equations.length) {
          fail(
            `Variant "${varId}" must define at least one equation.`,
            openLine,
            openSourceLine,
          );
        }
        return {
          id: varId,
          name,
          ...(description ? { description } : {}),
          equations,
          ...(header.flags.has("active") ? { active: true } : {}),
          line: openLine,
        };
      }
      if (trimmed.startsWith("description ")) {
        const str = parseQuotedString(
          trimmed.slice("description ".length).trim(),
          0,
          lineNo,
          sourceLine,
        );
        if (str.value.length > 200) {
          fail(
            "Variant description must be 200 characters or fewer.",
            lineNo,
            sourceLine,
          );
        }
        description = str.value;
        continue;
      }
      const stripped = trimmed.replace(/^(?:eq|input)\s+/, "");
      const stmt = parseMathStatement("eq", stripped, lineNo, sourceLine);
      if (seenSymbols.has(stmt.name)) {
        fail(
          `Duplicate equation for "${stmt.name}" in variant "${varId}".`,
          lineNo,
          sourceLine,
        );
      }
      seenSymbols.add(stmt.name);
      equations.push({
        symbol: stmt.name,
        text: normalizeMathText(stripped),
        line: lineNo,
      });
    }
    fail(
      `Unclosed variant block "${varId}" opened at line ${openLine}.`,
      openLine,
      openSourceLine,
    );
  }

  function parseSubsystemBlock(
    headerRest: string,
    openLine: number,
    openSourceLine: string,
  ): DslSubsystem {
    if (++subsystemCount > 32) {
      fail("Workspace supports up to 32 subsystems.", openLine, openSourceLine);
    }
    const header = parseBlockHeader(
      headerRest,
      openLine,
      openSourceLine,
      ["folded", "expanded", "active-arg"],
      'Expected subsystem identifier, e.g. subsystem thermal "Thermal Path" {.',
    );
    const subId = header.id;
    const name = (header.name ?? subId).trim();
    if (!name || name.length > 80) {
      fail(
        "Subsystem display name must be 1–80 characters.",
        openLine,
        openSourceLine,
      );
    }
    const sub: DslSubsystem = {
      id: subId,
      name,
      ...(header.flags.has("folded")
        ? { folded: true }
        : header.flags.has("expanded")
          ? { folded: false }
          : {}),
      ...(header.activeTarget ? { activeVariant: header.activeTarget } : {}),
      notes: [],
      statements: [],
      subsystems: [],
      variants: [],
      line: openLine,
      ...(header.explicitId ? { explicitId: header.explicitId } : {}),
      ...(header.at ? { at: header.at } : {}),
    };
    const seenVars = new Set<string>();
    const seenNested = new Set<string>();

    for (let next = nextLine(); next; next = nextLine()) {
      const { lineNo, sourceLine, trimmed, commentUnit } = next;
      if (trimmed === "}") {
        if (
          !sub.notes.length &&
          !sub.statements.length &&
          !sub.subsystems.length &&
          !sub.variants.length &&
          sub.activeVariant === undefined &&
          sub.folded === undefined
        ) {
          fail(
            `Subsystem "${subId}" cannot be empty.`,
            openLine,
            openSourceLine,
          );
        }
        if (
          sub.activeVariant &&
          sub.variants.length > 0 &&
          !seenVars.has(sub.activeVariant)
        ) {
          fail(
            `Active variant "${sub.activeVariant}" is not defined in subsystem "${subId}".`,
            openLine,
            openSourceLine,
          );
        }
        return sub;
      }
      if (trimmed === "folded" || trimmed === "expanded") {
        sub.folded = trimmed === "folded";
        continue;
      }
      if (/^active\s+/.test(trimmed)) {
        const target = trimmed.slice("active".length).trim();
        if (!DSL_IDENT_RE.test(target)) {
          fail(
            `Invalid active variant identifier "${target}".`,
            lineNo,
            sourceLine,
          );
        }
        sub.activeVariant = target;
        continue;
      }
      const portMatch = trimmed.match(/^(inputs|outputs)\s+([\s\S]+)$/);
      if (portMatch) {
        const [, portKind, rawPorts] = portMatch;
        const syms = rawPorts
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (!syms.length || syms.some((s) => !SYMBOL_REF_RE.test(s))) {
          fail(
            `Invalid ${portKind} list; use comma-separated symbol references.`,
            lineNo,
            sourceLine,
          );
        }
        if (portKind === "inputs") sub.explicitInputs = syms;
        else sub.explicitOutputs = syms;
        continue;
      }
      if (/^note\b/.test(trimmed)) {
        sub.notes.push(
          parseNoteStatement(trimmed.slice("note".length), lineNo, sourceLine),
        );
        continue;
      }
      const stmtMatch = trimmed.match(/^(input|eq|check)\s+([\s\S]+)$/);
      if (stmtMatch) {
        sub.statements.push(
          parseEquationLine(
            stmtMatch[1] as "input" | "eq" | "check",
            stmtMatch[2],
            commentUnit,
            lineNo,
            sourceLine,
          ),
        );
        continue;
      }
      if (/^variant\s+/.test(trimmed)) {
        const v = parseVariantBlock(
          trimmed.slice("variant".length).trim(),
          lineNo,
          sourceLine,
        );
        if (seenVars.has(v.id)) {
          fail(
            `Duplicate variant "${v.id}" in subsystem "${subId}".`,
            lineNo,
            sourceLine,
          );
        }
        seenVars.add(v.id);
        if (sub.variants.length >= 12) {
          fail(
            `Subsystem "${subId}" supports up to 12 variants.`,
            lineNo,
            sourceLine,
          );
        }
        sub.variants.push(v);
        if (v.active) sub.activeVariant = v.id;
        continue;
      }
      if (/^subsystem\s+/.test(trimmed)) {
        const child = parseSubsystemBlock(
          trimmed.slice("subsystem".length).trim(),
          lineNo,
          sourceLine,
        );
        if (seenNested.has(child.id)) {
          fail(
            `Duplicate nested subsystem "${child.id}" inside "${subId}".`,
            lineNo,
            sourceLine,
          );
        }
        seenNested.add(child.id);
        sub.subsystems.push(child);
        continue;
      }
      fail(
        `Unexpected statement inside subsystem "${subId}": "${trimmed}".`,
        lineNo,
        sourceLine,
      );
    }
    fail(
      `Unclosed subsystem block "${subId}" opened at line ${openLine}.`,
      openLine,
      openSourceLine,
    );
  }

  function parseCornerBlock(
    headerRest: string,
    openLine: number,
    openSourceLine: string,
  ): DslCorner {
    const header = parseBlockHeader(
      headerRest,
      openLine,
      openSourceLine,
      ["active"],
      'Expected corner identifier, e.g. corner hot "Hot Ambient" {.',
    );
    const cornerId = header.id;
    const label = (header.name ?? cornerId).trim();
    if (!label || label.length > 80 || /[\r\n]/.test(label)) {
      fail(
        "Corner label must be 1–80 characters on one line.",
        openLine,
        openSourceLine,
      );
    }
    const overrides: DslCornerOverride[] = [];
    const seenRefs = new Set<string>();

    for (let next = nextLine(); next; next = nextLine()) {
      const { lineNo, sourceLine, trimmed } = next;
      if (trimmed === "}") {
        if (!overrides.length) {
          fail(
            `Corner "${cornerId}" must define at least one input override.`,
            openLine,
            openSourceLine,
          );
        }
        return {
          id: cornerId,
          label,
          ...(header.flags.has("active") ? { active: true } : {}),
          overrides,
          line: openLine,
          ...(header.explicitId ? { explicitId: header.explicitId } : {}),
        };
      }
      const stripped = trimmed.replace(/^input\s+/, "");
      // Support optional scoped ref on LHS: `thermal.r_th = 3.0 K/W` or `@t_amb = 58 °C`
      const assignMatch = stripped.match(
        /^(@?[A-Za-z_][A-Za-z0-9_.-]*)\s*(?::=|=)\s*(.+)$/,
      );
      if (!assignMatch) {
        fail(
          `Expected input override assignment "<symbol> = <value>", got "${trimmed}".`,
          lineNo,
          sourceLine,
        );
      }
      const [, rawRef, rhs] = assignMatch;
      const leafSymbol = rawRef.replace(/^@/, "").split(".").at(-1)!;
      const canonicalEq = `${leafSymbol} = ${rhs.trim()}`;
      const stmt = parseMathStatement("input", canonicalEq, lineNo, sourceLine);
      if (references(stmt.expression).length > 0) {
        fail(
          `Corner override "${trimmed}" must assign a literal scalar/unit value.`,
          lineNo,
          sourceLine,
        );
      }
      if (seenRefs.has(rawRef)) {
        fail(
          `Duplicate override for "${rawRef}" in corner "${cornerId}".`,
          lineNo,
          sourceLine,
        );
      }
      seenRefs.add(rawRef);
      overrides.push({
        ref: rawRef,
        symbol: stmt.name,
        text: canonicalEq,
        line: lineNo,
      });
    }
    fail(
      `Unclosed corner block "${cornerId}" opened at line ${openLine}.`,
      openLine,
      openSourceLine,
    );
  }

  function parseClosureBlock(
    headerRest: string,
    openLine: number,
    openSourceLine: string,
  ): DslClosure {
    const header = parseBlockHeader(
      headerRest,
      openLine,
      openSourceLine,
      ["disabled", "enabled"],
      "Expected closure identifier, e.g. closure mass_loop {.",
    );
    const closureId = header.id;
    let guess: string | undefined;
    let target: string | undefined;
    let tolerance: number | undefined;
    let maxIterations: number | undefined;
    let damping: number | undefined;
    let enabled: boolean | undefined = header.flags.has("disabled")
      ? false
      : header.flags.has("enabled")
        ? true
        : undefined;

    for (let next = nextLine(); next; next = nextLine()) {
      const { lineNo, sourceLine, trimmed } = next;
      if (trimmed === "}") {
        if (!guess || !target) {
          fail(
            `Closure "${closureId}" requires "guess <input> -> target <output>".`,
            openLine,
            openSourceLine,
          );
        }
        return {
          id: closureId,
          ...(header.name ? { name: header.name.trim() } : {}),
          guess,
          target,
          ...(tolerance !== undefined ? { tolerance } : {}),
          ...(maxIterations !== undefined ? { maxIterations } : {}),
          ...(damping !== undefined ? { damping } : {}),
          ...(enabled !== undefined ? { enabled } : {}),
          line: openLine,
          ...(header.explicitId ? { explicitId: header.explicitId } : {}),
        };
      }
      if (trimmed === "disabled" || trimmed === "enabled") {
        enabled = trimmed === "enabled";
        continue;
      }
      const m = trimmed.match(
        /^guess\s+(@?[A-Za-z_][A-Za-z0-9_.-]*)\s*->\s*target\s+(@?[A-Za-z_][A-Za-z0-9_.-]*)(.*)$/,
      );
      if (m) {
        guess = m[1];
        target = m[2];
        const optTokens = m[3].trim().split(/\s+/).filter(Boolean);
        for (let i = 0; i < optTokens.length; i++) {
          const key = optTokens[i];
          if (key === "disabled" || key === "enabled") {
            enabled = key === "enabled";
            continue;
          }
          const rawVal = optTokens[++i];
          if (rawVal === undefined) {
            fail(
              `Missing value after closure option "${key}".`,
              lineNo,
              sourceLine,
            );
          }
          const val = Number(rawVal);
          if (key === "tol" || key === "tolerance") {
            if (!Number.isFinite(val) || val <= 0 || val > 1) {
              fail(
                `Closure tolerance must be in (0, 1], got "${rawVal}".`,
                lineNo,
                sourceLine,
              );
            }
            tolerance = val;
          } else if (key === "max" || key === "maxIterations") {
            if (!Number.isSafeInteger(val) || val < 1 || val > 40) {
              fail(
                `Closure max iterations must be an integer in 1..40, got "${rawVal}".`,
                lineNo,
                sourceLine,
              );
            }
            maxIterations = val;
          } else if (key === "damping") {
            if (!Number.isFinite(val) || val <= 0 || val > 1) {
              fail(
                `Closure damping must be in (0, 1], got "${rawVal}".`,
                lineNo,
                sourceLine,
              );
            }
            damping = val;
          } else {
            fail(
              `Unknown closure option "${key}". Expected tol, max, damping, enabled, or disabled.`,
              lineNo,
              sourceLine,
            );
          }
        }
        continue;
      }
      fail(
        `Unexpected statement inside closure "${closureId}": "${trimmed}".`,
        lineNo,
        sourceLine,
      );
    }
    fail(
      `Unclosed closure block "${closureId}" opened at line ${openLine}.`,
      openLine,
      openSourceLine,
    );
  }

  function parseCatalogBlock(
    headerRest: string,
    openLine: number,
    openSourceLine: string,
  ): DslCatalog {
    const header = parseBlockHeader(
      headerRest,
      openLine,
      openSourceLine,
      [],
      'Expected catalog identifier, e.g. catalog motors "BLDC Motors" {.',
    );
    const catalogId = header.id;
    const label = (header.name ?? catalogId).trim();
    if (!label || label.length > 160) {
      fail("Catalog label must be 1–160 characters.", openLine, openSourceLine);
    }

    let rawCsv: string | undefined;
    let headerLine: string | undefined;
    let headerCount = 0;
    let rawHeaderMode = false;
    const dataLines: string[] = [];

    for (let next = nextLine(); next; next = nextLine()) {
      const { lineNo, sourceLine, trimmed } = next;
      if (trimmed === "}") {
        const csv =
          rawCsv !== undefined
            ? rawCsv
            : headerLine !== undefined
              ? [headerLine, ...dataLines].join("\n")
              : "";
        if (!csv.trim()) {
          fail(
            `Catalog "${catalogId}" must define csv """...""" or headers + row lines.`,
            openLine,
            openSourceLine,
          );
        }
        try {
          readCsv({ name: label, csv });
        } catch (err) {
          fail(
            `Invalid CSV in catalog "${catalogId}": ${(err as Error).message}`,
            openLine,
            openSourceLine,
          );
        }
        bumpRegionCount(openLine, openSourceLine);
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
          fail(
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
          fail(
            'Expected newline after opening csv """ in catalog block.',
            lineNo,
            sourceLine,
          );
        }
        const csvLines: string[] = [];
        let closed = false;
        while (index < rawLines.length) {
          const line = rawLines[index++];
          if (line.trim() === '"""') {
            closed = true;
            break;
          }
          csvLines.push(line);
        }
        if (!closed) {
          fail(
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
          fail(
            `Catalog "${catalogId}" cannot mix headers with csv """...""".`,
            lineNo,
            sourceLine,
          );
        }
        if (headerLine !== undefined) {
          fail(
            `Duplicate headers line in catalog "${catalogId}".`,
            lineNo,
            sourceLine,
          );
        }
        const parsedHeaders = parseCsvItemsLine(
          trimmed.slice("headers".length),
          lineNo,
          sourceLine,
        );
        if (
          parsedHeaders.singleQuoted &&
          parsedHeaders.items[0].includes(",")
        ) {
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
          fail(
            `Catalog "${catalogId}" cannot mix row with csv """...""".`,
            lineNo,
            sourceLine,
          );
        }
        if (headerLine === undefined) {
          fail(
            `Catalog "${catalogId}" requires a "headers" line before "row".`,
            lineNo,
            sourceLine,
          );
        }
        const parsedRow = parseCsvItemsLine(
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

      fail(
        `Unexpected statement inside catalog "${catalogId}": "${trimmed}". Expected csv """...""", headers, or row.`,
        lineNo,
        sourceLine,
      );
    }
    fail(
      `Unclosed catalog block "${catalogId}" opened at line ${openLine}.`,
      openLine,
      openSourceLine,
    );
  }

  function parseBlueprintBlock(
    headerRest: string,
    openLine: number,
    openSourceLine: string,
  ): DslBlueprint {
    const header = parseBlockHeader(
      headerRest,
      openLine,
      openSourceLine,
      [],
      'Expected blueprint identifier, e.g. blueprint pkg "Module Packaging" {.',
    );
    const bpId = header.id;
    const title = (header.name ?? bpId).trim();
    if (!title || title.length > 160) {
      fail(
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

    for (let next = nextLine(); next; next = nextLine()) {
      const { lineNo, sourceLine, trimmed } = next;
      if (trimmed === "}") {
        if (bp.preset === "parametric") {
          if (bp.shapes.length < 1 || bp.shapes.length > 24) {
            fail(
              `Parametric blueprint "${bpId}" requires 1 to 24 shapes (got ${bp.shapes.length}).`,
              openLine,
              openSourceLine,
            );
          }
          if (bp.clearances.length > 24) {
            fail(
              `Parametric blueprint "${bpId}" supports up to 24 clearances.`,
              openLine,
              openSourceLine,
            );
          }
          for (const clr of bp.clearances) {
            if (!seenShapes.has(clr.aId)) {
              fail(
                `Clearance "${clr.id}" references unknown shape "${clr.aId}".`,
                clr.line,
                rawLines[clr.line - 1] ?? "",
              );
            }
            if (clr.bId !== "envelope" && !seenShapes.has(clr.bId)) {
              fail(
                `Clearance "${clr.id}" references unknown target "${clr.bId}".`,
                clr.line,
                rawLines[clr.line - 1] ?? "",
              );
            }
            if (clr.bId === "envelope" && !bp.envelope) {
              fail(
                `Clearance "${clr.id}" targets "envelope" but no envelope is defined in blueprint "${bpId}".`,
                clr.line,
                rawLines[clr.line - 1] ?? "",
              );
            }
          }
        } else if (
          bp.shapes.length > 0 ||
          bp.clearances.length > 0 ||
          bp.envelope
        ) {
          fail(
            `Blueprint "${bpId}" with preset "${bp.preset}" cannot contain parametric shapes, clearances, or envelope.`,
            openLine,
            openSourceLine,
          );
        }
        bumpRegionCount(openLine, openSourceLine);
        return bp;
      }

      const tokens = tokenizeStructuredLine(trimmed, lineNo, sourceLine);
      const kw = tokens[0]?.kind === "word" ? tokens[0].value : "";

      if (kw === "preset") {
        if (presetExplicit) {
          fail(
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
          fail(
            `Invalid blueprint preset "${val}". Expected parametric, aircraft-top, or beam-section.`,
            lineNo,
            sourceLine,
          );
        }
        if (tokens.length > 2) {
          fail(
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
          fail(
            'Expected short quoted unit label, e.g. unit "mm" scale 1000.',
            lineNo,
            sourceLine,
          );
        }
        bp.unitLabel = labelTok.value;
        let idx = 2;
        if (idx < tokens.length) {
          if (tokens[idx].kind !== "word" || tokens[idx].value !== "scale") {
            fail(
              `Expected "scale <n>" after unit label, got "${tokens[idx].value}".`,
              lineNo,
              sourceLine,
              tokens[idx].col,
            );
          }
          bp.unitScale = parseFiniteNumberToken(
            tokens[idx + 1],
            lineNo,
            sourceLine,
            "unit scale",
            { positive: true },
          );
          idx += 2;
        }
        if (idx < tokens.length) {
          fail(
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
          fail(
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
              fail(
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
          if (tok.kind === "word" && tok.value === "width") {
            env.width = parseValueOrRef(
              tokens[idx + 1],
              lineNo,
              sourceLine,
              "envelope width",
              { positive: true },
            );
            idx += 2;
            continue;
          }
          if (tok.kind === "word" && tok.value === "height") {
            env.height = parseValueOrRef(
              tokens[idx + 1],
              lineNo,
              sourceLine,
              "envelope height",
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
              fail(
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
          fail(
            `Unexpected token "${tok.value}" in envelope directive.`,
            lineNo,
            sourceLine,
            tok.col,
          );
        }
        if (!env.width && !env.height) {
          fail(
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
        if (
          !idTok ||
          idTok.kind !== "word" ||
          !DSL_IDENT_RE.test(idTok.value)
        ) {
          fail(
            `Expected shape identifier after "${kw}".`,
            lineNo,
            sourceLine,
            idTok?.col ?? 1,
          );
        }
        const shapeId = idTok.value;
        if (shapeId === "envelope") {
          fail(
            'Shape ID cannot be reserved name "envelope".',
            lineNo,
            sourceLine,
            idTok.col,
          );
        }
        if (seenShapes.has(shapeId)) {
          fail(
            `Duplicate shape "${shapeId}" in blueprint "${bpId}".`,
            lineNo,
            sourceLine,
            idTok.col,
          );
        }
        if (bp.shapes.length >= 24) {
          fail(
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
            fail(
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
            fail(
              `Unexpected token "${tok.value}" in ${kw} "${shapeId}".`,
              lineNo,
              sourceLine,
              tok.col,
            );
          }
          const prop = tok.value;
          if (prop === "x") {
            shape.x = parseValueOrRef(
              tokens[idx + 1],
              lineNo,
              sourceLine,
              `${shapeId}.x`,
            );
            idx += 2;
          } else if (prop === "y") {
            shape.y = parseValueOrRef(
              tokens[idx + 1],
              lineNo,
              sourceLine,
              `${shapeId}.y`,
            );
            idx += 2;
          } else if (prop === "width" && kw === "rect") {
            shape.width = parseValueOrRef(
              tokens[idx + 1],
              lineNo,
              sourceLine,
              `${shapeId}.width`,
              { positive: true },
            );
            idx += 2;
          } else if (prop === "height" && kw === "rect") {
            shape.height = parseValueOrRef(
              tokens[idx + 1],
              lineNo,
              sourceLine,
              `${shapeId}.height`,
              { positive: true },
            );
            idx += 2;
          } else if (prop === "radius" && kw === "circle") {
            shape.radius = parseValueOrRef(
              tokens[idx + 1],
              lineNo,
              sourceLine,
              `${shapeId}.radius`,
              { positive: true },
            );
            idx += 2;
          } else if (
            (prop === "rot" || prop === "rotation") &&
            kw !== "circle"
          ) {
            shape.rotationDeg = parseValueOrRef(
              tokens[idx + 1],
              lineNo,
              sourceLine,
              `${shapeId}.rot`,
            );
            idx += 2;
          } else if (prop === "points" && kw === "polygon") {
            const ptsTok = tokens[idx + 1];
            if (!ptsTok || ptsTok.kind !== "bracket") {
              fail(
                `Expected points [(x1,y1), (x2,y2), ...] in polygon "${shapeId}".`,
                lineNo,
                sourceLine,
                tok.col,
              );
            }
            shape.points = parsePointList(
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
              fail(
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
              fail(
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
              fail(
                `Invalid drag property "${dp}". Expected x, y, width, height, or radius.`,
                lineNo,
                sourceLine,
                dragPropTok?.col ?? tok.col,
              );
            }
            shape.dragProp = dp;
            shape.dragVarRef = parseSymbolRefToken(
              tokens[idx + 2],
              lineNo,
              sourceLine,
              `${shapeId}.drag`,
            );
            idx += 3;
          } else {
            fail(
              `Unknown property "${prop}" in ${kw} "${shapeId}".`,
              lineNo,
              sourceLine,
              tok.col,
            );
          }
        }
        if (kw === "polygon" && !shape.points) {
          fail(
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
        if (
          !idTok ||
          idTok.kind !== "word" ||
          !DSL_IDENT_RE.test(idTok.value)
        ) {
          fail(
            "Expected clearance identifier after clearance.",
            lineNo,
            sourceLine,
            idTok?.col ?? 1,
          );
        }
        const clrId = idTok.value;
        if (seenClearances.has(clrId)) {
          fail(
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
            fail(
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
          fail(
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
              tokens[idx + 1],
              lineNo,
              sourceLine,
              `clearance "${clrId}" min`,
              { nonNegative: true },
            );
            idx += 2;
            continue;
          }
          fail(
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
        if (kw === "disk_area") {
          bp.diskAreaRef = parseSymbolRefToken(
            tokens[1],
            lineNo,
            sourceLine,
            "disk_area",
          );
          continue;
        }
        if (kw === "wingspan") {
          const v = parseValueOrRef(tokens[1], lineNo, sourceLine, "wingspan", {
            positive: true,
          });
          if (v.kind === "ref") bp.wingspanRef = v.ref;
          else bp.wingspanM = v.value;
          continue;
        }
        if (kw === "wingspan_m") {
          bp.wingspanM = parseFiniteNumberToken(
            tokens[1],
            lineNo,
            sourceLine,
            "wingspan_m",
            { positive: true },
          );
          continue;
        }
        if (kw === "ld") {
          bp.ldRef = parseSymbolRefToken(tokens[1], lineNo, sourceLine, "ld");
          continue;
        }
        if (kw === "gross_mass") {
          bp.grossMassRef = parseSymbolRefToken(
            tokens[1],
            lineNo,
            sourceLine,
            "gross_mass",
          );
          continue;
        }
        if (kw === "payload_mass") {
          bp.payloadMassRef = parseSymbolRefToken(
            tokens[1],
            lineNo,
            sourceLine,
            "payload_mass",
          );
          continue;
        }
        if (kw === "rotors") {
          const rc = parseFiniteNumberToken(
            tokens[1],
            lineNo,
            sourceLine,
            "rotors",
            { integer: true },
          );
          if (rc !== 2 && rc !== 4 && rc !== 6) {
            fail(
              `Blueprint rotors must be 2, 4, or 6, got "${rc}".`,
              lineNo,
              sourceLine,
              tokens[1].col,
            );
          }
          bp.rotorCount = rc;
          continue;
        }
        if (kw === "fuselage_width") {
          bp.fuselageWidthM = parseFiniteNumberToken(
            tokens[1],
            lineNo,
            sourceLine,
            "fuselage_width",
            { positive: true },
          );
          continue;
        }
        if (kw === "fuselage_length") {
          bp.fuselageLengthM = parseFiniteNumberToken(
            tokens[1],
            lineNo,
            sourceLine,
            "fuselage_length",
            { positive: true },
          );
          continue;
        }
        if (kw === "box_width") {
          bp.boxWidthM = parseFiniteNumberToken(
            tokens[1],
            lineNo,
            sourceLine,
            "box_width",
            { positive: true },
          );
          continue;
        }
        if (kw === "box_length") {
          bp.boxLengthM = parseFiniteNumberToken(
            tokens[1],
            lineNo,
            sourceLine,
            "box_length",
            { positive: true },
          );
          continue;
        }
        if (kw === "min_clearance") {
          bp.minClearanceM = parseFiniteNumberToken(
            tokens[1],
            lineNo,
            sourceLine,
            "min_clearance",
            { positive: true },
          );
          continue;
        }
        if (kw === "width") {
          bp.widthRef = parseSymbolRefToken(
            tokens[1],
            lineNo,
            sourceLine,
            "width",
          );
          continue;
        }
        if (kw === "height") {
          bp.heightRef = parseSymbolRefToken(
            tokens[1],
            lineNo,
            sourceLine,
            "height",
          );
          continue;
        }
        if (kw === "safety_factor") {
          bp.safetyFactorRef = parseSymbolRefToken(
            tokens[1],
            lineNo,
            sourceLine,
            "safety_factor",
          );
          continue;
        }
        if (kw === "wall_fraction") {
          const wf = parseFiniteNumberToken(
            tokens[1],
            lineNo,
            sourceLine,
            "wall_fraction",
            { positive: true },
          );
          if (wf >= 0.49) {
            fail(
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

      fail(
        `Unexpected statement inside blueprint "${bpId}": "${trimmed}".`,
        lineNo,
        sourceLine,
      );
    }
    fail(
      `Unclosed blueprint block "${bpId}" opened at line ${openLine}.`,
      openLine,
      openSourceLine,
    );
  }

  function parseOdePhaseBlock(
    headerRest: string,
    odeId: string,
    openLine: number,
    openSourceLine: string,
  ): DslOdePhase {
    if (!headerRest.trimEnd().endsWith("{")) {
      fail(
        'Expected opening "{" at end of phase header.',
        openLine,
        openSourceLine,
      );
    }
    const tokens = tokenizeStructuredLine(
      headerRest.trimEnd().slice(0, -1).trim(),
      openLine,
      openSourceLine,
    );
    const idTok = tokens[0];
    if (!idTok || idTok.kind !== "word" || !DSL_IDENT_RE.test(idTok.value)) {
      fail(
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
        fail(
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
          tokens[idx + 1],
          openLine,
          openSourceLine,
          `phase "${phaseId}" duration`,
          { nonNegative: true },
        );
        idx += 2;
        continue;
      }
      fail(
        `Unexpected token "${tok.value}" in phase "${phaseId}" header.`,
        openLine,
        openSourceLine,
        tok.col,
      );
    }

    const rates: Record<string, DslOdeRate> = {};
    const seenRateStates = new Set<string>();
    const RATE_KEYWORDS = new Set(["scale", "decay", "eq", "step", "clamp"]);

    for (let next = nextLine(); next; next = nextLine()) {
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
        const toks = tokenizeStructuredLine(trimmed, lineNo, sourceLine);
        if (toks.length !== 2) {
          fail("Expected duration <val|@sym>.", lineNo, sourceLine);
        }
        duration = parseValueOrRef(
          toks[1],
          lineNo,
          sourceLine,
          `phase "${phaseId}" duration`,
          { nonNegative: true },
        );
        continue;
      }

      if (/^rate\s+/.test(trimmed)) {
        const toks = tokenizeStructuredLine(trimmed, lineNo, sourceLine);
        const stateTok = toks[1];
        if (
          !stateTok ||
          stateTok.kind !== "word" ||
          !DSL_IDENT_RE.test(stateTok.value)
        ) {
          fail(
            `Expected state identifier after "rate" in phase "${phaseId}".`,
            lineNo,
            sourceLine,
          );
        }
        const sid = stateTok.value;
        if (seenRateStates.has(sid)) {
          fail(
            `Duplicate rate rule for state "${sid}" in phase "${phaseId}".`,
            lineNo,
            sourceLine,
            stateTok.col,
          );
        }
        seenRateStates.add(sid);
        const existing = rates[sid];
        const entry: DslOdeRate = existing ?? { couplings: [], line: lineNo };
        entry.line = lineNo;
        let ti = 2;
        if (
          ti < toks.length &&
          toks[ti].kind === "word" &&
          !RATE_KEYWORDS.has(toks[ti].value)
        ) {
          entry.rate = parseValueOrRef(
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
            fail(
              `Unexpected token "${tok.value}" in rate rule for "${sid}".`,
              lineNo,
              sourceLine,
              tok.col,
            );
          }
          if (tok.value === "scale") {
            entry.rateScale = parseFiniteNumberToken(
              toks[ti + 1],
              lineNo,
              sourceLine,
              `${phaseId}.${sid}.scale`,
            );
            ti += 2;
          } else if (tok.value === "decay") {
            entry.decay = parseValueOrRef(
              toks[ti + 1],
              lineNo,
              sourceLine,
              `${phaseId}.${sid}.decay`,
              { nonNegative: true },
            );
            ti += 2;
          } else if (tok.value === "eq") {
            entry.eq = parseValueOrRef(
              toks[ti + 1],
              lineNo,
              sourceLine,
              `${phaseId}.${sid}.eq`,
            );
            ti += 2;
          } else if (tok.value === "step") {
            entry.stepDelta = parseValueOrRef(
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
              fail(
                `Expected clamp <min>..<max> in rate rule for "${sid}".`,
                lineNo,
                sourceLine,
                rangeTok?.col ?? tok.col,
              );
            }
            const parts = rangeTok.value.split("..");
            if (parts.length !== 2) {
              fail(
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
                fail(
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
                fail(
                  `Invalid clamp upper bound "${hiRaw}".`,
                  lineNo,
                  sourceLine,
                  rangeTok.col,
                );
              }
            }
            if (lo === undefined && hi === undefined) {
              fail(
                `Clamp range "${rangeTok.value}" must specify at least one finite bound.`,
                lineNo,
                sourceLine,
                rangeTok.col,
              );
            }
            if (lo !== undefined && hi !== undefined && lo > hi) {
              fail(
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
            fail(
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
          fail(
            `Invalid couple rule "${trimmed}". Expected: couple <stateId> += <coeff|@sym> * <srcStateId>[^<power>].`,
            lineNo,
            sourceLine,
          );
        }
        const [, targetStateId, rawCoeff, srcStateId, rawPower] = m;
        const coeff = parseValueOrRef(
          { kind: "word", value: rawCoeff, col: 1 },
          lineNo,
          sourceLine,
          `${phaseId}.${targetStateId}.couple coeff`,
        );
        let power: number | undefined;
        if (rawPower !== undefined) {
          const p = Number(rawPower);
          if (!Number.isFinite(p) || Math.abs(p) > 20) {
            fail(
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
          fail(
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

      fail(
        `Unexpected statement inside phase "${phaseId}" of ode "${odeId}": "${trimmed}". Expected rate or couple.`,
        lineNo,
        sourceLine,
      );
    }
    fail(
      `Unclosed phase block "${phaseId}" in ode "${odeId}" opened at line ${openLine}.`,
      openLine,
      openSourceLine,
    );
  }

  function parseOdeBlock(
    headerRest: string,
    openLine: number,
    openSourceLine: string,
  ): DslOde {
    const header = parseBlockHeader(
      headerRest,
      openLine,
      openSourceLine,
      [],
      'Expected ode identifier, e.g. ode thermal "Thermal Transient" {.',
    );
    const odeId = header.id;
    const title = (header.name ?? odeId).trim();
    if (!title || title.length > 160) {
      fail("ODE title must be 1–160 characters.", openLine, openSourceLine);
    }

    const states: DslOdeState[] = [];
    const phases: DslOdePhase[] = [];
    const exportsList: DslOdeExport[] = [];
    const seenStates = new Set<string>();
    const seenPhases = new Set<string>();

    for (let next = nextLine(); next; next = nextLine()) {
      const { lineNo, sourceLine, trimmed } = next;
      if (trimmed === "}") {
        if (states.length < 1 || states.length > 24) {
          fail(
            `ODE "${odeId}" requires 1 to 24 states (got ${states.length}).`,
            openLine,
            openSourceLine,
          );
        }
        if (phases.length < 1 || phases.length > 32) {
          fail(
            `ODE "${odeId}" requires 1 to 32 phases (got ${phases.length}).`,
            openLine,
            openSourceLine,
          );
        }
        for (const ph of phases) {
          for (const [sid, r] of Object.entries(ph.rates)) {
            if (!seenStates.has(sid)) {
              fail(
                `Phase "${ph.id}" references unknown state "${sid}" in ode "${odeId}".`,
                r.line,
                rawLines[r.line - 1] ?? "",
              );
            }
            for (const cp of r.couplings) {
              if (!seenStates.has(cp.stateId)) {
                fail(
                  `Coupling in phase "${ph.id}" references unknown source state "${cp.stateId}" in ode "${odeId}".`,
                  cp.line,
                  rawLines[cp.line - 1] ?? "",
                );
              }
            }
          }
        }
        for (const ex of exportsList) {
          if (!seenStates.has(ex.stateId)) {
            fail(
              `Export binding references unknown state "${ex.stateId}" in ode "${odeId}".`,
              ex.line,
              rawLines[ex.line - 1] ?? "",
            );
          }
        }
        bumpRegionCount(openLine, openSourceLine);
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
        const toks = tokenizeStructuredLine(trimmed, lineNo, sourceLine);
        const idTok = toks[1];
        if (
          !idTok ||
          idTok.kind !== "word" ||
          !DSL_IDENT_RE.test(idTok.value)
        ) {
          fail(
            'Expected state identifier, e.g. state tdie "Die Temp" unit "°C" init 40.',
            lineNo,
            sourceLine,
          );
        }
        const sid = idTok.value;
        if (seenStates.has(sid)) {
          fail(
            `Duplicate state "${sid}" in ode "${odeId}".`,
            lineNo,
            sourceLine,
            idTok.col,
          );
        }
        if (states.length >= 24) {
          fail(`ODE "${odeId}" supports up to 24 states.`, lineNo, sourceLine);
        }
        let ti = 2;
        let stateName = sid;
        if (toks[ti]?.kind === "string") {
          stateName = toks[ti].value;
          if (!stateName.trim() || stateName.length > 64) {
            fail(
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
            fail(
              `Unexpected token "${tok.value}" in state "${sid}".`,
              lineNo,
              sourceLine,
              tok.col,
            );
          }
          if (tok.value === "unit") {
            const uTok = toks[ti + 1];
            if (!uTok || uTok.kind !== "string" || uTok.value.length > 24) {
              fail(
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
              toks[ti + 1],
              lineNo,
              sourceLine,
              `${sid}.init`,
            );
            ti += 2;
          } else if (tok.value === "min") {
            st.min = parseValueOrRef(
              toks[ti + 1],
              lineNo,
              sourceLine,
              `${sid}.min`,
            );
            ti += 2;
          } else if (tok.value === "max") {
            st.max = parseValueOrRef(
              toks[ti + 1],
              lineNo,
              sourceLine,
              `${sid}.max`,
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
              fail(
                'Expected quoted color string, e.g. color "#f59e0b".',
                lineNo,
                sourceLine,
                cTok?.col ?? tok.col,
              );
            }
            st.color = cTok.value;
            ti += 2;
          } else {
            fail(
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
          fail(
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
          fail(`ODE "${odeId}" supports up to 32 phases.`, lineNo, sourceLine);
        }
        const ph = parseOdePhaseBlock(
          trimmed.slice("phase".length).trim(),
          odeId,
          lineNo,
          sourceLine,
        );
        if (seenPhases.has(ph.id)) {
          fail(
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
          fail(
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
          fail(
            `Invalid export metric "${metric}". Expected min, max, end, or delta.`,
            lineNo,
            sourceLine,
          );
        }
        if (exportsList.length >= 24) {
          fail(
            `ODE "${odeId}" supports up to 24 export bindings.`,
            lineNo,
            sourceLine,
          );
        }
        exportsList.push({ stateId, metric, targetRef, line: lineNo });
        continue;
      }

      fail(
        `Unexpected statement inside ode "${odeId}": "${trimmed}". Expected state, phase, or export.`,
        lineNo,
        sourceLine,
      );
    }
    fail(
      `Unclosed ode block "${odeId}" opened at line ${openLine}.`,
      openLine,
      openSourceLine,
    );
  }

  function parseBomBlock(
    headerRest: string,
    openLine: number,
    openSourceLine: string,
  ): DslBom {
    const header = parseBlockHeader(
      headerRest,
      openLine,
      openSourceLine,
      [],
      'Expected bom identifier, e.g. bom trade "BOM Synthesizer" {.',
    );
    const bomId = header.id;
    const title = (header.name ?? bomId).trim();
    if (!title || title.length > 160) {
      fail("BOM title must be 1–160 characters.", openLine, openSourceLine);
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

    for (let next = nextLine(); next; next = nextLine()) {
      const { lineNo, sourceLine, trimmed } = next;
      if (trimmed === "}") {
        if (!objectiveMode || !objectiveRef) {
          fail(
            `BOM "${bomId}" requires an "objective min|max @sym" declaration.`,
            openLine,
            openSourceLine,
          );
        }
        if (uses.length < 1 || uses.length > 6) {
          fail(
            `BOM "${bomId}" requires 1 to 6 "use <catalogId> { ... }" declarations (got ${uses.length}).`,
            openLine,
            openSourceLine,
          );
        }
        bumpRegionCount(openLine, openSourceLine);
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
        const toks = tokenizeStructuredLine(trimmed, lineNo, sourceLine);
        const kind = toks[0].value;
        const mode = toks[1]?.kind === "word" ? toks[1].value : "";
        if (mode !== "min" && mode !== "max") {
          fail(
            `Expected "min" or "max" after ${kind}, got "${mode}".`,
            lineNo,
            sourceLine,
            toks[1]?.col ?? 1,
          );
        }
        const ref = parseSymbolRefToken(toks[2], lineNo, sourceLine, kind);
        if (toks.length > 3) {
          fail(
            `Unexpected trailing token "${toks[3].value}" in ${kind}.`,
            lineNo,
            sourceLine,
            toks[3].col,
          );
        }
        if (kind === "objective") {
          if (objectiveRef)
            fail(
              `Duplicate "objective" in bom "${bomId}".`,
              lineNo,
              sourceLine,
            );
          objectiveMode = mode;
          objectiveRef = ref;
        } else {
          if (secondaryRef)
            fail(
              `Duplicate "secondary" in bom "${bomId}".`,
              lineNo,
              sourceLine,
            );
          secondaryMode = mode;
          secondaryRef = ref;
        }
        continue;
      }

      if (/^use\s+/.test(trimmed)) {
        if (uses.length >= 6) {
          fail(
            `BOM "${bomId}" supports up to 6 catalog sources.`,
            lineNo,
            sourceLine,
          );
        }
        const openBrace = findCharOutsideQuotes(trimmed, "{");
        if (openBrace < 0) {
          fail('Expected "{" in BOM "use" declaration.', lineNo, sourceLine);
        }
        const headToks = tokenizeStructuredLine(
          trimmed.slice("use".length, openBrace).trim(),
          lineNo,
          sourceLine,
        );
        const catRef = parseSymbolRefToken(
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
            fail(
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
            fail(
              'Expected closing "}" on single-line BOM use declaration.',
              lineNo,
              sourceLine,
            );
          }
          parseBomColumnBindings(
            afterBrace.slice(0, closeBrace),
            columnBindings,
            lineNo,
            sourceLine,
          );
        } else {
          let closed = false;
          for (let inner = nextLine(); inner; inner = nextLine()) {
            if (inner.trimmed === "}") {
              closed = true;
              break;
            }
            parseBomColumnBindings(
              inner.trimmed,
              columnBindings,
              inner.lineNo,
              inner.sourceLine,
            );
          }
          if (!closed) {
            fail(
              `Unclosed "use ${catRef}" block in bom "${bomId}" opened at line ${lineNo}.`,
              lineNo,
              sourceLine,
            );
          }
        }
        if (Object.keys(columnBindings).length === 0) {
          fail(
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
          fail(
            `Invalid ${listKind} list in bom "${bomId}"; use comma-separated @symbol references.`,
            lineNo,
            sourceLine,
          );
        }
        if (listKind === "continuous") {
          continuousRefs = [...(continuousRefs ?? []), ...items];
          if (continuousRefs.length > 12) {
            fail(
              `BOM "${bomId}" supports up to 12 continuous inputs.`,
              lineNo,
              sourceLine,
            );
          }
        } else {
          requirementRefs = [...(requirementRefs ?? []), ...items];
          if (requirementRefs.length > 64) {
            fail(
              `BOM "${bomId}" supports up to 64 requirement constraints.`,
              lineNo,
              sourceLine,
            );
          }
        }
        continue;
      }

      const toks = tokenizeStructuredLine(trimmed, lineNo, sourceLine);
      if (toks.length === 2 && toks[0].kind === "word") {
        const key = toks[0].value;
        if (key === "max_combos") {
          maxCombos = parseFiniteNumberToken(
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
            fail(
              `Expected true or false for ${key}, got "${val}".`,
              lineNo,
              sourceLine,
              toks[1].col,
            );
          }
          if (key === "live_constraints")
            includeLiveConstraints = val === "true";
          else optimizeContinuous = val === "true";
          continue;
        }
      }

      fail(
        `Unexpected statement inside bom "${bomId}": "${trimmed}".`,
        lineNo,
        sourceLine,
      );
    }
    fail(
      `Unclosed bom block "${bomId}" opened at line ${openLine}.`,
      openLine,
      openSourceLine,
    );
  }

  const EXTERNAL_ADAPTER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
  const EXTERNAL_PORT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
  const EXTERNAL_OPT_KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;

  function parseExternalBlock(
    headerRest: string,
    openLine: number,
    openSourceLine: string,
  ): DslExternal {
    const header = parseBlockHeader(
      headerRest,
      openLine,
      openSourceLine,
      [],
      'Expected external identifier, e.g. external isa_node "ISA Atmosphere" {.',
    );
    const extId = header.id;
    const title = (header.name ?? extId).trim();
    if (!title || title.length > 160) {
      fail(
        "External title must be 1–160 characters.",
        openLine,
        openSourceLine,
      );
    }

    let adapterId: string | undefined;
    let adapterVersion: string | undefined;
    const inputs: DslExternalBinding[] = [];
    const outputs: DslExternalBinding[] = [];
    const seenInputs = new Set<string>();
    const seenOutputs = new Set<string>();
    const options: Record<string, unknown> = {};
    let hasOptions = false;

    for (let next = nextLine(); next; next = nextLine()) {
      const { lineNo, sourceLine, trimmed } = next;
      if (trimmed === "}") {
        if (!adapterId || !adapterVersion) {
          fail(
            `External "${extId}" requires an 'adapter "<id>" version "<ver>"' declaration.`,
            openLine,
            openSourceLine,
          );
        }
        bumpRegionCount(openLine, openSourceLine);
        return {
          id: extId,
          title,
          adapterId,
          adapterVersion,
          inputs,
          outputs,
          ...(hasOptions ? { options } : {}),
          line: openLine,
          ...(header.explicitId ? { explicitId: header.explicitId } : {}),
          ...(header.at ? { at: header.at } : {}),
        };
      }

      if (/^adapter\s+/.test(trimmed)) {
        if (adapterId !== undefined) {
          fail(
            `Duplicate "adapter" declaration in external "${extId}".`,
            lineNo,
            sourceLine,
          );
        }
        const toks = tokenizeStructuredLine(trimmed, lineNo, sourceLine);
        if (
          toks.length !== 4 ||
          toks[0].kind !== "word" ||
          toks[0].value !== "adapter" ||
          toks[1].kind !== "string" ||
          toks[2].kind !== "word" ||
          toks[2].value !== "version" ||
          toks[3].kind !== "string"
        ) {
          fail(
            `Invalid adapter declaration "${trimmed}". Expected: adapter "<adapterId>" version "<version>".`,
            lineNo,
            sourceLine,
          );
        }
        const rawAdapterId = toks[1].value;
        const rawVersion = toks[3].value.trim();
        if (!EXTERNAL_ADAPTER_RE.test(rawAdapterId)) {
          fail(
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
          fail(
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

      if (/^in\s+/.test(trimmed)) {
        const m = trimmed.match(
          /^in\s+([A-Za-z0-9][A-Za-z0-9._-]{0,63})\s*=\s*(@?[A-Za-z_][A-Za-z0-9_.-]{0,160})$/,
        );
        if (!m || !EXTERNAL_PORT_RE.test(m[1])) {
          fail(
            `Invalid external input binding "${trimmed}". Expected: in <port> = @sym.`,
            lineNo,
            sourceLine,
          );
        }
        const [, port, ref] = m;
        if (seenInputs.has(port)) {
          fail(
            `Duplicate input port "${port}" in external "${extId}".`,
            lineNo,
            sourceLine,
          );
        }
        if (inputs.length >= 64) {
          fail(
            `External "${extId}" supports at most 64 input bindings.`,
            lineNo,
            sourceLine,
          );
        }
        seenInputs.add(port);
        inputs.push({ port, ref, line: lineNo });
        continue;
      }

      if (/^out\s+/.test(trimmed)) {
        const m = trimmed.match(
          /^out\s+([A-Za-z0-9][A-Za-z0-9._-]{0,63})\s*->\s*(@?[A-Za-z_][A-Za-z0-9_.-]{0,160})$/,
        );
        if (!m || !EXTERNAL_PORT_RE.test(m[1])) {
          fail(
            `Invalid external output binding "${trimmed}". Expected: out <port> -> @sym.`,
            lineNo,
            sourceLine,
          );
        }
        const [, port, ref] = m;
        if (seenOutputs.has(port)) {
          fail(
            `Duplicate output port "${port}" in external "${extId}".`,
            lineNo,
            sourceLine,
          );
        }
        if (outputs.length >= 64) {
          fail(
            `External "${extId}" supports at most 64 output bindings.`,
            lineNo,
            sourceLine,
          );
        }
        seenOutputs.add(port);
        outputs.push({ port, ref, line: lineNo });
        continue;
      }

      if (/^opt\s+/.test(trimmed)) {
        const m = trimmed.match(
          /^opt\s+([A-Za-z_][A-Za-z0-9_.-]{0,63})\s*=\s*([\s\S]+)$/,
        );
        if (!m || !EXTERNAL_OPT_KEY_RE.test(m[1])) {
          fail(
            `Invalid external option "${trimmed}". Expected: opt <key> = <JSON literal>.`,
            lineNo,
            sourceLine,
          );
        }
        const [, key, rawVal] = m;
        if (
          key === "__proto__" ||
          key === "constructor" ||
          key === "prototype"
        ) {
          fail(
            `Reserved option key "${key}" is not allowed in external "${extId}".`,
            lineNo,
            sourceLine,
          );
        }
        if (Object.hasOwn(options, key)) {
          fail(
            `Duplicate option "${key}" in external "${extId}".`,
            lineNo,
            sourceLine,
          );
        }
        let parsedVal: unknown;
        try {
          parsedVal = JSON.parse(rawVal.trim());
        } catch (err) {
          fail(
            `Invalid JSON value for option "${key}": ${(err as Error).message}`,
            lineNo,
            sourceLine,
          );
        }
        options[key] = parsedVal;
        hasOptions = true;
        continue;
      }

      fail(
        `Unexpected statement inside external "${extId}": "${trimmed}". Expected adapter, in, out, or opt.`,
        lineNo,
        sourceLine,
      );
    }
    fail(
      `Unclosed external block "${extId}" opened at line ${openLine}.`,
      openLine,
      openSourceLine,
    );
  }

  for (let next = nextLine(); next; next = nextLine()) {
    const { lineNo, sourceLine, trimmed, commentUnit } = next;

    if (trimmed === "}") {
      fail('Unexpected closing brace "}" at top level.', lineNo, sourceLine);
    }
    if (/^workspace\b/.test(trimmed)) {
      if (parsed.title !== undefined) {
        fail('Duplicate "workspace" header declaration.', lineNo, sourceLine);
      }
      const rest = trimmed.slice("workspace".length).trim();
      const str = parseQuotedString(rest, 0, lineNo, sourceLine);
      const trailing = rest.slice(str.nextIndex).trim();
      if (trailing) {
        fail(
          `Unexpected tokens after workspace title: "${trailing}".`,
          lineNo,
          sourceLine,
          str.nextIndex + 1,
        );
      }
      parsed.title = str.value.trim();
      continue;
    }
    if (/^note\b/.test(trimmed)) {
      parsed.notes.push(
        parseNoteStatement(trimmed.slice("note".length), lineNo, sourceLine),
      );
      continue;
    }
    const stmtMatch = trimmed.match(/^(input|eq|check)\s+([\s\S]+)$/);
    if (stmtMatch) {
      parsed.statements.push(
        parseEquationLine(
          stmtMatch[1] as "input" | "eq" | "check",
          stmtMatch[2],
          commentUnit,
          lineNo,
          sourceLine,
        ),
      );
      continue;
    }
    if (/^subsystem\s+/.test(trimmed)) {
      const sub = parseSubsystemBlock(
        trimmed.slice("subsystem".length).trim(),
        lineNo,
        sourceLine,
      );
      if (seenSubsystems.has(sub.id)) {
        fail(`Duplicate subsystem "${sub.id}".`, lineNo, sourceLine);
      }
      seenSubsystems.add(sub.id);
      parsed.subsystems.push(sub);
      continue;
    }
    if (/^(?:corner|scenario)\s+/.test(trimmed)) {
      const corner = parseCornerBlock(
        trimmed.replace(/^(?:corner|scenario)\s+/, ""),
        lineNo,
        sourceLine,
      );
      if (seenCorners.has(corner.id)) {
        fail(`Duplicate corner "${corner.id}".`, lineNo, sourceLine);
      }
      seenCorners.add(corner.id);
      parsed.corners.push(corner);
      continue;
    }
    if (/^closure\s+/.test(trimmed)) {
      const closure = parseClosureBlock(
        trimmed.slice("closure".length).trim(),
        lineNo,
        sourceLine,
      );
      if (seenClosures.has(closure.id)) {
        fail(`Duplicate closure "${closure.id}".`, lineNo, sourceLine);
      }
      if (parsed.closures.length >= 16) {
        fail(
          "Workspace supports up to 16 sizing closures.",
          lineNo,
          sourceLine,
        );
      }
      seenClosures.add(closure.id);
      parsed.closures.push(closure);
      continue;
    }
    if (/^catalog\s+/.test(trimmed)) {
      const catalog = parseCatalogBlock(
        trimmed.slice("catalog".length).trim(),
        lineNo,
        sourceLine,
      );
      if (seenCatalogs.has(catalog.id)) {
        fail(`Duplicate catalog "${catalog.id}".`, lineNo, sourceLine);
      }
      seenCatalogs.add(catalog.id);
      parsed.catalogs.push(catalog);
      continue;
    }
    if (/^blueprint\s+/.test(trimmed)) {
      const blueprint = parseBlueprintBlock(
        trimmed.slice("blueprint".length).trim(),
        lineNo,
        sourceLine,
      );
      if (seenBlueprints.has(blueprint.id)) {
        fail(`Duplicate blueprint "${blueprint.id}".`, lineNo, sourceLine);
      }
      seenBlueprints.add(blueprint.id);
      parsed.blueprints.push(blueprint);
      continue;
    }
    if (/^ode\s+/.test(trimmed)) {
      const ode = parseOdeBlock(
        trimmed.slice("ode".length).trim(),
        lineNo,
        sourceLine,
      );
      if (seenOdes.has(ode.id)) {
        fail(`Duplicate ode "${ode.id}".`, lineNo, sourceLine);
      }
      seenOdes.add(ode.id);
      parsed.odes.push(ode);
      continue;
    }
    if (/^bom\s+/.test(trimmed)) {
      const bom = parseBomBlock(
        trimmed.slice("bom".length).trim(),
        lineNo,
        sourceLine,
      );
      if (seenBoms.has(bom.id)) {
        fail(`Duplicate bom "${bom.id}".`, lineNo, sourceLine);
      }
      seenBoms.add(bom.id);
      parsed.boms.push(bom);
      continue;
    }
    if (/^external\s+/.test(trimmed)) {
      const ext = parseExternalBlock(
        trimmed.slice("external".length).trim(),
        lineNo,
        sourceLine,
      );
      if (seenExternals.has(ext.id)) {
        fail(`Duplicate external "${ext.id}".`, lineNo, sourceLine);
      }
      seenExternals.add(ext.id);
      parsed.externals.push(ext);
      continue;
    }

    fail(
      `Unrecognized DSL directive "${trimmed}". Expected workspace, note, input, eq, check, subsystem, corner, closure, catalog, blueprint, ode, bom, or external.`,
      lineNo,
      sourceLine,
    );
  }

  return parsed;
}
