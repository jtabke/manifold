/** Compare an approved Python model block against measured bench test CSV data.
 *
 * Reads a CSV table on the canvas, matches input and measured-output columns (with
 * optional `[unit]` header suffixes), evaluates the model across every valid row in
 * one batch, and reports RMSE, signed bias (predicted - measured), worst-case row
 * discrepancy, and any physics regime breaches encountered on real test points. */
import { readCsv } from "./dataSources.ts";
import { numericCell } from "./csvNumber.ts";
import type { ModelCall, ModelHost } from "./declaredModel.ts";
import type { Page } from "./document.ts";
import type { ExternalComputeNodeSpec } from "./externalComputeNode.ts";
import {
  modelDataInputs,
  modelInputs,
  pythonModelNode,
} from "./pythonModel.ts";
import { fromModel, toModel } from "./pythonModelUnits.ts";
import { project } from "./worksheetProjection.ts";

export type BenchPair = Readonly<{
  row: number;
  measured: number;
  predicted: number;
  error: number;
}>;

export type BenchOutputSummary = Readonly<{
  output: string;
  column: string;
  unit: string;
  count: number;
  rmse: number;
  bias: number;
  maxAbsError: number;
  worstRow: number;
  pairs: readonly BenchPair[];
}>;

export type BenchVerificationResult = Readonly<{
  csvRegion: string;
  csvName: string;
  rowsEvaluated: number;
  skippedRows: number;
  matchedInputs: Readonly<Record<string, string>>;
  outputs: readonly BenchOutputSummary[];
  regimeBreaches: number;
  firstRegimeBreach?: string;
}>;

const HEADER_UNIT = /^(.*?)\s*(?:\[([^\]]+)\]|\(([^)]+)\))\s*$/;

function parseHeader(raw: string): { key: string; unit: string } {
  const m = HEADER_UNIT.exec(raw.trim());
  const base = (m ? m[1] : raw).trim().toLowerCase().replace(/\s+/g, "_");
  const unit = (m?.[2] ?? m?.[3] ?? "").trim();
  return { key: base, unit };
}

function convertCell(value: number, fromUnit: string, toUnit: string): number {
  if (!fromUnit || !toUnit || fromUnit === toUnit) return value;
  const si = fromModel(value, fromUnit);
  return toModel(si, toUnit);
}

