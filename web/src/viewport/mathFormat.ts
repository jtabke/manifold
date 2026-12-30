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
  const m = raw.match(/^(-?[\d.]+)\s*([^\s[]*)\s*\[(-?[\d.]+)[^\]]*\.\.(-?[\d.]+)[^\]]*\]$/);
  if (m) {
    const [, nom, unit, lo, hi] = m;
    const half = (Number(hi) - Number(lo)) / 2;
    if (Number.isFinite(half) && half > 0) {
      return `${nom} ${unit} ±${Number(half.toPrecision(2))}`.trim();
    }
  }
  return raw;
}

export function parseMetricValue(formatted: string): { kind: "power" | "mass"; si: number } | null {
  const clean = formatted.split("±")[0].trim();
  const m = clean.match(/^(-?[\d.]+)\s*(GW|MW|kW|W|mW|Mg|t|kg|g)$/);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v)) return null;
  switch (m[2]) {
    case "GW": return { kind: "power", si: v * 1e9 };
    case "MW": return { kind: "power", si: v * 1e6 };
    case "kW": return { kind: "power", si: v * 1e3 };
    case "W": return { kind: "power", si: v };
    case "mW": return { kind: "power", si: v * 1e-3 };
    case "Mg":
    case "t": return { kind: "mass", si: v * 1e3 };
    case "kg": return { kind: "mass", si: v };
    case "g": return { kind: "mass", si: v * 1e-3 };
    default: return null;
  }
}

export function formatCompactSi(kind: "power" | "mass", si: number): string {
  const abs = Math.abs(si);
  if (kind === "power") {
    if (abs >= 1e6) return `${(si / 1e6).toFixed(2).replace(/\.?0+$/, "")} MW`;
    if (abs >= 1e3) return `${(si / 1e3).toFixed(abs >= 1e4 ? 1 : 2).replace(/\.?0+$/, "")} kW`;
    return `${si.toFixed(0)} W`;
  }
  if (abs >= 1e3) return `${(si / 1e3).toFixed(2).replace(/\.?0+$/, "")} Mg`;
  if (abs >= 1) return `${si.toFixed(abs >= 10 ? 0 : 1).replace(/\.?0+$/, "")} kg`;
  return `${(si * 1e3).toFixed(0)} g`;
}

export function shortModuleName(name: string): string {
  const words = name.replace(/\([^)]*\)/g, "").trim().split(/\s+/);
  const meaningful = words.filter(
    (w) => !/^(VDC|VAC|Main|Deployable|Pressurized|Zero-Boiloff|Fault-Tolerant)$/i.test(w),
  );
  return (meaningful.length > 0 ? meaningful : words).slice(0, 2).join(" ");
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
