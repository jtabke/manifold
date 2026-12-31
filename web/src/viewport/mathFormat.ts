import {
  FONT_MONO, FONT_MONO_ITALIC, FONT_MONO_SEMIBOLD, FONT_VALUE_LIT, FONT_VALUE_NUM,
  FONT_VALUE_UNC, FONT_VALUE_UNIT, truncateToWidth, type ThemePalette,
} from "./theme.ts";

const GREEK_MAP: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", Delta: "Δ",
  epsilon: "ε", eps: "ε", eta: "η", theta: "θ", lambda: "λ",
  mu: "μ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ",
  phi: "φ", omega: "ω", Omega: "Ω",
};

const SUPERSCRIPT_DIGITS: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴",
  "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻",
};

const SI_PREFIX_SCALE: Record<string, number> = {
  T: 1e12, G: 1e9, M: 1e6, k: 1e3, m: 1e-3, µ: 1e-6, μ: 1e-6, u: 1e-6, n: 1e-9, p: 1e-12,
};

const SCALABLE_SI_UNITS = new Set([
  "W", "V", "A", "J", "N", "Pa", "Hz", "F", "H", "Ω", "Ohm",
  "g", "m", "s", "L", "Wh", "bps", "T", "Wb", "S", "C",
]);

const SI_UP: ReadonlyArray<[number, string]> = [[1e12, "T"], [1e9, "G"], [1e6, "M"], [1e3, "k"]];
const SI_DOWN: ReadonlyArray<[number, number, string]> = [[1e-9, 1e12, "p"], [1e-6, 1e9, "n"], [1e-3, 1e6, "µ"], [1, 1e3, "m"]];

interface MathRun { text: string; sub?: boolean; }

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
export const fmtNum = (v: number, sig = 3): string => (Number.isFinite(v) ? Number(v.toPrecision(sig)).toString() : "0");
export const fmtValUnit = (v: number, u: string, sig = 3): string => (u && u !== "1" ? `${fmtNum(v, sig)} ${u}` : fmtNum(v, sig));

export function fmtCompact(v: number): string {
  if (!Number.isFinite(v)) return "0";
  const a = Math.abs(v);
  return a >= 1e9 ? `${fmtNum(v / 1e9)}G` : a >= 1e6 ? `${fmtNum(v / 1e6)}M` : a >= 1e4 ? `${fmtNum(v / 1e3)}k` : a > 0 && a < 1e-3 ? v.toExponential(1) : fmtNum(v);
}

export function fmtDisplayValUnit(v: number, u: string): string {
  if (!u || u === "1") return fmtCompact(v);
  const p = /^[A-Za-z]+$/.test(u) ? parseAnyQuantity(`${v} ${u}`) : null;
  return p ? formatScaledUnit(p.value, p.baseUnit) : `${fmtCompact(v)} ${u}`;
}

export function compactValueText(raw: string): string {
  const m = raw.match(
    /^(-?[\d.]+(?:[eE][+-]?\d+)?)\s*([^\s[]*)\s*\[(-?[\d.]+(?:[eE][+-]?\d+)?)[^\]]*\.\.(-?[\d.]+(?:[eE][+-]?\d+)?)[^\]]*\]$/,
  );
  if (m) {
    const [, nom, unit, lo, hi] = m;
    const half = (Number(hi) - Number(lo)) / 2;
    if (Number.isFinite(half) && half > 0) return `${nom} ${unit} ±${Number(half.toPrecision(2))}`.trim();
  }
  return raw;
}

/**
 * Domain-agnostic display parser for any formatted quantity ("35.72 kW ±1.1", "4.2 kg",
 * "120 L/s", "150 Mbps", "$420", etc.). Normalizes SI prefixes only for known simple
 * scalable SI units so compound or non-SI units ("min", "mol", "rpm", "mm^2") stay intact.
 */
export function parseAnyQuantity(formatted: string): { baseUnit: string; value: number } | null {
  const m = formatted.split("±")[0].trim().match(/^(-?[\d.]+(?:[eE][+-]?\d+)?)\s*(.*)$/);
  if (!m) return null;
  const value = Number(m[1]);
  if (!Number.isFinite(value)) return null;
  const rawUnit = m[2].trim();
  if (!rawUnit) return { baseUnit: "", value };
  if (rawUnit === "t") return { baseUnit: "g", value: value * 1e6 };
  if (rawUnit.length >= 2) {
    const prefix = rawUnit[0], rest = rawUnit.slice(1);
    if (prefix in SI_PREFIX_SCALE && SCALABLE_SI_UNITS.has(rest)) {
      return { baseUnit: rest, value: value * SI_PREFIX_SCALE[prefix] };
    }
  }
  return { baseUnit: rawUnit, value };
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
  const pretty = input
    .replaceAll("<=", "≤").replaceAll(">=", "≥").replaceAll("!=", "≠")
    .replace(/\^(-?[0-9]+)/g, (_m, exp: string) => [...exp].map((ch) => SUPERSCRIPT_DIGITS[ch] ?? ch).join(""));

  const runs: MathRun[] = [];
  const re = /([A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+)|([A-Za-z]+)|([^A-Za-z]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(pretty)) !== null) {
    if (match[1]) {
      const idx = match[1].indexOf("_"), rawBase = match[1].slice(0, idx);
      runs.push({ text: GREEK_MAP[rawBase] ?? rawBase }, { text: match[1].slice(idx + 1).replaceAll("_", ","), sub: true });
    } else if (match[2]) runs.push({ text: GREEK_MAP[match[2]] ?? match[2] });
    else if (match[3]) runs.push({ text: match[3] });
  }
  return runs;
}

