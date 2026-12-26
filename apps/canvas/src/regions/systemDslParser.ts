/** Tokenizer, recursive-descent parser, AST types, and shared formatting helpers
 * for Manifold's Declarative System DSL. */
import { parseMissionBlock, type DslMission } from "./systemDslMission.ts";
import {
  evaluate,
  parse,
  references,
  type Statement,
} from "../notebook/math.ts";
import { MAX_PAGE_REGIONS, type Point, type Region } from "./document.ts";
import {
  MAX_CHANGE_COST,
  MIN_CHANGE_COST,
  QUANTITY_PROVENANCES,
  QUANTITY_ROLES,
  isQuantityProvenance,
  isQuantityRole,
  normalizeQuantitySpec,
  type QuantityProvenance,
  type QuantityRole,
  type QuantitySpec,
} from "./quantityRoles.ts";
import {
  DSL_IDENT_RE,
  SYMBOL_REF_RE,
  formatCsvCell,
  parseBlueprintBlock,
  parseBomBlock,
  parseCatalogBlock,
  parseExternalBlock,
  parseOdeBlock,
  serializeCsvTable,
  type DomainParserContext,
  type DslBlueprint,
  type DslBlueprintClearance,
  type DslBlueprintEnvelope,
  type DslBlueprintShape,
  type DslBom,
  type DslBomUse,
  type DslCatalog,
  type DslExternal,
  type DslExternalBinding,
  type DslOde,
  type DslOdeCoupling,
  type DslOdeExport,
  type DslOdePhase,
  type DslOdeRate,
  type DslOdeState,
  type DslValueOrRef,
} from "./systemDslDomainParsers.ts";
import { parseNetworkBlock, type DslNetwork } from "./systemDslNetwork.ts";

export {
  DSL_IDENT_RE,
  formatCsvCell,
  serializeCsvTable,
  type DslBlueprint,
  type DslBlueprintClearance,
  type DslBlueprintEnvelope,
  type DslBlueprintShape,
  type DslBom,
  type DslBomUse,
  type DslCatalog,
  type DslExternal,
  type DslExternalBinding,
  type DslOde,
  type DslOdeCoupling,
  type DslOdeExport,
  type DslOdePhase,
  type DslOdeRate,
  type DslOdeState,
  type DslValueOrRef,
};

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
  quantity?: QuantitySpec;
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
  missions: DslMission[];
  boms: DslBom[];
  externals: DslExternal[];
  networks: DslNetwork[];
};

const SAFE_ID_RE = /^[a-z][a-z0-9-]{0,99}$/;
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
  quantity?: QuantitySpec;
  id?: string;
  at?: Point;
};

function parseBoundEndpoint(
  raw: string,
  line: number,
  sourceLine: string,
  col: number,
): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === "*" || trimmed === "") return undefined;
  const direct = Number(trimmed);
  if (Number.isFinite(direct)) return direct;
  try {
    const stmt = parse(`_b = ${trimmed}`);
    const q = evaluate(
      stmt.expression,
      () => {
        throw Error("Expected a literal number or quantity.");
      },
      3,
    );
    if (!Number.isFinite(q.value)) throw Error("Non-finite bound.");
    return q.value;
  } catch {
    fail(
      `Invalid bound "${trimmed}" in @bounds(...). Provide a finite number, quantity with units (e.g. 40 mm), or *.`,
      line,
      sourceLine,
      col,
    );
  }
}

const ANNOTATION_START_RE =
  /^@(unit|role|bounds|cost|provenance|source|id|at)\(/;

/** Parse `@kind(...)` starting at `atIdx`, allowing quoted strings in `@source(...)` and balanced parens. */
function parseAnnotationSlice(
  text: string,
  atIdx: number,
): { kind: string; argRaw: string; endIndex: number } | null {
  const m = text.slice(atIdx).match(ANNOTATION_START_RE);
  if (!m) return null;
  const kind = m[1];
  const argStart = atIdx + m[0].length;
  let i = argStart;
  if (kind === "source") {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] === '"') {
      i++;
      let escaped = false;
      while (i < text.length) {
        const ch = text[i++];
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          while (i < text.length && /\s/.test(text[i])) i++;
          if (text[i] === ")") {
            return {
              kind,
              argRaw: text.slice(argStart, i),
              endIndex: i + 1,
            };
          }
          return null;
        }
      }
      return null;
    }
    i = argStart;
  }
  let depth = 1;
  while (i < text.length && depth > 0) {
    const ch = text[i++];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
  }
  if (depth !== 0) return null;
  return {
    kind,
    argRaw: text.slice(argStart, i - 1),
    endIndex: i,
  };
}

