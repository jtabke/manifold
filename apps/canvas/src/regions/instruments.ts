/** A finite data-to-geometry grammar shared by the canvas, file reader and agent.
 * A mark never supplies an element name, attributes, markup or executable code. */
import type { Page, Plot } from "./document.ts";
import { project, sweep, type Projection } from "./worksheetProjection.ts";
import { proposeValue, variationRange } from "./exploration.ts";
import { responseQuantity } from "./responsePlot.ts";
import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";

type Pair = [number, number];
type Scale<T> = { source: string; domain: Pair; range: [T, T] };
type Channel = number | Scale<number>;
type Paint =
  | string
  | Scale<string>
  | { source: string; pass: string; fail: string };
type Mark<T, C> = { x: T; y: T; color?: C; angle?: T } & (
  | { kind: "rect"; width: T; height: T }
  | { kind: "line"; x2: T; y2: T; stroke?: T }
  | { kind: "circle"; r: T }
  | {
      kind: "text";
      label?: string;
      source?: string;
      size?: T;
      reference?: number;
      showName?: true;
      align?: "start" | "middle" | "end";
    }
);
export type RenderedMark = Mark<number, string>;
export type InstrumentSlider = {
  source: string;
  low: number;
  high: number;
  step?: number;
};
export type Instruments = {
  width: number;
  height: number;
  marks: Mark<Channel, Paint>[];
  sliders: InstrumentSlider[];
  /** Saved exploration, independent of the worksheet assignments. Base units. */
  inputs?: Record<string, number>;
};
export const instrumentsHelp =
  "Compose Components with width, height, sliders and ordered marks. Bind source to a worksheet region ID. A number or {source,domain:[low,high],range:[from,to]} drives a coordinate, size or angle (degrees about x,y). Scales clamp to their domain. Use base-unit magnitudes for domain, slider limits, step and inputs keyed by assigned ID. Use #RRGGBB, a two-color scale, or {source:constraintID,pass:'#309560',fail:'#dd4830'} for color. Text appends a live formatted value or constraint status to label. Use showName:true to follow source renames. For scale labels, reference formats a fixed base-unit number using the source unit. Preview inputs never overwrite worksheet values. Read items for resolved geometry, null for unavailable marks.";
const scalar = { type: "number" };
const idSchema = { type: "string", minLength: 1 };
const hexPattern = "^#[0-9a-fA-F]{6}$";
const hex = { type: "string", pattern: hexPattern };
const record = (
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) => ({ type: "object", additionalProperties: false, properties, required });
const pair = (items: unknown) => ({
  type: "array",
  items,
  minItems: 2,
  maxItems: 2,
});
const scale = (item: unknown) =>
  record({ source: idSchema, domain: pair(scalar), range: pair(item) });
const channel = { anyOf: [scalar, scale(scalar)] };
const colors = {
  anyOf: [hex, scale(hex), record({ source: idSchema, pass: hex, fail: hex })],
};
const shapeFields = {
  rect: { width: channel, height: channel },
  line: { x2: channel, y2: channel, stroke: channel },
  circle: { r: channel },
  text: {
    label: { type: "string" },
    source: idSchema,
    size: channel,
    reference: scalar,
    showName: { const: true },
    align: { enum: ["start", "middle", "end"] },
  },
};
const required = {
  rect: ["width", "height"],
  line: ["x2", "y2"],
  circle: ["r"],
  text: [],
};
type Kind = keyof typeof shapeFields;
export const instrumentsSchema = record(
  {
    width: { type: "number", exclusiveMinimum: 0 },
    height: { type: "number", exclusiveMinimum: 0 },
    sliders: {
      type: "array",
      items: record(
        {
          source: idSchema,
          low: scalar,
          high: scalar,
          step: { type: "number", exclusiveMinimum: 0 },
        },
        ["source", "low", "high"],
      ),
    },
    inputs: { type: "object", additionalProperties: scalar },
    marks: {
      type: "array",
      minItems: 1,
      items: {
        oneOf: (Object.keys(shapeFields) as Kind[]).map((kind) => ({
          ...record(
            {
              kind: { const: kind },
              x: channel,
              y: channel,
              angle: channel,
              color: colors,
              ...shapeFields[kind],
            },
            ["kind", "x", "y", ...required[kind]],
          ),
          ...(kind === "text"
            ? { anyOf: [{ required: ["label"] }, { required: ["source"] }] }
            : {}),
        })),
      },
    },
  },
  ["width", "height", "marks", "sliders"],
);

