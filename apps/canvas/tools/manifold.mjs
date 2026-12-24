#!/usr/bin/env node
/** Local agent CLI: no server, prompts, network executor, or in-place writes. */
import { lstat, link, readdir, stat, unlink, open } from "node:fs/promises";
import { readBoundedText } from "./read-bounded.mjs";
import { resolve, dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  describePythonFile,
  openPythonModel,
  pythonModelFolder,
} from "./python-model.mjs";
import { openLiveModels } from "./python-model-live.mjs";

const help = `Manifold agent CLI (experimental, protocolVersion 1; Node 22.18+)
Usage: manifold <command> [workspace.json] [options]
  capabilities [--compact|--topic NAME|--operation OP]
                                       Discover operations and edit JSON schema (prefer --compact first, ~3.5 KB)
  create --output FILE                 Create an empty native workspace
  inspect FILE [--compact]             Inspect worksheet, models and result currency
  worksheet FILE [--region ID] [--compact]  Inspect worksheet source and derived values
  architecture FILE --problem ID [--routes FILE|--scenario ID] [--index N]
                                       Inspect ports and swaps, preview a route array or compare a scenario
  architecture FILE --problem ID --understand
                                       Trace goals and requirements through worksheet equations
  architecture FILE --problem ID --probe FILE
                                       Preview one input change {input,value} in base units across cases
  architecture FILE --problem ID --combination-options
                                       List design variables, bounds and combination search budgets
  architecture FILE --problem ID --combinations FILE
                                       Search for joint input changes meeting requirements and goal limits
  architecture FILE --problem ID --synthesize FILE
                                       Generate component paths for the saved goals and requirements
  architecture FILE --problem ID --search FILE
                                       Optimize across component combinations and report a shared Pareto frontier
  worksheet-components FILE            List reusable models, ports and compatible worksheet sources
  design-space FILE [--plot ID|--problem ID [--offset N --limit N] [--index N] [--case N|all]]
                                       Discover settings or query a saved design grid
  design-space FILE --problem ID --live-options | --live FILE [--discovery]
  design-space FILE --source ID [--source-options FILE] --live-options | --live FILE [--discovery]
  design-space FILE --problem ID --adaptive N [--stress] [--index K] [--reference K] [--selection I,J]
                                       Explore up to N designs, with optional --case, --offset and --limit
  design-space FILE --problem ID --adaptive N [--stress] --improvements [--expansion FRACTION] [--improvement-inputs ID,ID]
                                       Test changes to bounds or active deviations across all cases
  design-space FILE --problem ID --adaptive N [--stress] --levers [--lever-options FILE]
                                       Try additional worksheet inputs against saved goal limits
  study FILE [--request FILE] [--models FOLDER --allow-execution]
                                       Run unified multi-domain study (defaults to {gates:true})
  multi-fidelity FILE --request FILE --allow-execution [--output FILE]
                                       Run L0+L2 Trust-Region RBF multi-fidelity optimization (explicit execution required)
  dsl FILE --export [--include-ids] [--include-layout]
                                       Export workspace to deterministic Declarative System DSL
  dsl --from-dsl FILE --output FILE    Build a new native workspace from a System DSL file
  dsl FILE --patch FILE --output FILE  Patch a workspace from a System DSL file into a new candidate
  ci-check FILE [--min-yield PCT] [--yield-sigma PCT] [--yield-samples N] [--report FILE] [--format json|markdown]
                                       Verify gates and optional Monte Carlo yield on .manifold or .msys; exits 3 on fail
  check-model FILE.py|DECLARATION.json [--allow-execution] [--python PATH] [--yield-sigma PCT] [--min-yield PCT]
                                       Check a Python model: gates, corners, critique, flip and yield
  models FILE [--compact]              Discover models and public ports/requests
  model FILE --model ID [--compact]    Inspect one discovered model
  edit FILE --changes FILE --output FILE  Apply an atomic JSON edit batch
  canvas FILE [--request FILE]          Inspect canvas objects, layout, scenarios and live-canvas queries
  external FILE [--node ID] [--models FOLDER] [--allow-execution --output FILE]
                                       List external compute nodes, or run them (explicit execution required)
  validate FILE [--strict]              Report content issues; strict exits 3 if any
  diff BASELINE CANDIDATE               Compare worksheet, studies, scenarios and results
  compute FILE --request ID --output FILE [--timeout-ms N]
                                       Execute one discovered model request
All responses are JSON on stdout (--json is accepted). Errors go to stderr.
Discovery defaults to full JSON; --compact omits provenance trees and receipt keys.
Output files must not exist. No in-place writes or implicit artifact execution.
Exit codes: 0 success, 2 input/domain error, 3 validation issues, 4 compute failure,
5 filesystem error, 6 stale input, 124 timeout, 130 interrupted.
See docs/guides/agents.md for the workflow and docs/reference/cli.md for contracts.
`;
class CliError extends Error {
  constructor(code, message, exitCode = 2) {
    super(message);
    this.code = code;
    this.exitCode = exitCode;
  }
}
const fail = (message) => {
  throw new CliError("INVALID_ARGUMENT", message);
};
function parse(args) {
  const [command, ...rest] = args;
  const specs = {
    capabilities: ["compact", "topic", "operation"],
    create: ["output"],
    inspect: ["compact"],
    worksheet: ["region", "compact"],
    "worksheet-components": [],
    architecture: [
      "problem",
      "routes",
      "scenario",
      "index",
      "search",
      "synthesize",
      "understand",
      "probe",
      "combination-options",
      "combinations",
    ],
    "design-space": [
      "plot",
      "problem",
      "offset",
      "limit",
      "index",
      "case",
      "adaptive",
      "live",
      "source",
      "source-options",
      "live-options",
      "discovery",
      "stress",
      "improvements",
      "levers",
      "lever-options",
      "expansion",
      "improvement-inputs",
      "reference",
      "selection",
    ],
    models: ["compact"],
    model: ["model", "compact"],
    study: ["request", "models", "python", "timeout-ms", "allow-execution"],
    "multi-fidelity": ["request", "allow-execution", "output"],
    dsl: [
      "export",
      "include-ids",
      "include-layout",
      "from-dsl",
      "patch",
      "output",
    ],
    "ci-check": [
      "models",
      "python",
      "timeout-ms",
      "allow-execution",
      "min-yield",
      "yield-sigma",
      "yield-samples",
      "yield-seed",
      "report",
      "format",
    ],
    canvas: ["request"],
    "check-model": [
      "allow-execution",
      "function",
      "python",
      "timeout-ms",
      "max-evaluations",
      "min-yield",
      "yield-sigma",
      "yield-samples",
      "yield-seed",
      "report",
      "format",
    ],
    external: [
      "node",
      "models",
      "python",
      "allow-execution",
      "output",
      "timeout-ms",
    ],
    edit: ["changes", "output"],
    validate: ["strict"],
    diff: ["models", "python", "timeout-ms", "allow-execution"],
    compute: ["request", "output", "timeout-ms"],
  };
  if (!Object.hasOwn(specs, command ?? "")) fail("Unknown command; use --help");
  const options = Object.create(null),
    paths = [];
  for (let i = 0; i < rest.length; i++) {
    const value = rest[i];
    if (!value.startsWith("--")) {
      paths.push(value);
      continue;
    }
    const name = value.slice(2);
    if (
      !["json", ...specs[command]].includes(name) ||
      Object.hasOwn(options, name)
    )
      fail(`Unknown or duplicate option: ${value}`);
    if (
      [
        "json",
        "strict",
        "compact",
        "stress",
        "improvements",
        "levers",
        "live-options",
        "discovery",
        "understand",
        "combination-options",
        "export",
        "include-ids",
        "include-layout",
        "allow-execution",
      ].includes(name)
    )
      options[name] = true;
    else {
      if (!rest[i + 1] || rest[i + 1].startsWith("--"))
        fail(`Missing value for ${value}`);
      options[name] = rest[++i];
    }
  }
  if (command === "dsl") {
    const modes = ["export", "from-dsl", "patch"].filter((key) => options[key]);
    if (modes.length !== 1)
      fail(
        "dsl requires exactly one of --export, --from-dsl FILE, or --patch FILE",
      );
    if (options.export && options.output)
      fail("dsl --export does not accept --output");
    if (
      !options.export &&
      (options["include-ids"] || options["include-layout"])
    )
      fail("--include-ids and --include-layout require --export");
    if ((options["from-dsl"] || options.patch) && !options.output)
      fail("Missing --output");
  }
  const count =
    ["capabilities", "create"].includes(command) ||
    (command === "dsl" && options["from-dsl"])
      ? 0
      : command === "diff"
        ? 2
        : 1;
  if (paths.length !== count)
    fail(`${command} expects ${count} workspace path(s)`);
  const required = {
    architecture: ["problem"],
    create: ["output"],
    model: ["model"],
    edit: ["changes", "output"],
    compute: ["request", "output"],
  };
  for (const name of required[command] ?? [])
    if (!options[name]) fail(`Missing --${name}`);
  if (command === "architecture") {
    const reads = [
      "understand",
      "probe",
      "synthesize",
      "search",
      "combination-options",
      "combinations",
    ].filter((key) => options[key]);
    if (
      reads.length > 1 ||
      (reads.length &&
        (options.routes || options.scenario || options.index !== undefined))
    )
      fail(`Use --${reads[0]} separately from other architecture queries.`);
  }
  if (options.routes && options.scenario)
    fail("Choose --routes or --scenario.");
  if (options.discovery && !options.live)
    fail("--discovery requires --live FILE.");
  if (
    options.live ||
    options["live-options"] ||
    options.source ||
    options["source-options"]
  ) {
    const flag = options.live ? "live" : "live-options";
    const allowed = options.source
      ? ["source", "source-options", flag, "json"]
      : ["problem", flag, "json"];
    if (options.live) allowed.push("discovery");
    if (
      !options[flag] ||
      !(options.source || options.problem) ||
      Object.keys(options).some((key) => !allowed.includes(key))
    )
      fail(
        "Use --live FILE [--discovery] or --live-options with --problem or --source [--source-options FILE].",
      );
  }
  if (options.plot && options.problem) fail("Choose --plot or --problem.");
  if (options.stress && !options.adaptive) fail("--stress requires --adaptive");
  if (options.levers && !options.adaptive) fail("--levers requires --adaptive");
  if (options["lever-options"] && !options.levers)
    fail("--lever-options requires --levers");
  if (options.improvements && !options.adaptive)
    fail("--improvements requires --adaptive");
  for (const name of ["expansion", "improvement-inputs"])
    if (options[name] !== undefined && !options.improvements)
      fail(`--${name} requires --improvements`);
  if (options.expansion !== undefined) {
    if (
      !/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(options.expansion) ||
      !Number.isFinite(Number(options.expansion))
    )
      fail("--expansion expects a finite nonnegative fraction");
    options.expansion = Number(options.expansion);
  }
  if (options["improvement-inputs"] !== undefined)
    options["improvement-inputs"] = options["improvement-inputs"].split(",");
  if (options.adaptive && !options.problem)
    fail("--adaptive requires --problem");
  if ((options.reference || options.selection) && !options.adaptive)
    fail("--reference and --selection require --adaptive");
  if (options.selection) {
    if (!/^\d+(,\d+)*$/.test(options.selection))
      fail("--selection expects comma-separated adaptive sample indices");
    options.selection = options.selection.split(",").map(Number);
  }
  for (const name of [
    "offset",
    "limit",
    "index",
    "case",
    "adaptive",
    "reference",
  ]) {
    if (options[name] === undefined) continue;
    if (!options.plot && !options.problem)
      fail(`--${name} requires --plot or --problem`);
    if (name === "case" && options[name] === "all") continue;
    if (!/^\d+$/.test(options[name]))
      fail(
        `--${name} must be a nonnegative integer${name === "case" ? " or all" : ""}`,
      );
    options[name] = Number(options[name]);
  }
  if (
    options["timeout-ms"] !== undefined &&
    (!/^\d+$/.test(options["timeout-ms"]) ||
      !Number.isSafeInteger(Number(options["timeout-ms"])) ||
      Number(options["timeout-ms"]) < 1 ||
      Number(options["timeout-ms"]) > 2147483647)
  )
    fail("--timeout-ms must be an integer between 1 and 2147483647");
  if (options["max-evaluations"] !== undefined) {
    if (
      !/^\d{1,7}$/.test(options["max-evaluations"]) ||
      Number(options["max-evaluations"]) < 1
    )
      fail("--max-evaluations must be an integer between 1 and 9999999");
    options["max-evaluations"] = Number(options["max-evaluations"]);
  }
  if (command === "check-model" && !options["allow-execution"])
    for (const name of ["report", "format"])
      if (options[name]) fail(`--${name} requires --allow-execution`);
  if (command === "study" || command === "ci-check" || command === "diff") {
    if (options.models && !options["allow-execution"])
      fail("--models runs Python code and requires --allow-execution");
    for (const name of ["python", "timeout-ms"])
      if (options[name] && !options.models && !options["allow-execution"])
        fail(
          `--${name} requires --models or a project folder with --allow-execution`,
        );
  }
  if (command === "ci-check" || command === "check-model") {
    if (options.format !== undefined) {
      if (options.format !== "json" && options.format !== "markdown")
        fail("--format must be json or markdown");
      if (options.format === "markdown" && options.json)
        fail("Choose --format markdown or --json.");
    }
    if (options["min-yield"] !== undefined) {
      if (
        !/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(
          options["min-yield"],
        ) ||
        !Number.isFinite(Number(options["min-yield"])) ||
        Number(options["min-yield"]) < 0 ||
        Number(options["min-yield"]) > 100
      )
        fail("--min-yield must be a finite percentage in [0, 100]");
      options["min-yield"] = Number(options["min-yield"]);
    }
    if (options["yield-sigma"] !== undefined) {
      if (
        !/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(
          options["yield-sigma"],
        ) ||
        !Number.isFinite(Number(options["yield-sigma"])) ||
        Number(options["yield-sigma"]) <= 0 ||
        Number(options["yield-sigma"]) > 100
      )
        fail("--yield-sigma must be a finite percentage in (0, 100]");
      options["yield-sigma"] = Number(options["yield-sigma"]);
    }
    if (options["yield-samples"] !== undefined) {
      if (
        !/^\d+$/.test(options["yield-samples"]) ||
        !Number.isSafeInteger(Number(options["yield-samples"])) ||
        Number(options["yield-samples"]) < 10 ||
        Number(options["yield-samples"]) > 5000
      )
        fail("--yield-samples must be an integer between 10 and 5000");
      options["yield-samples"] = Number(options["yield-samples"]);
    }
    if (options["yield-seed"] !== undefined) {
      if (
        !/^\d+$/.test(options["yield-seed"]) ||
        !Number.isSafeInteger(Number(options["yield-seed"])) ||
        Number(options["yield-seed"]) > 2147483647
      )
        fail("--yield-seed must be an integer between 0 and 2147483647");
      options["yield-seed"] = Number(options["yield-seed"]);
    }
  }
  return { command, options, paths };
}
function designPreview({
  live,
  discovery,
  adaptive,
  stress,
  improvements,
  levers,
  expansion,
  "improvement-inputs": inputs,
  reference,
  selection,
  index,
  case: caseIndex,
}) {
  if (live !== undefined) return { live, ...(discovery && { discovery }) };
  if (adaptive !== undefined)
    return {
      adaptive: {
        budget: adaptive,
        selected: index,
        reference,
        selection,
        stress,
        ...(levers && { levers }),
        ...(improvements && {
          improvements:
            expansion === undefined && inputs === undefined
              ? true
              : { expansion, inputs },
        }),
      },
      caseIndex,
    };
  if (index !== undefined || caseIndex !== undefined)
    return { index, caseIndex };
}
async function absent(path) {
  try {
    await lstat(path);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  throw new CliError("OUTPUT_EXISTS", `Output already exists: ${path}`, 5);
}
async function publish(path, text, inputs, checkInterrupted, maxBytes) {
  const temporary = join(dirname(path), `.manifold-${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await open(temporary, "wx", 0o600);
    await handle.writeFile(text, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    for (const input of inputs) {
      const current = await readBoundedText(input.path, maxBytes).catch(
        (error) => {
          if (error.code === "FILE_TOO_LARGE") return undefined;
          throw error;
        },
      );
      if (current !== input.text)
        throw new CliError(
          "STALE_FILE",
          `Input changed during operation: ${input.path}`,
          6,
        );
    }
    checkInterrupted();
    // A same-filesystem hard link publishes complete bytes without replacing any target.
    await link(temporary, path);
  } finally {
    await handle?.close();
    await unlink(temporary).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}
function jsonFile(text, name) {
  try {
    return JSON.parse(text);
  } catch {
    throw new CliError("INVALID_JSON", `Invalid JSON: ${name}`);
  }
}
async function main() {
  if (
    !process.argv[2] ||
    process.argv.slice(2).some((arg) => arg === "--help" || arg === "-h")
  ) {
    process.stdout.write(help);
    return;
  }
  const { command, options, paths } = parse(process.argv.slice(2));
  const owners = [],
    inputs = [];
  let liveModels;
  let interrupted = false;
  const interrupt = () => {
    interrupted = true;
  };
  const checkInterrupted = () => {
    if (interrupted)
      throw new CliError("INTERRUPTED", "Operation interrupted", 130);
  };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    if (options.output) await absent(resolve(options.output));
    if (options.report) await absent(resolve(options.report));
    const [
      { MAX_CANVAS_FILE_BYTES },
      {
        createHeadlessWorkspace,
        createWorkspaceFromDsl,
        openHeadlessWorkspace,
        HeadlessError,
      },
      {
        ciCheckWorkspace,
        inspectWorkspace,
        summarizeWorkspace,
        summarizeWorksheet,
        editWorkspace,
        studyWorkspace,
        optimizeMultiFidelityWorkspace,
        exportWorkspaceDsl,
        validateWorkspace,
        compareWorkspaces,
      },
    ] = await Promise.all([
      import("../src/regions/app/canvasStorageBudget.ts"),
      import("../src/headless.ts"),
      import("../src/agent.ts"),
    ]);
    // Loaded by the commands that need them, so the others start faster.
    const canvasAgent = () => import("../src/agentCanvas.ts");
    const declaredModels = () => import("../src/regions/declaredModel.ts");
    async function readPlan(path) {
      return jsonFile(
        await readBoundedText(resolve(path), MAX_CANVAS_FILE_BYTES),
        path,
      );
    }
    async function resolveProjectInput(inputPath) {
      const resolved = resolve(inputPath);
      const info = await stat(resolved).catch(() => null);
      if (info?.isDirectory()) {
        const entries = await readdir(resolved);
        const msys = entries.includes("manifold.msys")
          ? "manifold.msys"
          : entries.filter((e) => e.endsWith(".msys")).sort()[0];
        if (!msys)
          throw new CliError(
            "INVALID_ARGUMENT",
            `Project folder "${resolved}" has no manifold.msys file.`,
          );
        const subModels = join(resolved, "models");
        const subInfo = await stat(subModels).catch(() => null);
        return {
          file: join(resolved, msys),
          isDsl: true,
          modelsDir: subInfo?.isDirectory() ? subModels : resolved,
          answerFile: entries.includes("answer.json")
            ? join(resolved, "answer.json")
            : undefined,
        };
      }
      const lower = resolved.toLowerCase();
      return {
        file: resolved,
        isDsl: lower.endsWith(".msys") || lower.endsWith(".dsl"),
        modelsDir: undefined,
        answerFile: undefined,
      };
    }
    const primaryInput =
      paths.length && command !== "check-model"
        ? await resolveProjectInput(paths[0])
        : undefined;
    if (
      (command === "study" || command === "ci-check" || command === "diff") &&
      options["allow-execution"] &&
      !options.models &&
      primaryInput?.modelsDir
    ) {
      options.models = primaryInput.modelsDir;
    }
    if (
      (command === "study" || command === "ci-check") &&
      options["allow-execution"] &&
      !options.models
    ) {
      fail("--allow-execution requires --models or a project folder");
    }
    async function load(path, allowDslFallback = false) {
      const target = await resolveProjectInput(path);
      const text = await readBoundedText(target.file, MAX_CANVAS_FILE_BYTES);
      inputs.push({ path: target.file, text });
      let workspace;
      if (target.isDsl) {
        workspace = createWorkspaceFromDsl(text);
      } else if (allowDslFallback) {
        let isJson = false;
        try {
          JSON.parse(text);
          isJson = true;
        } catch {
          isJson = false;
        }
        workspace = isJson
          ? await openHeadlessWorkspace(text)
          : createWorkspaceFromDsl(text);
      } else {
        workspace = await openHeadlessWorkspace(text);
      }
      if (target.answerFile) {
        const rawAnswer = JSON.parse(
          await readBoundedText(target.answerFile, 262_144),
        );
        const { editCanvasWorkspace } = await canvasAgent();
        editCanvasWorkspace(workspace, {
          expectedDocumentId: workspace.read().id,
          edits: [{ operation: "setAnswer", answer: rawAnswer }],
        });
      }
      owners.push(workspace);
      return workspace;
    }
    async function loadCiWorkspace(path) {
      return load(path, true);
    }
    if (options.models && command !== "external") {
      const { setLiveModelHost } = await import("../src/regions/liveModels.ts");
      liveModels = openLiveModels(options.models, {
        ...(options.python ? { python: options.python } : {}),
        ...(options["timeout-ms"] !== undefined
          ? { timeoutMs: Number(options["timeout-ms"]) }
          : {}),
      });
      setLiveModelHost(liveModels.host);
    }
    const workspace =
      paths.length && command !== "check-model"
        ? command === "ci-check"
          ? await loadCiWorkspace(paths[0])
          : await load(paths[0])
        : undefined;
    let data;
    switch (command) {
      case "capabilities":
        data = (await canvasAgent()).canvasAgentCapabilities({
          ...(options.compact ? { compact: true } : {}),
          ...(options.topic ? { topic: options.topic } : {}),
          ...(options.operation ? { operation: options.operation } : {}),
        });
        break;
      case "create": {
        const created = createHeadlessWorkspace();
        owners.push(created);
        data = inspectWorkspace(created);
        break;
      }
      case "inspect":
        data = options.compact
          ? summarizeWorkspace(workspace)
          : inspectWorkspace(workspace);
        break;
      case "worksheet": {
        data = options.compact
          ? summarizeWorksheet(workspace)
          : { documentId: workspace.read().id, ...workspace.worksheet() };
        if (options.region) {
          const region = data.regions.find(
            (region) => region.id === options.region,
          );
          if (!region)
            throw new HeadlessError(
              "ITEM_NOT_FOUND",
              "Worksheet region not found",
              { item: options.region },
            );
          data = { ...data, regions: [region] };
          if (data.liveViews)
            data.liveViews = data.liveViews.filter(
              (card) => card.id === region.id,
            );
        }
        break;
      }
      case "architecture": {
        const { problem, scenario, routes, search, synthesize } = options;
        const probe = options.probe ? await readPlan(options.probe) : undefined;
        if (
          options.probe &&
          (!probe || typeof probe !== "object" || Array.isArray(probe))
        )
          fail("Use --probe with a JSON object containing input and value.");
        const combinations = options.combinations
          ? await readPlan(options.combinations)
          : options["combination-options"];
        if (
          options.combinations &&
          (!combinations ||
            typeof combinations !== "object" ||
            Array.isArray(combinations))
        )
          fail(
            "Use --combinations with a JSON object containing a search budget.",
          );
        data = workspace.architecture({
          problem,
          ...(combinations !== undefined ? { combinations } : {}),
          ...(options.understand || options.probe
            ? { understanding: options.understand ?? probe }
            : {}),
          ...(synthesize ? { synthesis: await readPlan(synthesize) } : {}),
          ...(search ? { search: await readPlan(search) } : {}),
          ...(options.index !== undefined ? { index: options.index } : {}),
          ...(scenario ? { scenario } : {}),
          ...(routes ? { routes: await readPlan(routes) } : {}),
        });
        break;
      }
      case "worksheet-components":
        data = workspace.worksheetComponents();
        break;
      case "design-space":
        if (options["live-options"]) options.live = true;
        else if (options.live) {
          const plan = await readPlan(options.live);
          if (!plan || typeof plan !== "object" || Array.isArray(plan))
            fail("Use --live with a JSON object.");
          options.live = plan;
        }
        if (options["lever-options"]) {
          const plan = await readPlan(options["lever-options"]);
          if (!plan || typeof plan !== "object" || Array.isArray(plan))
            fail("Use --lever-options with a JSON object.");
          options.levers = plan;
        }
        data = workspace.designSpace(
          options.source
            ? {
                source: options.source,
                ...(options["source-options"]
                  ? { sourceOptions: await readPlan(options["source-options"]) }
                  : {}),
              }
            : options.problem
              ? { problem: options.problem }
              : options.plot,
          options.offset,
          options.limit,
          designPreview(options),
        );
        break;
      case "models":
        data = {
          documentId: workspace.read().id,
          ...(options.compact ? { view: "compact" } : {}),
          models: options.compact
            ? summarizeWorkspace(workspace).models
            : inspectWorkspace(workspace).models,
        };
        break;
      case "model": {
        const model = (
          options.compact
            ? summarizeWorkspace(workspace)
            : inspectWorkspace(workspace)
        ).models.find((model) => model.id === options.model);
        if (!model)
          throw new HeadlessError("ITEM_NOT_FOUND", "Model not found", {
            item: options.model,
          });
        data = options.compact ? { view: "compact", ...model } : model;
        break;
      }
      case "canvas":
        data = (await canvasAgent()).inspectCanvasWorkspace(
          workspace,
          options.request ? await readPlan(options.request) : {},
        );
        break;
      case "check-model": {
        const {
          checkDeclaredModel,
          modelCheckMarkdown,
          parseModelDeclaration,
        } = await declaredModels();
        const path = resolve(paths[0]);
        let plan;
        if (path.endsWith(".py")) {
          // Reads the file's own description. This does not run it.
          const models = await describePythonFile(path, options.python).catch(
            (error) => {
              throw new CliError("INVALID_DECLARATION", error.message);
            },
          );
          const names = Object.keys(models);
          const name =
            options.function ??
            (names.length === 1
              ? names[0]
              : names.includes("evaluate") && "evaluate");
          if (!models[name])
            throw new CliError(
              "INVALID_DECLARATION",
              names.length
                ? `Choose a model with --function: ${names.join(", ")}.`
                : "No function here has a number default for every input and returns a dict of results.",
            );
          plan = models[name];
        } else plan = await readPlan(path);
        let declaration;
        try {
          declaration = parseModelDeclaration(plan);
        } catch (error) {
          throw new CliError("INVALID_DECLARATION", error.message);
        }
        const file = resolve(dirname(path), declaration.file);
        if (!options["allow-execution"]) {
          data = {
            declaration: { ...declaration, file },
            // The form that addPythonModel accepts.
            source: plan,
            executed: false,
            next: `Review ${file}, then add --allow-execution to run it with your permissions.`,
          };
          break;
        }
        const running = await openPythonModel({
          file,
          functionName: declaration.function,
          python: options.python,
          ...(options["timeout-ms"] !== undefined
            ? { timeoutMs: Number(options["timeout-ms"]) }
            : {}),
        }).catch((error) => {
          throw new CliError("MODEL_FAILED", error.message, 4);
        });
        try {
          const yieldSigmaPct =
            options["yield-sigma"] ??
            (options["min-yield"] !== undefined ? 5 : undefined);
          const check = await checkDeclaredModel(
            declaration,
            async (calls) => {
              checkInterrupted();
              return running.evaluate(calls).catch((error) => {
                throw new CliError("MODEL_FAILED", error.message, 4);
              });
            },
            {
              ...(yieldSigmaPct !== undefined ? { yieldSigmaPct } : {}),
              ...(options["min-yield"] !== undefined
                ? { minYieldPct: options["min-yield"] }
                : {}),
              ...(options["yield-samples"] !== undefined
                ? { yieldSamples: options["yield-samples"] }
                : {}),
              ...(options["yield-seed"] !== undefined
                ? { yieldSeed: options["yield-seed"] }
                : {}),
              ...(options["max-evaluations"] !== undefined
                ? { maxEvaluations: options["max-evaluations"] }
                : {}),
            },
          );
          data = {
            source: running.source,
            ...check,
            markdown: modelCheckMarkdown(check, running.source),
          };
        } finally {
          running.close();
        }
        if (!data.pass) process.exitCode = 3;
        break;
      }
      case "external": {
        if (!options["allow-execution"]) {
          for (const name of ["output", "timeout-ms", "models", "python"])
            if (options[name]) fail(`--${name} requires --allow-execution`);
          const nodes = workspace.externalNodes();
          data = {
            documentId: workspace.read().id,
            nodes: options.node
              ? nodes.filter(
                  (n) => n.region === options.node || n.panel === options.node,
                )
              : nodes,
          };
          break;
        }
        if (!options.output) fail("Missing --output");
        const timeout =
          options["timeout-ms"] !== undefined
            ? { timeoutMs: Number(options["timeout-ms"]) }
            : {};
        const models =
          options.models &&
          pythonModelFolder(options.models, {
            ...timeout,
            ...(options.python ? { python: options.python } : {}),
          });
        try {
          data = await workspace.runExternalNodes({
            allowExecution: true,
            ...(options.node ? { nodes: [options.node] } : {}),
            ...timeout,
            ...(models ? { pythonModel: models.model } : {}),
          });
        } finally {
          await models?.close();
        }
        if (data.runs.some((r) => !["ok", "current"].includes(r.status)))
          process.exitCode = 4;
        break;
      }
      case "edit": {
        const path = resolve(options.changes),
          text = await readBoundedText(path, MAX_CANVAS_FILE_BYTES);
        inputs.push({ path, text });
        data = (await canvasAgent()).editCanvasWorkspace(
          workspace,
          jsonFile(text, path),
        );
        break;
      }
      case "study": {
        const request = options.request
          ? await readPlan(options.request)
          : { gates: true };
        data = studyWorkspace(workspace, request);
        break;
      }
      case "multi-fidelity": {
        if (!options.request) fail("Missing --request FILE");
        if (!options["allow-execution"])
          fail(
            "Explicit human execution opt-in (--allow-execution) is required for multi-fidelity L2 adapter runs.",
          );
        const rawReq = await readPlan(options.request);
        if (!rawReq || typeof rawReq !== "object" || Array.isArray(rawReq))
          fail("multi-fidelity --request must be a JSON object");
        const reqObj = {
          ...rawReq,
          l2Adapter: {
            ...(rawReq.l2Adapter && typeof rawReq.l2Adapter === "object"
              ? rawReq.l2Adapter
              : {}),
            allowExecution: true,
          },
        };
        data = await optimizeMultiFidelityWorkspace(workspace, reqObj);
        if (options.output && data.recommendedEdits?.length) {
          editWorkspace(workspace, {
            expectedDocumentId: workspace.read().id,
            edits: data.recommendedEdits.map((e) => ({
              operation: "updateEquation",
              region: e.region,
              text: e.text,
            })),
          });
        }
        break;
      }
      case "dsl": {
        if (options.export) {
          data = exportWorkspaceDsl(workspace, {
            ...(options["include-ids"] ? { includeIds: true } : {}),
            ...(options["include-layout"] ? { includeLayout: true } : {}),
          });
        } else if (options["from-dsl"]) {
          const dslPath = resolve(options["from-dsl"]);
          const dslText = await readBoundedText(dslPath, MAX_CANVAS_FILE_BYTES);
          inputs.push({ path: dslPath, text: dslText });
          const created = createWorkspaceFromDsl(dslText);
          owners.push(created);
          data = inspectWorkspace(created);
        } else if (options.patch) {
          const patchPath = resolve(options.patch);
          const patchText = await readBoundedText(
            patchPath,
            MAX_CANVAS_FILE_BYTES,
          );
          inputs.push({ path: patchPath, text: patchText });
          const patch = workspace.applyDslPatch(patchText, workspace.read().id);
          data = {
            documentId: workspace.read().id,
            patch,
          };
        }
        break;
      }
      case "validate":
        data = validateWorkspace(workspace);
        if (options.strict && !data.clean) process.exitCode = 3;
        break;
      case "ci-check": {
        const ciOptions = {
          ...(options["min-yield"] !== undefined
            ? { minYieldPct: options["min-yield"] }
            : {}),
          ...(options["yield-sigma"] !== undefined
            ? { yieldSigmaPct: options["yield-sigma"] }
            : {}),
          ...(options["yield-samples"] !== undefined
            ? { yieldSamples: options["yield-samples"] }
            : {}),
          ...(options["yield-seed"] !== undefined
            ? { yieldSeed: options["yield-seed"] }
            : {}),
        };
        data = ciCheckWorkspace(
          workspace,
          Object.keys(ciOptions).length ? ciOptions : undefined,
        );
        if (!data.pass) process.exitCode = 3;
        break;
      }
      case "diff": {
        const candidate = await load(paths[1]);
        const structural = compareWorkspaces(workspace, candidate);
        const beforeGates = studyWorkspace(workspace, { gates: true }).gates;
        const afterGates = studyWorkspace(candidate, { gates: true }).gates;
        const beforeByKey = new Map(
          beforeGates.gates.map((g) => [`${g.scenarioLabel}::${g.label}`, g]),
        );
        const afterByKey = new Map(
          afterGates.gates.map((g) => [`${g.scenarioLabel}::${g.label}`, g]),
        );
        const keys = [
          ...new Set([...beforeByKey.keys(), ...afterByKey.keys()]),
        ].sort();
        const gateDeltas = keys.map((key) => {
          const b = beforeByKey.get(key);
          const a = afterByKey.get(key);
          const beforeMargin = b && Number.isFinite(b.margin) ? b.margin : null;
          const afterMargin = a && Number.isFinite(a.margin) ? a.margin : null;
          const marginDelta =
            beforeMargin !== null && afterMargin !== null
              ? afterMargin - beforeMargin
              : null;
          const regression = !!(
            (b?.pass && a && !a.pass) ||
            (marginDelta !== null && marginDelta < -1e-9)
          );
          return {
            scenario: a?.scenarioLabel ?? b?.scenarioLabel ?? "Original",
            label: a?.label ?? b?.label ?? key,
            unit: a?.unit ?? b?.unit ?? "",
            beforePass: b ? b.pass : null,
            afterPass: a ? a.pass : null,
            beforeMargin,
            afterMargin,
            marginDelta,
            ...(a?.outOfRegime ? { outOfRegime: a.outOfRegime } : {}),
            regression,
          };
        });
        data = {
          ...structural,
          gates: {
            beforePass: beforeGates.pass,
            afterPass: afterGates.pass,
            regressions: gateDeltas.filter((g) => g.regression).length,
            deltas: gateDeltas,
          },
        };
        break;
      }
      case "compute": {
        const request = workspace
          .models()
          .flatMap((model) => model.requests)
          .find((request) => request.id === options.request);
        if (!request)
          throw new HeadlessError(
            "ITEM_NOT_FOUND",
            "Discover a model request with models or inspect before computing",
            { item: options.request },
          );
        const timeout = Number(options["timeout-ms"] ?? 60000);
        const deadline = performance.now() + timeout;
        const job = workspace.compute(request.reference);
        let timer, rejectInterrupt;
        const abort = new Promise((_, reject) => {
          rejectInterrupt = reject;
        });
        const onInterrupt = () => {
          job.cancel();
          rejectInterrupt(
            new CliError("INTERRUPTED", "Computation interrupted", 130),
          );
        };
        process.on("SIGINT", onInterrupt);
        process.on("SIGTERM", onInterrupt);
        timer = setTimeout(() => {
          job.cancel();
          rejectInterrupt(
            new CliError("TIMEOUT", "Computation timed out", 124),
          );
        }, timeout);
        try {
          if (interrupted) onInterrupt();
          const completion = await Promise.race([job.completion, abort]);
          // Native synchronous work can delay timer delivery; never publish a late result.
          if (performance.now() >= deadline) {
            job.cancel();
            throw new CliError("TIMEOUT", "Computation timed out", 124);
          }
          data = {
            documentId: workspace.read().id,
            request: request.id,
            completion:
              completion.status === "retained"
                ? {
                    status: completion.status,
                    receipt: {
                      id: completion.receipt.id,
                      key: completion.receipt.key,
                      outcome: completion.receipt.outcome,
                      physicalValidity: completion.receipt.physicalValidity,
                    },
                  }
                : completion,
          };
          if (
            completion.status !== "retained" ||
            completion.receipt.outcome.status !== "success"
          )
            process.exitCode = 4;
        } finally {
          clearTimeout(timer);
          process.off("SIGINT", onInterrupt);
          process.off("SIGTERM", onInterrupt);
        }
        break;
      }
    }
    checkInterrupted();
    if (options.output) {
      const output = resolve(options.output);
      await publish(
        output,
        owners[0].export(),
        inputs,
        checkInterrupted,
        MAX_CANVAS_FILE_BYTES,
      );
      data = { ...data, output };
    }
    if (options.report) {
      const reportPath = resolve(options.report);
      const markdownText = data.markdown.endsWith("\n")
        ? data.markdown
        : data.markdown + "\n";
      await publish(
        reportPath,
        markdownText,
        inputs,
        checkInterrupted,
        MAX_CANVAS_FILE_BYTES,
      );
      data = { ...data, report: reportPath };
    }
    if (options.format === "markdown") {
      process.stdout.write(
        data.markdown.endsWith("\n") ? data.markdown : data.markdown + "\n",
      );
    } else {
      process.stdout.write(
        JSON.stringify({ protocolVersion: 1, ...data }) + "\n",
      );
    }
  } finally {
    await liveModels?.close();
    for (const owner of owners) owner.dispose();
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
}
try {
  await main();
} catch (error) {
  const isHeadless =
    error?.name === "HeadlessError" && typeof error?.toJSON === "function";
  process.exitCode =
    error instanceof CliError
      ? error.exitCode
      : isHeadless
        ? error.code === "STALE_DOCUMENT"
          ? 6
          : 2
        : error.code === "FILE_TOO_LARGE"
          ? 2
          : 5;
  process.stderr.write(
    JSON.stringify({
      protocolVersion: 1,
      error: isHeadless
        ? error.toJSON()
        : { code: error.code ?? "IO_ERROR", message: error.message },
    }) + "\n",
  );
}
