/** Edit validation, target/alias resolution, and transaction execution for assistant canvas edits. */
import { freeze, json, reference, type Json } from "@manifold/foundation";
import { editWorkspace } from "../agent.ts";
import { bindLiveWorkspace } from "../headless.ts";
import {
  definitions,
  worksheetModelIds,
  worksheetModelName,
  type AssistantCanvasPort,
} from "./assistantCanvasSchemas.ts";
import { quickDesignSpace } from "./canvasSearchEdits.ts";
import type { IndexedAnalysis } from "./indexedAnalysisSchema.ts";
import {
  resolveArchitectureRoutes,
  resolveSystemSpec,
} from "./architectureQuery.ts";
import type { IndexedMetric } from "./indexedMetricSchema.ts";
import type { IndexedSelection } from "./indexedSelection.ts";
import type { IndexedCsvView } from "./indexedCsv.ts";
import type { PreparedExtracts } from "./assistantIndexedCsv.ts";
import {
  resolveLiveView,
  replaceLiveView,
  selectLiveRow,
} from "./assistantLiveViews.ts";
import { branchSearch, resolveBranchSearch } from "./searchBranch.ts";
import { applyGoal } from "./goalSeek.ts";
import {
  saveInvestigation,
  removeInvestigation,
  type SavedInvestigation,
} from "./savedInvestigations.ts";
import {
  resolveDesignSpace,
  resolveDesignStress,
  resolveLiveRequest,
  resolveDiscoveryView,
  resolveProblemInputs,
  resolveProblemLimits,
  keepProblemDesign,
  keepProblemPoint,
  pinDesignSpace,
  setDesignSpace,
  keepDesignPoint,
} from "./designSpaceEdits.ts";
import { saveDiscovery, removeDiscovery } from "./savedDiscovery.ts";
import {
  saveEngineeringProblem,
  removeEngineeringProblem,
} from "./engineeringProblems.ts";
import type { Study } from "./investigations.ts";
import type { Point, RegionSession } from "./document.ts";
import {
  createDrawing,
  drawings,
  editDrawings,
  deleteDrawings,
  validateMark,
  type Mark,
} from "./drawing.ts";
import {
  referenceImages,
  createReferenceImage,
  editReferenceImage,
  deleteReferenceImages,
  type AttachedStroke,
  type CreateReferenceImageInput,
  type ReferenceImage,
  type ReferenceImageLens,
  type ReferenceImageMimeType,
} from "./referenceImages.ts";
import { applyCanvasPatch } from "./objectRegistry.ts";
import {
  derivations,
  createDerivation,
  refreshDerivation,
  deleteDerivations,
} from "./derivations.ts";
import {
  addBlockVariant,
  createSystemBlock,
  createSystemWire,
  deleteSystemBlocks,
  deleteSystemDesigns,
  deleteSystemWires,
  editSystemBlock,
  saveSystemDesign,
  systemBlocks,
  systemDesigns,
  systemWires,
  type BlockPort,
  type BlockVariant,
} from "./systemBlocks.ts";
import type { PlotView } from "./plotView.ts";
import type { CsvVisualization } from "./visualization.ts";
import { planWorkspace } from "./workspaceLayout.ts";
import {
  MODEL_EXTERIORS,
  MODEL_ICONS,
  MODEL_SHAPES,
  type ModelAppearancePatch,
  modelParent,
  worksheetMemberId,
} from "./models.ts";
import { exteriorNeedsSource } from "./modelExteriorView.ts";
import { positions } from "./pageLayout.ts";
import { insertCalculationRow } from "./calculationEntry.ts";
import { arrangeCalculation, setCalculationGroup } from "./calculationGroup.ts";
import { readCsv } from "./dataSources.ts";
import {
  resolveConservationNetworkRefs,
  type ConservationNetworkSpec,
} from "./conservationPorts.ts";
import { resolveSymbolReferenceStrict } from "./systemDslSymbols.ts";
import {
  answerDisplayUnits,
  resolveAnswer,
  validateAnswer,
} from "./answerPage.ts";
import { parseModelDeclaration } from "./declaredModel.ts";
import { addPythonModel, rebindPythonModel } from "./pythonModel.ts";
import { deleteSelection } from "./selectionOperations.ts";
import { isResponseColor } from "./responsePlot.ts";
import { createModelAnalysis } from "./modelAnalysisCommands.ts";
import {
  validateFormatChange,
  isEquationDisplayMode,
  isEquationWidth,
} from "./equationDisplay.ts";

export function workspacePlan(
  session: RegionSession,
  request: Record<string, unknown>,
  inspect?: AssistantCanvasPort["inspect"],
  resolve: (value: unknown) => string = text,
) {
  const scope =
    request.scope === undefined ? undefined : resolve(request.scope);
  const width = request.width;
  if (width !== undefined && typeof width !== "number")
    throw Error("Use a numeric workspace width in canvas pixels.");
  return planWorkspace(session, { scope, width, context: inspect?.() });
}

export function goalCoordinate(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw Error("Use a finite goal coordinate in base units.");
  return value;
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected an object");
  return value as Record<string, unknown>;
}
export function fields(
  value: Record<string, unknown>,
  allowed: readonly string[],
) {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw Error("Unknown canvas edit field");
}
export function text(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 160)
    throw Error("Expected a bounded object ID");
  return value;
}
export function choice<T extends string>(
  choices: readonly T[],
  value: unknown,
  name: string,
): T {
  const selected = choices.find((option) => option === value);
  if (!selected) throw Error(`Choose a valid ${name}.`);
  return selected;
}

