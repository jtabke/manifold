/** Version 2 source grammar. Historical source continues through the fixed v1 parser. */
import type { Expression, Statement } from "./math.ts";
import {
  scientificUnits,
  functionsForVersion,
  scientificConstants,
} from "./scientific.ts";
const oldUnits = new Set([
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
  "degC",
]);
// v2 bare suffixes remain frozen for historical saved equations.
const v2SuffixUnits = new Set([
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
]);
// Collision-prone symbols stay bracket-only ([lb], [nmi], [C]) in raw source
// so existing user variables named lb, nmi, or C are never reinterpreted.
const bracketOnlyUnits = new Set(["lb", "nmi", "C"]);
const number = (e: Expression): boolean =>
  e.kind === "number" || (e.kind === "unary" && number(e.expression));
const markUnits = (e: Expression): Expression =>
  e.kind === "name"
    ? { kind: "unit", name: e.name }
    : e.kind === "binary"
      ? {
          ...e,
          left: markUnits(e.left),
          right: e.op === "^" ? e.right : markUnits(e.right),
        }
      : e;
export function parseScientific(
  text: string,
  version: 2 | 3 = 2,
  allowUserCalls = false,
): Statement {
  const scientificFunctions = functionsForVersion(version);
  let params: string[] | undefined;
  const paramSet = new Set<string>();
  const suffixUnit = (name: string) =>
    !paramSet.has(name) &&
    (version >= 3
      ? scientificUnits.has(name) && !bracketOnlyUnits.has(name)
      : v2SuffixUnits.has(name));
  const unitTree = (e: Expression): boolean =>
    e.kind === "unit" ||
    (e.kind === "name" &&
      (suffixUnit(e.name) ||
        e.name === "degC" ||
        (version >= 3 && e.name === "degF"))) ||
    (e.kind === "binary" &&
      (e.op === "^"
        ? unitTree(e.left) && number(e.right)
        : ["*", "/"].includes(e.op) && unitTree(e.left) && unitTree(e.right)));
  const literal = (e: Expression): boolean =>
    number(e) ||
    e.kind === "constant" ||
    (e.kind === "binary" &&
      ["*", "/"].includes(e.op) &&
      literal(e.left) &&
      unitTree(e.right));
  const trailingLiteral = (e: Expression): boolean =>
    literal(e) ||
    (version >= 3 &&
      e.kind === "binary" &&
      e.op === "*" &&
      trailingLiteral(e.right));
  let raw = text
    .trim()
    .replaceAll("≤", "<=")
    .replaceAll("≥", ">=")
    .replaceAll(":=", "=")
    .replaceAll("²", "^2")
    .replaceAll("³", "^3")
    .replaceAll("×", "*")
    .replaceAll("·", "*")
    .replaceAll("−", "-")
    .replaceAll("°C", "degC");
  if (version >= 3) raw = raw.replaceAll("°F", "degF");
  if (raw.length > 1200)
    throw Error("Keep each calculation under 1,200 characters.");
  let name: string;
  let relation: string;
  let body: string;
  if (version >= 3 && /^fn\s+[A-Za-z_]/.test(raw)) {
    const fnMatch = raw.match(
      /^fn\s+([A-Za-z_][A-Za-z_0-9]*)\s*\(([^()]*)\)\s*(<=|>=|<|>|=)\s*(.+)$/,
    );
    if (!fnMatch)
      throw Error("Write a function definition like fn f(x, y) = x + y.");
    [, name, , relation, body] = fnMatch;
    if (relation !== "=") throw Error("Function definitions must use = or :=.");
    if (name === "fn") throw Error("That name is reserved.");
    const rawParamList = fnMatch[2].trim();
    if (!rawParamList)
      throw Error("Function definitions need 1 to 8 parameters.");
    const parsedParams = rawParamList.split(",").map((p) => p.trim());
    if (parsedParams.length > 8)
      throw Error("Keep function definitions within 8 parameters.");
    for (const p of parsedParams) {
      if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(p))
        throw Error("Use valid ASCII parameter names in function definitions.");
      if (
        ["__proto__", "constructor", "prototype"].includes(p) ||
        oldUnits.has(p) ||
        p === "degF" ||
        Object.hasOwn(scientificConstants, p) ||
        Object.hasOwn(scientificFunctions, p)
      )
        throw Error(`${p} is reserved and cannot be used as a parameter name.`);
      if (paramSet.has(p))
        throw Error(`Duplicate parameter ${p} in function ${name}.`);
      paramSet.add(p);
    }
    params = parsedParams;
  } else {
    const statement = raw.match(
      /^([A-Za-z_][A-Za-z_0-9]*)\s*(<=|>=|<|>|=)\s*(.+)$/,
    );
    if (!statement)
      throw Error("Write a named equation, for example Q := 800 W.");
    [, name, relation, body] = statement;
  }
  const canCallUserFunctions = version >= 3 && (allowUserCalls || !!params);
  if (["__proto__", "constructor", "prototype"].includes(name))
    throw Error("That name is reserved.");
  if (oldUnits.has(name) || (version >= 3 && name === "degF"))
    throw Error(`${name} is reserved for a unit.`);
  if (
    Object.hasOwn(scientificConstants, name) ||
    Object.hasOwn(scientificFunctions, name)
  )
    throw Error(`${name} is reserved for scientific mathematics.`);
  const tokens: string[] = [];
  const pattern =
    /\s*(?:(\d*\.\d+|\d+(?:\.\d*)?)(?:[eE]([+-]?\d+))?|([A-Za-z_][A-Za-z_0-9]*)|([(),+\-*/^]|\[[A-Za-z_][A-Za-z_0-9]*\]))/gy;
  let cursor = 0;
  while (cursor < body.length) {
    pattern.lastIndex = cursor;
    const match = pattern.exec(body);
    if (!match)
      throw Error(
        `Unrecognized notation near “${body.slice(cursor, cursor + 12)}”. Use scalar arithmetic and supported scientific functions.`,
      );
    tokens.push(
      match[1]
        ? match[1] + (match[2] ? "e" + match[2] : "")
        : match[3] || match[4],
    );
    if (tokens.length > 256) throw Error("Keep expressions within 256 tokens.");
    cursor = pattern.lastIndex;
  }
  let i = 0,
    depth = 0,
    deferredFunction = false;
  const primary = (): Expression => {
    const token = tokens[i++];
    if (token === "-") return { kind: "unary", expression: power() };
    if (token === "+") return primary();
    if (token === "(") {
      const value = sum();
      if (tokens[i++] !== ")") throw Error("A closing parenthesis is missing.");
      return value;
    }
    if (token && /^\d|^\./.test(token))
      return { kind: "number", value: Number(token) };
    if (version === 3 && token?.startsWith("[")) {
      const unitName = token.slice(1, -1);
      if (
        !scientificUnits.has(unitName) &&
        unitName !== "degC" &&
        unitName !== "degF"
      )
        throw Error("Unsupported engineering unit.");
      return { kind: "unit", name: unitName };
    }
    if (token && /^[A-Za-z_]/.test(token)) {
      if (["__proto__", "constructor", "prototype"].includes(token))
        throw Error("That name is reserved.");
      if (Object.hasOwn(scientificFunctions, token) && tokens[i] === "(") {
        i++;
        const args: Expression[] = [];
        if (tokens[i] !== ")") {
          args.push(sum());
          while (tokens[i] === ",") {
            i++;
            args.push(sum());
          }
        }
        if (tokens[i++] !== ")")
          throw Error("A closing parenthesis is missing.");
        const [low, high] = scientificFunctions[token];
        if (args.length < low || args.length > high)
          throw Error(
            `Use ${low === high ? low : `${low}–${high}`} arguments for ${token}.`,
          );
        return { kind: "call", name: token, args };
      }
      if (version === 3 && Object.hasOwn(scientificFunctions, token)) {
        if (!scientificUnits.has(token))
          throw Error(`Use parentheses and arguments for ${token}.`);
        deferredFunction = true;
      }
      if (version === 3 && tokens[i] === "(") {
        // Empty/multi-argument adjacency cannot be a scalar product. A single
        // grouped expression remains ordinary juxtaposition, including x(y+1),
        // unless user-defined function calls are active.
        if (tokens[i + 1] === ")")
          throw Error(`Unsupported scientific function ${token}.`);
        let nesting = 0;
        let hasComma = false;
        for (let j = i; j < tokens.length; j++) {
          if (tokens[j] === "(") nesting++;
          if (tokens[j] === ")" && --nesting === 0) break;
          if (tokens[j] === "," && nesting === 1) hasComma = true;
        }
        const canBeUserFn =
          canCallUserFunctions &&
          !paramSet.has(token) &&
          !oldUnits.has(token) &&
          token !== "degF" &&
          !Object.hasOwn(scientificConstants, token);
        const precededByNumber = i >= 2 && /^\d|^\./.test(tokens[i - 2]);
        if (hasComma) {
          if (!canBeUserFn)
            throw Error(`Unsupported scientific function ${token}.`);
          i++;
          const args: Expression[] = [sum()];
          while (tokens[i] === ",") {
            i++;
            args.push(sum());
          }
          if (tokens[i++] !== ")")
            throw Error("A closing parenthesis is missing.");
          if (args.length > 8)
            throw Error("Keep function calls within 8 arguments.");
          return { kind: "call", name: token, args };
        }
        if (canBeUserFn && !(suffixUnit(token) && precededByNumber)) {
          i++;
          const args: Expression[] = [sum()];
          if (tokens[i++] !== ")")
            throw Error("A closing parenthesis is missing.");
          return { kind: "call", name: token, args };
        }
      }
      if (Object.hasOwn(scientificConstants, token))
        return { kind: "constant", name: token };
      return paramSet.has(token)
        ? { kind: "name", name: token, param: true }
        : { kind: "name", name: token };
    }
    throw Error("Expected a number, variable, or parenthesis.");
  };
  const power = (): Expression => {
    if (++depth > 32) throw Error("Keep expression nesting within 32 levels.");
    let left = primary();
    if (tokens[i] === "^") {
      i++;
      left = { kind: "binary", op: "^", left, right: power() };
    }
    depth--;
    return left;
  };
  const hasFunctionUnit = (e: Expression): boolean =>
    (e.kind === "name" &&
      scientificUnits.has(e.name) &&
      Object.hasOwn(scientificFunctions, e.name)) ||
    (e.kind === "binary" &&
      (hasFunctionUnit(e.left) || hasFunctionUnit(e.right)));
  const product = (): Expression => {
    let left = power();
    while (i < tokens.length) {
      let op = tokens[i],
        implicit = false;
      if (op === "*" || op === "/") i++;
      else if (op === "(" || op.startsWith("[") || /^[A-Za-z_\d.]/.test(op)) {
        op = "*";
        implicit = true;
      } else break;
      let right = power();
      if (
        ((implicit && trailingLiteral(left)) ||
          (deferredFunction && hasFunctionUnit(right) && literal(left))) &&
        unitTree(right)
      )
        right = markUnits(right);
      left = { kind: "binary", op, left, right };
    }
    return left;
  };
  const sum = (): Expression => {
    let left = product();
    while (tokens[i] === "+" || tokens[i] === "-") {
      const op = tokens[i++];
      left = { kind: "binary", op, left, right: product() };
    }
    return left;
  };
  const expression = sum();
  if (i !== tokens.length)
    throw Error("Unexpected notation after the expression.");
  if (deferredFunction) {
    // A name such as min can denote a numeric unit suffix or a function. Give
    // suffix marking a chance first; an unmarked bare function is still invalid.
    const check = (e: Expression): void => {
      if (e.kind === "name" && Object.hasOwn(scientificFunctions, e.name))
        throw Error(`Use parentheses and arguments for ${e.name}.`);
      if (e.kind === "unary") check(e.expression);
      if (e.kind === "binary") {
        check(e.left);
        check(e.right);
      }
      if (e.kind === "call") e.args.forEach(check);
    };
    check(expression);
  }
  return {
    name,
    relation: relation as Statement["relation"],
    expression,
    raw: text,
    mathVersion: version,
    ...(params ? { params: Object.freeze(params) } : {}),
  };
}

/** Called only for edits, never when reading stored source. New symbols are
 * disambiguated on write so previously authored variable references survive. */
export function authoredUnitSuffixes(
  text: string,
  isVariable: (name: string) => boolean,
) {
  if (
    !/^\s*[A-Za-z_]\w*\s*(?::=|[=<>≤≥])/.test(text) &&
    !text.trimEnd().endsWith("=")
  )
    return text;
  return text.replace(
    /(?<![\w.])((?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\s*)(lb|nmi)\b/g,
    (source, amount, name) =>
      isVariable(name) ? source : amount + "[" + name + "]",
  );
}