function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function fields(v: unknown, names: string[]) {
  return object(v) && Object.keys(v).every((key) => names.includes(key));
}
function interval(a: number, b: number) {
  return (
    Number.isFinite(a) && Number.isFinite(b) && a < b && Number.isFinite(b - a)
  );
}
const hexFormat = new RegExp(hexPattern);
const validColor = (v: unknown) =>
  typeof v === "string" && v.length === 7 && hexFormat.test(v);
export function adjustable(page: Page, p: Projection, id: string) {
  const r = page.regions.find((r) => r.id === id);
  return (
    r &&
    !r.source &&
    !r.external &&
    !r.data &&
    p.kinds[id] === "quantity" &&
    !!responseQuantity(p, id)
  );
}
export function validateInstruments(
  page: Page,
  _plot: Plot,
  v: Instruments,
  structuralOnly = false,
) {
  const ids = new Set(page.regions.map((r) => r.id));
  const p = structuralOnly ? undefined : project(page);
  function source(id: string, role: "slider" | "check" | "value" | "label") {
    if (!ids.has(id)) throw Error("Choose an existing worksheet region ID.");
    if (!p) return;
    const kind = p.kinds[id];
    if (role === "slider") {
      if (!adjustable(page, p, id))
        throw Error("Controls need an editable assigned quantity.");
    } else if (role === "check") {
      if (kind !== "constraint")
        throw Error("Pass and fail colors need a constraint ID.");
    } else if (
      kind !== "quantity" &&
      kind !== "equation" &&
      !(kind === "constraint" && role === "label")
    ) {
      throw Error("Choose a quantity or equation for this layer.");
    }
  }
  if (
    !fields(v, ["width", "height", "marks", "sliders", "inputs"]) ||
    !interval(0, v.width) ||
    !interval(0, v.height) ||
    !Array.isArray(v.marks) ||
    !v.marks.length ||
    !Array.isArray(v.sliders)
  )
    throw Error(
      "Use positive dimensions, one or more layers and a sliders array.",
    );
  if (v.inputs !== undefined) {
    if (!object(v.inputs)) throw Error("Specify preview values by input ID.");
    for (const [id, n] of Object.entries(v.inputs)) {
      source(id, "slider");
      if (!Number.isFinite(n)) throw Error("Preview inputs must be finite.");
    }
  }
  const sliderIds = new Set<string>();
  for (const slider of v.sliders) {
    if (
      !fields(slider, ["source", "low", "high", "step"]) ||
      !interval(slider.low, slider.high) ||
      (slider.step !== undefined && !interval(0, slider.step))
    )
      throw Error("Use increasing slider limits and a positive optional step.");
    source(slider.source, "slider");
    if (sliderIds.has(slider.source))
      throw Error("A slider for this input already exists.");
    sliderIds.add(slider.source);
  }
  for (const [i, m] of v.marks.entries()) {
    const err = (message: string) =>
      Error("Layer " + (i + 1) + " · " + message);
    if (
      !object(m) ||
      typeof m.kind !== "string" ||
      !Object.hasOwn(shapeFields, m.kind) ||
      !fields(m, [
        "kind",
        "x",
        "y",
        "angle",
        "color",
        ...Object.keys(shapeFields[m.kind]),
      ])
    )
      throw err("Check the shape and its allowed fields.");
    if (m.kind === "text") {
      if (
        m.showName !== undefined &&
        (m.showName !== true || !m.source || m.reference !== undefined)
      )
        throw err("Show a source name with showName:true and a source ID.");
      if (m.reference !== undefined) {
        if (!m.source || !Number.isFinite(m.reference))
          throw err(
            "A fixed reference label needs a source and a finite value.",
          );
        source(m.source, "value");
      } else if (m.source !== undefined) source(m.source, "label");
      if (
        (m.label === undefined && !m.source) ||
        (m.label !== undefined && typeof m.label !== "string") ||
        (m.align !== undefined && !["start", "middle", "end"].includes(m.align))
      )
        throw err(
          "Text needs a label or source. Align to start, middle or end.",
        );
    }
    const names = [
      "x",
      "y",
      ...required[m.kind],
      ...["angle", "color", "size", "stroke"].filter((k) =>
        Object.hasOwn(m, k),
      ),
    ];
    for (const key of names) {
      const val: unknown = m[key as keyof typeof m];
      const color = key === "color";
      const atom = (x: unknown) =>
        color
          ? validColor(x)
          : typeof x === "number" &&
            Number.isFinite(x) &&
            (!["width", "height", "r", "size", "stroke"].includes(key) ||
              x >= 0);
      if (atom(val)) continue;
      if (
        color &&
        object(val) &&
        fields(val, ["source", "pass", "fail"]) &&
        validColor(val.pass) &&
        validColor(val.fail)
      ) {
        source(val.source as string, "check");
        continue;
      }
      if (
        !object(val) ||
        !fields(val, ["source", "domain", "range"]) ||
        !Array.isArray(val.domain) ||
        val.domain.length !== 2 ||
        !interval(val.domain[0], val.domain[1]) ||
        !Array.isArray(val.range) ||
        val.range.length !== 2 ||
        !atom(val.range[0]) ||
        !atom(val.range[1])
      )
        throw err(
          "Invalid " +
            key +
            ". Use " +
            (color
              ? "#RRGGBB, a color scale or check colors."
              : "a number or a scale with an increasing domain."),
        );
      source(val.source as string, "value");
    }
  }
  if (!structuralOnly) instrumentsPreview(page, v);
}

