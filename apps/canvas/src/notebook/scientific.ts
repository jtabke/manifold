/** Trusted Math.js operations only. No expression parser, mutable imports or library objects in documents. */
import {
  create,
  unitDependencies,
  createUnitDependencies,
  floorDependencies,
  ceilDependencies,
  roundDependencies,
  isUnit,
} from "mathjs";
import type { Dimension, Quantity } from "./math.ts";
const math = create(
  {
    unitDependencies,
    createUnitDependencies,
    floorDependencies,
    ceilDependencies,
    roundDependencies,
  },
  { number: "number", predictable: true, matrix: "Array" },
);

// Fixed units on this private Math.js instance. No document can register units.
math.createUnit("nmi", "1852 m");
math.createUnit("mOhm", "0.001 ohm");
math.createUnit("kOhm", "1000 ohm");
math.createUnit("MOhm", "1000000 ohm");
math.createUnit("rpm", math.unit(Math.PI / 30, "rad/s"));
math.createUnit("Nm", "1 N*m");

/** First four entries preserve the historical plain-data quantity contract; trailing zeros are omitted. */
const bases = ["kg", "m", "s", "K", "A", "mol", "cd", "rad"] as const;
const indices = bases.map((name) =>
  math.unit(1, name).dimensions.findIndex((n) => n === 1),
);
const scalarDimension: Dimension = Object.freeze<Dimension>([0, 0, 0, 0]);
const radDimension: Dimension = Object.freeze<Dimension>([
  0, 0, 0, 0, 0, 0, 0, 1,
]);
const ohmDimension: Dimension = Object.freeze<Dimension>([1, 2, -3, 0, -2]);
const inductanceDimension: Dimension = Object.freeze<Dimension>([
  1, 2, -2, 0, -2,
]);
const capacitanceDimension: Dimension = Object.freeze<Dimension>([
  -1, -2, 4, 0, 2,
]);
const hzDimension: Dimension = Object.freeze<Dimension>([0, 0, -1, 0]);
export const scientificUnits = new Set([
  "W",
  "kW",
  "N",
  "J",
  "Pa",
  "MPa",
  "GPa",
  "Wh",
  "m",
  "cm",
  "mm",
  "s",
  "kg",
  "K",
  "rad",
  "deg",
  "in",
  "ft",
  "lbf",
  "lb",
  "nmi",
  "Hz",
  "ms",
  "min",
  "h",
  "g",
  "A",
  "V",
  "ohm",
  "mol",
  "cd",
  // Expanded v3 electrical units
  "mOhm",
  "kOhm",
  "MOhm",
  "uF",
  "nF",
  "pF",
  "mF",
  "uH",
  "nH",
  "mH",
  "mA",
  "uA",
  "mV",
  "kV",
  "kHz",
  "MHz",
  "GHz",
  "Ah",
  "mAh",
  "C",
  // Expanded v3 mechanical, thermal, pressure, energy, length, and time units
  "bar",
  "mbar",
  "psi",
  "kPa",
  "kN",
  "MN",
  "kJ",
  "MJ",
  "mW",
  "uW",
  "MW",
  "km",
  "um",
  "nm",
  "rpm",
  "us",
  "ns",
  "kWh",
  "Nm",
]);
export const scientificFunctions: Readonly<
  Record<string, readonly [number, number]>
> = Object.freeze({
  sqrt: [1, 1],
  abs: [1, 1],
  sin: [1, 1],
  cos: [1, 1],
  tan: [1, 1],
  exp: [1, 1],
  ln: [1, 1],
  log10: [1, 1],
  min: [2, 16],
  max: [2, 16],
  atan2: [2, 2],
  clamp: [3, 3],
  interp: [5, 33],
});
export const v3ScalarFunctions = Object.freeze({
  asin: true,
  acos: true,
  atan: true,
  sinh: true,
  cosh: true,
  tanh: true,
  floor: true,
  ceil: true,
  round: true,
  cbrt: true,
});
export const v3PiecewiseFunctions: Readonly<
  Record<string, readonly [number, number]>
