import {
  FONT_MONO,
  FONT_MONO_ITALIC,
  FONT_MONO_SEMIBOLD,
  truncateToWidth,
  type ThemePalette,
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

interface MathRun {
  text: string;
  sub?: boolean;
}

export function compactValueText(raw: string): string {
  const m = raw.match(
    /^(-?[\d.]+(?:[eE][+-]?\d+)?)\s*([^\s[]*)\s*\[(-?[\d.]+(?:[eE][+-]?\d+)?)[^\]]*\.\.(-?[\d.]+(?:[eE][+-]?\d+)?)[^\]]*\]$/,
  );
  if (m) {
    const [, nom, unit, lo, hi] = m;
    const half = (Number(hi) - Number(lo)) / 2;
    if (Number.isFinite(half) && half > 0) {
      return `${nom} ${unit} ±${Number(half.toPrecision(2))}`.trim();
    }
  }
  return raw;
}

const SI_PREFIX_SCALE: Record<string, number> = {
  T: 1e12,
  G: 1e9,
  M: 1e6,
  k: 1e3,
  m: 1e-3,
  µ: 1e-6,
  μ: 1e-6,
  u: 1e-6,
  n: 1e-9,
  p: 1e-12,
};

const SCALABLE_SI_UNITS = new Set([
  "W", "V", "A", "J", "N", "Pa", "Hz", "F", "H", "Ω", "Ohm",
  "g", "m", "s", "L", "Wh", "bps", "T", "Wb", "S", "C",
]);

/**
 * Domain-agnostic display parser for any formatted quantity ("35.72 kW ±1.1", "4.2 kg",
 * "120 L/s", "150 Mbps", "$420", etc.). Normalizes SI prefixes only for known simple
 * scalable SI units so compound or non-SI units ("min", "mol", "rpm", "mm^2") stay intact.
 */
export function parseAnyQuantity(formatted: string): { baseUnit: string; value: number } | null {
  const clean = formatted.split("±")[0].trim();
  const m = clean.match(/^(-?[\d.]+(?:[eE][+-]?\d+)?)\s*(.*)$/);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v)) return null;
  const rawUnit = m[2].trim();
  if (!rawUnit) return { baseUnit: "", value: v };
  if (rawUnit === "t") return { baseUnit: "g", value: v * 1e6 };
  if (rawUnit.length >= 2) {
    const p = rawUnit[0];
    const rest = rawUnit.slice(1);
    if (p in SI_PREFIX_SCALE && SCALABLE_SI_UNITS.has(rest)) {
      return { baseUnit: rest, value: v * SI_PREFIX_SCALE[p] };
    }
  }
  return { baseUnit: rawUnit, value: v };
}

export function formatScaledUnit(value: number, baseUnit: string): string {
  const abs = Math.abs(value);
  const fmt = (n: number) => Number(n.toPrecision(3)).toString();
  if (!baseUnit) return fmt(value);
  if (!SCALABLE_SI_UNITS.has(baseUnit)) return `${fmt(value)} ${baseUnit}`;
  if (baseUnit === "g" && abs >= 1e6) return `${fmt(value / 1e6)} Mg`;
  if (baseUnit === "g" && abs >= 1e3) return `${fmt(value / 1e3)} kg`;
  if (abs >= 1e12) return `${fmt(value / 1e12)} T${baseUnit}`;
  if (abs >= 1e9) return `${fmt(value / 1e9)} G${baseUnit}`;
  if (abs >= 1e6) return `${fmt(value / 1e6)} M${baseUnit}`;
  if (abs >= 1e3) return `${fmt(value / 1e3)} k${baseUnit}`;
  if (abs > 0 && abs < 1e-9) return `${fmt(value * 1e12)} p${baseUnit}`;
  if (abs > 0 && abs < 1e-6) return `${fmt(value * 1e9)} n${baseUnit}`;
  if (abs > 0 && abs < 1e-3) return `${fmt(value * 1e6)} µ${baseUnit}`;
  if (abs > 0 && abs < 1) return `${fmt(value * 1e3)} m${baseUnit}`;
  return `${fmt(value)} ${baseUnit}`;
}

