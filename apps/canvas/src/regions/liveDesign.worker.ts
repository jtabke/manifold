import "./liveModelWorker.ts";
import {
  createLiveSolver,
  type LiveRequest,
  type LiveResult,
} from "./liveDesign.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";

type Axis = { id: string; low: number; high: number };
export type Field = { axes: Axis[]; size: number };
export type LiveJob = {
  page: Page;
  problem: EngineeringProblem;
  request: LiveRequest;
  field?: Field;
  pin?: LiveRequest["inputs"];
};
export type Cell = {
  score: number | null;
  scores: (number | null)[];
  margins: (number | null)[];
  failed?: number;
  match: boolean;
  pass: boolean | null;
  diverged?: boolean;
  inputs: LiveRequest["inputs"];
};
export type LiveReply =
  | { result: LiveResult; pin?: LiveResult }
  | { cells: [number, Cell][] }
  | { error: string };

const send = (reply: LiveReply) => self.postMessage(reply);
type Reuse = Pick<LiveJob, "request" | "pin">;
let cached: ReturnType<typeof createLiveSolver> | undefined;
self.onmessage = ({ data }: MessageEvent<LiveJob | Reuse>) => {
  try {
    const { request, pin } = data;
    if ("page" in data)
      cached = createLiveSolver(data.page, data.problem, request.stress);
    const solve = cached;
    if (!solve) throw Error("Missing live study.");
    if (!("field" in data) || !data.field) {
      send({
        result: solve(request),
        pin: pin && solve({ ...request, inputs: pin, free: [], budget: 1 }),
      });
      return;
    }
    const {
      problem,
      field: { size, axes },
    } = data;
    const goal = [
      problem.space.objective,
      ...(problem.space.objectives ?? []),
    ].findIndex((g) => g.id === request.objective);
    const count = axes.length === 1 ? size : size * size;
    let batch: [number, Cell][] = [];
    let last = performance.now();
    // Interlace rows so both sides of the field appear early.
    for (let i = 0; i < count; i++) {
      const offset = i % size,
        row = Math.floor(i / size);
      const index =
        (row % 2 ? size - 1 - (row >> 1) : row >> 1) * size + offset;
      const inputs = { ...request.inputs };
      axes.forEach(({ id, low, high }, n) => {
        const k = n ? Math.floor(index / size) : offset;
        inputs[id] =
          k === size - 1 ? high : low + (high - low) * (k / (size - 1));
      });
      const { point, match } = solve({ ...request, inputs });
      let failed: number | undefined;
      let worstFailed = Infinity;
      const margins = problem.space.requirements.map((id, j) => {
        let least = Infinity;
        let checkFailed = false;
        for (const c of point.cases) {
          const check = c.checks[j];
          if (check?.id !== id || check.margin == null || check.pass == null)
            return null;
          if (check.pass === false) checkFailed = true;
          least = Math.min(least, check.margin);
        }
        if (checkFailed && least < worstFailed) {
          worstFailed = least;
          failed = j;
        }
        return Number.isFinite(least) ? least : null;
      });
      batch.push([
        index,
        {
          score: point.scores[goal],
          scores: point.scores,
          // The evaluator emits every case in requirement order. Omit the
          // margin if even one case is unresolved, including under stress.
          margins,
          ...(failed !== undefined && { failed }),
          pass: point.pass,
          ...(point.diverged && { diverged: true }),
          match,
          inputs: point.inputs,
        },
      ]);
      if (i === count - 1 || performance.now() - last > 60) {
        send({ cells: batch });
        batch = [];
        last = performance.now();
      }
    }
  } catch (e) {
    send({ error: (e as Error).message });
  }
};
