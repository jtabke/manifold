import type { Plot } from "./document.ts";

/** Shared vocabulary for the picker, native document and agent discovery.
 * Bindings are stable worksheet IDs or original CSV column positions. */
export const RESPONSE_MARKS = ["line", "scatter", "area", "step"] as const;
export type ResponseMark = (typeof RESPONSE_MARKS)[number];
export const CSV_KINDS = [...RESPONSE_MARKS, "bar", "histogram"] as const;
export type CsvVisualization = {
  kind: (typeof CSV_KINDS)[number];
  xColumn: number;
  yColumn?: number;
  bins?: number;
};
export const VISUALIZATIONS = {
  line: {
    label: "Line",
    description: "Follow a response or a sequence of measurements.",
  },
  scatter: {
    label: "Scatter",
    description: "Show individual points without connecting them.",
  },
  area: {
    label: "Area",
    description: "Emphasize magnitude with a filled curve.",
  },
  step: {
    label: "Step",
    description: "Hold each sample until the next position.",
  },
  bar: {
    label: "Bar",
    description: "Compare individual records or categories.",
  },
  histogram: {
    label: "Histogram",
    description: "Count numeric observations across intervals.",
  },
  designs: {
    label: "Designs",
    description: "Compare the same outputs across saved scenarios.",
  },
} as const;
export function isResponseMark(value: unknown): value is ResponseMark {
  return RESPONSE_MARKS.some((mark) => value === mark);
}
export function responseMark(plot: Plot, id: string): ResponseMark {
  return plot.view?.marks?.[id] ?? plot.view?.mark ?? "line";
}