> = Object.freeze({
  step: [1, 1],
  select: [3, 3],
  if_lt: [4, 4],
  if_le: [4, 4],
  if_gt: [4, 4],
  if_ge: [4, 4],
  smoothstep: [3, 3],
});
export const v3ComplexVectorFunctions: Readonly<
  Record<string, readonly [number, number]>
> = Object.freeze({
  z_mag: [2, 2],
  z_phase: [2, 2],
  z_rlc_mag: [4, 4],
  z_rlc_phase: [4, 4],
  z_par_mag: [4, 4],
  db20: [1, 1],
  db10: [1, 1],
  norm2: [2, 2],
  norm3: [3, 3],
  dot2: [4, 4],
  dot3: [6, 6],
  cross_z: [4, 4],
});

export const scientificConstants: Readonly<Record<string, number>> =
  Object.freeze({ pi: Math.PI, e: Math.E });
export function canonicalUnit(dimension: Dimension): string {
  return (
    bases
      .map((name, i) => {
        const exponent = dimension[i] || 0;
        return exponent === 0
          ? ""
          : exponent === 1
            ? name
            : `${name}^${exponent}`;
      })
      .filter(Boolean)
      .join("*") || "1"
  );
}
function finite(n: number) {
  if (!Number.isFinite(n))
    throw Error("The result is not a finite real number.");
  return n;
}
function normalizeDimension(raw: number[]): Dimension {
  for (let i = 0; i < raw.length; i++)
    if (Math.abs(raw[i]!) < 1e-12) raw[i] = 0;
  while (raw.length > 4 && raw[raw.length - 1] === 0) raw.pop();
  return [raw[0] ?? 0, raw[1] ?? 0, raw[2] ?? 0, raw[3] ?? 0, ...raw.slice(4)];
}
function sameDimensions(a: Dimension, b: Dimension): boolean {
  for (let i = 0; i < 8; i++)
    if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) >= 1e-12) return false;
  return true;
}
function isDimensionless(d: Dimension): boolean {
  for (let i = 0; i < d.length; i++)
    if (Math.abs(d[i] ?? 0) >= 1e-12) return false;
  return true;
}
function plain(value: unknown): Quantity {
  if (typeof value === "number")
    return { value: finite(value), dimension: scalarDimension };
  if (!isUnit(value))
    throw Error("Only finite real scalar results are supported.");
  if (
    value.dimensions.some(
      (n, i) => !Number.isFinite(n) || (n !== 0 && !indices.includes(i)),
    )
  )
    throw Error("This unit dimension is not supported.");
  const dimension = indices.map((i) => value.dimensions[i]);
  return {
    value: finite(value.value),
    dimension: normalizeDimension(dimension),
  };
}
const cachedUnits = new Map<string, Quantity>();
for (const name of scientificUnits) {
  const q = plain(math.unit(1, name));
  Object.freeze(q.dimension);
  cachedUnits.set(name, Object.freeze(q));
}
const cachedCompoundUnits = new Map<string, Quantity | null>();
export function scientificUnit(name: string): Quantity {
  const hit = cachedUnits.get(name);
  if (!hit) throw Error("Unsupported engineering unit.");
  return hit;
}
/** Drawing-only unit lookup; does not extend the persisted worksheet unit namespace. */
export function scientificLengthUnit(name: string): number {
  if (!/^[A-Za-zµμ]{1,24}$/.test(name))
    throw Error("Enter a supported length unit name.");
  const q = plain(math.unit(1, name));
  if (q.dimension.some((n, i) => n !== (i === 1 ? 1 : 0)))
    throw Error("Choose a length unit, not an angle, mass or other dimension.");
  return q.value;
}
/** Unit scales defined in decimal should round once, after conversion.
 * For instance 220 lb and 99.7903214 kg must land on the same double.
 * Do not introduce a tolerance on any comparison or round arbitrary math. */