function modelName(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > worksheetModelName.maxLength
  )
    throw Error("Choose a worksheet model name of 1–80 characters.");
  return value.trim();
}
function modelAppearance(
  edit: Record<string, unknown>,
  target: (value: unknown) => string,
): ModelAppearancePatch {
  const patch: ModelAppearancePatch = {};
  if (Object.hasOwn(edit, "exterior")) {
    const view = object(edit.exterior);
    const kind = choice(MODEL_EXTERIORS, view.kind, "worksheet model exterior");
    if (exteriorNeedsSource(kind)) {
      fields(view, ["kind", "source"]);
      patch.exterior = { kind, source: target(view.source) };
    } else {
      fields(view, ["kind"]);
      patch.exterior = { kind };
    }
  }
  if (Object.hasOwn(edit, "icon"))
    patch.icon = choice(MODEL_ICONS, edit.icon, "model icon");
  if (Object.hasOwn(edit, "shape"))
    patch.shape = choice(MODEL_SHAPES, edit.shape, "model shape");
  for (const key of ["primaryOutput", "exploreInput"] as const)
    if (Object.hasOwn(edit, key))
      patch[key] = edit[key] === null ? null : target(edit[key]);
  if (!Object.keys(patch).length)
    throw Error("Choose at least one worksheet model appearance change.");
  return patch;
}
function at(value: unknown): Point {
  const p = object(value);
  fields(p, ["x", "y"]);
  if (
    typeof p.x !== "number" ||
    typeof p.y !== "number" ||
    !Number.isFinite(p.x + p.y) ||
    Math.abs(p.x) > 1e6 ||
    Math.abs(p.y) > 1e6
  )
    throw Error("Expected canvas coordinates within ±1,000,000");
  return { x: p.x, y: p.y };
}
function drawingMark(
  value: unknown,
  session: RegionSession,
  target: (value: unknown) => string,
): Mark {
  json(value);
  const raw = object(structuredClone(value));
  for (const field of ["start", "end"])
    if (raw[field] !== null) {
      const anchor = object(raw[field]);
      fields(anchor, ["drawing", "u", "v"]);
      raw[field] = {
        target: reference(session.document.document, target(anchor.drawing)),
        u: anchor.u,
        v: anchor.v,
      };
    }
  const data = raw as Json;
  validateMark(data);
  if (data.points.length > 512)
    throw Error("Assistant drawings support at most 512 points");
  return data;
}

function resolveBindings(raw: unknown, target: (value: unknown) => string) {
  return Object.fromEntries(
    Object.entries(object(raw)).map(([port, id]) => [port, target(id)]),
  );
}

type ResolvedDataBinding = { region: string; panel?: string; port: string };

function resolveDataBindings(
  raw: unknown,
  target: (value: unknown) => string,
  allowNull: true,
): Record<string, ResolvedDataBinding | null>;
function resolveDataBindings(
  raw: unknown,
  target: (value: unknown) => string,
  allowNull?: false,
): Record<string, ResolvedDataBinding>;
function resolveDataBindings(
  raw: unknown,
  target: (value: unknown) => string,
  allowNull = false,
): Record<string, ResolvedDataBinding | null> {
  return Object.fromEntries(
    Object.entries(object(raw)).map(([port, entry]) => {
      if (allowNull && entry === null) return [port, null];
      const ref = object(entry);
      return [
        port,
        {
          region: target(ref.region),
          ...(ref.panel === undefined ? {} : { panel: text(ref.panel) }),
          port: text(ref.port),
        },
      ];
    }),
  );
}

function registerPortAliases(
  aliases: Map<string, string>,
  rawAlias: unknown,
  ports: { inputs: Record<string, string>; outputs: Record<string, string> },
) {
  if (typeof rawAlias !== "string" || !rawAlias.trim()) return;
  const prefixAlias = rawAlias.trim();
  for (const [sym, rid] of Object.entries(ports.inputs))
    aliases.set(`${prefixAlias}.inputs.${sym}`, rid);
  for (const [sym, rid] of Object.entries(ports.outputs))
    aliases.set(`${prefixAlias}.outputs.${sym}`, rid);
}

function resolveModelScope(
  session: RegionSession,
  rawScope: unknown,
  target: (value: unknown) => string,
) {
  const scope = rawScope === undefined ? undefined : target(rawScope);
  if (scope && !session.state.models?.some((m) => m.id === scope))
    throw Error("Choose an existing worksheet model scope.");
  return scope;
}

function canvasObjectIds(session: RegionSession): Set<string> {
  const page = session.state;
  const ids = new Set<string>(Object.keys(positions(page)));
  for (const model of page.models ?? []) ids.add(model.id);
  for (const [id] of session.document.views.entries()) ids.add(id);
  for (const artifact of session.artifacts) {
    ids.add(artifact.id);
    for (const view of artifact.views || []) ids.add(view.id);
  }
  for (const tool of session.scene.tools) ids.add(tool.id);
  return ids;
}

