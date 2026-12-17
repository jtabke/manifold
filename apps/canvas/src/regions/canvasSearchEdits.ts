import type { RegionSession } from "./document.ts";
import {
  saveEngineeringProblem,
  type EngineeringProblem,
  type EngineeringProblemSettings,
} from "./engineeringProblems.ts";
import type { LiveRequest } from "./liveDesign.ts";
import { initialLiveRequest } from "./liveDesignInitial.ts";
import type { LiveView } from "./liveView.ts";
import { saveDiscovery, type DiscoveryView } from "./savedDiscovery.ts";
import { inheritView } from "./liveBranches.ts";
import { systemGraph } from "./systemGraph.ts";
import { sameJson } from "./immutableJson.ts";

type State = { live: LiveRequest; view: DiscoveryView };
type Origin = { region: string; panel: string };
export type SearchEdit = { problem: EngineeringProblem } & (
  | { kind: "place"; trial?: State }
  | { kind: "save"; origin: Origin; trial: State }
  | {
      kind: "fork";
      origin: Origin;
      trial: State;
      at?: { x: number; y: number };
      alternative?: { settings: EngineeringProblemSettings; live: LiveRequest };
    }
);

function unique(label: string, items: { name: string }[] = []) {
  const used = new Set(items.map((i) => i.name.toLowerCase()));
  let name = label;
  for (let i = 2; used.has(name.toLowerCase()); i++)
    name = label.slice(0, 150) + " " + i;
  return name;
}

// A plot owns its cursor. Saving binds just this panel to a new snapshot.
// Other views may still refer to the previous discovery.
export function editCanvasSearch(
  session: RegionSession,
  edit: SearchEdit,
  place: (view: LiveView, beside?: string) => { x: number; y: number },
  scope?: string,
) {
  return session.atomic((staged) => {
    const { problem } = edit;
    const studies = staged.state.problems;
    const source = studies?.find((p) => p.id === problem.id);
    const region =
      edit.kind === "place"
        ? undefined
        : staged.state.regions.find((r) => r.id === edit.origin.region);
    const panel =
      edit.kind === "place"
        ? undefined
        : region?.liveView?.panels.find((p) => p.id === edit.origin.panel);
    if (
      edit.kind !== "place" &&
      (!source || panel?.kind !== "search" || panel.source !== source.id)
    )
      throw Error("This search changed. Reopen the plot.");
    const alt = edit.kind === "fork" ? edit.alternative : undefined;
    const settings = alt?.settings ?? problem;
    const name = unique(
      alt
        ? settings.name
        : edit.kind === "fork"
          ? problem.name.slice(0, 149) + " · Branch"
          : problem.name,
      studies,
    );
    const create = !source || edit.kind === "fork";
    const id = create
      ? saveEngineeringProblem(staged, {
          name,
          space: settings.space,
          ...(settings.stress && { stress: settings.stress }),
          ...(settings.limits && { limits: settings.limits }),
        })
      : source.id;
    if (create && source?.system)
      staged.editEngineeringProblem({
        system: {
          problem: id,
          spec: systemGraph(staged.state, source.id).spec,
        },
      });
    const study = staged.state.problems!.find((p) => p.id === id)!;
    const live =
      alt?.live ?? edit.trial?.live ?? initialLiveRequest(staged.state, study);
    const view =
      edit.kind === "fork"
        ? inheritView(edit.trial.view, study.space, live, {
            problem: problem.id,
            ...(panel?.kind === "search" &&
              panel.entry && { entry: panel.entry }),
            live: edit.trial.live,
          })
        : (edit.trial?.view ?? {
            order: study.space.variables.map((v) => v.id),
            focus: {},
          });
    const entry =
      study.discoveries?.find(
        (d) => sameJson(d.live, live) && sameJson(d.view, view),
      )?.id ??
      saveDiscovery(staged, {
        problem: id,
        name: unique("Canvas", study.discoveries),
        live,
        view,
      });
    if (edit.kind === "save") {
      const layout = region!.liveView!;
      staged.setLiveView(region!.id, {
        ...layout,
        panels: layout.panels.map((p) =>
          p === panel ? { ...panel, entry } : p,
        ),
      });
      return region!.id;
    }
    const original =
      region?.liveView?.panels.length === 1 ? region.liveView : undefined;
    const layout: LiveView = {
      title: study.name,
      width: original?.width ?? 674,
      height: original?.height ?? 454,
      columns: 1,
      panels: [{ id: crypto.randomUUID(), kind: "search", source: id, entry }],
    };
    const explicit = edit.kind === "fork" ? edit.at : undefined;
    return staged.createLiveView(
      layout,
      explicit ??
        place(layout, region?.id ?? (!source ? problem.id : undefined)),
      scope,
    );
  });
}

type Frame = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

// Interactive and staged placements see different measurements, but always
// search the same neighboring positions before falling back to a new row.
export function placeCanvasView(
  frames: readonly Frame[],
  view: Pick<LiveView, "width" | "height">,
  beside: string | undefined,
  fallback: { x: number; y: number },
) {
  const source = beside && frames.find((f) => f.id === beside);
  const intersects = (at: typeof fallback, f: Frame, verticalGap = 32) =>
    at.x < f.x + f.width + 24 &&
    at.x + view.width + 24 > f.x &&
    at.y < f.y + f.height + verticalGap &&
    at.y + view.height + verticalGap > f.y;
  if (source) {
    const choices = [
      { x: source.x + source.width + 40, y: source.y },
      { x: source.x - view.width - 40, y: source.y },
      { x: source.x, y: source.y + source.height + 40 },
    ];
    const nearby = choices.find(
      (pos) => pos.x >= 0 && !frames.some((f) => intersects(pos, f)),
    );
    if (nearby) return nearby;

    // Complete a comparison grid at the established pitch before starting a
    // staggered row. Only borrow coordinates from matching adjacent cards.
    const peers = frames.filter(
      (f) => f.width === view.width && f.height === view.height,
    );
    const right = peers.find(
      (f) =>
        f.y === source.y &&
        f.x >= source.x + source.width &&
        f.x <= choices[0].x,
    );
    const below = peers.find(
      (f) =>
        f.x === source.x &&
        f.y >= source.y + source.height &&
        f.y <= choices[2].y,
    );
    if (right && below) {
      const corner = { x: right.x, y: below.y };
      if (!frames.some((f) => intersects(corner, f, 24))) return corner;
    }
  }
  const at = source
    ? { x: source.x + source.width + 40, y: source.y }
    : { ...fallback };
  for (const f of [...frames].sort((a, b) => a.y - b.y)) {
    if (intersects(at, f)) at.y = f.y + f.height + 40;
  }
  return at;
}