export function scaleUnitValue(value: number, scale: number) {
  if (scale !== 0.45359237 || !Number.isFinite(value) || value === 0)
    return value * scale;
  if (
    Number.isInteger(value) &&
    Math.abs(value) <= Number.MAX_SAFE_INTEGER / 45359237
  )
    return (value * 45359237) / 1e8;
  const [mantissa, exponent = "0"] = String(value).split("e");
  const [integer, fraction = ""] = mantissa.split(".");
  const coefficient = BigInt(integer + fraction) * 45359237n;
  return Number(coefficient + "e" + (Number(exponent) - fraction.length - 8));
}

/** Recover the shortest pound reading only if it maps back to this exact
 * stored value. Binary division by the scale can miss by one last digit. */
export function unscaleUnitValue(value: number, scale: number) {
  const raw = value / scale;
  if (scale !== 0.45359237 || !Number.isFinite(raw)) return raw;
  for (let digits = 1; digits <= 16; digits++) {
    const shown = Number(raw.toPrecision(digits));
    if (scaleUnitValue(shown, scale) === value) return shown;
  }
  return raw;
}

export function scientificQuantity(value: number, unit: string): Quantity {
  if (unit === "1") return plain(value);
  const direct = cachedUnits.get(unit);
  if (direct)
    return {
      value: finite(scaleUnitValue(value, direct.value)),
      dimension: direct.dimension,
    };
  const compound = cachedCompoundUnits.get(unit);
  if (compound)
    return {
      value: finite(value * compound.value),
      dimension: compound.dimension,
    };
  if (
    unit.length > 80 ||
    [...unit.matchAll(/[A-Za-z_][A-Za-z_0-9]*/g)].some(
      ([name]) => !scientificUnits.has(name),
    )
  )
    throw Error("Unsupported engineering unit.");
  const parsed = plain(math.unit(value, unit));
  if (compound === undefined && cachedCompoundUnits.size < 256) {
    const zero = math.unit(0, unit);
    if (isUnit(zero) && zero.value === 0) {
      const one = plain(math.unit(1, unit));
      Object.freeze(one.dimension);
      cachedCompoundUnits.set(unit, Object.freeze(one));
    } else cachedCompoundUnits.set(unit, null);
  }
  return parsed;
}
function gcd(a: number, b: number): number {
  let x = Math.abs(a),
    y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}