/** Match the final trailing `@kind(...)` annotation at the end of `text` (already `trimEnd()`ed). */
function matchTrailingAnnotation(
  text: string,
): { index: number; kind: string; argRaw: string } | null {
  if (!text.endsWith(")")) return null;
  let i = 0;
  while (i < text.length) {
    if (text[i] === "@" && (i === 0 || /\s/.test(text[i - 1]))) {
      const parsed = parseAnnotationSlice(text, i);
      if (parsed) {
        if (parsed.endIndex === text.length) {
          return { index: i, kind: parsed.kind, argRaw: parsed.argRaw };
        }
        i = parsed.endIndex;
        continue;
      }
    }
    i++;
  }
  return null;
}

/** Extract trailing `@unit(...)`, `@role(...)`, `@bounds(...)`, `@cost(...)`, `@id(...)`, `@at(x, y)` annotations from a statement or block header. */
function extractAnnotations(
  raw: string,
  line: number,
  sourceLine: string,
  allowUnit: boolean,
): ExtractedAnnotations {
  let text = raw.trimEnd();
  let unit: string | undefined;
  let role: QuantityRole | undefined;
  let low: number | undefined;
  let high: number | undefined;
  let changeCost: number | undefined;
  let provenance: QuantityProvenance | undefined;
  let sourceNote: string | undefined;
  let id: string | undefined;
  let at: Point | undefined;

  while (true) {
    const match = matchTrailingAnnotation(text);
    if (!match) {
      const bad = text.match(/(?:^|\s+)@([A-Za-z_][A-Za-z0-9_]*)\b/);
      if (bad) {
        const afterAt = text.slice(bad.index!).trim();
        if (afterAt.startsWith("@")) {
          fail(
            `Malformed or unsupported annotation "${afterAt}". Supported annotations are @unit(...), @role(...), @bounds(...), @cost(...), @provenance(...), @source(...), @id(...), and @at(x, y).`,
            line,
            sourceLine,
            (bad.index ?? 0) + 1,
          );
        }
      }
      break;
    }
    const { index: matchIndex, kind, argRaw } = match;
    const arg = argRaw.trim();
    const col = matchIndex + 1;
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
    } else if (kind === "role") {
      if (!allowUnit) {
        fail(
          "@role(...) is only allowed on input and eq statements.",
          line,
          sourceLine,
          col,
        );
      }
      if (!isQuantityRole(arg)) {
        fail(
          `Invalid @role(${arg}). Expected one of: ${QUANTITY_ROLES.join(", ")}.`,
          line,
          sourceLine,
          col,
        );
      }
      role = arg;
    } else if (kind === "bounds") {
      if (!allowUnit) {
        fail(
          "@bounds(...) is only allowed on input and eq statements.",
          line,
          sourceLine,
          col,
        );
      }
      const parts = arg.split(",").map((s) => s.trim());
      if (parts.length !== 2) {
        fail(
          "Expected @bounds(low, high) with two endpoints (use * for an open side).",
          line,
          sourceLine,
          col,
        );
      }
      const parsedLow = parseBoundEndpoint(parts[0], line, sourceLine, col);
      const parsedHigh = parseBoundEndpoint(parts[1], line, sourceLine, col);
      if (parsedLow === undefined && parsedHigh === undefined) {
        fail(
          "Provide at least one finite endpoint in @bounds(low, high).",
          line,
          sourceLine,
          col,
        );
      }
      if (
        parsedLow !== undefined &&
        parsedHigh !== undefined &&
        parsedLow > parsedHigh
      ) {
        fail(
          `Lower bound (${parsedLow}) cannot exceed upper bound (${parsedHigh}) in @bounds(...).`,
          line,
          sourceLine,
          col,
        );
      }
      low = parsedLow;
      high = parsedHigh;
    } else if (kind === "cost") {
      if (!allowUnit) {
        fail(
          "@cost(...) is only allowed on input and eq statements.",
          line,
          sourceLine,
          col,
        );
      }
      const c = Number(arg);
      if (!Number.isFinite(c) || c < MIN_CHANGE_COST || c > MAX_CHANGE_COST) {
        fail(
          `Invalid @cost(${arg}). Expected a finite number between ${MIN_CHANGE_COST} and ${MAX_CHANGE_COST}.`,
          line,
          sourceLine,
          col,
        );
      }
      changeCost = c;
    } else if (kind === "provenance") {
      if (!allowUnit) {
        fail(
          "@provenance(...) is only allowed on input and eq statements.",
          line,
          sourceLine,
          col,
        );
      }
      if (!isQuantityProvenance(arg)) {
        fail(
          `Invalid @provenance(${arg}). Expected one of: ${QUANTITY_PROVENANCES.join(", ")}.`,
          line,
          sourceLine,
          col,
        );
      }
      provenance = arg;
    } else if (kind === "source") {
      if (!allowUnit) {
        fail(
          "@source(...) is only allowed on input and eq statements.",
          line,
          sourceLine,
          col,
        );
      }
      let decoded = arg;
      if (arg.startsWith('"')) {
        try {
          decoded = JSON.parse(arg);
        } catch {
          fail(
            `Malformed quoted string in @source(${arg}).`,
            line,
            sourceLine,
            col,
          );
        }
      }
      if (
        typeof decoded !== "string" ||
        !decoded.trim() ||
        decoded.length > 160
      ) {
        fail(
          "Provide a non-empty citation of 1–160 characters inside @source(...).",
          line,
          sourceLine,
          col,
        );
      }
      sourceNote = decoded.trim();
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
    text = text.slice(0, matchIndex).trimEnd();
  }

  const quantity = normalizeQuantitySpec({
    ...(role !== undefined ? { role } : {}),
    ...(low !== undefined ? { low } : {}),
    ...(high !== undefined ? { high } : {}),
    ...(changeCost !== undefined ? { changeCost } : {}),
    ...(provenance !== undefined ? { provenance } : {}),
    ...(sourceNote !== undefined ? { sourceNote } : {}),
  });

  return { body: text, unit, ...(quantity ? { quantity } : {}), id, at };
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
    missions: [],
    boms: [],
    externals: [],
    networks: [],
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
  const seenMissions = new Set<string>();
  const seenNetworks = new Set<string>();

  function bumpRegionCount(line: number, sourceLine: string) {
    if (++regionCount > MAX_PAGE_REGIONS) {
      fail(
        `Workspace exceeds the maximum of ${MAX_PAGE_REGIONS} regions.`,
        line,
        sourceLine,
      );
    }
  }

  const domainCtx: DomainParserContext = {
    nextLine,
    nextRawLine: () => (index < rawLines.length ? rawLines[index++] : null),
    getSourceLine: (lineNo) => rawLines[lineNo - 1] ?? "",
    fail,
    parseQuotedString,
    parseBlockHeader,
    bumpRegionCount,
  };

  function parseNoteStatement(
    rest: string,
    line: number,
    sourceLine: string,
  ): DslNote {
    const trimmedRest = rest.trimStart();
    if (!trimmedRest.startsWith('"')) {
      fail(
        'Expected quoted text after "note", e.g. note "Assumptions".',
        line,
        sourceLine,
      );
    }
    const str = parseQuotedString(trimmedRest, 0, line, sourceLine);
    const ann = extractAnnotations(
      trimmedRest.slice(str.nextIndex),
      line,
      sourceLine,
      false,
    );
    const trailing = ann.body.trim();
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
      ...(ann.quantity ? { quantity: ann.quantity } : {}),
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
        domainCtx,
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
        domainCtx,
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
        domainCtx,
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
        domainCtx,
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
    if (/^mission\s+/.test(trimmed)) {
      const mission = parseMissionBlock(
        domainCtx,
        trimmed.slice("mission".length).trim(),
        lineNo,
        sourceLine,
      );
      if (seenMissions.has(mission.id)) {
        fail(`Duplicate mission "${mission.id}".`, lineNo, sourceLine);
      }
      seenMissions.add(mission.id);
      parsed.missions.push(mission);
      continue;
    }
    if (/^external\s+/.test(trimmed)) {
      const ext = parseExternalBlock(
        domainCtx,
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
    if (/^network\s+/.test(trimmed)) {
      const net = parseNetworkBlock(
        domainCtx,
        trimmed.slice("network".length).trim(),
        lineNo,
        sourceLine,
      );
      if (seenNetworks.has(net.id)) {
        fail(`Duplicate network "${net.id}".`, lineNo, sourceLine);
      }
      if (parsed.networks.length >= 16) {
        fail(
          "Workspace supports up to 16 conservation networks.",
          lineNo,
          sourceLine,
        );
      }
      seenNetworks.add(net.id);
      parsed.networks.push(net);
      continue;
    }

    fail(
      `Unrecognized DSL directive "${trimmed}". Expected workspace, note, input, eq, check, subsystem, corner, closure, network, catalog, blueprint, ode, mission, bom, or external.`,
      lineNo,
      sourceLine,
    );
  }

  return parsed;
}
