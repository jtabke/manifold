import {
  FONT_MONO, FONT_MONO_ITALIC, FONT_MONO_SEMIBOLD, FONT_VALUE_LIT, FONT_VALUE_NUM,
  FONT_VALUE_UNC, FONT_VALUE_UNIT, truncateToWidth, type ThemePalette,
} from "./theme.ts";

const GREEK_MAP: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", Delta: "Δ", epsilon: "ε", eps: "ε",
  eta: "η", theta: "θ", lambda: "λ", mu: "μ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", omega: "ω", Omega: "Ω",
};
const SUP_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const SUP_TO_ASCII: Record<string, string> = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁻": "-", "⁺": "+" };
const SI_PREFIX_SCALE: Record<string, number> = { E: 1e18, P: 1e15, T: 1e12, G: 1e9, M: 1e6, k: 1e3, c: 1e-2, m: 1e-3, µ: 1e-6, μ: 1e-6, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15, a: 1e-18 };
const SCALABLE_SI_UNITS = new Set("W V A J N Pa Hz F H Ω Ohm ohm g m s L Wh bps T Wb S C".split(" "));
const EXACT_UNITS = new Set("W V A J N Pa Hz F H Ohm ohm Ω g kg m s K C L Wh Ah Nm bar psi psig psia ksi atm torr in ft mi nmi mil lb oz lbf kgf hp BTU cal eV min h hr day yr rad sr deg rpm mph knot cfm gpm LPM lpm mol cd lm lx T Wb S VA VAR bps bit B ppm ppb dB dBm dBW dBi ea USD degC degF °C °F % $ t tonne".split(" "));
const BUILTIN_CONSTS = new Set(["pi", "e", "inf", "nan"]);

const U_ATOM = String.raw`(?:\[[A-Za-z][A-Za-z0-9]*\]|[A-Za-z°µμΩ%$][A-Za-z0-9°µμΩ%$²³^]*(?:-(?=\d)\d+)?)`;
const U_PAREN = String.raw`\((?:[A-Za-z0-9°µμΩ²³·*^/ ]|-(?=\d))+\)`;
const UNIT_RE_SRC = `${U_ATOM}(?:\\s*(?:[*·]\\s*${U_ATOM}|/(?!/)\\s*(?:${U_PAREN}|${U_ATOM})))*`;
const NUM_UNIT_CHAIN_RE = new RegExp(`(?<![A-Za-z0-9_])(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?(?:\\s*${UNIT_RE_SRC})?`, "g");

export const LITERAL_SCRUB_RE = new RegExp(
  `^\\s*([A-Za-z_][A-Za-z_0-9]*)\\s*(:=|=)\\s*(-?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?)(?:\\s*(±|\\+-)\\s*((?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?%?))?(?:\\s*(${UNIT_RE_SRC}))?(?:\\s*(±|\\+-)\\s*((?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?%?))?\\s*((?:#|//).*)?$`,
);

const SI_UP: ReadonlyArray<[number, string]> = [[1e12, "T"], [1e9, "G"], [1e6, "M"], [1e3, "k"]];
const SI_DOWN: ReadonlyArray<[number, number, string]> = [[1e-9, 1e12, "p"], [1e-6, 1e9, "n"], [1e-3, 1e6, "µ"], [1, 1e3, "m"]];

interface MathRun { text: string; sub?: boolean; }
export interface ScrubLiteral { sym: string; op: string; numStr: string; num: number; tolOp: string; tolStr: string; unit: string; unitFirst: boolean; comment: string; }

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
export const fmtNum = (v: number, sig = 3): string => (Number.isFinite(v) ? Number(v.toPrecision(sig)).toString() : "0");
export const fmtValUnit = (v: number, u: string, sig = 3): string => (u && u !== "1" ? `${fmtNum(v, sig)} ${u}` : fmtNum(v, sig));

export function splitInlineComment(line: string): [string, string] {
  let q: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === "\\") i++; else if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; continue; }
    if (ch === "#" || (ch === "/" && line[i + 1] === "/")) return [line.slice(0, i), line.slice(i)];
  }
  return [line, ""];
}

export const ASSIGN_SYM_RE = /^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|=)/;
export const parseAssignSym = (line: string): string | undefined => line.match(ASSIGN_SYM_RE)?.[1];