function exponentFraction(raw: number): [number, number] {
  let value = Math.abs(raw);
  const scale = value >= 1 ? 10 ** Math.floor(1 + Math.log10(value)) : 1;
  value /= scale;
  let a = 0,
    b = 1,
    c = 1,
    d = 1,
    n = 0,
    denominator = 1;
  const limit = 10_000_000;
  while (b <= limit && d <= limit) {
    const midpoint = (a + c) / (b + d);
    if (value === midpoint) {
      if (b + d <= limit) {
        n = a + c;
        denominator = b + d;
      } else if (d > b) {
        n = c;
        denominator = d;
      } else {
        n = a;
        denominator = b;
      }
      break;
    }
    const lower = value > midpoint;
    let low = 1,
      high = lower
        ? Math.floor((limit - b) / d) + 1
        : Math.floor((limit - d) / b) + 1;
    while (low < high) {
      const steps = Math.floor((low + high + 1) / 2);
      const sameDirection = lower
        ? value > (a + steps * c) / (b + steps * d)
        : value < (c + steps * a) / (d + steps * b);
      if (sameDirection) low = steps;
      else high = steps - 1;
    }
    if (lower) {
      a += low * c;
      b += low * d;
    } else {
      c += low * a;
      d += low * b;
    }
    if (b > limit) {
      n = c;
      denominator = d;
    } else {
      n = a;
      denominator = b;
    }
  }
  n *= scale;
  const divisor = gcd(n, denominator);
  return [n / divisor, denominator / divisor];
}
function realPower(base: number, exp: number): number {
  if (base < 0 && !Number.isInteger(exp)) {
    const [numerator, denominator] = exponentFraction(exp);
    const approximation = Math.sign(exp) * (numerator / denominator);
    if (
      exp === approximation ||
      Math.abs((exp - approximation) / exp) < 1e-14
    ) {
      if (denominator % 2 === 1)
        return (numerator % 2 === 1 ? -1 : 1) * Math.pow(-base, exp);
    }
  }
  return Math.pow(base, exp);
}
export function scientificBinary(
  op: string,
  a: Quantity,
  b: Quantity,
): Quantity {
  if (op === "+" || op === "-") {
    if (!sameDimensions(a.dimension, b.dimension))
      throw Error("Units do not match.");
    return {
      value: finite(op === "+" ? a.value + b.value : a.value - b.value),
      dimension: a.dimension,
    };
  }
  if (op === "*" || op === "/") {
    if (op === "/" && b.value === 0) throw Error("Division by zero.");
    const value = finite(op === "*" ? a.value * b.value : a.value / b.value);
    const dim = new Array<number>(8);
    for (let i = 0; i < 8; i++)
      dim[i] =
        op === "*"
          ? (a.dimension[i] ?? 0) + (b.dimension[i] ?? 0)
          : (a.dimension[i] ?? 0) - (b.dimension[i] ?? 0);
    return { value, dimension: normalizeDimension(dim) };
  }
  if (op === "^") {
    if (!isDimensionless(b.dimension) || Math.abs(b.value) > 12)
      throw Error("Powers need a dimensionless exponent from −12 to 12.");
    const exp = b.value;
    const value = finite(realPower(a.value, exp));
    if (isDimensionless(a.dimension) || exp === 0)
      return { value, dimension: scalarDimension };
    const dim = new Array<number>(8);
    for (let i = 0; i < 8; i++) dim[i] = (a.dimension[i] ?? 0) * exp;
    return { value, dimension: normalizeDimension(dim) };
  }
  throw Error("Unsupported arithmetic operation.");
}
export function scientificScalarCall(
  name: keyof typeof v3ScalarFunctions,
  argument: Quantity,
): Quantity {
  if (!Object.hasOwn(v3ScalarFunctions, name))
    throw Error("Unsupported scalar function.");
  if (argument.absolute)
    throw Error(
      "Use temperature differences in functions, not absolute Celsius temperatures.",
    );
  finite(argument.value);
  if (name === "cbrt") {
    const value = finite(Math.cbrt(argument.value));
    if (isDimensionless(argument.dimension))
      return { value, dimension: scalarDimension };
    const dim = new Array<number>(8);
    for (let i = 0; i < 8; i++) dim[i] = (argument.dimension[i] ?? 0) / 3;
    return { value, dimension: normalizeDimension(dim) };
  }
  if (!isDimensionless(argument.dimension))
    throw Error(`${name} needs a dimensionless argument.`);
  const n = argument.value;
  if ((name === "asin" || name === "acos") && (n < -1 || n > 1))
    throw Error(`${name} needs an argument from −1 to 1.`);
  if (name === "asin")
    return { value: finite(Math.asin(n)), dimension: radDimension };
  if (name === "acos")
    return { value: finite(Math.acos(n)), dimension: radDimension };
  if (name === "atan")
    return { value: finite(Math.atan(n)), dimension: radDimension };
  if (name === "sinh")
    return { value: finite(Math.sinh(n)), dimension: scalarDimension };
  if (name === "cosh")
    return { value: finite(Math.cosh(n)), dimension: scalarDimension };
  if (name === "tanh")
    return { value: finite(Math.tanh(n)), dimension: scalarDimension };
  if (name === "floor") return plain(math.floor(n));
  if (name === "ceil") return plain(math.ceil(n));
  return plain(math.round(n));
}