export function shortModuleName(name: string): string {
  const clean = name.replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  return clean.length <= 18 ? clean : `${clean.slice(0, 17).trimEnd()}…`;
}

function tokenizeMathRuns(input: string): MathRun[] {
  const pretty = input
    .replaceAll("<=", "≤")
    .replaceAll(">=", "≥")
    .replaceAll("!=", "≠")
    .replace(/\^(-?[0-9]+)/g, (_m, exp: string) =>
      exp
        .split("")
        .map((ch) => SUPERSCRIPT_DIGITS[ch] ?? ch)
        .join(""),
    );

  const runs: MathRun[] = [];
  const re = /([A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+)|([A-Za-z]+)|([^A-Za-z]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(pretty)) !== null) {
    if (match[1]) {
      const idx = match[1].indexOf("_");
      const rawBase = match[1].slice(0, idx);
      const rawSub = match[1].slice(idx + 1).replaceAll("_", ",");
      runs.push({ text: GREEK_MAP[rawBase] ?? rawBase });
      runs.push({ text: rawSub, sub: true });
    } else if (match[2]) {
      runs.push({ text: GREEK_MAP[match[2]] ?? match[2] });
    } else if (match[3]) {
      runs.push({ text: match[3] });
    }
  }
  return runs;
}

function subFontFrom(baseFont: string): string {
  return baseFont.replace(/(\d+(?:\.\d+)?)px/, (_m, px: string) => `${(Number(px) * 0.74).toFixed(1)}px`);
}

export function drawFormattedMath(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  centerY: number,
  maxW: number,
  baseFont: string,
): number {
  const subFont = subFontFrom(baseFont);
  const runs = tokenizeMathRuns(text);
  let curX = x;
  const limitX = x + maxW;

  for (const run of runs) {
    ctx.font = run.sub ? subFont : baseFont;
    const yOff = run.sub ? 3.2 : 0;
    const w = ctx.measureText(run.text).width;
    if (curX + w <= limitX) {
      ctx.fillText(run.text, curX, centerY + yOff);
      curX += w;
    } else {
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
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  centerY: number,
  maxW: number,
  opts: {
    theme: ThemePalette;
    isError: boolean;
    isDerived: boolean;
    isLiteral: boolean;
    isProvenance: boolean;
  },
): void {
  const t = opts.theme;
  ctx.textBaseline = "middle";
  if (opts.isError) {
    ctx.font = FONT_MONO;
    ctx.fillStyle = t.failFg;
    ctx.fillText(truncateToWidth(ctx, line, maxW), x, centerY);
    return;
  }
  const m = line.match(/^(\s*[A-Za-z_][A-Za-z_0-9]*)(\s*(?::=|=)\s*)(.*)$/);
  if (!m) {
    ctx.fillStyle = t.inkSecondary;
    drawFormattedMath(ctx, line, x, centerY, maxW, FONT_MONO);
    return;
  }
  const [, sym, eq, rhs] = m;
  const symFont = opts.isProvenance && opts.isDerived ? FONT_MONO_ITALIC : FONT_MONO_SEMIBOLD;
  ctx.fillStyle = opts.isProvenance && opts.isDerived ? t.overrideFg : t.ink;
  const symW = drawFormattedMath(ctx, sym.trim(), x, centerY, maxW, symFont);
  const remW = maxW - symW;
  if (remW < 18) return;

  const rhsFont = opts.isProvenance && opts.isDerived ? FONT_MONO_ITALIC : FONT_MONO;
  ctx.fillStyle = opts.isLiteral ? t.inkMuted : t.inkSecondary;
  drawFormattedMath(ctx, `${eq}${rhs}`, x + symW, centerY, remW, rhsFont);
}