export function parseQtyText(raw: string): { num: number; unit: string } | null {
  const norm = raw.split("±")[0].trim().replaceAll("−", "-")
    .replace(/\s*[×x]\s*10([⁺⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (_, p: string) => `e${[...p].map((c) => SUP_TO_ASCII[c] ?? c).join("")}`)
    .replace(/\s*×\s*10\^\(?([+-]?\d+)\)?/g, "e$1");
  const m = norm.match(/^(-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(.*)$/);
  const num = m ? Number(m[1]) : Number.NaN;
  return m && Number.isFinite(num) ? { num, unit: m[2].trim() } : null;
}

export function formatLiteralRhs(val: number | string, tolOp = "", tolStr = "", unit = "", unitFirst = false): string {
  const u = unit && unit !== "1" ? ` ${unit}` : "", t = tolOp && tolStr ? ` ${tolOp} ${tolStr}` : "";
  return unitFirst ? `${val}${u}${t}` : `${val}${t}${u}`;
}

export function patchAssignmentLine(
  line: string,
  newVal: number | string,
  opts?: { unit?: string; tolStr?: string },
): string | null {
  const lit = parseScrubLiteral(line);
  if (!lit) return null;
  const unit = opts?.unit !== undefined ? opts.unit : lit.unit;
  const tolStr = opts?.tolStr !== undefined ? opts.tolStr : lit.tolStr;
  const rhs = formatLiteralRhs(newVal, lit.tolOp, tolStr, unit, lit.unitFirst);
  return `${lit.sym} ${lit.op} ${rhs}${lit.comment ? ` ${lit.comment}` : ""}`;
}

export const isUnitToken = (tok: string): boolean =>
  EXACT_UNITS.has(tok)
  || (tok.length >= 2 && tok[0] in SI_PREFIX_SCALE && SCALABLE_SI_UNITS.has(tok.slice(1)))
  || (tok.startsWith("da") && SCALABLE_SI_UNITS.has(tok.slice(2)));

const isValidUnitExpr = (u: string): boolean => {
  for (const m of u.replace(/\[[A-Za-z][A-Za-z0-9]*\]/g, " ").matchAll(/[A-Za-z°µμΩ%$][A-Za-z°µμΩ%$]*/g)) {
    if (!isUnitToken(m[0])) return false;
  }
  return true;
};

export function parseScrubLiteral(line: string): ScrubLiteral | null {
  const m = line.match(LITERAL_SCRUB_RE);
  if (!m || (m[4] && m[7])) return null;
  const unit = (m[6] ?? "").trim(), num = Number(m[3]);
  if ((unit && !isValidUnitExpr(unit)) || !Number.isFinite(num)) return null;
  return { sym: m[1], op: m[2], numStr: m[3], num, tolOp: m[4] ?? m[7] ?? "", tolStr: m[5] ?? m[8] ?? "", unit, unitFirst: Boolean(m[7]), comment: (m[9] ?? "").trim() };
}

/** First-appearance lineIndex -> free RHS variable names (not on LHS, not functions/constants/units). */
export function extractFreeRhsVars(lines: string[], definedSyms: Set<string>): Map<number, string[]> {
  const out = new Map<number, string[]>(), seen = new Set<string>(), fnDefs = new Set<string>();
  for (const line of lines) {
    const fm = splitInlineComment(line)[0].match(/^\s*fn\s+([A-Za-z_][A-Za-z_0-9]*)\s*\(/);
    if (fm) fnDefs.add(fm[1]);
  }
  for (let i = 0; i < lines.length; i++) {
    const code = splitInlineComment(lines[i])[0].trim();
    if (!code) continue;
    const localParams = new Set<string>();
    let expr = code;
    const fnm = code.match(/^fn\s+[A-Za-z_][A-Za-z_0-9]*\s*\(([^)]*)\)\s*(?::=|=)\s*(.*)$/);
    if (fnm) { fnm[1].split(",").forEach((p) => p.trim() && localParams.add(p.trim())); expr = fnm[2]; }
    else { const am = code.match(/^[A-Za-z_][A-Za-z_0-9]*\s*(?::=|=(?!=))\s*(.*)$/); if (am) expr = am[1]; }
    const stripped = expr
      .replace(/"[^"]*"/g, " ")
      .replace(/\[[A-Za-z][A-Za-z0-9]*\]/g, " ")
      .replace(new RegExp(`\\s+in\\s+${UNIT_RE_SRC}\\s*$`), " ")
      .replace(NUM_UNIT_CHAIN_RE, (whole) => {
        const nm = whole.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/)![0], rest = whole.slice(nm.length);
        if (!rest.trim()) return " ";
        const parts = rest.split(/(\s*(?:[*·]|\/(?!\/))\s*)/);
        let kept = nm;
        for (let k = 0; k < parts.length; k += 2) {
          if (!parts[k].trim()) continue;
          if (!isValidUnitExpr(parts[k])) return whole.slice(kept.length);
          kept += (k > 0 ? parts[k - 1] : "") + parts[k];
        }
        return " ";
      });
    for (const m of stripped.matchAll(/\b([A-Za-z_][A-Za-z_0-9]*)\b/g)) {
      const id = m[1];
      if (stripped.slice((m.index ?? 0) + id.length).trimStart().startsWith("(")) continue;
      if (seen.has(id) || definedSyms.has(id) || fnDefs.has(id) || localParams.has(id) || BUILTIN_CONSTS.has(id)) continue;
      seen.add(id);
      (out.get(i) ?? out.set(i, []).get(i)!).push(id);
    }
  }
  return out;
}

export function fmtCompact(v: number): string {
  if (!Number.isFinite(v)) return "0";
  const a = Math.abs(v);
  return a >= 1e9 ? `${fmtNum(v / 1e9)}G` : a >= 1e6 ? `${fmtNum(v / 1e6)}M` : a >= 1e4 ? `${fmtNum(v / 1e3)}k` : a > 0 && a < 1e-3 ? v.toExponential(1) : fmtNum(v);
}

export function fmtDisplayValUnit(v: number, u: string): string {
  if (!u || u === "1") return fmtCompact(v);
  const p = parseQtyWithScale(`${v} ${u}`);
  return p && SCALABLE_SI_UNITS.has(p.baseUnit) ? formatScaledUnit(p.value, p.baseUnit) : `${fmtCompact(v)} ${u}`;
}

function parseQtyWithScale(formatted: string): { baseUnit: string; value: number; scale: number } | null {
  const parsed = parseQtyText(formatted.replace(/\[[^\]]*\]/g, ""));
  if (!parsed) return null;
  const { num: value, unit: rawUnit } = parsed;
  if (!rawUnit) return { baseUnit: "", value, scale: 1 };
  if (rawUnit === "t") return { baseUnit: "g", value: value * 1e6, scale: 1e6 };
  const norm = (u: string) => (u === "Ohm" || u === "ohm" ? "Ω" : u);
  if (rawUnit.length >= 2 && rawUnit[0] in SI_PREFIX_SCALE && SCALABLE_SI_UNITS.has(rawUnit.slice(1))) {
    const scale = SI_PREFIX_SCALE[rawUnit[0]];
    return { baseUnit: norm(rawUnit.slice(1)), value: value * scale, scale };
  }
  return { baseUnit: norm(rawUnit), value, scale: 1 };
}

export function compactValueText(raw: string): string {
  const bi = raw.indexOf("[");
  if (bi < 0 || !raw.endsWith("]")) return raw;
  const head = raw.slice(0, bi).trim(), inner = raw.slice(bi + 1, -1), sep = inner.indexOf("..");
  if (sep < 0) return raw;
  const pNom = parseQtyWithScale(head), pLo = parseQtyWithScale(inner.slice(0, sep)), pHi = parseQtyWithScale(inner.slice(sep + 2));
  if (pNom && pLo && pHi && pNom.baseUnit === pLo.baseUnit && pNom.baseUnit === pHi.baseUnit) {
    const halfBase = Math.abs(pHi.value - pLo.value) / 2;
    if (Number.isFinite(halfBase) && halfBase > 0) {
      const half = halfBase / pNom.scale;
      const unc = half >= 1000 && pNom.baseUnit && SCALABLE_SI_UNITS.has(pNom.baseUnit) ? formatScaledUnit(halfBase, pNom.baseUnit) : fmtNum(half, 2);
      return `${head} ±${unc}`;
    }
  }
  return raw;
}

export function parseAnyQuantity(formatted: string): { baseUnit: string; value: number } | null {
  const p = parseQtyWithScale(formatted);
  return p ? { baseUnit: p.baseUnit, value: p.value } : null;
}

export function formatScaledUnit(value: number, baseUnit: string): string {
  const abs = Math.abs(value);
  if (!baseUnit) return fmtNum(value);
  if (!SCALABLE_SI_UNITS.has(baseUnit)) return `${fmtNum(value)} ${baseUnit}`;
  if (baseUnit === "g" && abs >= 1e6) return `${fmtNum(value / 1e6)} Mg`;
  if (baseUnit === "g" && abs >= 1e3) return `${fmtNum(value / 1e3)} kg`;
  for (const [th, p] of SI_UP) if (abs >= th) return `${fmtNum(value / th)} ${p}${baseUnit}`;
  if (abs > 0) for (const [th, mul, p] of SI_DOWN) if (abs < th) return `${fmtNum(value * mul)} ${p}${baseUnit}`;
  return `${fmtNum(value)} ${baseUnit}`;
}

export function shortModuleName(name: string): string {
  const clean = name.replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  return clean.length <= 18 ? clean : `${clean.slice(0, 17).trimEnd()}…`;
}

function tokenizeMathRuns(input: string): MathRun[] {
  const runs: MathRun[] = [];
  const pushMath = (seg: string) => {
    const pretty = seg.replaceAll("<=", "≤").replaceAll(">=", "≥").replaceAll("!=", "≠")
      .replace(/\^(-?[0-9]+)/g, (_, exp: string) => [...exp].map((c) => (c === "-" ? "⁻" : SUP_DIGITS[Number(c)] ?? c)).join(""));
    for (const m of pretty.matchAll(/([A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+)|([A-Za-z]+)|([^A-Za-z]+)/g)) {
      if (m[1]) {
        const idx = m[1].indexOf("_"), rawBase = m[1].slice(0, idx);
        runs.push({ text: GREEK_MAP[rawBase] ?? rawBase }, { text: m[1].slice(idx + 1).replaceAll("_", ","), sub: true });
      } else if (m[2]) runs.push({ text: GREEK_MAP[m[2]] ?? m[2] });
      else if (m[3]) runs.push({ text: m[3] });
    }
  };
  let last = 0;
  for (const sm of input.matchAll(/"[^"]*"/g)) {
    const idx = sm.index ?? 0;
    if (idx > last) pushMath(input.slice(last, idx));
    runs.push({ text: sm[0] });
    last = idx + sm[0].length;
  }
  if (last < input.length) pushMath(input.slice(last));
  return runs;
}

const subFontFrom = (baseFont: string): string =>
  baseFont.replace(/^(?:italic\s+)?\d+\s+(\d+(?:\.\d+)?)px/, (_, sz) => `400 ${(Number(sz) * 0.74).toFixed(1)}px`);

export function drawFormattedMath(ctx: CanvasRenderingContext2D, text: string, x: number, centerY: number, maxW: number, baseFont: string): number {
  const subFont = subFontFrom(baseFont), limitX = x + maxW;
  let curX = x;
  for (const run of tokenizeMathRuns(text)) {
    ctx.font = run.sub ? subFont : baseFont;
    const yOff = run.sub ? 3.2 : 0, w = ctx.measureText(run.text).width;
    if (curX + w <= limitX) { ctx.fillText(run.text, curX, centerY + yOff); curX += w; continue; }
    if (limitX - curX > 8) {
      const clamped = truncateToWidth(ctx, run.text, limitX - curX);
      ctx.fillText(clamped, curX, centerY + yOff); curX += ctx.measureText(clamped).width;
    }
    break;
  }
  return curX - x;
}

export function drawEquationText(
  ctx: CanvasRenderingContext2D, line: string, x: number, centerY: number, maxW: number,
  opts: { theme: ThemePalette; isError: boolean; isDerived: boolean; isLiteral: boolean; isProvenance: boolean },
): void {
  const t = opts.theme;
  ctx.textBaseline = "middle";
  if (opts.isError) { ctx.font = FONT_MONO; ctx.fillStyle = t.failFg; ctx.fillText(truncateToWidth(ctx, line, maxW), x, centerY); return; }
  const [code, comment] = splitInlineComment(line);
  const drawComment = (usedW: number) => {
    if (!comment || maxW - usedW < 14) return;
    ctx.font = FONT_MONO; ctx.fillStyle = t.inkMuted; ctx.fillText(truncateToWidth(ctx, comment, maxW - usedW), x + usedW, centerY);
  };
  if (!code.trim() && comment) { drawComment(0); return; }
  const m = code.match(/^(\s*[A-Za-z_][A-Za-z_0-9]*)(\s*(?::=|=)\s*)(.*)$/);
  if (!m) { ctx.fillStyle = t.inkSecondary; drawComment(drawFormattedMath(ctx, code, x, centerY, maxW, FONT_MONO)); return; }
  const [, sym, eq, rhs] = m, provDerived = opts.isProvenance && opts.isDerived;
  ctx.fillStyle = provDerived ? t.overrideFg : t.ink;
  const symW = drawFormattedMath(ctx, sym.trim(), x, centerY, maxW, provDerived ? FONT_MONO_ITALIC : FONT_MONO_SEMIBOLD);
  if (maxW - symW < 18) return;
  ctx.fillStyle = t.inkSubtle;
  const eqW = drawFormattedMath(ctx, eq, x + symW, centerY, maxW - symW, FONT_MONO);
  if (maxW - symW - eqW < 8) return;
  ctx.fillStyle = opts.isLiteral ? t.inkMuted : t.inkSecondary;
  const rhsFont = provDerived ? FONT_MONO_ITALIC : FONT_MONO, inM = rhs.match(/^(.*?\S)(\s+in\s+[A-Za-z°µμΩ%$][^\s#]*\s*)$/);
  if (inM) {
    const exprW = drawFormattedMath(ctx, inM[1], x + symW + eqW, centerY, maxW - symW - eqW, rhsFont);
    ctx.fillStyle = t.inkMuted;
    const inW = drawFormattedMath(ctx, inM[2], x + symW + eqW + exprW, centerY, maxW - symW - eqW - exprW, FONT_MONO);
    drawComment(symW + eqW + exprW + inW);
  } else {
    drawComment(symW + eqW + drawFormattedMath(ctx, rhs, x + symW + eqW, centerY, maxW - symW - eqW, rhsFont));
  }
}

export function splitTelemetryValue(text: string): { num: string; unit: string; unc: string } {
  const i = text.indexOf("±"), unc = i >= 0 ? text.slice(i).trim() : "", head = (i >= 0 ? text.slice(0, i) : text).trim();
  const m = head.match(/^(-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?(?:\s*×\s*10[⁺⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+)?)\s*(.*)$/);
  return m ? { num: m[1], unit: m[2].trim(), unc } : { num: head, unit: "", unc };
}

export function measureTelemetryValue(ctx: CanvasRenderingContext2D, text: string, isLiteral = false): number {
  const { num, unit, unc } = splitTelemetryValue(text);
  ctx.font = isLiteral ? FONT_VALUE_LIT : FONT_VALUE_NUM;
  let w = ctx.measureText(num).width;
  if (unit) { ctx.font = FONT_VALUE_UNIT; w += 2.5 + ctx.measureText(unit).width; }
  if (unc) { ctx.font = FONT_VALUE_UNC; w += 4 + ctx.measureText(unc).width; }
  return w;
}

export function drawTelemetryValue(ctx: CanvasRenderingContext2D, text: string, rightX: number, midY: number, theme: ThemePalette, isLiteral = false): number {
  const { num, unit, unc } = splitTelemetryValue(text), leftX = rightX - measureTelemetryValue(ctx, text, isLiteral);
  let x = leftX;
  ctx.textBaseline = "middle";
  ctx.font = isLiteral ? FONT_VALUE_LIT : FONT_VALUE_NUM; ctx.fillStyle = theme.ink; ctx.fillText(num, x, midY); x += ctx.measureText(num).width;
  if (unit) { ctx.font = FONT_VALUE_UNIT; ctx.fillStyle = theme.inkSecondary; ctx.fillText(unit, (x += 2.5), midY + 0.3); x += ctx.measureText(unit).width; }
  if (unc) { ctx.font = FONT_VALUE_UNC; ctx.fillStyle = theme.inkMuted; ctx.fillText(unc, x + 4, midY + 0.4); }
  return leftX;
}