export function scientificCall(
  name: string,
  args: readonly Quantity[],
  version: 2 | 3 = 2,
): Quantity {
  const functions = functionsForVersion(version);
  if (!Object.hasOwn(functions, name))
    throw Error(`Unsupported function: ${name}`);
  const arity = functions[name];
  if (args.length < arity[0] || args.length > arity[1])
    throw Error(
      `Use ${arity[0] === arity[1] ? arity[0] : `${arity[0]}–${arity[1]}`} arguments for ${name}.`,
    );
  if (version === 3 && Object.hasOwn(v3ScalarFunctions, name))
    return scientificScalarCall(
      name as keyof typeof v3ScalarFunctions,
      args[0],
    );
  if (version === 3 && Object.hasOwn(v3PiecewiseFunctions, name)) {
    if (name === "step") {
      const x = args[0];
      if (x.absolute)
        throw Error(
          "Use temperature differences in functions, not absolute Celsius temperatures.",
        );
      return {
        value: finite(x.value) < 0 ? 0 : 1,
        dimension: scalarDimension,
      };
    }
    if (name === "select") {
      const [cond, a, b] = args;
      if (cond.absolute)
        throw Error(
          "Use temperature differences in functions, not absolute Celsius temperatures.",
        );
      if (!sameDimensions(a.dimension, b.dimension))
        throw Error("select branches must share the same units.");
      if (!!a.absolute !== !!b.absolute)
        throw Error(
          "select branches must use matching temperature conventions.",
        );
      finite(cond.value);
      finite(a.value);
      finite(b.value);
      const chosen = cond.value > 0 ? a : b;
      return {
        value: chosen.value,
        dimension: chosen.dimension,
        ...(chosen.absolute ? { absolute: true } : {}),
      };
    }
    if (
      name === "if_lt" ||
      name === "if_le" ||
      name === "if_gt" ||
      name === "if_ge"
    ) {
      const [x, y, a, b] = args;
      if (!sameDimensions(x.dimension, y.dimension))
        throw Error(`${name} compared values must share the same units.`);
      if (!!x.absolute !== !!y.absolute)
        throw Error(
          `${name} compared values must use matching temperature conventions.`,
        );
      if (!sameDimensions(a.dimension, b.dimension))
        throw Error(`${name} branches must share the same units.`);
      if (!!a.absolute !== !!b.absolute)
        throw Error(
          `${name} branches must use matching temperature conventions.`,
        );
      const xv = finite(x.value);
      const yv = finite(y.value);
      finite(a.value);
      finite(b.value);
      const takeA =
        name === "if_lt"
          ? xv < yv
          : name === "if_le"
            ? xv <= yv
            : name === "if_gt"
              ? xv > yv
              : xv >= yv;
      const chosen = takeA ? a : b;
      return {
        value: chosen.value,
        dimension: chosen.dimension,
        ...(chosen.absolute ? { absolute: true } : {}),
      };
    }
    if (name === "smoothstep") {
      const [edge0, edge1, x] = args;
      if (
        !sameDimensions(edge0.dimension, edge1.dimension) ||
        !sameDimensions(edge0.dimension, x.dimension)
      )
        throw Error("smoothstep needs arguments with matching units.");
      if (
        !!edge0.absolute !== !!edge1.absolute ||
        !!edge0.absolute !== !!x.absolute
      )
        throw Error("smoothstep needs matching temperature conventions.");
      const e0 = finite(edge0.value);
      const e1 = finite(edge1.value);
      const xv = finite(x.value);
      const span = e1 - e0;
      if (span === 0)
        throw Error("smoothstep requires edge0 and edge1 to be distinct.");
      const raw = (xv - e0) / span;
      const t = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
      return {
        value: finite(t * t * (3 - 2 * t)),
        dimension: scalarDimension,
      };
    }
  }
  if (args.some((q) => q.absolute))
    throw Error(
      "Use temperature differences in functions, not absolute Celsius temperatures.",
    );
  const bare = (q: Quantity) => {
    if (!isDimensionless(q.dimension))
      throw Error(`${name} needs a dimensionless argument.`);
    return q.value;
  };
  if (version === 3 && Object.hasOwn(v3ComplexVectorFunctions, name)) {
    const addDimensions = (a: Dimension, b: Dimension): Dimension => {
      const dim = new Array<number>(8);
      for (let i = 0; i < 8; i++) dim[i] = (a[i] ?? 0) + (b[i] ?? 0);
      return normalizeDimension(dim);
    };
    if (name === "z_mag" || name === "norm2") {
      const [a, b] = args;
      if (!sameDimensions(a.dimension, b.dimension))
        throw Error(`${name} needs arguments with matching units.`);
      return {
        value: finite(Math.hypot(finite(a.value), finite(b.value))),
        dimension: a.dimension,
      };
    }
    if (name === "z_phase") {
      const [re, im] = args;
      if (!sameDimensions(re.dimension, im.dimension))
        throw Error("z_phase needs arguments with matching units.");
      const rv = finite(re.value);
      const iv = finite(im.value);
      if (rv === 0 && iv === 0)
        throw Error("z_phase is undefined when both arguments are zero.");
      return {
        value: finite(Math.atan2(iv, rv)),
        dimension: radDimension,
      };
    }
    if (name === "z_rlc_mag" || name === "z_rlc_phase") {
      const [R, L, C, f] = args;
      if (!sameDimensions(R.dimension, ohmDimension))
        throw Error(`${name} requires R in ohm.`);
      if (!sameDimensions(L.dimension, inductanceDimension))
        throw Error(`${name} requires L in H.`);
      if (!sameDimensions(C.dimension, capacitanceDimension))
        throw Error(`${name} requires C in F.`);
      if (!sameDimensions(f.dimension, hzDimension))
        throw Error(`${name} requires f in Hz (1/s).`);
      const rv = finite(R.value);
      const lv = finite(L.value);
      const cv = finite(C.value);
      const fv = finite(f.value);
      if (fv <= 0) throw Error(`${name} requires positive frequency.`);
      if (cv <= 0) throw Error(`${name} requires positive capacitance.`);
      const w = 2 * Math.PI * fv;
      const X = finite(w * lv - 1 / (w * cv));
      if (name === "z_rlc_mag") {
        return { value: finite(Math.hypot(rv, X)), dimension: ohmDimension };
      }
      if (rv === 0 && X === 0)
        throw Error("z_rlc_phase is undefined when total impedance is zero.");
      return { value: finite(Math.atan2(X, rv)), dimension: radDimension };
    }
    if (name === "z_par_mag") {
      const [r1, x1, r2, x2] = args;
      if (
        !sameDimensions(r1.dimension, x1.dimension) ||
        !sameDimensions(r1.dimension, r2.dimension) ||
        !sameDimensions(r1.dimension, x2.dimension)
      )
        throw Error("z_par_mag needs arguments with matching units.");
      const a = finite(r1.value);
      const b = finite(x1.value);
      const c = finite(r2.value);
      const d = finite(x2.value);
      if ((a === 0 && b === 0) || (c === 0 && d === 0)) {
        return { value: 0, dimension: r1.dimension };
      }
      const sr = a + c;
      const sx = b + d;
      const mSum = Math.hypot(sr, sx);
      if (mSum === 0)
        throw Error(
          "z_par_mag is singular when z1 + z2 = 0 (parallel resonance).",
        );
      return {
        value: finite((Math.hypot(a, b) * Math.hypot(c, d)) / mSum),
        dimension: r1.dimension,
      };
    }
    if (name === "db20" || name === "db10") {
      const n = bare(args[0]);
      if (n <= 0) throw Error(`${name} needs a positive argument.`);
      return {
        value: finite((name === "db20" ? 20 : 10) * Math.log10(n)),
        dimension: scalarDimension,
      };
    }
    if (name === "norm3") {
      const [x, y, z] = args;
      if (
        !sameDimensions(x.dimension, y.dimension) ||
        !sameDimensions(x.dimension, z.dimension)
      )
        throw Error("norm3 needs arguments with matching units.");
      return {
        value: finite(
          Math.hypot(finite(x.value), finite(y.value), finite(z.value)),
        ),
        dimension: x.dimension,
      };
    }
    if (name === "dot2") {
      const [ax, ay, bx, by] = args;
      if (
        !sameDimensions(ax.dimension, ay.dimension) ||
        !sameDimensions(bx.dimension, by.dimension)
      )
        throw Error("dot2 needs matching units within each vector.");
      return {
        value: finite(
          finite(ax.value) * finite(bx.value) +
            finite(ay.value) * finite(by.value),
        ),
        dimension: addDimensions(ax.dimension, bx.dimension),
      };
    }
    if (name === "dot3") {
      const [ax, ay, az, bx, by, bz] = args;
      if (
        !sameDimensions(ax.dimension, ay.dimension) ||
        !sameDimensions(ax.dimension, az.dimension) ||
        !sameDimensions(bx.dimension, by.dimension) ||
        !sameDimensions(bx.dimension, bz.dimension)
      )
        throw Error("dot3 needs matching units within each vector.");
      return {
        value: finite(
          finite(ax.value) * finite(bx.value) +
            finite(ay.value) * finite(by.value) +
            finite(az.value) * finite(bz.value),
        ),
        dimension: addDimensions(ax.dimension, bx.dimension),
      };
    }
    if (name === "cross_z") {
      const [ax, ay, bx, by] = args;
      if (
        !sameDimensions(ax.dimension, ay.dimension) ||
        !sameDimensions(bx.dimension, by.dimension)
      )
        throw Error("cross_z needs matching units within each vector.");
      return {
        value: finite(
          finite(ax.value) * finite(by.value) -
            finite(ay.value) * finite(bx.value),
        ),
        dimension: addDimensions(ax.dimension, bx.dimension),
      };
    }
  }
  if (name === "ln" || name === "log10") {
    const n = bare(args[0]);
    if (n <= 0) throw Error(`${name} needs a positive argument.`);
    return {
      value: finite(name === "ln" ? Math.log(n) : Math.log10(n)),
      dimension: scalarDimension,
    };
  }
  if (name === "exp")
    return {
      value: finite(Math.exp(bare(args[0]))),
      dimension: scalarDimension,
    };
  if (name === "atan2") {
    const [a, b] = args;
    if (!sameDimensions(a.dimension, b.dimension))
      throw Error("atan2 needs arguments with compatible units.");
    if (a.value === 0 && b.value === 0)
      throw Error("atan2 is undefined when both arguments are zero.");
    return {
      value: finite(Math.atan2(a.value, b.value)),
      dimension: radDimension,
    };
  }
  if (name === "clamp") {
    const [x, lo, hi] = args;
    if (
      !sameDimensions(x.dimension, lo.dimension) ||
      !sameDimensions(x.dimension, hi.dimension)
    )
      throw Error("clamp needs arguments with matching units.");
    const xv = finite(x.value);
    const lov = finite(lo.value);
    const hiv = finite(hi.value);
    if (lov > hiv)
      throw Error("clamp lower bound must not exceed upper bound.");
    return {
      value: finite(Math.min(hiv, Math.max(lov, xv))),
      dimension: x.dimension,
    };
  }
  if (name === "interp") {
    if (args.length < 5 || args.length % 2 === 0)
      throw Error(
        "interp needs x followed by 2–16 (x_i, y_i) datasheet curve pairs.",
      );
    const x = args[0];
    const xv = finite(x.value);
    const xDim = x.dimension;
    const yDim = args[2].dimension;
    const nKnots = (args.length - 1) / 2;
    let prevX = -Infinity;
    for (let k = 0; k < nKnots; k++) {
      const xi = args[1 + 2 * k];
      const yi = args[2 + 2 * k];
      if (!sameDimensions(xi.dimension, xDim))
        throw Error("interp x-knots must share the same units as x.");
      if (!sameDimensions(yi.dimension, yDim))
        throw Error("interp y-knots must share matching units.");
      const xiv = finite(xi.value);
      finite(yi.value);
      if (xiv <= prevX)
        throw Error("interp x-knots must be strictly increasing.");
      prevX = xiv;
    }
    if (xv <= args[1].value)
      return { value: finite(args[2].value), dimension: yDim };
    const lastIdx = 1 + 2 * (nKnots - 1);
    if (xv >= args[lastIdx].value)
      return { value: finite(args[lastIdx + 1].value), dimension: yDim };
    for (let k = 0; k < nKnots - 1; k++) {
      const x0 = args[1 + 2 * k].value;
      const y0 = args[2 + 2 * k].value;
      const x1 = args[1 + 2 * (k + 1)].value;
      const y1 = args[2 + 2 * (k + 1)].value;
      if (xv <= x1) {
        const t = (xv - x0) / (x1 - x0);
        return { value: finite(y0 + t * (y1 - y0)), dimension: yDim };
      }
    }
    return { value: finite(args[lastIdx + 1].value), dimension: yDim };
  }
  if (name === "abs")
    return {
      value: finite(Math.abs(args[0].value)),
      dimension: args[0].dimension,
    };
  if (name === "sqrt") {
    const a = args[0];
    const value = finite(Math.sqrt(a.value));
    if (isDimensionless(a.dimension))
      return { value, dimension: scalarDimension };
    const dim = new Array<number>(8);
    for (let i = 0; i < 8; i++) dim[i] = (a.dimension[i] ?? 0) / 2;
    return { value, dimension: normalizeDimension(dim) };
  }
  if (name === "sin" || name === "cos" || name === "tan") {
    const a = args[0];
    for (let i = 0; i < 7; i++)
      if (Math.abs(a.dimension[i] ?? 0) >= 1e-12)
        throw Error(`${name} needs a dimensionless or angle argument.`);
    const radExp = a.dimension[7] ?? 0;
    if (Math.abs(radExp) >= 1e-12 && Math.abs(radExp - 1) >= 1e-12)
      throw Error(`${name} needs a dimensionless or angle argument.`);
    const value =
      name === "sin"
        ? Math.sin(a.value)
        : name === "cos"
          ? Math.cos(a.value)
          : Math.tan(a.value);
    return { value: finite(value), dimension: scalarDimension };
  }
  if (name === "min" || name === "max") {
    const first = args[0];
    let best = finite(first.value);
    for (let i = 1; i < args.length; i++) {
      const q = args[i];
      if (!sameDimensions(first.dimension, q.dimension))
        throw Error(`${name} needs arguments with compatible units.`);
      const v = finite(q.value);
      if (name === "min" ? v < best : v > best) best = v;
    }
    return { value: best, dimension: first.dimension };
  }
  throw Error(`Unsupported function: ${name}`);
}

/** v2 remains frozen: names added in v3 must not rebind saved juxtaposition. */
const v3Functions = Object.freeze({
  ...scientificFunctions,
  ...Object.fromEntries(
    Object.keys(v3ScalarFunctions).map((name) => [name, [1, 1] as const]),
  ),
  ...v3PiecewiseFunctions,
  ...v3ComplexVectorFunctions,
});
export const functionsForVersion = (
  version: number,
): typeof scientificFunctions =>
  version >= 3 ? v3Functions : scientificFunctions;
