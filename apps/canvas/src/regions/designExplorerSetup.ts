import type { Page } from "./document.ts";
import { designSpaceOptions, type DesignSpace } from "./designSpace.ts";
import { plotChoices } from "./linking.ts";
import { likelyConstant } from "./surfaceStudy.ts";

type Options = ReturnType<typeof designSpaceOptions>;

function responseChoices(page: Page, options: Options) {
  const inputs = new Set(options.inputs.map((i) => i.id));
  const outputs = new Set(options.outputs.map((o) => o.id));
  return (id: string) =>
    plotChoices(page, id).filter(
      (c) => inputs.has(c.input) && outputs.has(c.output),
    );
}

// Prefer the selected equation and its editable dependencies. A plottable
// equation can still be missing a resolved objective for Design Space.
export function suggestWorksheetSpace(
  page: Page,
  options: Options,
  source?: string,
): DesignSpace | undefined {
  const { inputs, outputs, requirements } = options;
  if (!inputs.length) return;
  const choices = responseChoices(page, options);
  const editable = new Set(inputs.map((i) => i.id));
  let pair = source ? choices(source)[0] : undefined;
  if (!pair) {
    for (const { id } of outputs) {
      if (editable.has(id)) continue;
      pair = choices(id)[0];
      if (pair) break;
    }
  }
  const drivers = new Set(pair ? choices(pair.output).map((c) => c.input) : []);
  const input =
    inputs.find((i) => i.id === source && drivers.has(i.id)) ??
    inputs.find((i) => !likelyConstant(i.name) && drivers.has(i.id)) ??
    inputs.find((i) => i.id === pair?.input) ??
    inputs[0];
  const radius = Math.abs(input.value - input.offset) / 2 || input.scale;
  return {
    objective: { id: pair?.output ?? input.id, mode: "max" },
    variables: [
      {
        id: input.id,
        low: input.value - radius,
        high: input.value + radius,
        steps: 25,
      },
    ],
    requirements: requirements.map((r) => r.id),
    cases: [],
  };
}

/** Choose a response plot only when one can actually host the study. */
export function designPlotHost(page: Page, space: DesignSpace) {
  const choices = responseChoices(page, designSpaceOptions(page));
  const variables = new Set(space.variables.map((v) => v.id));
  const pairs = [space.objective, ...(space.objectives ?? [])].flatMap((g) =>
    choices(g.id),
  );
  return (
    pairs.find((p) => variables.has(p.input)) ??
    space.variables.flatMap((v) => choices(v.id))[0] ??
    pairs[0]
  );
}
