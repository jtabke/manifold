/** Bring a pinned scalar model into the worksheet's own calculation language. */
import * as f from "@manifold/foundation";
import { parse, type MathSource, type Expression } from "../notebook/math.ts";
import { AUTHORED_MODEL, type AuthoredModel } from "./authoredModels.ts";
import { canvasResources, canvasSchemas } from "./canvasSchemas.ts";
import type { RegionSession } from "./document.ts";
import { sameJson } from "./immutableJson.ts";
import { inspectModel, modelReference } from "./modelCommands.ts";
import { modelFamilies } from "./modelFamilies.ts";

type Port = { id: string; label: string };
type Input = Port & { unit: string; value: number };
export type ComponentSource = {
  instance: string;
  name: string;
  revision: string;
  definition: string;
  definitionRevision: string;
  inputs: Input[];
  outputs: Port[];
  rows: MathSource[];
};

function literal(name: string, { value, unit }: Input) {
  // Keep compound units in one suffix, including scientific units such as A
  // that can also be variables. The scalar "1" must remain a plain number.
  const suffix =
    unit === "1" ? "" : /[*\/]/.test(unit) ? ` (${unit})` : " " + unit;
  return `${name} = ${value}${suffix}`;
}

export function componentSource(
  session: RegionSession,
  instance: string,
): ComponentSource {
  const { revision, definition, definitionRevision } = inspectModel(
    session,
    instance,
  );
  const document = session.document;
  // Resolve through the model adapter so linked inputs retain the same unit,
  // frame and condition checks as the model itself. Capture the current value.
  const inputs = Object.entries(definition.inputs).map(
    ([id, { label, node }]) => {
      const result = f.project(
        document,
        modelReference(document, instance, f.modelNode([], node)),
        canvasSchemas,
        canvasResources,
      );
      if (result.status !== "resolved")
        throw Error(`Cannot resolve ${label}: ${result.reason}`);
      f.assert(
        result.projection.type === "scalar",
        "A scalar input is required.",
      );
      f.scalar(result.projection.value);
      const { value, unit } = result.projection.value;
      return { id, label, value, unit };
    },
  );
  const byId = new Map(inputs.map((input) => [input.id, input]));
  let rows: MathSource[];
  if (definitionRevision.schema === AUTHORED_MODEL) {
    const { source } = definitionRevision.body as unknown as AuthoredModel;
    rows = source.rows.map((row) => {
      const input = byId.get(row.id);
      if (!input) return { ...row };
      const node = definition.nodes[definition.inputs[row.id].node];
      f.assert(node.kind === "input", "Expected a scalar model input.");
      // Preserve authored display units and notation when no override is needed.
      return input.value === node.default
        ? { ...row }
        : { ...row, text: literal(input.label, input) };
    });
  } else {
    // Match exact installed graphs. A label or port name alone cannot certify
    // that an arbitrary native method implements the corresponding equation.
    const spring = sameJson(definition, modelFamilies.spring.definition);
    f.assert(
      spring || sameJson(definition, modelFamilies.scale.definition),
      "Only authored models, Spring and Force scale have worksheet equations.",
    );
    const input = (id: string, name: string): MathSource => ({
      id,
      text: literal(name, byId.get(id)!),
      mathVersion: 3,
    });
    rows = [
      ...(spring
        ? [input("stiffness", "k"), input("displacement", "x")]
        : [input("load", "load"), input("factor", "gain")]),
      {
        id: "force",
        text: spring ? "F = k * x" : "F = load * gain",
        mathVersion: 3,
      },
    ];
  }
  return {
    instance,
    name: document.items.get(instance)!.label,
    revision: revision.id,
    definition: definitionRevision.item,
    definitionRevision: definitionRevision.id,
    inputs,
    outputs: Object.entries(definition.outputs).map(([id, { label }]) => ({
      id,
      label,
    })),
    rows,
  };
}

/** Rename symbols in source order, preserving units, functions and notation.
 * In "A + 2 A" the two identical tokens have different roles. The parsed
 * expression distinguishes them, even for implicit products and mixed versions. */
export function prefixComponentRows(
  source: ComponentSource,
  prefix: string,
): MathSource[] {
  f.assert(
    /^[A-Za-z_]\w*$/.test(prefix),
    "Choose a valid component symbol prefix.",
  );
  const rename = (name: string) => prefix + "_" + name;
  const statements = source.rows.map((row) =>
    parse(row.text, undefined, row.mathVersion),
  );
  const names = new Set(statements.map(({ name }) => name));
  return source.rows.map((row, index) => {
    const statement = statements[index];
    const tokens = [rename(statement.name)];
    function rewrite(e: Expression): Expression {
      if (e.kind === "number") return e;
      if (e.kind === "binary")
        return { ...e, left: rewrite(e.left), right: rewrite(e.right) };
      if (e.kind === "unary")
        return { ...e, expression: rewrite(e.expression) };
      const name =
        e.kind === "name" && names.has(e.name) ? rename(e.name) : e.name;
      tokens.push(name);
      if (e.kind === "call") return { ...e, args: e.args.map(rewrite) };
      return { ...e, name };
    }
    const expected = rewrite(statement.expression);
    let cursor = 0;
    const text = row.text.replace(
      /(?:\d*\.\d+|\d+(?:\.\d*)?)(?:[eE][+−-]?\d+)?|[A-Za-z_]\w*/g,
      (token, offset: number) => {
        if (/^[\d.]/.test(token)) return token;
        const name = tokens[cursor++];
        // 2x renamed to 2e3_x would be parsed as 2000 times _x.
        return name !== token && /[\d.]/.test(row.text[offset - 1])
          ? " " + name
          : name;
      },
    );
    const parsed = parse(text, undefined, row.mathVersion);
    f.assert(
      cursor === tokens.length &&
        parsed.name === tokens[0] &&
        sameJson(parsed.expression, expected),
      "Component prefix changes the meaning of an equation. Choose another prefix.",
    );
    return { ...row, text };
  });
}
