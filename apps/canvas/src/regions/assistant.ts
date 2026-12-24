/** Transient assistant proposals. The existing RegionSession remains the only writer. */
import { sameJson } from "./immutableJson.ts";
import {
  inspectIndexedCsv,
  prepareIndexedExtracts,
  type IndexedCsvReads,
  type PreparedExtracts,
} from "./assistantIndexedCsv.ts";
import { freeze } from "@manifold/foundation";
import { bindLiveWorkspace } from "../headless.ts";
import { worksheetSnapshot } from "../headlessAuthoring.ts";
import {
  compareWorkspaces,
  summarizeWorkspace,
  validateWorkspace,
} from "../agent.ts";
import { RegionSession, project, type Page } from "./document.ts";
import { same } from "../notebook/math.ts";
import { assessConstraint } from "./systemAssessment.ts";
import { assistantObjectReference } from "./assistantReferences.ts";
import {
  assistantReviewChanges,
  type AssistantReviewChange,
} from "./assistantReview.ts";
import { proposalImpact } from "./proposalImpact.ts";
import {
  ASSISTANT_PERMISSIONS,
  isAssistantPermission,
  type AssistantPermission,
} from "./assistantSettings.ts";
import {
  assistantCapabilities,
  canvasChanges,
  editCanvas,
  inspectCanvas,
  inspectPlot,
  summarizeCanvas,
} from "./assistantCanvas.ts";

export type AssistantProposal = Readonly<{
  id: string;
  requestId: string;
  explanation: string;
  documentId: string;
  appliedDocumentId?: string;
  status: "pending" | "applied" | "dismissed" | "stale" | "saved";
  savedScenario?: string;
  canSaveScenario?: boolean;
  review: { changedIds: string[]; effectIds: string[] };
  impact: AssistantReviewChange[];
  diff: ReturnType<typeof compareWorkspaces> & {
    canvas: ReturnType<typeof canvasChanges>;
    margins: { id: string; before: string | null; after: string | null }[];
  };
  validation: ReturnType<typeof validateWorkspace>;
}>;