/** Verify a Python block against a CSV dataset region on the canvas. */
export async function verifyPythonAgainstCsv(
  page: Page,
  spec: ExternalComputeNodeSpec,
  csvRegionId: string,
  host: ModelHost,
  options: {
    /** Explicit port -> CSV column header overrides. */
    columnMap?: Readonly<Record<string, string>>;
  } = {},
): Promise<BenchVerificationResult> {
  const node = pythonModelNode(spec);
  if (!node) throw Error("Select a Python model block to verify.");
  const region = page.regions.find((r) => r.id === csvRegionId);
  if (!region?.data)
    throw Error(`Unknown CSV dataset region "${csvRegionId}".`);
  const table = readCsv(region.data);
  const p = project(page);
  const baseInputs = modelInputs(page, spec);
  if (!baseInputs)
    throw Error(
      "Resolve all inputs on the Python block before comparing bench data.",
    );
  const baseDataInputs = modelDataInputs(page, spec);

  const parsedHeaders = table.headers.map((header, index) => ({
    header,
    index,
    ...parseHeader(header),
  }));
  const findCol = (
    port: string,
    symbol: string | undefined,
    extraAliases: readonly string[] = [],
  ) => {
    const explicit = options.columnMap?.[port];
    if (explicit) {
      const hit = parsedHeaders.find((h) => h.header === explicit);
      if (!hit)
        throw Error(
          `Column "${explicit}" was not found in ${region.data!.name}.`,
        );
      return hit;
    }
    const candidates = new Set(
      [port, symbol, ...extraAliases]
        .filter((s): s is string => !!s)
        .map((s) => s.toLowerCase()),
    );
    return parsedHeaders.find((h) => candidates.has(h.key));
  };

  const inputCols: {
    port: string;
    colIndex: number;
    header: string;
    csvUnit: string;
    modelUnit: string;
  }[] = [];
  for (const [port, id] of Object.entries(spec.inputBindings)) {
    const sym = p.statements.get(id)?.name;
    const hit = findCol(port, sym);
    if (hit) {
      inputCols.push({
        port,
        colIndex: hit.index,
        header: hit.header,
        csvUnit: hit.unit,
        modelUnit: node.units[port] ?? "",
      });
    }
  }

  const outputCols: {
    port: string;
    colIndex: number;
    header: string;
    csvUnit: string;
    modelUnit: string;
  }[] = [];
  for (const [port, id] of Object.entries(spec.outputBindings)) {
    const sym = p.statements.get(id)?.name;
    const aliases = [
      `${port}_meas`,
      `meas_${port}`,
      `measured_${port}`,
      `${port}_bench`,
      ...(sym ? [`${sym}_meas`, `measured_${sym}`] : []),
    ];
    const hit = findCol(port, sym, aliases);
    if (hit) {
      outputCols.push({
        port,
        colIndex: hit.index,
        header: hit.header,
        csvUnit: hit.unit,
        modelUnit: node.units[port] ?? "",
      });
    }
  }

  if (!outputCols.length)
    throw Error(
      `No column in ${region.data.name} matched an output of ${node.model} (${Object.keys(spec.outputBindings).join(", ")}).`,
    );

  const calls: ModelCall[] = [];
  const rowMeta: { rowIndex: number; measured: Record<string, number> }[] = [];
  let skippedRows = 0;

  const parseNum = (cell: string | undefined): number | undefined => {
    const trimmed = (cell ?? "").trim();
    if (!trimmed || !numericCell(trimmed)) return undefined;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : undefined;
  };

  for (let i = 0; i < table.rows.length; i++) {
    const rawRow = table.rows[i];
    const inputs: Record<string, number> = { ...baseInputs };
    let bad = false;
    for (const ic of inputCols) {
      const n = parseNum(rawRow[ic.colIndex]);
      if (n === undefined) {
        bad = true;
        break;
      }
      inputs[ic.port] = convertCell(n, ic.csvUnit, ic.modelUnit);
    }
    if (bad) {
      skippedRows++;
      continue;
    }
    const measured: Record<string, number> = {};
    let anyMeasured = false;
    for (const oc of outputCols) {
      const n = parseNum(rawRow[oc.colIndex]);
      if (n !== undefined) {
        measured[oc.port] = convertCell(n, oc.csvUnit, oc.modelUnit);
        anyMeasured = true;
      }
    }
    if (!anyMeasured) {
      skippedRows++;
      continue;
    }
    calls.push({
      inputs,
      factors: {},
      ...(baseDataInputs ? { dataInputs: baseDataInputs } : {}),
    });
    rowMeta.push({ rowIndex: i + 1, measured });
  }

  if (!calls.length)
    throw Error(
      `No valid numeric bench rows found in ${region.data.name} for ${node.model}.`,
    );

  const results = await host(calls);
  let regimeBreaches = 0;
  let firstRegimeBreach: string | undefined;

  const pairsByOutput = new Map<string, BenchPair[]>();
  for (const oc of outputCols) pairsByOutput.set(oc.port, []);

  for (let i = 0; i < results.length; i++) {
    const res = results[i];
    if ("error" in res) continue;
    const breached = (res.regimes ?? []).filter((r) => !r.ok);
    if (breached.length) {
      regimeBreaches++;
      firstRegimeBreach ??= breached[0].detail
        ? `${breached[0].name} (${breached[0].detail})`
        : breached[0].name;
    }
    const meta = rowMeta[i];
    for (const oc of outputCols) {
      const meas = meta.measured[oc.port];
      const pred = res.outputs[oc.port];
      if (meas === undefined || pred === undefined || !Number.isFinite(pred))
        continue;
      pairsByOutput.get(oc.port)!.push({
        row: meta.rowIndex,
        measured: meas,
        predicted: pred,
        error: pred - meas,
      });
    }
  }

  const outputs: BenchOutputSummary[] = outputCols.flatMap((oc) => {
    const pairs = pairsByOutput.get(oc.port) ?? [];
    if (!pairs.length) return [];
    let sumSq = 0;
    let sumErr = 0;
    let maxAbsError = 0;
    let worstRow = pairs[0].row;
    for (const pair of pairs) {
      sumSq += pair.error * pair.error;
      sumErr += pair.error;
      const abs = Math.abs(pair.error);
      if (abs > maxAbsError) {
        maxAbsError = abs;
        worstRow = pair.row;
      }
    }
    return [
      {
        output: oc.port,
        column: oc.header,
        unit: oc.modelUnit,
        count: pairs.length,
        rmse: Math.sqrt(sumSq / pairs.length),
        bias: sumErr / pairs.length,
        maxAbsError,
        worstRow,
        pairs,
      },
    ];
  });

  return {
    csvRegion: csvRegionId,
    csvName: region.data.name,
    rowsEvaluated: calls.length,
    skippedRows,
    matchedInputs: Object.fromEntries(inputCols.map((c) => [c.port, c.header])),
    outputs,
    regimeBreaches,
    ...(firstRegimeBreach ? { firstRegimeBreach } : {}),
  };
}