export function instrumentReferences(v: Instruments): string[] {
  const ids = new Set([
    ...Object.keys(v.inputs ?? {}),
    ...v.sliders.map((s) => s.source),
  ]);
  for (const m of v.marks) {
    if (m.kind === "text" && m.source) ids.add(m.source);
    for (const attribute of Object.values(m))
      if (object(attribute) && typeof attribute.source === "string")
        ids.add(attribute.source);
  }
  return [...ids];
}

export function instrumentsPreview(page: Page, v: Instruments): Page {
  const pairs = Object.entries(v.inputs ?? {});
  if (!pairs.length) return page;
  const overrides = Object.fromEntries(
    pairs.map(([id, n]) => {
      return [id, proposeValue(page, id, n).text];
    }),
  );
  const preview = {
    ...page,
    contexts: page.contexts.map((c) =>
      c.id !== page.active
        ? c
        : { ...c, overrides: { ...c.overrides, ...overrides } },
    ),
  };
  const p = project(preview);
  if (pairs.some(([id]) => !responseQuantity(p, id)))
    throw Error("A preview value cannot be represented in its worksheet unit.");
  return preview;
}

function resolveMark(
  page: Page,
  p: Projection,
  m: Instruments["marks"][number],
): RenderedMark | null {
  const t = (s: Scale<unknown>) => {
    const q = responseQuantity(p, s.source);
    return q
      ? Math.max(
          0,
          Math.min(1, (q.value - s.domain[0]) / (s.domain[1] - s.domain[0])),
        )
      : NaN;
  };
  const status = (id: string) =>
    p.errors.has(id) ? undefined : p.solved.constraints.get(id)?.pass;
  function paint(v: Paint) {
    if (typeof v === "string") return v;
    if ("pass" in v) {
      const pass = status(v.source);
      return pass === undefined ? undefined : pass ? v.pass : v.fail;
    }
    const f = t(v);
    if (!Number.isFinite(f)) return;
    return (
      "#" +
      [1, 3, 5]
        .map((i) => {
          const [a, b] = v.range.map((c) => parseInt(c.slice(i, i + 2), 16));
          return Math.round(a + (b - a) * f)
            .toString(16)
            .padStart(2, "0");
        })
        .join("")
    );
  }
  const result: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(m)) {
    if (key === "color" && m.color) {
      const value = paint(m.color);
      if (!value) return null;
      result.color = value;
    } else if (typeof v === "object") {
      const s = v as Scale<number>,
        f = t(s);
      const value = s.range[0] * (1 - f) + s.range[1] * f;
      if (!Number.isFinite(value)) return null;
      result[key] = value;
    } else result[key] = v;
  }
  if (m.kind === "text" && m.source) {
    const id = m.source;
    let value: string;
    if (m.showName) {
      const statement = p.statements.get(id);
      value =
        statement && !statement.anonymous
          ? statement.name
          : p.texts[id] || "Unavailable";
    } else if (p.kinds[id] === "constraint") {
      const pass = status(id);
      value = pass === undefined ? "Unavailable" : pass ? "Pass" : "Fail";
    } else {
      const actual = responseQuantity(p, id);
      const q =
        actual && m.reference !== undefined
          ? { ...actual, value: m.reference }
          : actual;
      value = !q
        ? "Unavailable"
        : p.kinds[id] === "quantity"
          ? worksheetInputUnit(p.statements.get(id), q).format(q.value)
          : displayWorksheetValue(
              q,
              page.regions.find((r) => r.id === id)?.displayUnit,
            );
    }
    result.label = (m.label ?? "") + value;
  }
  return result as RenderedMark;
}

