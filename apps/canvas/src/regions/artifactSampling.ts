/** Pure model-derived Python sampling lowering, key derivation, and independent result validation. */
import {
  canonical,
  object,
  type Reference,
  type Json,
  type Document as FoundationDocument,
} from "@manifold/foundation";
import { sameJson } from "./immutableJson.ts";
import {
  calculate,
  compileRowCalculation,
  evaluate,
  mathSource,
  prepareCalculation,
  quantityLiteral,
  references,
  type MathSource,
  type Expression,
  type Quantity,
  unitLabel,
  same,
} from "../notebook/math.ts";
import { authoredUnitSuffixes } from "../notebook/scientificParser.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  effective,
  project,
  semanticKey,
} from "./worksheetProjection.ts";
import type { Page, Point } from "./document.ts";
import {
  validateSourceEvidence,
  sourceSelection,
  type SourceSelection,
  type SourceEvidence,
} from "./resultSnapshot.ts";
import { workspaceStorage } from "./workspaceStorage.ts";

export type Job = {
  key: string;
  code: string;
  inputs: Record<string, number>;
  context: string;
  definitions: MathSource[];
  bindings: Record<string, string>;
  snapshot: 2;
  dependencies: Record<string, Record<string, string>>;
  sources: SourceEvidence[];
  legacy: { key: string; definitions: ReturnType<typeof effective> };
};
export type Data = {
  points: [number, number][];
  code_sha256: string;
  runtime: { adapter: string; python: string };
};
export type ArtifactPresentation = {
  id: string;
  renderer: "plot" | "table";
  at: Point;
  width: number;
  height: number;
};
export type ArtifactFocus = {
  id: string;
  target:
    | "input"
    | "expression"
    | "requirement"
    | "point"
    | "context"
    | "range";
  range?: [number, number];
  quantity?: string;
  view?: string;
};
export type Artifact = {
  id: string;
  output: string;
  input: string;
  low: number;
  high: number;
  renderer: "plot" | "table";
  source: "model-derived-python";
  code?: string;
  request: string;
  at: Point;
  width: number;
  height: number;
  views?: ArtifactPresentation[];
  compareContext?: string;
  comparing?: boolean;
  requirement?: string;
  receipt?: Data & {
    key: string;
    context: string;
    code: string;
    inputs: Record<string, number>;
    definitions: MathSource[];
    time: string;
    bindings: Record<string, string>;
    snapshot?: 2;
    dependencies?: Record<string, Record<string, string>>;
    sources?: SourceEvidence[];
  };
};
export const STORAGE = workspaceStorage("manifold.artifact-experiment.v1");
const scalar = (q: Quantity) => (q.absolute ? q.value - 273.15 : q.value);
export function names(page: Page, a: Artifact) {
  const p = project(page),
    x = p.statements.get(a.input),
    y = p.statements.get(a.output);
  if (!x || !y) throw Error("The artifact's source definition is missing.");
  const xq = p.solved.values.get(x.name),
    yq = p.solved.values.get(y.name);
  if (!xq || !yq || p.errors.has(a.input) || p.errors.has(a.output))
    throw Error("Resolve the source calculation to refresh this artifact.");
  const inputUnit = worksheetInputUnit(x, xq);
  return {
    p,
    x,
    y,
    xq,
    yq,
    inputUnit,
    xUnit: inputUnit.label,
    yUnit: unitLabel(yq),
  };
}
const plotRequestPattern =
  /^plot\s+(.+?)\s+(?:versus|vs\.?)\s+(.+?)\s+from\s+([\d.eE+-]+)\s+to\s+([\d.eE+-]+)\s*(.*?)\.?$/i;

/** Use the requested units even if the accepted input definition has since changed. */
export function artifactRangeLabel(
  a: Pick<Artifact, "request" | "low" | "high">,
) {
  const match = a.request.trim().match(plotRequestPattern);
  return match
    ? `${match[3]} to ${match[4]}${match[5] ? ` ${match[5]}` : ""}`
    : `${a.low} to ${a.high} (base units)`;
}

