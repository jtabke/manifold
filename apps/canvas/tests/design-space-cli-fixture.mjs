import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runJson } from "./agent-test-cli.mjs";

const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));

// Keep each CLI sequence in its own workspace and process timeout.
export async function withDesignCli(check) {
  const dir = await mkdtemp(join(tmpdir(), "manifold-grid-"));
  const run = (args, status = 0) => runJson(cli, args, status, { cwd: dir });
  const file = (name) => join(dir, name);
  const edit = async (before, after, expectedDocumentId, edits, status = 0) => {
    await writeFile(
      file("batch.json"),
      JSON.stringify({ expectedDocumentId, edits }),
    );
    return run(
      ["edit", before, "--changes", "batch.json", "--output", after],
      status,
    );
  };

  try {
    const caps = run(["capabilities"]);
    const base = run(["create", "--output", "base.manifold"]);
    const authored = await edit(
      "base.manifold",
      "study.manifold",
      base.documentId,
      [
        ...Object.entries({
          x: "x = 20 mm",
          y: "y = 20 mm",
          gap: "gap = 5 mm",
          span: "span = x + y + gap",
          area: "area = x*y",
          limit: "span <= 46 mm",
          min: "y >= 15 mm",
        }).map(([as, text]) => ({ operation: "createEquation", as, text })),
        {
          operation: "createPlot",
          input: "$x",
          output: "$area",
          at: { x: 500, y: 50 },
          as: "plot",
        },
        {
          operation: "setDesignSpace",
          plot: "$plot",
          space: {
            variables: [
              { id: "$x", low: 0.01, high: 0.03, steps: 3 },
              { id: "$y", low: 0.01, high: 0.03, steps: 3 },
            ],
            requirements: ["$limit", "$min"],
            objective: { id: "$area", mode: "max" },
            objectives: [{ id: "$span", mode: "min" }],
            uncertainty: {
              ranges: [{ id: "$gap", low: 0.002, high: 0.01 }],
              samples: 16,
              seed: 42,
            },
            cases: [{ name: "Wide", inputs: { $gap: 0.01 } }],
            selected: 4,
            reference: 3,
            selection: [3, 4],
            focus: { view: "linked", caseIndex: 0, check: "$limit" },
          },
        },
        {
          operation: "pinDesignSpace",
          plot: "$plot",
          readings: ["$area", "$limit"],
          as: "live",
        },
      ],
    );
    await check({ caps, base, authored, run, edit, file });
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}
