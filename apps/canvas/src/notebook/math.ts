import {
  formatReading,
  readingText,
  type NumberFormat,
} from "./numberFormat.ts";
import { immutable, ownMap } from "./immutable.ts";
import {
  scientificBinary,
  scientificCall,
  scientificUnit,
  scientificUnits,
  scientificQuantity,
  functionsForVersion,
  scientificConstants,
} from "./scientific.ts";
import { parseScientific } from "./scientificParser.ts";
export type MathVersion = 1 | 2 | 3;
export type MathSource = { id: string; text: string; mathVersion?: 2 | 3 };
export const mathSource = ({
  id,
  text,
  mathVersion,
}: MathSource): MathSource => ({
  id,
  text,
  ...(mathVersion !== undefined && mathVersion >= 2 ? { mathVersion } : {}),
});
const work = { parses: 0, expressions: 0, assignments: 0, constraints: 0 };
export function evaluationWork() {
  return { ...work };
}
export function resetEvaluationWork() {
  for (const key of Object.keys(work) as (keyof typeof work)[]) work[key] = 0;
}
/** Bounded arithmetic worksheet, not a symbolic algebra engine. No dynamic code execution. */
export type Dimension = readonly [number, number, number, number, ...number[]]; // kg, m, s, K, A, mol, cd, rad
export type Quantity = Readonly<{
  value: number;
  dimension: Dimension;
  absolute?: boolean;
}>;
export type Expression = Readonly<
  | { kind: "number"; value: number }
  | { kind: "name"; name: string; param?: true }
  | { kind: "unit"; name: string }
  | { kind: "constant"; name: string }
  | { kind: "call"; name: string; args: readonly Expression[] }
  | { kind: "unary"; expression: Expression }
  | { kind: "binary"; op: string; left: Expression; right: Expression }
>;
export type Statement = Readonly<{
  name: string;
  expression: Expression;
  raw: string;
  relation: "=" | "<=" | ">=" | "<" | ">";
  anonymous?: boolean;
  mathVersion?: 2 | 3;
  params?: readonly string[];
  /** Host function that computes this row instead of its expression. */
  native?: NativeFunction;
}>;
export type NativeFunction = Readonly<{
  args: readonly string[];
  call: (args: readonly Quantity[]) => Quantity;
}>;
export type FunctionInvoker = (
  name: string,
  args: readonly Quantity[],
) => Quantity | undefined;
const scalar: Dimension = [0, 0, 0, 0];
const temperature: Dimension = [0, 0, 0, 1];
const units: Record<string, Quantity> = {
  W: { value: 1, dimension: [1, 2, -3, 0] },
  kW: { value: 1000, dimension: [1, 2, -3, 0] },
  N: { value: 1, dimension: [1, 1, -2, 0] },
  J: { value: 1, dimension: [1, 2, -2, 0] },
  Pa: { value: 1, dimension: [1, -1, -2, 0] },
  MPa: { value: 1e6, dimension: [1, -1, -2, 0] },
  GPa: { value: 1e9, dimension: [1, -1, -2, 0] },
  Wh: { value: 3600, dimension: [1, 2, -2, 0] },
  m: { value: 1, dimension: [0, 1, 0, 0] },
  cm: { value: 0.01, dimension: [0, 1, 0, 0] },
  mm: { value: 0.001, dimension: [0, 1, 0, 0] },
  s: { value: 1, dimension: [0, 0, 1, 0] },
  kg: { value: 1, dimension: [1, 0, 0, 0] },
  K: { value: 1, dimension: temperature },
};
immutable(units);
immutable(scalar);
const unitEntries = Object.entries(units);
const v3BuiltInFunctions = functionsForVersion(3);
const v2CallPattern = new RegExp(
  `^(?:${Object.keys(functionsForVersion(2)).join("|")})\\s*\\(`,
);
const v3CallPattern = new RegExp(
  `^(?:${Object.keys(v3BuiltInFunctions).join("|")})\\s*\\(`,
);
const functionDefStart =
  /^fn\s+[A-Za-z_][A-Za-z_0-9]*\s*\([^()]*\)\s*(?::=|<=|>=|<|>|=|≤|≥)/;
const mapDimension = (
  d: Dimension,
  map: (value: number, index: number) => number,
): Dimension => [map(d[0], 0), map(d[1], 1), map(d[2], 2), map(d[3], 3)];
export function same(a: Dimension, b: Dimension): boolean {
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++)
    if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) >= 1e-12) return false;
  return true;
}
/** Recognize worksheet expressions without interpreting ordinary prose as math.
 * A trailing equals sign requests evaluation; a named, unfinished x = stays a draft. */
