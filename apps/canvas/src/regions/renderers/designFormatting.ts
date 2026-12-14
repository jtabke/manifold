import type { designSpaceOptions } from "../designSpace";
type Axis = ReturnType<typeof designSpaceOptions>["inputs"][number];
export const fmt = (n: number | null) =>
  n === null ? "Unavailable" : String(Number(n.toPrecision(7)));
export const shown = (v: number, a: Axis) => (v - a.offset) / a.scale;
export const display = (v: number, a: Axis) => fmt(shown(v, a)) + " " + a.unit;
