/** Public repository boundaries, checked independently of builds or local research. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const json = (path) => JSON.parse(readFileSync(resolve(root, path), "utf8"));
const inside = (path, dir) => path === dir || path.startsWith(dir + "/");

export function dependencyError(
  file,
  specifier,
  exports = [".", "./indexed-db"],
) {
  if (specifier.includes("node_modules/"))
    return "Import tools by package name";
  if (inside(file, "packages/foundation/src")) {
    if (!specifier.startsWith("."))
      return "Foundation runtime must have no external imports";
    const target = relative(root, resolve(root, dirname(file), specifier));
    if (!inside(target, "packages/foundation/src"))
      return "Foundation runtime must stay inside its package source";
  }
  if (inside(file, "apps/canvas")) {
    if (specifier.startsWith(".")) {
      const target = relative(root, resolve(root, dirname(file), specifier));
      if (inside(target, "packages") || inside(target, "experiments"))
        return "Use a declared public workspace package export";
    }
    if (
      specifier === "@manifold/foundation" ||
      specifier.startsWith("@manifold/foundation/")
    ) {
      const key =
        specifier === "@manifold/foundation"
          ? "."
          : "." + specifier.slice("@manifold/foundation".length);
      if (!exports.includes(key)) return "Undeclared foundation package export";
    }
    if (
      inside(file, "apps/canvas/src/regions/renderers") &&
      (specifier === "@manifold/foundation/indexed-db" ||
        /(?:^|\/)(canvasLocalStore|workspaceCodec|canvasBootstrap|canvasStorageBudget)(?:\.|$)/.test(
          specifier,
        ))
    ) {
      return "Renderers must use application ports, not durable storage or admission implementations";
    }
  }
}

export function imports(source, file) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const specs = [];
  function visit(node) {
    let spec;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
      spec = node.moduleSpecifier;
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
      spec = node.argument.literal;
    else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) &&
          node.expression.text === "require"))
    )
      spec = node.arguments[0];
    if (spec && ts.isStringLiteralLike(spec)) specs.push(spec.text);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return specs;
}

export function runtimeImports(source, file) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const specs = [];
  function visit(node) {
    let spec;
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const allNamedTypes =
        clause &&
        !clause.name &&
        clause.namedBindings &&
        ts.isNamedImports(clause.namedBindings) &&
        clause.namedBindings.elements.length > 0 &&
        clause.namedBindings.elements.every((el) => el.isTypeOnly);
      if (!clause?.isTypeOnly && !allNamedTypes) spec = node.moduleSpecifier;
    } else if (ts.isExportDeclaration(node)) {
      const allNamedTypes =
        node.exportClause &&
        ts.isNamedExports(node.exportClause) &&
        node.exportClause.elements.length > 0 &&
        node.exportClause.elements.every((el) => el.isTypeOnly);
      if (!node.isTypeOnly && !allNamedTypes) spec = node.moduleSpecifier;
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) &&
          node.expression.text === "require"))
    )
      spec = node.arguments[0];
    if (spec && ts.isStringLiteralLike(spec)) specs.push(spec.text);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return specs;
}

export function runtimeCycles(graph) {
  let index = 0;
  const indices = new Map(),
    low = new Map(),
    onStack = new Set(),
    stack = [],
    cycles = [];
  function visit(v) {
    indices.set(v, index);
    low.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!indices.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), indices.get(w)));
      }
    }
    if (low.get(v) === indices.get(v)) {
      const component = [];
      for (;;) {
        const w = stack.pop();
        onStack.delete(w);
        component.push(w);
        if (w === v) break;
      }
      if (component.length > 1) cycles.push(component.sort());
    }
  }
  for (const v of graph.keys()) if (!indices.has(v)) visit(v);
  return cycles;
}

function resolveLocalModule(from, specifier) {
  if (!specifier.startsWith(".")) return null;
  const base = resolve(root, dirname(from), specifier);
  for (const candidate of [base, base + ".ts", base + ".tsx", base + ".mjs"]) {
    if (existsSync(candidate) && statSync(candidate).isFile())
      return relative(root, candidate);
  }
  return null;
}

function files(dir) {
  return readdirSync(resolve(root, dir), { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const path = dir + "/" + entry.name;
      return entry.isDirectory()
        ? ["node_modules", "dist", "__pycache__"].includes(entry.name)
          ? []
          : files(path)
        : [path];
    });
}

/** Check the index against the actual ignore rules, including force-added private files. */
export function ignoredTrackedFiles(cwd = root) {
  const tracked = spawnSync("git", ["ls-files", "-z"], {
    cwd,
    encoding: "utf8",
  });
  if (tracked.error || tracked.status !== 0)
    throw tracked.error || Error(tracked.stderr);
  if (!tracked.stdout) return [];
  const ignored = spawnSync(
    "git",
    ["check-ignore", "--no-index", "--stdin", "-z"],
    {
      cwd,
      input: tracked.stdout,
      encoding: "utf8",
    },
  );
  if (ignored.error || ![0, 1].includes(ignored.status))
    throw ignored.error || Error(ignored.stderr);
  return ignored.stdout.split("\0").filter(Boolean);
}

function main() {
  const pkg = json("package.json"),
    foundation = json("packages/foundation/package.json"),
    canvas = json("apps/canvas/package.json"),
    lock = json("package-lock.json");
  assert.deepEqual(pkg.workspaces, [
    "apps/canvas",
    "apps/assistant",
    "packages/foundation",
    "packages/cli",
  ]);
  assert.equal(canvas.dependencies[foundation.name], foundation.version);
  for (const path of pkg.workspaces)
    assert.ok(lock.packages[path], `Missing locked workspace ${path}`);
  assert.equal(
    lock.packages["apps/canvas"].dependencies[foundation.name],
    foundation.version,
  );
  assert.equal(lock.packages["node_modules/@manifold/foundation"].link, true);
  const errors = [];
  let count = 0;
  for (const file of [
    ...files("apps/canvas"),
    ...files("apps/assistant"),
    ...files("packages/foundation"),
    ...files("packages/cli"),
    ...files("scripts"),
  ].filter((p) => /\.(?:mjs|tsx?)$/.test(p))) {
    for (const specifier of imports(
      readFileSync(resolve(root, file), "utf8"),
      file,
    )) {
      count++;
      const reason = dependencyError(
        file,
        specifier,
        Object.keys(foundation.exports),
      );
      if (reason) errors.push(`${file}: ${specifier}: ${reason}`);
    }
  }
  for (const file of ignoredTrackedFiles())
    errors.push(
      `${file}: ignored local/build artifacts must not be published; untrack rather than delete local copies`,
    );
  const graph = new Map();
  for (const file of [
    ...files("packages/foundation/src"),
    ...files("apps/canvas/src"),
  ].filter((p) => /\.(?:mjs|tsx?)$/.test(p))) {
    const deps = new Set();
    for (const specifier of runtimeImports(
      readFileSync(resolve(root, file), "utf8"),
      file,
    )) {
      const target = resolveLocalModule(file, specifier);
      if (target) deps.add(target);
    }
    graph.set(file, [...deps]);
  }
  for (const cycle of runtimeCycles(graph))
    errors.push(`Runtime circular dependency: ${cycle.join(" -> ")}`);
  assert.deepEqual(errors, [], errors.join("\n"));
  console.log(
    `Repository boundaries pass for ${count} imports; 0 runtime circular dependencies; no ignored local artifacts are tracked.`,
  );
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main();