export function inspectInstruments(
  page: Page,
  _plot: Plot,
  v: Instruments,
  offset = 0,
  limit = v.marks.length,
) {
  const p = project(instrumentsPreview(page, v));
  const sliders = v.sliders.map((s) => {
    const q = responseQuantity(p, s.source),
      statement = p.statements.get(s.source);
    const unit = q && worksheetInputUnit(statement, q);
    return {
      ...s,
      name: statement?.name,
      value: q?.value ?? null,
      reading: q && unit?.format(q.value),
      outside: !!q && (q.value < s.low || q.value > s.high),
    };
  });
  return {
    inputs: v.inputs ?? {},
    sliders,
    items: v.marks
      .slice(offset, offset + limit)
      .map((m) => resolveMark(page, p, m)),
    pagination: {
      offset,
      limit,
      total: v.marks.length,
      hasMore: offset + limit < v.marks.length,
    },
  };
}

export function instrumentSlider(
  page: Page,
  plot: Plot,
  source: string,
): InstrumentSlider {
  const p = project(page),
    q = responseQuantity(p, source),
    s = p.statements.get(source);
  if (!s || !q) throw Error("Resolve the assigned input first.");
  const { low, high } = plot.input === source ? plot : variationRange(s, q);
  return { source, low, high };
}