/** Called only within a RegionSession staging owner; no new state or mutation engine. */
export function editCanvas(
  session: RegionSession,
  payload: unknown,
  inspect?: AssistantCanvasPort["inspect"],
  extracts?: PreparedExtracts,
  /** Creations from earlier edits of the same transaction. */
  known?: ReadonlyMap<string, string>,
) {
  json(payload);
  const batch = object(payload);
  fields(batch, ["expectedDocumentId", "edits"]);
  if (batch.expectedDocumentId !== session.document.id)
    throw Error("Canvas changed; inspect it again before proposing edits");
  if (
    !Array.isArray(batch.edits) ||
    !batch.edits.length ||
    batch.edits.length > 50
  )
    throw Error("Expected 1–50 edits");
  const aliases = new Map<string, string>(known);
  let cachedDoc: RegionSession["document"] | undefined;
  let cachedKnownIds: Set<string> | undefined;
  let cachedViewsByItem: Map<string, string[]> | undefined;
  const knownObjects = () => {
    if (
      cachedDoc !== session.document ||
      !cachedKnownIds ||
      !cachedViewsByItem
    ) {
      cachedDoc = session.document;
      cachedKnownIds = canvasObjectIds(session);
      cachedViewsByItem = new Map();
      for (const [viewId, view] of session.document.views.entries()) {
        const list = cachedViewsByItem.get(view.reference.item);
        if (list) list.push(viewId);
        else cachedViewsByItem.set(view.reference.item, [viewId]);
      }
    }
    return { ids: cachedKnownIds, viewsByItem: cachedViewsByItem };
  };
  const representation = (id: string) => {
    const { ids, viewsByItem } = knownObjects();
    if (ids.has(id)) return id;
    const choices = viewsByItem.get(id);
    if (!choices || choices.length !== 1)
      throw Error("Expected one known representation ID");
    return choices[0];
  };
  const target = (value: unknown) => {
    const id = text(value);
    if (id.startsWith("@"))
      return resolveSymbolReferenceStrict(session.state, id);
    return id.startsWith("$")
      ? aliases.get(id.slice(1)) ||
          (() => {
            throw Error("Unknown or forward creation alias");
          })()
      : id;
  };
  const indexedSpec = (value: unknown) => {
    const analysis = object(value) as IndexedAnalysis;
    const { join, model } = analysis;
    return {
      ...analysis,
      ...(join && { join: { ...join, source: target(join.source) } }),
      ...(model && {
        model: {
          ...model,
          input: target(model.input),
          output: target(model.output),
        },
      }),
    };
  };
  const extraLines = (value: unknown) => {
    if (!Array.isArray(value)) throw Error("Expected an array of output IDs.");
    return value.map(target);
  };
  const modelIds = (value: unknown) => {
    if (!Array.isArray(value) || value.length > worksheetModelIds.maxItems)
      throw Error("Expected a list of up to 256 worksheet IDs.");
    return value.map(target);
  };
  for (const raw of batch.edits) {
    const edit = object(raw);
    const operation = text(edit.operation);
    const definition = definitions[operation as keyof typeof definitions];
    if (!Object.hasOwn(definitions, operation)) {
      const editor = bindLiveWorkspace(session);
      try {
        const resolved = { ...edit };
        if (operation === "setSystemGraph") {
          resolved.problem = target(edit.problem);
          resolved.spec = resolveSystemSpec(edit.spec, target);
        }
        if (operation === "saveArchitecture") {
          resolved.problem = target(edit.problem);
          resolved.routes = resolveArchitectureRoutes(
            edit.routes,
            target,
            edit.inputs !== undefined,
          );
          if (edit.inputs !== undefined)
            resolved.inputs = resolveProblemInputs(edit.inputs, target);
        }
        if (operation === "selectScenario")
          resolved.scenario = target(edit.scenario);
        for (const field of ["region", "model", "instance"])
          if (resolved[field] !== undefined)
            resolved[field] = target(resolved[field]);
        if (
          operation === "insertWorksheetComponent" &&
          resolved.bindings !== undefined
        )
          resolved.bindings = resolveBindings(resolved.bindings, target);
        const result = editWorkspace(editor, {
          expectedDocumentId: session.document.id,
          edits: [resolved],
        });
        for (const [name, id] of Object.entries(result.aliases)) {
          if (aliases.has(name)) throw Error("Duplicate creation alias");
          aliases.set(name, id);
        }
      } finally {
        editor.dispose();
      }
      continue;
    }
    fields(edit, ["operation", ...Object.keys(definition.properties)]);
    for (const required of definition.required)
      if (!Object.hasOwn(edit, required)) throw Error(`Missing ${required}`);
    let created: string | undefined;
    if (operation === "saveScenario") {
      if (typeof edit.name !== "string" || !Array.isArray(edit.inputs))
        throw Error("Choose a scenario name and assigned inputs.");
      const inputs = edit.inputs.map((value) => {
        const input = object(value);
        fields(input, ["region", "text"]);
        if (typeof input.text !== "string" || input.text.length > 5000)
          throw Error("Choose a valid input assignment.");
        return { region: target(input.region), text: input.text };
      });
      if (edit.inherit !== undefined && typeof edit.inherit !== "boolean")
        throw Error("Use true or false for inherit.");
      session.saveScenario(edit.name, inputs, {
        inherit: edit.inherit === true,
      });
    } else if (operation === "inheritScenario") {
      session.inheritScenario(text(edit.scenario));
    } else if (operation === "promoteScenario")
      session.promoteScenario(text(edit.scenario));
    else if (operation === "defineMeasurement") {
      const dataset = target(edit.dataset);
      const data = session.state.regions.find((r) => r.id === dataset)?.data;
      if (!data) throw Error("Unknown measurement dataset.");
      if (typeof edit.row !== "number" || !Number.isInteger(edit.row))
        throw Error("Choose a 1-based data row from this dataset.");
      const column = readCsv(data).headers.indexOf(text(edit.column));
      const unit = text(edit.unit);
      if (!unit.trim()) throw Error("Use 1 for dimensionless measurements.");
      created = session.quantityFromCell(
        dataset,
        edit.row - 1,
        column,
        text(edit.name),
        unit,
        at(edit.at),
      );
    } else if (operation === "createDrawing")
      created = createDrawing(
        session,
        drawingMark(edit.mark, session, target),
        at(edit.at),
      );
    else if (operation === "updateDrawing" || operation === "deleteDrawing") {
      const entry = drawings(session.document).find(
        (entry) => entry.id === target(edit.drawing),
      );
      if (!entry) throw Error("Unknown drawing object");
      if (operation === "updateDrawing")
        editDrawings(session, [
          { entry, mark: drawingMark(edit.mark, session, target) },
        ]);
      else deleteDrawings(session, [entry.id]);
    } else if (operation === "addReferenceImage") {
      const image: CreateReferenceImageInput = {
        name: text(edit.name),
        mimeType: edit.mimeType as ReferenceImageMimeType,
        data: text(edit.data),
        naturalWidth: edit.naturalWidth as number,
        naturalHeight: edit.naturalHeight as number,
        width: edit.width as number,
        height: edit.height as number,
        ...(edit.opacity !== undefined
          ? { opacity: edit.opacity as number }
          : {}),
        ...(edit.locked !== undefined
          ? { locked: edit.locked as boolean }
          : {}),
        ...(edit.note !== undefined && edit.note !== ""
          ? { note: edit.note as string }
          : {}),
      };
      created = createReferenceImage(session, image, at(edit.at));
    } else if (
      operation === "updateReferenceImage" ||
      operation === "deleteReferenceImage"
    ) {
      const entry = referenceImages(session.document).find(
        (item) => item.id === target(edit.image),
      );
      if (!entry) throw Error("Unknown reference image");
      if (operation === "deleteReferenceImage")
        deleteReferenceImages(session, [entry.id]);
      else {
        const imagePatch: Partial<
          Omit<ReferenceImage, "document" | "assetId">
        > = {};
        if (edit.name !== undefined) imagePatch.name = text(edit.name);
        if (edit.width !== undefined) imagePatch.width = edit.width as number;
        if (edit.height !== undefined)
          imagePatch.height = edit.height as number;
        if (edit.opacity !== undefined)
          imagePatch.opacity = edit.opacity as number;
        if (edit.locked !== undefined)
          imagePatch.locked = edit.locked as boolean;
        if (edit.note !== undefined) imagePatch.note = edit.note as string;
        if (edit.lens !== undefined)
          imagePatch.lens = edit.lens as ReferenceImageLens;
        const nextAt = edit.at !== undefined ? at(edit.at) : undefined;
        if (!Object.keys(imagePatch).length && !nextAt)
          throw Error(
            "Provide at least one field to update on the reference image",
          );
        editReferenceImage(session, entry, {
          ...(Object.keys(imagePatch).length ? { image: imagePatch } : {}),
          ...(nextAt ? { at: nextAt } : {}),
        });
      }
    } else if (operation === "canvasPatch") {
      applyCanvasPatch(session, {
        target: target(edit.target),
        ...(edit.patch !== undefined ? { patch: object(edit.patch) } : {}),
        ...(edit.addStroke !== undefined
          ? { addStroke: edit.addStroke as unknown as AttachedStroke }
          : {}),
        ...(edit.clearMarkup !== undefined
          ? { clearMarkup: Boolean(edit.clearMarkup) }
          : {}),
      });
    } else if (operation === "recordDerivation") {
      if (!Array.isArray(edit.sources) || !Array.isArray(edit.targets))
        throw Error("recordDerivation requires sources and targets arrays");
      const sourceIds = edit.sources.map((id) => target(id));
      const targetIds = edit.targets.map((id) => target(id));
      const intent = text(edit.intent);
      const summary =
        edit.summary !== undefined ? String(edit.summary) : undefined;
      if (edit.derivation !== undefined) {
        const existing = derivations(session.document).find(
          (item) => item.id === target(edit.derivation),
        );
        if (!existing) throw Error("Unknown derivation");
        refreshDerivation(session, existing, {
          sourceIds,
          targetIds,
          intent,
          summary,
        });
      } else {
        created = createDerivation(session, {
          sourceIds,
          targetIds,
          intent,
          summary,
        });
      }
    } else if (operation === "deleteDerivation") {
      const existing = derivations(session.document).find(
        (item) => item.id === target(edit.derivation),
      );
      if (!existing) throw Error("Unknown derivation");
      deleteDerivations(session, [existing.id]);
    } else if (operation === "canvasSystem") {
      const action = text(edit.action);
      if (action === "addBlock") {
        const variants = (edit.variants as BlockVariant[] | undefined) ?? [
          {
            id: "v1",
            name: "Baseline",
            fidelity: "budget",
            lines: [],
          },
        ];
        created = createSystemBlock(
          session,
          {
            name: text(edit.name),
            width: typeof edit.width === "number" ? edit.width : 280,
            height: typeof edit.height === "number" ? edit.height : 190,
            ports: (edit.ports as BlockPort[] | undefined) ?? [],
            variants,
            activeVariant:
              edit.activeVariant !== undefined
                ? text(edit.activeVariant)
                : variants[0].id,
          },
          edit.at !== undefined ? at(edit.at) : { x: 120, y: 120 },
        );
      } else if (action === "updateBlock") {
        const entry = systemBlocks(session.document).find(
          (b) => b.id === target(edit.block),
        );
        if (!entry) throw Error("Unknown system block");
        const blockPatch: Record<string, unknown> = {};
        if (edit.name !== undefined) blockPatch.name = text(edit.name);
        if (edit.width !== undefined) blockPatch.width = edit.width as number;
        if (edit.height !== undefined)
          blockPatch.height = edit.height as number;
        if (edit.ports !== undefined) blockPatch.ports = edit.ports;
        if (edit.variants !== undefined) blockPatch.variants = edit.variants;
        if (edit.activeVariant !== undefined)
          blockPatch.activeVariant = text(edit.activeVariant);
        editSystemBlock(session, entry, {
          ...(Object.keys(blockPatch).length ? { block: blockPatch } : {}),
          ...(edit.at !== undefined ? { at: at(edit.at) } : {}),
        });
      } else if (action === "addVariant") {
        const entry = systemBlocks(session.document).find(
          (b) => b.id === target(edit.block),
        );
        if (!entry) throw Error("Unknown system block");
        addBlockVariant(
          session,
          entry,
          edit.variant as unknown as BlockVariant,
          edit.activate !== false,
        );
      } else if (action === "deleteBlock") {
        const id = target(edit.block);
        if (!systemBlocks(session.document).some((b) => b.id === id))
          throw Error("Unknown system block");
        deleteSystemBlocks(session, [id]);
      } else if (action === "connectWire") {
        created = createSystemWire(session, {
          fromBlock: target(edit.fromBlock),
          fromPort: text(edit.fromPort),
          toBlock: target(edit.toBlock),
          toPort: text(edit.toPort),
          ...(edit.label !== undefined ? { label: text(edit.label) } : {}),
        });
      } else if (action === "deleteWire") {
        const id = target(edit.wire);
        if (!systemWires(session.document).some((w) => w.id === id))
          throw Error("Unknown system wire");
        deleteSystemWires(session, [id]);
      } else if (action === "saveDesign") {
        const rawSelections = edit.selections
          ? object(edit.selections)
          : undefined;
        const resolvedSelections = rawSelections
          ? Object.fromEntries(
              Object.entries(rawSelections).map(([k, v]) => [
                target(k),
                text(v),
              ]),
            )
          : undefined;
        created = saveSystemDesign(session, {
          ...(edit.design !== undefined ? { id: target(edit.design) } : {}),
          name: text(edit.name),
          ...(resolvedSelections ? { selections: resolvedSelections } : {}),
          ...(edit.note !== undefined ? { note: String(edit.note) } : {}),
        });
      } else if (action === "deleteDesign") {
        const id = target(edit.design);
        if (!systemDesigns(session.document).some((d) => d.id === id))
          throw Error("Unknown system design");
        deleteSystemDesigns(session, [id]);
      } else {
        throw Error(`Unknown canvasSystem action "${action}"`);
      }
    } else if (operation === "organizeWorkspace") {
      const plan = workspacePlan(session, edit, inspect, target);
      session.applyWorkspaceLayout(plan.placements);
    } else if (operation === "placeObjects") {
      if (
        !Array.isArray(edit.placements) ||
        !edit.placements.length ||
        edit.placements.length > 128
      )
        throw Error("Expected 1–128 placements");
      const placements: Record<string, Point> = Object.create(null);
      for (const raw of edit.placements) {
        const placement = object(raw);
        fields(placement, ["id", "at"]);
        const id = representation(target(placement.id));
        if (Object.hasOwn(placements, id))
          throw Error("Unknown or duplicate representation ID");
        placements[id] = at(placement.at);
      }
      session.arrange(placements);
      const place = <T extends { id: string; at: Point }>(entry: T): T =>
        placements[entry.id] ? { ...entry, at: placements[entry.id] } : entry;
      session.setArtifacts((items) =>
        items.map((artifact) => ({
          ...place(artifact),
          ...(artifact.views ? { views: artifact.views.map(place) } : {}),
        })),
      );
      session.setScene((scene) => ({
        ...scene,
        tools: scene.tools.map(place),
      }));
    } else if (operation === "insertCalculationRow") {
      insertCalculationRow(session, {
        after: target(edit.after),
        region: target(edit.region),
      });
    } else if (operation === "arrangeCalculation") {
      if (!Array.isArray(edit.members))
        throw Error("Expected equation members.");
      arrangeCalculation(session, edit.members.map(target), inspect?.());
    } else if (operation === "setCalculationGroup") {
      setCalculationGroup(
        session,
        target(edit.group),
        edit.calculation,
        edit.name,
        edit.collapsed,
      );
    } else if (operation === "groupObjects") {
      const groupName = edit.name;
      const groupLayout = edit.layout;
      if (
        typeof groupName !== "string" ||
        !groupName.trim() ||
        groupName.length > 80 ||
        (groupLayout !== "row" && groupLayout !== "stack") ||
        !Array.isArray(edit.members) ||
        edit.members.length < 2 ||
        edit.members.length > 128
      )
        throw Error(
          "Expected a named row/stack group of 2–128 representations",
        );
      const members = edit.members.map((id) => representation(target(id)));
      const { tools } = session.scene;
      const owners = new Set(
        members.map((id) =>
          modelParent(
            session.state,
            worksheetMemberId(id, session.artifacts, tools),
          ),
        ),
      );
      if (owners.size !== 1)
        throw Error("Choose group members from one working scope.");
      if (
        new Set(members).size !== members.length ||
        members.some((id) =>
          session.scene.groups.some((group) => group.members.includes(id)),
        )
      )
        throw Error(
          "Group members must be known, distinct, ungrouped representations",
        );
      session.setScene((scene) => ({
        ...scene,
        groups: [
          ...scene.groups,
          {
            id: `group-${crypto.randomUUID()}`,
            name: groupName,
            members,
            layout: groupLayout,
            auto: false,
          },
        ],
      }));
    } else if (operation === "ungroupObjects") {
      const id = target(edit.group);
      if (!session.scene.groups.some((group) => group.id === id))
        throw Error("Unknown group");
      session.setScene((scene) => ({
        ...scene,
        groups: scene.groups.filter((group) => group.id !== id),
      }));
    } else if (operation === "createModelFromPlot") {
      created = session.createModelFromPlot(target(edit.plot), {
        name: edit.name === undefined ? undefined : modelName(edit.name),
        inputs: edit.inputs === undefined ? undefined : modelIds(edit.inputs),
        outputs:
          edit.outputs === undefined ? undefined : modelIds(edit.outputs),
        at: edit.at === undefined ? undefined : at(edit.at),
      });
    } else if (operation === "createWorksheetModel") {
      if (edit.folded !== undefined && typeof edit.folded !== "boolean")
        throw Error("Choose true or false for folded.");
      created = `model-${crypto.randomUUID()}`;
      session.createWorksheetModel(
        {
          id: created,
          name: modelName(edit.name),
          members: modelIds(edit.members),
          inputs: modelIds(edit.inputs),
          outputs: modelIds(edit.outputs),
          ...(edit.folded ? { presentation: { folded: true } } : {}),
        },
        edit.at === undefined ? undefined : at(edit.at),
      );
    } else if (operation === "setWorksheetModelAppearance") {
      session.styleModel(target(edit.model), modelAppearance(edit, target));
    } else if (operation === "setWorksheetModelFolded") {
      if (typeof edit.folded !== "boolean")
        throw Error("Choose true or false for folded.");
      session.setWorksheetModelFolded(target(edit.model), edit.folded);
    } else if (operation === "setModelVariants") {
      if (!Array.isArray(edit.variants))
        throw Error("Provide an array of subsystem variants.");
      const variants = edit.variants.map((item) => {
        const v = object(item);
        const eqObj = object(v.equations);
        const equations: Record<string, string> = {};
        for (const [k, val] of Object.entries(eqObj)) {
          if (typeof val !== "string" || !val.trim() || val.length > 5000)
            throw Error("Choose a variant equation of 1–5000 characters.");
          equations[target(k)] = val;
        }
        return {
          id: text(v.id),
          name: text(v.name),
          ...(v.description !== undefined
            ? { description: text(v.description) }
            : {}),
          equations,
        };
      });
      session.setModelVariants(
        target(edit.model),
        variants,
        edit.activeVariant === undefined ? undefined : text(edit.activeVariant),
      );
    } else if (operation === "switchModelVariant") {
      session.switchModelVariant(target(edit.model), text(edit.variant));
    } else if (operation === "instantiatePhysicsBlock") {
      const bindings =
        edit.bindings !== undefined
          ? resolveBindings(edit.bindings, target)
          : undefined;
      const res = session.instantiatePhysicsBlock({
        templateId: text(edit.templateId),
        ...(edit.prefix !== undefined ? { prefix: text(edit.prefix) } : {}),
        ...(edit.name !== undefined ? { name: text(edit.name) } : {}),
        ...(edit.at !== undefined ? { at: at(edit.at) } : {}),
        ...(bindings ? { bindings } : {}),
      });
      created = res.modelId;
      registerPortAliases(aliases, edit.as, res);
    } else if (operation === "duplicateScopedModel") {
      const res = session.duplicateScopedModel({
        modelId: target(edit.model),
        ...(edit.prefix !== undefined ? { prefix: text(edit.prefix) } : {}),
        ...(edit.name !== undefined ? { name: text(edit.name) } : {}),
        ...(edit.at !== undefined ? { at: at(edit.at) } : {}),
      });
      created = res.modelId;
      registerPortAliases(aliases, edit.as, res);
    } else if (operation === "tidyCanvas") {
      session.tidyCanvas();
    } else if (operation === "createCurveFromCsv") {
      const col = (val: unknown) => {
        if (typeof val === "number" && Number.isInteger(val) && val >= 0)
          return val;
        if (typeof val === "string" && val.trim()) return val.trim();
        throw Error("Choose a CSV column name or non-negative column index.");
      };
      const res = session.createCurveFromCsv({
        datasetId: target(edit.datasetId),
        xColumn: col(edit.xColumn),
        yColumn: col(edit.yColumn),
        inputId: target(edit.inputId),
        ...(edit.outputName !== undefined
          ? { outputName: text(edit.outputName) }
          : {}),
        ...(edit.xUnit !== undefined ? { xUnit: text(edit.xUnit) } : {}),
        ...(edit.yUnit !== undefined ? { yUnit: text(edit.yUnit) } : {}),
        ...(typeof edit.maxKnots === "number"
          ? { maxKnots: edit.maxKnots }
          : {}),
        ...(edit.at !== undefined ? { at: at(edit.at) } : {}),
      });
      created = res.regionId;
    } else if (operation === "quickDesignSpace") {
      const res = quickDesignSpace(session, {
        ...(edit.source !== undefined ? { source: target(edit.source) } : {}),
        ...(edit.name !== undefined ? { name: text(edit.name) } : {}),
        ...(edit.at !== undefined ? { at: at(edit.at) } : {}),
      });
      created = res.viewId;
      if (typeof edit.as === "string" && edit.as.trim()) {
        aliases.set(`${edit.as.trim()}.problem`, res.problemId);
      }
    } else if (operation === "setSizingClosure") {
      created = session.setSizingClosure({
        ...(edit.id !== undefined ? { id: target(edit.id) } : {}),
        ...(edit.name !== undefined ? { name: text(edit.name) } : {}),
        inputId: target(edit.inputId),
        targetId: target(edit.targetId),
        ...(typeof edit.tolerance === "number"
          ? { tolerance: edit.tolerance }
          : {}),
        ...(typeof edit.maxIterations === "number"
          ? { maxIterations: edit.maxIterations }
          : {}),
        ...(typeof edit.damping === "number" ? { damping: edit.damping } : {}),
        ...(typeof edit.enabled === "boolean" ? { enabled: edit.enabled } : {}),
      });
    } else if (operation === "removeSizingClosure") {
      session.removeSizingClosure(target(edit.id));
    } else if (operation === "createAnalysis") {
      created = createModelAnalysis(
        session,
        target(edit.model),
        {
          input: text(edit.input),
          output: text(edit.output),
          low: edit.low as number,
          high: edit.high as number,
          points: edit.points as number,
        },
        at(edit.at),
      );
    } else if (operation === "createPlot") {
      created = session.addPlot(
        target(edit.output),
        target(edit.input),
        Object.hasOwn(edit, "extraOutputs")
          ? extraLines(edit.extraOutputs)
          : [],
      );
      if (edit.at !== undefined) session.arrange({ [created]: at(edit.at) });
    } else if (operation === "applyGoal") {
      applyGoal(
        session,
        target(edit.plot),
        goalCoordinate(edit.target),
        goalCoordinate(edit.near),
      );
    } else if (operation === "branchSearch") {
      created = branchSearch(
        session,
        resolveBranchSearch(edit, target),
        inspect?.(),
      );
    } else if (operation === "setAnswer") {
      if (edit.answer === null) session.setAnswer(null);
      else {
        // Check the shape before following any reference in it.
        validateAnswer(session.state, edit.answer, true);
        session.setAnswer(resolveAnswer(edit.answer, target));
        // The working then reads in the same units as the answer.
        for (const [id, unit] of Object.entries(
          answerDisplayUnits(session.state),
        ))
          session.setResultDisplayUnit(id, unit);
      }
    } else if (operation === "addPythonModel") {
      const bindings =
        edit.bindings !== undefined
          ? resolveBindings(edit.bindings, target)
          : undefined;
      const dataBindings =
        edit.dataBindings !== undefined
          ? resolveDataBindings(edit.dataBindings, target)
          : undefined;
      created = addPythonModel(session, {
        model: text(edit.model),
        declaration: parseModelDeclaration(edit.declaration),
        ...(edit.prefix === undefined ? {} : { prefix: text(edit.prefix) }),
        ...(edit.title === undefined ? {} : { title: text(edit.title) }),
        ...(bindings ? { bindings } : {}),
        ...(dataBindings ? { dataBindings } : {}),
        ...(edit.at === undefined ? {} : { at: at(edit.at) }),
        scope: resolveModelScope(session, edit.scope, target),
      }).view;
    } else if (operation === "rebindPythonModel") {
      const bindings =
        edit.bindings !== undefined
          ? resolveBindings(edit.bindings, target)
          : undefined;
      const dataBindings =
        edit.dataBindings !== undefined
          ? resolveDataBindings(edit.dataBindings, target, true)
          : undefined;
      rebindPythonModel(session, {
        region: target(edit.region),
        ...(edit.panel === undefined ? {} : { panel: text(edit.panel) }),
        ...(bindings ? { bindings } : {}),
        ...(dataBindings ? { dataBindings } : {}),
      });
    } else if (operation === "createLiveView") {
      const scope = resolveModelScope(session, edit.scope, target);
      created = session.createLiveView(
        resolveLiveView(edit.view, target),
        edit.at === undefined ? undefined : at(edit.at),
        scope,
      );
    } else if (operation === "setLiveView") {
      const id = target(edit.id);
      session.setLiveView(
        id,
        replaceLiveView(
          session.state,
          id,
          resolveLiveView(edit.view, target),
          edit.preserveSelection,
        ),
      );
    } else if (operation === "selectLiveRow") {
      const id = target(edit.id);
      session.setLiveView(
        id,
        selectLiveRow(
          session.state,
          id,
          edit.panel === undefined ? undefined : text(edit.panel),
          edit.row,
        ),
      );
    } else if (operation === "setDesignSpace") {
      setDesignSpace(
        session,
        target(edit.plot),
        resolveDesignSpace(edit.space, target),
      );
    } else if (operation === "pinDesignSpace") {
      created = pinDesignSpace(
        session,
        target(edit.plot),
        edit.readings === undefined ? [] : extraLines(edit.readings),
        edit.at === undefined ? undefined : at(edit.at),
      );
    } else if (operation === "saveEngineeringProblem") {
      if (edit.id !== undefined && edit.as !== undefined)
        throw Error("Only new problems can declare a creation alias.");
      const space = resolveDesignSpace(edit.space, target);
      if (!space)
        throw Error("Provide the complete engineering problem settings.");
      created = saveEngineeringProblem(session, {
        ...(edit.id !== undefined ? { id: target(edit.id) } : {}),
        name: text(edit.name),
        space,
        ...(edit.stress === undefined
          ? {}
          : { stress: resolveDesignStress(edit.stress, target) }),
        ...(edit.limits !== undefined
          ? { limits: resolveProblemLimits(edit.limits, target) }
          : {}),
      });
    } else if (operation === "saveDiscovery") {
      if (edit.id !== undefined && edit.as !== undefined)
        throw Error("Only new discoveries can declare a creation alias.");
      created = saveDiscovery(session, {
        problem: target(edit.problem),
        ...(edit.id !== undefined ? { id: target(edit.id) } : {}),
        name: text(edit.name),
        live: resolveLiveRequest(edit.live, target),
        ...(edit.view !== undefined && {
          view: resolveDiscoveryView(edit.view, target),
        }),
      });
    } else if (operation === "removeDiscovery") {
      removeDiscovery(session, target(edit.problem), target(edit.id));
    } else if (operation === "removeEngineeringProblem") {
      removeEngineeringProblem(session, target(edit.id));
    } else if (operation === "keepProblemDesign") {
      keepProblemDesign(
        session,
        target(edit.problem),
        resolveProblemInputs(edit.inputs, target),
        text(edit.name),
        edit.stress as boolean | undefined,
      );
    } else if (operation === "keepDesignPoint") {
      const named = Object.hasOwn(edit, "problem");
      if (named === Object.hasOwn(edit, "plot"))
        throw Error("Choose one problem or plot ID.");
      const keep = named ? keepProblemPoint : keepDesignPoint;
      keep(
        session,
        target(named ? edit.problem : edit.plot),
        edit.index as number,
        text(edit.name),
      );
    } else if (operation === "saveInvestigation") {
      if (
        typeof edit.name !== "string" ||
        (edit.note !== undefined && typeof edit.note !== "string") ||
        !Array.isArray(edit.ids)
      )
        throw Error(
          "Choose an investigation name, optional note and saved designs.",
        );
      const request = object(edit.request) as SavedInvestigation["request"];
      saveInvestigation(session, {
        ...(edit.id !== undefined ? { id: text(edit.id) } : {}),
        name: edit.name,
        ...(edit.note !== undefined ? { note: edit.note } : {}),
        ids: edit.ids.map(text),
        request: { ...request, plot: target(request.plot) },
      });
    } else if (operation === "removeInvestigation") {
      removeInvestigation(session, text(edit.id));
    } else if (operation === "setInvestigation") {
      if (edit.study && Object.hasOwn(edit.study, "investigations"))
        throw Error(
          "Use saveInvestigation or removeInvestigation for named investigations.",
        );
      session.setInvestigation(target(edit.source), edit.study as Study | null);
    } else if (operation === "setIndexedAnalysis") {
      session.setIndexedAnalysis(
        target(edit.dataset),
        edit.analysis === null ? null : indexedSpec(edit.analysis),
      );
    } else if (operation === "applyIndexedFit") {
      session.applyIndexedFit(target(edit.dataset), text(edit.previewId));
    } else if (operation === "bindIndexedQuantity") {
      if (typeof edit.name !== "string")
        throw Error("Choose a worksheet quantity name.");
      created = session.bindIndexedQuantity(
        target(edit.dataset),
        edit.name,
        object(edit.metric) as IndexedMetric,
        edit.at === undefined ? undefined : at(edit.at),
      );
    } else if (operation === "setIndexedMetric") {
      session.setIndexedMetric(
        target(edit.region),
        object(edit.metric) as IndexedMetric,
      );
    } else if (operation === "addLinkedAnalysis") {
      created = session.addLinkedAnalysis(
        target(edit.dataset),
        edit.analysis === undefined ? undefined : indexedSpec(edit.analysis),
        edit.at === undefined ? undefined : at(edit.at),
      );
    } else if (operation === "setIndexedSelection") {
      session.setIndexedSelection(
        target(edit.dataset),
        edit.selection === null
          ? null
          : (object(edit.selection) as IndexedSelection),
      );
    } else if (operation === "unlinkIndexedAnalysis") {
      session.unlinkIndexedAnalysis(target(edit.dataset));
    } else if (operation === "setIndexedCsvView") {
      session.setIndexedCsvView(
        target(edit.dataset),
        edit.view === null ? null : (object(edit.view) as IndexedCsvView),
      );
    } else if (operation === "extractIndexedCsv") {
      const extracted = extracts?.get(edit);
      const source = session.state.regions.find(
        (r) => r.id === edit.dataset,
      )?.indexedCsv;
      if (!extracted || !source || extracted.origin?.digest !== source.digest)
        throw Error("The indexed CSV changed. Inspect the source again.");
      const scope = resolveModelScope(session, edit.scope, target);
      created = session.importData(
        extracted.name,
        extracted.csv,
        at(edit.at),
        scope,
        extracted.origin,
      );
    } else if (operation === "setCsvView") {
      session.setCsvView(
        target(edit.dataset),
        edit.view === null ? null : (object(edit.view) as CsvVisualization),
      );
    } else if (operation === "configurePlot") {
      // Resolve stable IDs first. The same domain validator used by the editor
      // checks every view field, including nested keys and measurement units.
      const view = edit.view === null ? null : { ...object(edit.view) };
      if (view && Object.hasOwn(view, "marks")) {
        const entries = Object.entries(object(view.marks)).map(
          ([key, mark]) => [target(key), mark] as const,
        );
        if (new Set(entries.map(([id]) => id)).size !== entries.length)
          throw Error("Choose one mark for each plotted output.");
        view.marks = Object.fromEntries(entries);
      }
      if (view && Object.hasOwn(view, "measurements")) {
        const source = object(view.measurements);
        view.measurements = { ...source, dataset: target(source.dataset) };
      }
      session.configurePlot(target(edit.plot), {
        low: edit.low as number,
        high: edit.high as number,
        extraOutputs: extraLines(edit.extraOutputs),
        view: view as PlotView | null,
      });
    } else if (operation === "setPlotOutputs") {
      session.setPlotOutputs(target(edit.plot), extraLines(edit.extraOutputs));
    } else if (operation === "setPlotMathFolded") {
      if (typeof edit.folded !== "boolean")
        throw Error("Choose true or false for folded.");
      session.setPlotMathFolded(target(edit.plot), edit.folded);
    } else if (operation === "setPlotLineColor") {
      if (edit.color !== null && !isResponseColor(edit.color))
        throw Error("Use a six-digit hex color, or null to reset.");
      session.setPlotLineColor(
        target(edit.plot),
        target(edit.output),
        edit.color,
      );
    } else if (operation === "deleteObjects") {
      if (!Array.isArray(edit.ids) || !edit.ids.length || edit.ids.length > 128)
        throw Error("Choose 1–128 objects to delete.");
      const ids = edit.ids.map(target);
      if (new Set(ids).size !== ids.length)
        throw Error("Choose distinct object IDs.");
      deleteSelection(session, ids);
    } else if (operation === "deletePlot") {
      session.deletePlot(target(edit.plot));
    } else if (operation === "setEquationDisplay") {
      const { mode, width, unit, numberFormat, worksheetFormat } = edit;
      validateFormatChange(numberFormat);
      validateFormatChange(worksheetFormat);
      if (mode !== undefined && !isEquationDisplayMode(mode))
        throw Error("Choose a valid equation display mode.");
      if (width !== undefined && width !== null && !isEquationWidth(width))
        throw Error("Choose a whole width from 120 to 1100, or Auto.");
      if (unit !== undefined && typeof unit !== "string")
        throw Error(
          "Use a display unit string, or an empty string for Automatic.",
        );
      session.setEquationDisplay(target(edit.region), {
        mode,
        width,
        unit,
        numberFormat,
        worksheetFormat,
      });
    } else if (operation === "setResultDisplayUnit") {
      if (typeof edit.unit !== "string" || edit.unit.length > 60)
        throw Error(
          "Use a display unit up to 60 characters, or an empty string for Automatic.",
        );
      session.setResultDisplayUnit(target(edit.region), edit.unit);
    } else if (operation === "setQuantitySpec") {
      if (
        edit.quantity !== null &&
        (!edit.quantity ||
          typeof edit.quantity !== "object" ||
          Array.isArray(edit.quantity))
      ) {
        throw Error("Specify a quantity metadata object or null.");
      }
      session.setQuantitySpec(target(edit.region), edit.quantity);
    } else if (operation === "setConservationNetwork") {
      const rawNet = edit.network as ConservationNetworkSpec;
      if (!rawNet || typeof rawNet !== "object" || Array.isArray(rawNet))
        throw Error("Specify a conservation network specification object.");
      const resolvedNet = Array.isArray(rawNet.components)
        ? resolveConservationNetworkRefs(rawNet, target)
        : rawNet;
      created = session.setConservationNetwork(resolvedNet);
    } else if (operation === "removeConservationNetwork") {
      session.removeConservationNetwork(target(edit.id));
    }
    if (edit.as !== undefined) {
      const name = text(edit.as);
      if (
        !created ||
        !/^[A-Za-z][A-Za-z0-9_-]*$/.test(name) ||
        aliases.has(name)
      )
        throw Error("Invalid or duplicate creation alias");
      aliases.set(name, created);
    }
  }
  return freeze({ aliases: Object.fromEntries(aliases) });
}