const subFontFrom = (baseFont: string): string =>
  baseFont.replace(/^(?:italic\s+)?\d+\s+(\d+(?:\.\d+)?)px/, (_, sz) => `400 ${(Number(sz) * 0.74).toFixed(1)}px`);

export function drawFormattedMath(
  ctx: CanvasRenderingContext2D, text: string, x: number, centerY: number, maxW: number, baseFont: string,
): number {
  const subFont = subFontFrom(baseFont), limitX = x + maxW;
  let curX = x;
  for (const run of tokenizeMathRuns(text)) {
    ctx.font = run.sub ? subFont : baseFont;
    const yOff = run.sub ? 3.2 : 0, w = ctx.measureText(run.text).width;
    if (curX + w <= limitX) { ctx.fillText(run.text, curX, centerY + yOff); curX += w; }
    else {
      const avail = limitX - curX;
      if (avail > 8) {
        const clamped = truncateToWidth(ctx, run.text, avail);
        ctx.fillText(clamped, curX, centerY + yOff);
        curX += ctx.measureText(clamped).width;
      }
      break;
    }
  }
  return curX - x;
}

export function drawEquationText(
  ctx: CanvasRenderingContext2D, line: string, x: number, centerY: number, maxW: number,
  opts: { theme: ThemePalette; isError: boolean; isDerived: boolean; isLiteral: boolean; isProvenance: boolean },
): void {
  const t = opts.theme;
  ctx.textBaseline = "middle";
  if (opts.isError) {
    ctx.font = FONT_MONO; ctx.fillStyle = t.failFg;
    ctx.fillText(truncateToWidth(ctx, line, maxW), x, centerY);
    return;
  }
  const m = line.match(/^(\s*[A-Za-z_][A-Za-z_0-9]*)(\s*(?::=|=)\s*)(.*)$/);
  if (!m) { ctx.fillStyle = t.inkSecondary; drawFormattedMath(ctx, line, x, centerY, maxW, FONT_MONO); return; }
  const [, sym, eq, rhs] = m, provDerived = opts.isProvenance && opts.isDerived;
  ctx.fillStyle = provDerived ? t.overrideFg : t.ink;
  const symW = drawFormattedMath(ctx, sym.trim(), x, centerY, maxW, provDerived ? FONT_MONO_ITALIC : FONT_MONO_SEMIBOLD);
  const remW = maxW - symW;
  if (remW < 18) return;
  ctx.fillStyle = t.inkSubtle;
  const eqW = drawFormattedMath(ctx, eq, x + symW, centerY, remW, FONT_MONO);
  if (remW - eqW < 8) return;
  ctx.fillStyle = opts.isLiteral ? t.inkMuted : t.inkSecondary;
  drawFormattedMath(ctx, rhs, x + symW + eqW, centerY, remW - eqW, provDerived ? FONT_MONO_ITALIC : FONT_MONO);
}

export function splitTelemetryValue(text: string): { num: string; unit: string; unc: string } {
  const i = text.indexOf("±");
  const unc = i >= 0 ? text.slice(i).trim() : "";
  const head = (i >= 0 ? text.slice(0, i) : text).trim();
  const m = head.match(/^(-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(.*)$/);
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

export function drawTelemetryValue(
  ctx: CanvasRenderingContext2D, text: string, rightX: number, midY: number, theme: ThemePalette, isLiteral = false,
): number {
  const { num, unit, unc } = splitTelemetryValue(text);
  const leftX = rightX - measureTelemetryValue(ctx, text, isLiteral);
  let x = leftX;
  ctx.textBaseline = "middle";
  ctx.font = isLiteral ? FONT_VALUE_LIT : FONT_VALUE_NUM;
  ctx.fillStyle = theme.ink;
  ctx.fillText(num, x, midY);
  x += ctx.measureText(num).width;
  if (unit) { ctx.font = FONT_VALUE_UNIT; ctx.fillStyle = theme.inkSecondary; ctx.fillText(unit, (x += 2.5), midY + 0.3); x += ctx.measureText(unit).width; }
  if (unc) { ctx.font = FONT_VALUE_UNC; ctx.fillStyle = theme.inkMuted; ctx.fillText(unc, x + 4, midY + 0.4); }
  return leftX;
}