/** Templates are ordinary editable marks. Their scale remains stable as inputs move. */
export function instrumentLayer(
  page: Page,
  plot: Plot,
  id: string,
  kind: "Meter" | "Dial" | "Readout",
  width: number,
  top: number,
) {
  const p = project(page),
    q = responseQuantity(p, id);
  const check = [...p.statements].find(
    ([key, c]) =>
      p.kinds[key] === "constraint" && p.bindings[key]?.[c.name] === id,
  )?.[0];
  const [line] = sweep(page, {
    input: plot.input,
    outputs: [id],
    low: plot.low,
    high: plot.high,
    logX: !!plot.view?.xScale,
  });
  const values = line.points.flatMap(({ y }) =>
    y === undefined ? [] : [y + (line.unit?.absolute ? 273.15 : 0)],
  );
  const min = Math.min(0, q?.value ?? 0, ...values),
    max = Math.max(0, q?.value ?? 0, ...values);
  const domain: Pair = interval(min, max) ? [min, max] : [0, 1];
  const scale = (a: number, b: number): Scale<number> => ({
    source: id,
    domain,
    range: [a, b],
  });
  const color: Paint = check
    ? { source: check, pass: "#53c6b5", fail: "#f17c6a" }
    : { source: id, domain, range: ["#428eec", "#bb82e1"] };
  const ratio = width / 600;
  const y = (n: number) => top + n * ratio;
  const marks: Instruments["marks"] = [
    {
      kind: "text",
      x: 28 * ratio,
      y: y(44),
      showName: true,
      source: id,
      size: 20 * ratio,
    },
    {
      kind: "text",
      x: width - 28 * ratio,
      y: y(44),
      align: "end",
      source: id,
      size: 27 * ratio,
    },
  ];
  if (kind === "Meter") {
    marks.push(
      {
        kind: "line",
        x: 30 * ratio,
        y: y(81),
        x2: 570 * ratio,
        y2: y(81),
        stroke: 9 * ratio,
        color: "#696579",
      },
      {
        kind: "line",
        x: 30 * ratio,
        y: y(81),
        x2: scale(30 * ratio, 570 * ratio),
        y2: y(81),
        color,
        stroke: 9 * ratio,
      },
      {
        kind: "circle",
        x: scale(30 * ratio, 570 * ratio),
        y: y(81),
        r: 10 * ratio,
        color,
      },
    );
  } else if (kind === "Dial") {
    for (let i = 0; i <= 20; i++) {
      const rad = ((i * 9 - 90) * Math.PI) / 180,
        distance = i % 5 ? 130 : 139;
      marks.push({
        kind: "line",
        x: ratio * (300 + 121 * Math.sin(rad)),
        y: y(218 - 121 * Math.cos(rad)),
        x2: ratio * (300 + distance * Math.sin(rad)),
        y2: y(218 - distance * Math.cos(rad)),
        color: "#938aa3",
        stroke: 3 * ratio,
      });
    }
    marks.push(
      {
        kind: "line",
        x: 300 * ratio,
        y: y(218),
        x2: 300 * ratio,
        y2: y(112),
        angle: scale(-90, 90),
        color,
        stroke: 6 * ratio,
      },
      { kind: "circle", x: 300 * ratio, y: y(218), r: 10 * ratio, color },
    );
  }
  if (kind !== "Readout") {
    for (const high of [false, true]) {
      const pos = kind === "Dial" ? [160, 440] : [28, 572];
      marks.push({
        kind: "text",
        source: id,
        reference: domain[Number(high)],
        x: pos[Number(high)] * ratio,
        y: y(kind === "Dial" ? 247 : 123),
        size: 15 * ratio,
        color: "#b7b0c3",
        align: kind === "Dial" ? "middle" : high ? "end" : "start",
      });
    }
  }
  if (check)
    marks.push({
      kind: "text",
      x: 300 * ratio,
      align: "middle",
      y: y(kind === "Dial" ? 247 : kind === "Meter" ? 123 : 80),
      source: check,
      color,
      size: 16 * ratio,
    });
  return {
    marks,
    height: y(
      (kind === "Dial" ? 270 : kind === "Meter" ? 142 : 70) +
        (check && kind === "Readout" ? 36 : 0),
    ),
  };
}

export function defaultInstruments(page: Page, plot: Plot): Instruments {
  const width = 600;
  const layer = instrumentLayer(page, plot, plot.output, "Meter", width, 0);
  return {
    width,
    ...layer,
    sliders: adjustable(page, project(page), plot.input)
      ? [instrumentSlider(page, plot, plot.input)]
      : [],
  };
}