export function expressionBody(
  text: string,
  mathVersion: MathVersion = 3,
): string | undefined {
  const value = text.trim();
  if (mathVersion >= 3 && functionDefStart.test(value)) return value;
  if (/^[A-Za-z_][A-Za-z_0-9]*\s*(?::=|<=|>=|<|>|=|≤|≥)/.test(value)) return;
  const explicit = value.endsWith("="),
    body = (explicit ? value.slice(0, -1) : value).trim();
  if (!body || /[=:<>≤≥]/.test(body)) return;
  if (explicit) return body;
  if (
    mathVersion >= 2 &&
    (mathVersion >= 3 ? v3CallPattern : v2CallPattern).test(body)
  )
    return body;
  if (!/^[\d.(+\-−]/.test(body)) return;
  const plainBody =
    mathVersion === 3
      ? body.replace(/\[([A-Za-z_][A-Za-z_0-9]*)\]/g, (m, u) =>
          scientificUnits.has(u) || u === "degC" || u === "degF" ? u : m,
        )
      : body;
  if (!/^[A-Za-z_0-9\s.+*/^×·()−-]+$/.test(plainBody)) return;
  // Adjacent prose words are not an implicit product. A trailing '=' can still
  // explicitly request mathematical interpretation of an ambiguous expression.
  for (const pair of body.matchAll(
    /([A-Za-z_][A-Za-z_0-9]*)\s+([A-Za-z_][A-Za-z_0-9]*)/g,
  ))
    if (![pair[1], pair[2]].every((name) => Object.hasOwn(units, name))) return;
  if (/[+*/^×·()−-]/.test(body)) return body;
  try {
    if (
      quantityLiteral(
        (mathVersion >= 2
          ? parseScientific(`value = ${body}`, mathVersion as 2 | 3)
          : parseNamed(`value = ${body}`)
        ).expression,
      )
    )
      return body;
  } catch {
    /* Unmarked prose remains a thought. */
  }
  return undefined;
}
export function parse(
  text: string,
  expressionId?: string,
  mathVersion: MathVersion = 1,
): Statement {
  work.parses++;
  const allowUserCalls = expressionId !== undefined;
  if (mathVersion >= 3 && functionDefStart.test(text.trim())) {
    const statement = parseScientific(text, mathVersion as 2 | 3, true);
    if (statement.name.startsWith("__expr_"))
      throw Error("That name is reserved for an unnamed expression.");
    return statement;
  }
  const named =
    mathVersion >= 2
      ? (source: string) =>
          parseScientific(source, mathVersion as 2 | 3, allowUserCalls)
      : parseNamed;
  const body = expressionBody(text, mathVersion);
  if (body !== undefined && expressionId !== undefined) {
    // Stable private identities allow several anonymous results to coexist.
    const name = `__expr_${Array.from(expressionId)
      .map((c) => c.codePointAt(0)!.toString(16))
      .join("_")}`;
    return { ...named(`${name} = ${body}`), raw: text, anonymous: true };
  }
  const statement = named(text);
  if (statement.name.startsWith("__expr_"))
    throw Error("That name is reserved for an unnamed expression.");
  return statement;
}
function parseNamed(text: string): Statement {
  const raw = text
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
  if (raw.length > 1200)
    throw Error("Keep each calculation under 1,200 characters.");
  const statement = raw.match(
    /^([A-Za-z_][A-Za-z_0-9]*)\s*(<=|>=|<|>|=)\s*(.+)$/,
  );
  if (!statement)
    throw Error("Write a named equation, for example Q := 800 W.");
  const [, name, relation, body] = statement;
  if (Object.hasOwn(units, name) || name === "degC")
    throw Error(`${name} is reserved for a unit.`);
  const tokens: string[] = [];
  const pattern =
    /\s*(?:(\d*\.\d+|\d+(?:\.\d*)?)(?:[eE]([+-]?\d+))?|([A-Za-z_][A-Za-z_0-9]*)|([()+\-*/^]))/gy;
  let cursor = 0;
  while (cursor < body.length) {
    pattern.lastIndex = cursor;
    const match = pattern.exec(body);
    if (!match)
      throw Error(
        `Unrecognized notation near “${body.slice(cursor, cursor + 12)}”. Use + − * / ^ and parentheses.`,
      );
    tokens.push(
      match[1]
        ? match[1] + (match[2] ? "e" + match[2] : "")
        : match[3] || match[4],
    );
    cursor = pattern.lastIndex;
  }
  let i = 0;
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
    if (token && /^[A-Za-z_]/.test(token)) return { kind: "name", name: token };
    throw Error("Expected a number, variable, or parenthesis.");
  };
  const power = (): Expression => {
    let left = primary();
    if (tokens[i] === "^") {
      i++;
      left = { kind: "binary", op: "^", left, right: power() };
    }
    return left;
  };
  const product = (): Expression => {
    let left = power();
    while (i < tokens.length) {
      let op = tokens[i];
      if (op === "*" || op === "/") i++;
      else if (op === "(" || /^[A-Za-z_\d.]/.test(op)) op = "*";
      else break;
      left = { kind: "binary", op, left, right: power() };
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
  return {
    name,
    relation: relation as Statement["relation"],
    expression,
    raw: text,
  };
}
export function evaluate(
  expression: Expression,
  resolve: (name: string) => Quantity,
  mathVersion: MathVersion = 1,
  invoke?: FunctionInvoker,
): Quantity {
  work.expressions++;
  const child = (e: Expression) => evaluate(e, resolve, mathVersion, invoke);
  if (expression.kind === "unit") {
    if (mathVersion < 2 || expression.name === "degC")
      throw Error("Write an absolute temperature as a number followed by °C.");
    if (expression.name === "degF")
      throw Error("Write an absolute temperature as a number followed by °F.");
    return scientificUnit(expression.name);
  }
  if (expression.kind === "constant") {
    if (mathVersion < 2 || !Object.hasOwn(scientificConstants, expression.name))
      throw Error("Unsupported scientific constant.");
    return { value: scientificConstants[expression.name], dimension: scalar };
  }
  if (expression.kind === "call") {
    if (mathVersion < 2)
      throw Error("Scientific functions require mathematics version 2.");
    const builtIns = functionsForVersion(mathVersion);
    if (Object.hasOwn(builtIns, expression.name)) {
      return scientificCall(
        expression.name,
        expression.args.map(child),
        mathVersion as 2 | 3,
      );
    }
    if (mathVersion >= 3) {
      const evaluatedArgs = expression.args.map(child);
      if (invoke) {
        const userResult = invoke(expression.name, evaluatedArgs);
        if (userResult !== undefined) return userResult;
      }
      if (evaluatedArgs.length === 1) {
        const lhs = resolve(expression.name);
        if (lhs.absolute || evaluatedArgs[0].absolute)
          throw Error(
            "Use temperature differences in K in products and quotients.",
          );
        return scientificBinary("*", lhs, evaluatedArgs[0]);
      }
    }
    throw Error(`Unsupported scientific function ${expression.name}.`);
  }
  if (expression.kind === "number") {
    if (!Number.isFinite(expression.value))
      throw Error("The number is not finite.");
    return { value: expression.value, dimension: scalar };
  }
  if (expression.kind === "name") {
    if (expression.name === "degC")
      throw Error("Write an absolute temperature as a number followed by °C.");
    const quantity =
      !expression.param && Object.hasOwn(units, expression.name)
        ? mathVersion >= 2
          ? scientificUnit(expression.name)
          : units[expression.name]
        : resolve(expression.name);
    if (mathVersion === 1 && quantity.dimension.slice(4).some((n) => n !== 0))
      throw Error(
        "Enable scientific math for this equation to use angles or additional SI dimensions.",
      );
    return quantity;
  }
  if (expression.kind === "unary") {
    const q = child(expression.expression);
    if (q.absolute) throw Error("Negate the Celsius number before its unit.");
    return { ...q, value: -q.value };
  }
  const { left, right, op } = expression;
  if (
    op === "*" &&
    (right.kind === "name" || right.kind === "unit") &&
    right.name === "degC"
  ) {
    const n = child(left);
    if (!same(n.dimension, scalar) || n.absolute)
      throw Error("°C needs a plain numeric value.");
    return { value: n.value + 273.15, dimension: temperature, absolute: true };
  }
  if (
    mathVersion >= 3 &&
    op === "*" &&
    right.kind === "unit" &&
    right.name === "degF"
  ) {
    const n = child(left);
    if (!same(n.dimension, scalar) || n.absolute)
      throw Error("°F needs a plain numeric value.");
    return {
      value: ((n.value - 32) * 5) / 9 + 273.15,
      dimension: temperature,
      absolute: true,
    };
  }
  if (
    mathVersion >= 2 &&
    op === "*" &&
    right.kind === "unit" &&
    right.name === "lb" &&
    (left.kind === "number" ||
      (left.kind === "unary" && left.expression.kind === "number"))
  )
    return scientificQuantity(child(left).value, right.name);
  const a = child(left),
    b = child(right);
  let result: Quantity;
  if (op === "+" || op === "-") {
    if (!same(a.dimension, b.dimension))
      throw Error("Units do not match across addition or subtraction.");
    if (op === "+" && a.absolute && b.absolute)
      throw Error(
        "Adding two absolute Celsius temperatures is undefined. Use a temperature difference in K.",
      );
    if (op === "-" && !a.absolute && b.absolute)
      throw Error(
        "Subtract an absolute temperature from another absolute temperature.",
      );
    result = {
      value:
        mathVersion >= 2
          ? scientificBinary(op, a, b).value
          : op === "+"
            ? a.value + b.value
            : a.value - b.value,
      dimension: a.dimension,
      absolute:
        op === "+" ? a.absolute || b.absolute : a.absolute && !b.absolute,
    };
  } else {
    if (a.absolute || b.absolute)
      throw Error(
        "Use temperature differences in K in products and quotients.",
      );
    if (mathVersion >= 2) return scientificBinary(op, a, b);
    if (op === "^") {
      if (
        !same(b.dimension, scalar) ||
        !Number.isInteger(b.value * 2) ||
        !a.dimension.every((d) => Number.isInteger(d * b.value)) ||
        Math.abs(b.value) > 12
      )
        throw Error(
          "Powers must be dimensionless integers or half-integers from −12 to 12, with whole resulting unit dimensions.",
        );
      result = {
        value: a.value ** b.value,
        dimension: mapDimension(a.dimension, (d) => d * b.value),
      };
    } else {
      if (op === "/" && b.value === 0) throw Error("Division by zero.");
      result = {
        value: op === "*" ? a.value * b.value : a.value / b.value,
        dimension: mapDimension(
          a.dimension,
          (d, i) => d + (op === "*" ? b.dimension[i] : -b.dimension[i]),
        ),
      };
    }
  }
  if (!Number.isFinite(result.value)) throw Error("The result is not finite.");
  return result;
}
export type Calculation = {
  id: string;
  text: string;
  x: number;
  y: number;
  mathVersion?: 2 | 3;
};
const numericLiteral = (e: Expression): boolean =>
  e.kind === "number" || (e.kind === "unary" && numericLiteral(e.expression));
export const unitExpression = (e: Expression): boolean =>
  e.kind === "unit" ||
  (e.kind === "name" && (Object.hasOwn(units, e.name) || e.name === "degC")) ||
  (e.kind === "binary" &&
    (e.op === "^"
      ? unitExpression(e.left) && numericLiteral(e.right)
      : ["*", "/"].includes(e.op) &&
        unitExpression(e.left) &&
        unitExpression(e.right)));
/** Display assignments quietly; show the result of actual arithmetic, even
 * when it has no variable references (e.g. answer = 2 + 3). */
export function quantityLiteral(expression: Expression): boolean {
  if (numericLiteral(expression)) return true;
  if (expression.kind === "unary")
    return quantityLiteral(expression.expression);
  return (
    expression.kind === "binary" &&
    ["*", "/"].includes(expression.op) &&
    quantityLiteral(expression.left) &&
    unitExpression(expression.right)
  );
}
type CheckedConstraint = Readonly<{
  pass: boolean;
  bound: Quantity;
  statement: Statement;
  boundary?: string;
}>;
export type Solved = Readonly<{
  statements: ReadonlyMap<string, Statement>;
  values: ReadonlyMap<string, Quantity>;
  errors: ReadonlyMap<string, string>;
  constraints: ReadonlyMap<string, CheckedConstraint>;
}>;
export type PreparedCalculation = Readonly<{
  id: string;
  text: string;
  statement?: Statement;
  error?: string;
  dependencies: readonly string[];
}>;
export function prepareCalculation(
  id: string,
  text: string,
  mathVersion: MathVersion = 1,
): PreparedCalculation {
  try {
    const statement = parse(text, id, mathVersion);
    return immutable({
      id,
      text,
      statement,
      dependencies: [
        ...new Set([
          ...references(statement.expression),
          ...(statement.relation === "=" ? [] : [statement.name]),
        ]),
      ],
    });
  } catch (error) {
    return immutable({
      id,
      text,
      error: error instanceof Error ? error.message : String(error),
      dependencies: [],
    });
  }
}
export type CalculationState = Readonly<{
  rows: readonly PreparedCalculation[];
  overrides: Readonly<Record<string, Quantity>>;
  users: ReadonlyMap<string, readonly string[]>;
  solved: Solved;
}>;
export const equalQuantity = (a?: Quantity, b?: Quantity) =>
  a === b ||
  (!!a &&
    !!b &&
    Object.is(a.value, b.value) &&
    a.absolute === b.absolute &&
    same(a.dimension, b.dimension));
function indexPrepared(rows: readonly PreparedCalculation[]) {
  const statements = new Map<string, Statement>(),
    byName = new Map<string, string>(),
    errors = new Map<string, string>(),
    users = new Map<string, string[]>();
  for (const row of rows) {
    const s = row.statement;
    if (!s) {
      errors.set(row.id, row.error!);
      continue;
    }
    statements.set(row.id, s);
    // A row can keep its name while its value is unavailable.
    if (row.error) errors.set(row.id, row.error);
    if (s.relation === "=") {
      if (byName.has(s.name)) {
        errors.set(row.id, `${s.name} is already defined.`);
        errors.set(byName.get(s.name)!, `${s.name} is defined twice.`);
      } else byName.set(s.name, row.id);
    }
    for (const name of row.dependencies) {
      const list = users.get(name) || [];
      list.push(row.id);
      users.set(name, list);
    }
  }
  return {
    statements: ownMap(statements),
    byName,
    errors: ownMap(errors),
    users,
  };
}
const stateIndex = new WeakMap<
  CalculationState,
  ReturnType<typeof indexPrepared>
>();
/** One evaluator for cold calculations, incremental projections and sampled overrides. */
export function solvePrepared(
  rows: readonly PreparedCalculation[],
  overrides: Readonly<Record<string, Quantity>> = {},
  before?: CalculationState,
): CalculationState {
  const sameRows =
    !!before &&
    rows.length === before.rows.length &&
    rows.every((r, i) => r === before.rows[i]);
  const reusedIndex = sameRows ? stateIndex.get(before!) : undefined;
  const index = reusedIndex ?? indexPrepared(rows),
    { statements, byName, errors, users } = index;
  // Error paths and reordered definitions use a full pass to retain deterministic diagnostics.
  const reuse =
    before &&
    !before.solved.errors.size &&
    !errors.size &&
    (sameRows ||
      (rows.length === before.rows.length &&
        rows.every((r, i) => r.id === before.rows[i].id)));
  const dirty = new Set<string>(),
    pending: string[] = [];
  if (reuse) {
    if (!sameRows) {
      for (let i = 0; i < rows.length; i++)
        if (rows[i] !== before.rows[i]) {
          dirty.add(rows[i].id);
          for (const row of [rows[i], before.rows[i]])
            if (row.statement?.relation === "=")
              pending.push(row.statement.name);
        }
    }
    for (const name of new Set([
      ...Object.keys(overrides),
      ...Object.keys(before.overrides),
    ]))
      if (!equalQuantity(overrides[name], before.overrides[name])) {
        pending.push(name);
        const id = byName.get(name);
        if (id) dirty.add(id);
      }
    const visited = new Set<string>();
    for (let i = 0; i < pending.length; i++) {
      const name = pending[i];
      if (visited.has(name)) continue;
      visited.add(name);
      const targets = sameRows
        ? users.get(name) || []
        : new Set([
            ...(users.get(name) || []),
            ...(before.users.get(name) || []),
          ]);
      for (const id of targets) {
        if (dirty.has(id)) continue;
        dirty.add(id);
        const s = statements.get(id);
        if (s?.relation === "=") pending.push(s.name);
      }
    }
  }
  const solved = runPrepared(
    index,
    overrides,
    statementValue,
    reuse ? { solved: before.solved, dirty } : undefined,
  );
  if (!reusedIndex) for (const ids of users.values()) Object.freeze(ids);
  const next = Object.freeze({
    rows: reusedIndex ? before!.rows : Object.freeze([...rows]),
    overrides: immutable(
      Object.fromEntries(
        Object.entries(overrides).map(([name, value]) => [
          name,
          { ...value, dimension: [...value.dimension] as Dimension },
        ]),
      ),
    ),
    users: reusedIndex ? before!.users : ownMap(users),
    solved,
  });
  stateIndex.set(next, index);
  return next;
}

// An expression can return an override itself, or borrow its dimension. Publish
// the quantity without freezing caller-owned data or leaking a mutable array.
function statementValue(
  s: Statement,
  resolve: (name: string) => Quantity,
  role: "assignment" | "bound",
  invoke?: FunctionInvoker,
): Quantity {
  if (role === "assignment") work.assignments++;
  const q = s.native
    ? s.native.call(s.native.args.map(resolve))
    : evaluate(s.expression, resolve, s.mathVersion ?? 1, invoke);
  if (Object.isFrozen(q) && Object.isFrozen(q.dimension)) return q;
  return Object.freeze({
    ...q,
    dimension: Object.isFrozen(q.dimension)
      ? q.dimension
      : Object.freeze([...q.dimension] as Dimension),
  });
}

function collectDirectFunctionCalls(e: Expression, out: Set<string>): void {
  if (e.kind === "call") {
    if (!Object.hasOwn(v3BuiltInFunctions, e.name)) out.add(e.name);
    for (let i = 0; i < e.args.length; i++)
      collectDirectFunctionCalls(e.args[i], out);
    return;
  }
  if (e.kind === "unary") {
    collectDirectFunctionCalls(e.expression, out);
    return;
  }
  if (e.kind === "binary") {
    collectDirectFunctionCalls(e.left, out);
    collectDirectFunctionCalls(e.right, out);
  }
}

function runPrepared(
  {
    statements,
    byName,
    errors: initialErrors,
  }: ReturnType<typeof indexPrepared>,
  overrides: CalculationState["overrides"],
  valueOf: typeof statementValue,
  reuse?: { solved: Solved; dirty: ReadonlySet<string> },
): Solved {
  let errors: Map<string, string> | undefined;
  const values = new Map<string, Quantity>(),
    constraints = new Map<string, CheckedConstraint>(),
    visiting = new Set<string>(),
    callStack = new Set<string>();
  let callDepth = 0;

  const hasFunctionCycle = (startName: string): boolean => {
    const seen = new Set<string>();
    const dfs = (fnName: string): boolean => {
      const fnId = byName.get(fnName);
      if (!fnId) return false;
      const fnStmt = statements.get(fnId);
      if (!fnStmt?.params) return false;
      const calls = new Set<string>();
      collectDirectFunctionCalls(fnStmt.expression, calls);
      for (const callee of calls) {
        if (callee === startName) return true;
        if (!seen.has(callee)) {
          seen.add(callee);
          if (dfs(callee)) return true;
        }
      }
      return false;
    };
    return dfs(startName);
  };

  const invoke: FunctionInvoker = (name, args) => {
    const fnId = byName.get(name);
    if (!fnId) return undefined;
    const fnStmt = statements.get(fnId);
    if (!fnStmt?.params) return undefined;
    const knownErrors = errors ?? initialErrors;
    if (knownErrors.has(fnId)) throw Error(knownErrors.get(fnId));
    if (args.length !== fnStmt.params.length)
      throw Error(
        `Function ${name} expects ${fnStmt.params.length} argument${fnStmt.params.length === 1 ? "" : "s"}, got ${args.length}.`,
      );
    if (callStack.has(name))
      throw Error(`Circular function call involving ${name}.`);
    if (callDepth >= 8) throw Error("Function call nesting exceeds 8 levels.");
    const locals = new Map<string, Quantity>();
    for (let i = 0; i < fnStmt.params.length; i++)
      locals.set(fnStmt.params[i], args[i]);
    const scopedResolve = (sym: string): Quantity =>
      locals.has(sym) ? locals.get(sym)! : resolve(sym);
    callStack.add(name);
    callDepth++;
    try {
      return evaluate(
        fnStmt.expression,
        scopedResolve,
        fnStmt.mathVersion ?? 3,
        invoke,
      );
    } finally {
      callDepth--;
      callStack.delete(name);
    }
  };

  const resolve = (name: string): Quantity => {
    if (Object.hasOwn(overrides, name)) return overrides[name];
    if (values.has(name)) return values.get(name)!;
    const id = byName.get(name);
    if (!id) throw Error(`Define ${name} with a value and units.`);
    const knownErrors = errors ?? initialErrors;
    if (knownErrors.has(id)) throw Error(knownErrors.get(id));
    const stmt = statements.get(id)!;
    if (stmt.params)
      throw Error(
        `Call ${name}(${stmt.params.join(", ")}) with ${stmt.params.length} argument${stmt.params.length === 1 ? "" : "s"}.`,
      );
    if (visiting.has(name))
      throw Error(`Circular dependency involving ${name}.`);
    const cached =
      reuse && !reuse.dirty.has(id) && reuse.solved.values.get(name);
    if (cached) {
      values.set(name, cached);
      return cached;
    }
    visiting.add(name);
    try {
      const value = valueOf(stmt, resolve, "assignment", invoke);
      values.set(name, value);
      return value;
    } finally {
      visiting.delete(name);
    }
  };
  for (const [id, s] of statements) {
    if ((errors ?? initialErrors).has(id)) continue;
    try {
      if (s.params) {
        if (hasFunctionCycle(s.name))
          throw Error(`Circular function definition involving ${s.name}.`);
        continue;
      }
      if (s.relation === "=") resolve(s.name);
      else {
        const cached =
          reuse && !reuse.dirty.has(id) && reuse.solved.constraints.get(id);
        if (cached) {
          constraints.set(id, cached);
          continue;
        }
        work.constraints++;
        const actual = resolve(s.name),
          bound = valueOf(s, resolve, "bound", invoke);
        if (!same(actual.dimension, bound.dimension))
          throw Error(
            `The result ${s.name} has units ${unitLabel(actual) || "1"}, but its limit has units ${unitLabel(bound) || "1"}. Check the units of ${s.name} and its inputs.`,
          );
        if (!!actual.absolute !== !!bound.absolute)
          throw Error(
            `The result ${s.name} and its limit mix absolute temperature and a temperature difference. Use matching temperature conventions.`,
          );
        const pass = passes(s.relation, actual.value, bound.value);
        const boundary = comparisonDetail(actual, bound, pass);
        constraints.set(
          id,
          immutable({
            pass,
            ...(boundary ? { boundary } : {}),
            bound,
            statement: s,
          }),
        );
      }
    } catch (error) {
      (errors ??= new Map(initialErrors)).set(
        id,
        error instanceof Error ? error.message : String(error),
      );
    }
  }
  return Object.freeze({
    statements,
    values: ownMap(values),
    errors: errors ? ownMap(errors) : initialErrors,
    constraints: ownMap(constraints),
  });
}

/** Compile fixed prepared equations once; return an isolated immutable solve per
 * measurement. Cache successful row-independent expressions, never row history. */
export function compileRowCalculation(
  rows: readonly PreparedCalculation[],
): (overrides?: Readonly<Record<string, Quantity>>) => Solved {
  const index = indexPrepared(rows),
    invariants = new Map<
      Statement,
      { dependencies: readonly string[]; value?: Quantity }
    >();
  for (const { id, statement: s, dependencies } of rows) {
    if (!s) continue;
    // With colliding IDs a name can resolve a different indexed statement.
    // Keep cold lookup behavior rather than memoizing the wrong dependency.
    if (index.statements.get(id) !== s)
      return (overrides = {}) => runPrepared(index, overrides, statementValue);
    invariants.set(s, {
      // A changing constraint subject need not invalidate a fixed right-hand bound.
      dependencies:
        s.relation === "=" ? dependencies : references(s.expression),
    });
  }
  const valueOf: typeof statementValue = (s, resolve, role, invoke) => {
    const entry = invariants.get(s);
    if (!entry) return statementValue(s, resolve, role, invoke);
    if (entry.value) {
      // Preserve cold first-use order in values, including forward references.
      for (const name of entry.dependencies) {
        const depId = index.byName.get(name);
        if (depId && index.statements.get(depId)?.params) continue;
        resolve(name);
      }
    } else entry.value = statementValue(s, resolve, role, invoke);
    return entry.value;
  };
  return (overrides = {}) => {
    // An override may introduce a new binding on any row. Consume each name's
    // reverse edges at most once over the plan's lifetime, not once per record.
    const varying = Object.getOwnPropertyNames(overrides);
    for (let i = 0; i < varying.length; i++) {
      const name = varying[i],
        readers = index.users.get(name);
      if (!readers) continue;
      index.users.delete(name);
      for (const id of readers) {
        const s = index.statements.get(id)!;
        if (!invariants.get(s)?.dependencies.includes(name)) continue;
        invariants.delete(s);
        if (s.relation === "=") varying.push(s.name);
      }
    }
    return runPrepared(index, overrides, valueOf);
  };
}
export function calculate(
  regions: readonly Calculation[],
  overrides: Readonly<Record<string, Quantity>> = {},
): Solved {
  return solvePrepared(
    regions.map((r) => prepareCalculation(r.id, r.text, r.mathVersion ?? 1)),
    overrides,
  ).solved;
}
export function unitLabel(q: Quantity): string {
  if (q.absolute) return "°C";
  const match = unitEntries.find(
    ([, u]) => u.value === 1 && same(q.dimension, u.dimension),
  );
  if (match) return match[0];
  if (same(q.dimension, [0, 2, 0, 0])) return "m²";
  if (same(q.dimension, [1, 0, -3, -1])) return "W/(m²·K)";
  return q.dimension
    .map((d, i) =>
      d
        ? `${["kg", "m", "s", "K", "A", "mol", "cd", "rad"][i]}${d !== 1 ? `^${d}` : ""}`
        : "",
    )
    .filter(Boolean)
    .join("·");
}
/** Display aliases do not change the canonical units used by worksheet sources and exports. */
export function readingUnit(q: Quantity) {
  if (same(q.dimension, [1, 2, -3, 0, -1])) return "V";
  if (same(q.dimension, [1, 2, -3, 0, -2])) return "Ω";
  if (same(q.dimension, [-1, -2, 4, 0, 2])) return "F";
  if (same(q.dimension, [1, 2, -2, 0, -2])) return "H";
  if (same(q.dimension, [0, 0, 1, 0, 1])) return "C";
  if (same(q.dimension, [0, 0, -1, 0])) return "Hz";
  if (same(q.dimension, [0, 0, -1, 0, 0, 0, 0, 1])) return "rad/s";
  if (same(q.dimension, [-1, -2, 3, 1])) return "K/W";
  if (same(q.dimension, [1, 2, -3, -1])) return "W/K";
  if (same(q.dimension, [1, 1, -3, -1])) return "W/(m·K)";
  if (same(q.dimension, [1, 0, -3, 0])) return "W/m²";
  if (same(q.dimension, [0, 2, -3, 0])) return "W/kg";
  if (same(q.dimension, [0, 2, -2, 0])) return "J/kg";
  if (same(q.dimension, [0, 2, -2, -1])) return "J/(kg·K)";
  if (same(q.dimension, [1, 2, -2, -1])) return "J/K";
  if (same(q.dimension, [1, 0, -2, 0])) return "N/m";
  if (same(q.dimension, [0, 1, -1, 0])) return "m/s";
  if (same(q.dimension, [0, 1, -2, 0])) return "m/s²";
  if (same(q.dimension, [1, -3, 0, 0])) return "kg/m³";
  if (same(q.dimension, [0, 3, -1, 0])) return "m³/s";
  return unitLabel(q);
}
export function automaticReading(q: Quantity, format?: NumberFormat) {
  const value = q.absolute ? q.value - 273.15 : q.value;
  return formatReading(value, readingUnit(q), format, true);
}
export function display(q?: Quantity, format?: NumberFormat): string {
  return q ? readingText(automaticReading(q, format)) : "—";
}
function collectReferences(e: Expression, out: Set<string>): void {
  if (e.kind === "name") {
    if (!e.param && !Object.hasOwn(units, e.name) && e.name !== "degC")
      out.add(e.name);
    return;
  }
  if (e.kind === "call") {
    if (!Object.hasOwn(v3BuiltInFunctions, e.name)) out.add(e.name);
    for (let i = 0; i < e.args.length; i++) collectReferences(e.args[i], out);
    return;
  }
  if (e.kind === "unary") {
    collectReferences(e.expression, out);
    return;
  }
  if (e.kind === "binary") {
    collectReferences(e.left, out);
    collectReferences(e.right, out);
  }
}
export function references(e: Expression): string[] {
  const out = new Set<string>();
  collectReferences(e, out);
  return [...out];
}

/** Explain visually equal readings without changing the inequality. */
function comparisonDetail(actual: Quantity, bound: Quantity, pass: boolean) {
  const delta = actual.value - bound.value;
  if (delta === 0)
    return pass ? undefined : "Equal values fail a strict limit.";
  // Avoid formatting the usual well-separated samples in study sweeps.
  if (
    Math.abs(delta) >
      1e-3 * Math.max(Math.abs(actual.value), Math.abs(bound.value)) ||
    display(actual) !== display(bound)
  )
    return;
  const unit = actual.absolute ? "K" : unitLabel(actual);
  return `Rounded readings coincide. Actual ${actual.value}, limit ${bound.value}, actual minus limit ${delta} ${unit}`.trim();
}

export function passes(
  relation: Exclude<Statement["relation"], "=">,
  actual: number,
  bound: number,
): boolean {
  return relation === "<="
    ? actual <= bound
    : relation === ">="
      ? actual >= bound
      : relation === "<"
        ? actual < bound
        : actual > bound;
}
export function relationGlyph(relation: Statement["relation"]): string {
  return relation === "="
    ? ":="
    : relation === "<="
      ? "≤"
      : relation === ">="
        ? "≥"
        : relation;
}