export function createCanvasAssistant(
  session: RegionSession,
  inspect?: () => unknown,
  indexedReads?: IndexedCsvReads,
) {
  const workspace = bindLiveWorkspace(session);
  let closed = false;
  let request: string | undefined;
  let requestWorkspace: string | undefined;
  let permissions: AssistantPermission = "reviewed-edits";
  const proposals = new Map<
    string,
    {
      proposal: AssistantProposal;
      plan: ReturnType<RegionSession["prepare"]>;
      preview?: Page;
      inputs?: { region: string; text: string }[];
    }
  >();
  const check = () => {
    if (closed) throw Error("Assistant session is closed");
  };
  const setPermissions = (next: AssistantPermission) => {
    check();
    if (!isAssistantPermission(next))
      throw Error("Unknown assistant permission mode");
    if (
      request &&
      ASSISTANT_PERMISSIONS.indexOf(next) >
        ASSISTANT_PERMISSIONS.indexOf(permissions)
    )
      throw Error(
        permissions === "read-only"
          ? "Finish the current read-only request before allowing edits"
          : "Finish the current request before granting broader access",
      );
    permissions = next;
    if (permissions === "read-only")
      for (const entry of proposals.values())
        if (entry.proposal.status === "pending") {
          entry.preview = undefined;
          entry.proposal = freeze({ ...entry.proposal, status: "dismissed" });
        }
  };
  const view = (
    entry: typeof proposals extends Map<string, infer T> ? T : never,
  ) =>
    freeze({
      ...entry.proposal,
      status:
        entry.proposal.status === "pending" &&
        entry.plan.expected !== session.document
          ? ("stale" as const)
          : entry.proposal.status,
    });
  const apply = (
    entry: typeof proposals extends Map<string, infer T> ? T : never,
  ) => {
    if (view(entry).status !== "pending")
      throw Error(
        "Proposal is stale or already resolved; ask the assistant to refresh it",
      );
    // Publish the exact prepared commands against the same baseline, with one Undo.
    session.atomic((staged) => staged.applyCommands(entry.plan.commands));
    entry.preview = undefined;
    entry.proposal = freeze({
      ...entry.proposal,
      status: "applied",
      appliedDocumentId: session.document.id,
    });
    return entry.proposal;
  };
  return Object.freeze({
    setPermissions,
    begin(requestId: string, access: AssistantPermission = permissions) {
      check();
      if (typeof requestId !== "string" || !requestId || requestId.length > 100)
        throw Error("Use a nonempty assistant request ID under 101 characters");
      if (request) throw Error("An assistant request is already running");
      setPermissions(access);
      request = requestId;
      requestWorkspace = session.document.document;
    },
    active(requestId: string) {
      return !closed && !!request && request === requestId;
    },
    end(requestId: string) {
      if (request === requestId) {
        request = undefined;
        requestWorkspace = undefined;
      }
    },
    tool(
      requestId: string,
      name: string,
      args: unknown,
      guard?: () => void,
      signal?: AbortSignal,
    ) {
      check();
      if (!request || request !== requestId)
        throw Error("Assistant request is no longer active");
      const baseline = session.document,
        access = permissions;
      const checkCurrent = () => {
        check();
        guard?.();
        if (
          request !== requestId ||
          permissions !== access ||
          session.document !== baseline
        )
          throw Error(
            "The request, permissions or canvas changed during the indexed CSV read.",
          );
      };
      if (name === "inspect_workspace") {
        const snapshot = summarizeWorkspace(workspace);
        return freeze({
          ...snapshot,
          references: [
            ...snapshot.worksheet.regions.map((region) => {
              const row = session.state.regions.find(
                (item) => item.id === region.id,
              );
              return assistantObjectReference(
                region.id,
                row?.liveView?.title ||
                  row?.label ||
                  region.name ||
                  region.text.slice(0, 80) ||
                  "Worksheet region",
              );
            }),
            ...snapshot.models.flatMap((model) => [
              assistantObjectReference(model.id, model.label),
              ...model.inputs.map((input) =>
                assistantObjectReference(
                  model.id,
                  `${model.label} → ${input.label}`,
                  input.id,
                ),
              ),
            ]),
          ],
        });
      }
      if (name === "inspect_canvas") {
        const snapshot = summarizeCanvas(session, args, inspect);
        if ("answer" in snapshot || "pythonModels" in snapshot)
          return freeze(snapshot);
        const result = freeze({
          ...snapshot,
          references: [
            ...snapshot.objects
              .filter(
                (object) =>
                  !snapshot.deletion?.blockers.some(
                    (blocker) => blocker.id === object.id,
                  ),
              )
              .map((object) => {
                const region = session.state.regions.find(
                  (region) => region.id === object.id,
                );
                const drawing = snapshot.drawings.find(
                  (drawing) => drawing.view === object.id,
                );
                const label =
                  session.document.items.get(
                    "object" in object && typeof object.object === "string"
                      ? object.object
                      : object.id,
                  )?.label ||
                  snapshot.worksheetModels.find(
                    (model) => model.id === object.id,
                  )?.name ||
                  region?.liveView?.title ||
                  region?.label ||
                  region?.text.slice(0, 80) ||
                  drawing?.mark.text.slice(0, 80) ||
                  (drawing
                    ? `${drawing.mark.kind} drawing`
                    : snapshot.plots.some((plot) => plot.id === object.id)
                      ? "Worksheet plot"
                      : "Canvas object");
                return assistantObjectReference(object.id, label);
              }),
            ...(snapshot.deletion?.blockers ?? []).map((blocker) =>
              assistantObjectReference(blocker.id, blocker.label),
            ),
          ],
        });
        const options = args as Record<string, unknown>;
        if (!Object.hasOwn(options, "indexedCsv")) return result;
        return inspectIndexedCsv(
          session,
          options.indexedCsv,
          Number(options.offset ?? 0),
          Number(options.limit ?? 100),
          indexedReads,
          signal,
          checkCurrent,
        ).then((indexedCsv) => {
          checkCurrent();
          return freeze({ ...result, indexedCsv });
        });
      }
      if (name === "inspect_plot") {
        const snapshot = inspectPlot(session, args);
        return freeze({
          ...snapshot,
          references: [
            assistantObjectReference(
              snapshot.id,
              session.document.items.get(snapshot.id)?.label || "Plot",
            ),
          ],
        });
      }
      if (name === "capabilities") return assistantCapabilities();
      if (name !== "prepare_edit") throw Error("Unsupported assistant tool");
      if (permissions === "read-only")
        throw Error("Read-only assistant access does not allow edit proposals");
      if (
        permissions === "direct-edits" &&
        requestWorkspace !== session.document.document
      )
        throw Error(
          "The open workspace changed; start a new request before applying edits.",
        );
      if (!args || typeof args !== "object" || Array.isArray(args))
        throw Error("Expected an edit proposal");
      const { explanation, batch, ...extra } = args as Record<string, unknown>;
      if (
        Object.keys(extra).length ||
        typeof explanation !== "string" ||
        explanation.length > 5000 ||
        !batch ||
        typeof batch !== "object" ||
        !Array.isArray((batch as { edits?: unknown }).edits) ||
        (batch as { edits: unknown[] }).edits.length < 1 ||
        (batch as { edits: unknown[] }).edits.length > 50 ||
        JSON.stringify(batch).length > 100_000
      )
        throw Error("Expected an explanation and 1–50 bounded edits");
      const finish = (extracts?: PreparedExtracts) => {
        if (proposals.size >= 20)
          throw Error(
            "Proposal limit reached; reconnect to start a new conversation",
          );
        let preview: Page | undefined;
        let inputs: { region: string; text: string }[] | undefined;
        const plan = session.prepare((staged) => {
          editCanvas(staged, batch, inspect, extracts);
          // Only the local review surface gets the prepared worksheet. It is
          // never serialized as part of a tool result or accepted as an edit.
          const edits = (batch as { edits: { operation: string }[] }).edits;
          if (permissions === "reviewed-edits") {
            preview = staged.state;
            if (
              edits.every(
                (e) =>
                  e.operation === "updateEquation" ||
                  e.operation === "applyGoal" ||
                  e.operation === "applyIndexedFit",
              )
            ) {
              const current = project(session.state),
                next = project(preview);
              const rows = session.state.regions.filter(
                (r) => current.texts[r.id] !== next.texts[r.id],
              );
              if (
                rows.length &&
                rows.every(({ id, source, external, data }) => {
                  const name = current.statements.get(id)?.name;
                  if (!name || source || external || data) return false;
                  const before = current.solved.values.get(name),
                    after = next.solved.values.get(name);
                  return (
                    before &&
                    after &&
                    same(before.dimension, after.dimension) &&
                    !!before.absolute === !!after.absolute &&
                    current.kinds[id] === "quantity" &&
                    next.kinds[id] === "quantity" &&
                    !current.errors.has(id) &&
                    !next.errors.has(id) &&
                    name === next.statements.get(id)?.name
                  );
                })
              )
                inputs = rows.map(({ id }) => ({
                  region: id,
                  text: next.texts[id],
                }));
            }
          }
          // A disposable candidate reader reuses the normal result-currency implementation.
          // It has no transport, storage, UI history or execution authority; the live owner is untouched.
          const inspection = new RegionSession(
            staged.state,
            () => [],
            staged.document,
            staged.artifacts,
            false,
            {
              foundation: {
                document: staged.document,
                receipts: [...session.foundation.evidence().entries()].map(
                  ([, receipt]) => receipt,
                ),
                resources: session.foundation.resources(),
              },
            },
            { artifactExecutor: null },
          );
          // Keep the candidate evidence reader isolated. Only the staged
          // worksheet knows which active CSV readings remain current. Its
          // projection never initiates a scan while preparing a proposal.
          const candidate = {
            ...bindLiveWorkspace(inspection),
            worksheet: () => worksheetSnapshot(staged),
          };
          try {
            const diff = compareWorkspaces(workspace, candidate);
            const margins = diff.regions.flatMap(({ id, before, after }) =>
              before?.constraint || after?.constraint
                ? [
                    {
                      id,
                      before:
                        assessConstraint(session.state, id)?.summary ?? null,
                      after:
                        assessConstraint(staged.state, id)?.summary ?? null,
                    },
                  ]
                : [],
            );
            const prepared = {
              ...diff,
              margins,
              canvas: canvasChanges(
                inspectCanvas(session),
                inspectCanvas(staged),
                session.state,
                staged.state,
              ),
            };
            // Index the same frozen effects the reviewer sees. No preview
            // session, geometry from the DOM or publish authority crosses here.
            const changes = assistantReviewChanges({ diff: prepared });
            const impact = proposalImpact(
              session.state,
              staged.state,
              prepared,
              changes,
            );
            const review: AssistantProposal["review"] = {
              changedIds: [],
              effectIds: [],
            };
            for (const { id, effect } of [...changes, ...impact]) {
              if (effect) review.effectIds.push(id);
              else review.changedIds.push(id);
            }
            return {
              diff: prepared,
              review,
              impact,
              validation: validateWorkspace(candidate),
            };
          } finally {
            candidate.dispose();
            inspection.dispose();
          }
        });
        const proposal: AssistantProposal = freeze({
          id: crypto.randomUUID(),
          requestId,
          explanation,
          documentId: plan.expected.id,
          status: "pending",
          ...(inputs ? { canSaveScenario: true } : {}),
          ...plan.value,
        });
        const entry = { proposal, plan, preview, inputs };
        // A document has one answer, so a newer one replaces an earlier offer.
        if (preview?.answer && !sameJson(preview.answer, session.state.answer))
          for (const old of proposals.values())
            if (old.proposal.status === "pending" && old.preview?.answer) {
              old.preview = undefined;
              old.proposal = freeze({ ...old.proposal, status: "dismissed" });
            }
        // Granting direct access never applies an older pending proposal.
        const result = permissions === "direct-edits" ? apply(entry) : proposal;
        proposals.set(proposal.id, entry);
        return result;
      };
      const pending = prepareIndexedExtracts(
        session,
        batch,
        checkCurrent,
        indexedReads,
      );
      if (!pending) return finish();
      return pending.then((extracts) => {
        checkCurrent();
        return finish(extracts);
      });
    },
    proposals() {
      check();
      return [...proposals.values()].map(view);
    },
    preview(id: string) {
      const entry = proposals.get(id);
      return !closed && entry && view(entry).status === "pending"
        ? entry.preview
        : undefined;
    },
    keepScenario(id: string, name: string) {
      check();
      const entry = proposals.get(id);
      if (
        permissions === "read-only" ||
        !entry?.inputs ||
        view(entry).status !== "pending"
      )
        throw Error(
          "Choose a current proposal that only changes assigned worksheet inputs.",
        );
      const savedScenario = session.saveScenario(name, entry.inputs);
      entry.proposal = freeze({
        ...entry.proposal,
        status: "saved",
        savedScenario,
      });
      entry.preview = undefined;
      return savedScenario;
    },
    apply(id: string) {
      check();
      if (permissions === "read-only")
        throw Error("Read-only assistant access does not allow applying edits");
      const entry = proposals.get(id);
      if (!entry)
        throw Error(
          "Proposal is stale or already resolved; ask the assistant to refresh it",
        );
      apply(entry);
    },
    dismiss(id: string) {
      check();
      const entry = proposals.get(id);
      if (entry && entry.proposal.status === "pending") {
        entry.preview = undefined;
        entry.proposal = freeze({ ...entry.proposal, status: "dismissed" });
      }
    },
    close() {
      closed = true;
      request = undefined;
      requestWorkspace = undefined;
      proposals.clear();
      workspace.dispose();
    },
  });
}
export type CanvasAssistant = ReturnType<typeof createCanvasAssistant>;