export function makeArtifact(
  page: Page,
  output: string,
  request: string,
): Artifact {
  const p = project(page),
    result = p.statements.get(output);
  if (!result || p.kinds[output] !== "equation")
    throw Error("Select a resolved equation first.");
  const match = request.trim().match(plotRequestPattern);
  if (!match)
    throw Error(
      "Try: Plot T versus A from 0.05 to 0.5 m². This native command supports a named input and range.",
    );
  const outputName = match[1].toLowerCase(),
    inputName = match[2].toLowerCase();
  if (
    outputName !== result.name.toLowerCase() &&
    !(outputName === "temperature" && result.name === "T")
  )
    throw Error("The requested output must match the selected equation.");
  const input = ancestors(p, output).find(
    (id) =>
      p.kinds[id] === "quantity" &&
      (p.statements.get(id)!.name.toLowerCase() === inputName ||
        (inputName === "cooling area" && p.statements.get(id)!.name === "A")),
  );
  if (!input)
    throw Error("Choose an assigned input of this equation, such as A.");
  const q = p.solved.values.get(p.statements.get(input)!.name)!;
  const range = [match[3], match[4]].map((value) => {
    if (!match[5]) return Number(value) + (q.absolute ? 273.15 : 0);
    const sample = calculate([
      {
        id: "range",
        text: authoredUnitSuffixes(
          `range_value := ${value} ${match[5]}`,
          () => false,
        ),
        x: 0,
        y: 0,
        mathVersion: /\b(lb|nmi)\b/.test(match[5]) ? 3 : 2,
      },
    ]).values.get("range_value");
    if (
      !sample ||
      !same(sample.dimension, q.dimension) ||
      !!sample.absolute !== !!q.absolute
    )
      throw Error("Use the input's units for the range.");
    return sample.value;
  });
  if (!range.every(Number.isFinite) || range[0] >= range[1])
    throw Error("Use an increasing finite range.");
  return {
    id: `artifact-${crypto.randomUUID()}`,
    output,
    input,
    low: range[0],
    high: range[1],
    renderer: "plot",
    source: "model-derived-python",
    request,
    at: { x: 665, y: 110 },
    width: 600,
    height: 410,
  };
}
export function prepare(
  page: Page,
  a: Artifact,
  document?: FoundationDocument | SourceSelection,
): Job {
  const { p, xq, yq } = names(page, a),
    inputs: Record<string, number> = {},
    bindings: Record<string, string> = {},
    leaves = new Map<string, string>();
  if (
    !ancestors(p, a.output).includes(a.input) ||
    p.kinds[a.input] !== "quantity"
  )
    throw Error("This artifact no longer has a supported input binding.");
  const lower = (node: Expression, owner: string, depth = 0): string => {
    if (depth > 40)
      throw Error("This expression exceeds the sampling adapter's scope.");
    if (node.kind === "number") return String(node.value);
    if (
      (p.statements.get(owner)?.mathVersion ?? 1) >= 2 &&
      (quantityLiteral(node) ||
        (node.kind === "name" && references(node).length === 0))
    )
      return String(
        evaluate(
          node,
          () => {
            throw Error("Unresolved literal");
          },
          2,
        ).value,
      );
    if (node.kind === "unit" || node.kind === "constant")
      return String(
        evaluate(
          node,
          () => {
            throw Error("Unresolved constant");
          },
          2,
        ).value,
      );
    if (node.kind === "call")
      return `${node.name === "ln" ? "log" : node.name}(${node.args.map((arg) => lower(arg, owner, depth + 1)).join(", ")})`;
    if (node.kind === "unary")
      return `(-${lower(node.expression, owner, depth + 1)})`;
    if (node.kind === "binary")
      return `(${lower(node.left, owner, depth + 1)} ${node.op === "^" ? "**" : node.op} ${lower(node.right, owner, depth + 1)})`;
    const id = p.bindings[owner]?.[node.name];
    if (!id)
      throw Error(
        "The Python experiment currently samples relationships with named inputs; move literal unit definitions to their own quantity.",
      );
    if (id === a.input) return "a";
    if (p.kinds[id] === "equation")
      return lower(p.statements.get(id)!.expression, id, depth + 1);
    const q = p.solved.values.get(node.name);
    if (!q || p.errors.has(id)) throw Error("Resolve every bound input first.");
    if (!leaves.has(id)) {
      const alias = `v${leaves.size}`;
      leaves.set(id, alias);
      inputs[alias] = q.value;
      bindings[alias] = id;
    }
    return leaves.get(id)!;
  };
  const formula = lower(p.statements.get(a.output)!.expression, a.output);
  const code =
    a.code ??
    `# Model-derived Python. Scalars use canonical SI units.\n# x: ${p.statements.get(a.input)!.name} (${unitLabel(xq)}); y: ${p.statements.get(a.output)!.name} (${unitLabel(yq)})\nx = linspace(${a.low}, ${a.high}, 201)\ny = [${formula}${yq.absolute ? " - 273.15" : ""} for a in x]\n`;
  const legacyKey = JSON.stringify([
    page.active,
    semanticKey(page),
    a.input,
    a.output,
    a.low,
    a.high,
    code,
    inputs,
  ]);
  const required = new Set([a.input, a.output, ...ancestors(p, a.output)]),
    effectiveDefinitions = effective(page),
    definitions = effectiveDefinitions
      .filter((r) => required.has(r.id))
      .map(mathSource),
    dependencies = Object.fromEntries(
      definitions.map((r) => [r.id, p.bindings[r.id] || {}]),
    ),
    sources: SourceEvidence[] = [];
  for (const region of effectiveDefinitions.filter(
    (r) => required.has(r.id) && r.source,
  )) {
    const source = region.source!,
      item = "region:" + source.dataset;
    if (!document)
      throw Error(
        "The source document is required to pin measurement evidence.",
      );
    const revision = sourceSelection(document).current(item);
    if (!revision)
      throw Error("The measurement source revision is unavailable.");
    const data = page.regions.find((r) => r.id === source.dataset)?.data;
    if (
      !data ||
      !object(revision.body) ||
      !object(revision.body.value) ||
      !object(revision.body.value.data) ||
      revision.body.value.data.csv !== data.csv ||
      revision.body.value.data.name !== data.name
    )
      throw Error(
        "The measurement source does not match the captured document.",
      );
    const reference: Reference = {
      document: document.document,
      item,
      selection: { kind: "pin", revision: revision.id },
      selector: null,
    };
    sources.push({
      region: region.id,
      reference,
      row: source.row,
      column: source.column,
      raw: source.raw,
      unit: source.unit,
    });
  }
  if (document) validateSourceEvidence(document, sources);
  const key = samplingKey(
    { input: a.input, output: a.output, low: a.low, high: a.high },
    {
      context: page.active,
      definitions,
      dependencies,
      sources,
      code,
      inputs,
    },
  );
  return {
    key,
    code,
    inputs,
    context: page.active,
    definitions,
    bindings,
    snapshot: 2,
    dependencies,
    sources,
    legacy: { key: legacyKey, definitions: effectiveDefinitions },
  };
}
export function samplingKey(
  request: Pick<Artifact, "input" | "output" | "low" | "high">,
  captured: Pick<
    Job,
    "context" | "definitions" | "dependencies" | "sources" | "code" | "inputs"
  >,
) {
  return canonical([
    2,
    captured.context,
    captured.definitions,
    captured.dependencies,
    captured.sources as unknown as Json,
    request.input,
    request.output,
    request.low,
    request.high,
    captured.code,
    captured.inputs,
  ]);
}
/** Object key order is not portable identity; array/definition order remains meaningful. */
export function receiptMatchesJob(
  r: NonNullable<Artifact["receipt"]>,
  job: Omit<Job, "legacy"> & Partial<Pick<Job, "legacy">>,
): boolean {
  try {
    return (
      (r.snapshot === 2
        ? r.key === job.key &&
          sameJson(r.dependencies, job.dependencies) &&
          sameJson(r.sources, job.sources) &&
          sameJson(r.definitions, job.definitions)
        : !!job.legacy &&
          r.snapshot === undefined &&
          r.key === job.legacy.key &&
          sameJson(r.definitions, job.legacy.definitions)) &&
      r.context === job.context &&
      r.code === job.code &&
      sameJson(r.inputs, job.inputs) &&
      sameJson(r.bindings, job.bindings)
    );
  } catch {
    return false;
  }
}
export function acceptData(
  page: Page,
  a: Artifact,
  job: Job,
  raw: unknown,
  document?: FoundationDocument,
): Artifact {
  if (prepare(page, a, document).key !== job.key)
    throw Error("The model changed while Python was running.");
  return acceptCapturedData(a, job, raw);
}
/** Pure independent validation of a selected request; callers own currency/admission. */
export function acceptCapturedData(
  a: Artifact,
  job: Omit<Job, "legacy">,
  raw: unknown,
): Artifact {
  const page: Page = {
    regions: job.definitions,
    contexts: [{ id: job.context, label: "Captured", base: {}, overrides: {} }],
    active: job.context,
    links: job.dependencies,
    plots: [],
    layout: {},
    origin: { x: 0, y: 0 },
  };
  const data = raw as Data;
  if (
    !data ||
    !Array.isArray(data.points) ||
    data.points.length < 2 ||
    data.points.length > 501 ||
    !/^[a-f0-9]{64}$/.test(data.code_sha256) ||
    data.runtime?.adapter !==
      `bounded-python-sampler/${Math.max(1, ...job.definitions.map((r) => r.mathVersion ?? 1))}` ||
    typeof data.runtime.python !== "string"
  )
    throw Error("Unsupported Python result.");
  const { p, x, y } = names(page, a);
  const required = new Set([a.input, a.output, ...ancestors(p, a.output)]);
  const prepared = job.definitions
    .filter((r) => required.has(r.id))
    .map((r) => prepareCalculation(r.id, r.text, r.mathVersion ?? 1));
  const solvePoint = compileRowCalculation(prepared);
  const q = p.solved.values.get(x.name)!;
  let previous = -Infinity;
  for (const point of data.points) {
    if (
      !Array.isArray(point) ||
      point.length !== 2 ||
      !point.every(Number.isFinite) ||
      point[0] <= previous ||
      point[0] < a.low - 1e-12 ||
      point[0] > a.high + 1e-12
    )
      throw Error("Invalid sampled range.");
    previous = point[0];
    const evaluated = solvePoint({
      [x.name]: { ...q, value: point[0] },
    }).values.get(y.name);
    if (
      !evaluated ||
      Math.abs(scalar(evaluated) - point[1]) >
        1e-7 * Math.max(1, Math.abs(point[1]))
    )
      throw Error(
        "Python results differ from the authored model. Edit its equation to change engineering meaning.",
      );
  }
  if (
    Math.abs(data.points[0][0] - a.low) > 1e-10 ||
    Math.abs(data.points.at(-1)![0] - a.high) > 1e-10
  )
    throw Error(
      "Keep the declared sampling range; edit the request to change it.",
    );
  return {
    ...a,
    receipt: structuredClone({
      points: data.points,
      code_sha256: data.code_sha256,
      runtime: data.runtime,
      key: job.key,
      code: job.code,
      inputs: job.inputs,
      context: job.context,
      definitions: job.definitions,
      bindings: job.bindings,
      snapshot: job.snapshot,
      dependencies: job.dependencies,
      sources: job.sources,
      time: new Date().toISOString(),
    }),
  };
}
