/** Schema for historical sampling receipts migrated from pre-v7 archives. */
import * as f from "@manifold/foundation";
import { validateSourceEvidence } from "./resultSnapshot.ts";
import { samplingInput, samplingInvocation } from "./samplingExecution.ts";
import { sameJson } from "./immutableJson.ts";

const json = (value: unknown) => value as f.Json;

export const samplingHistorySchema: f.Schema = {
  id: "canvas-sampling-history@1",
  validate: samplingInput,
  references(body) {
    samplingInput(body);
    return body.capture.sources.map((source) => source.reference);
  },
  assets: () => [],
  project(body, selector, _resources, _revision, reader) {
    if (!sameJson(selector, f.wholeSelector))
      return {
        status: "unsupported",
        reason: "Historical sampling selector version",
      };
    samplingInput(body);
    const selected = new Map<string, f.Revision>();
    for (const source of body.capture.sources) {
      const got = reader.read(source.reference);
      f.assert(
        got.status === "resolved",
        got.status === "resolved" ? "" : got.reason,
      );
      f.assert(
        got.projection.type === "canvas-record",
        "Unsupported historical sampler source",
      );
      selected.set(got.projection.revision, {
        id: got.projection.revision,
        item: got.projection.item,
        schema: "canvas-record@1",
        required: true,
        body: {
          document: source.reference.document,
          kind: "region",
          value: got.projection.value,
        },
      });
    }
    validateSourceEvidence(
      {
        document: body.capture.sources[0]?.reference.document ?? _revision.item,
        current: (item) => [...selected.values()].find((r) => r.item === item),
        revision: (id) => selected.get(id),
      },
      body.capture.sources,
    );
    return { type: "typed-request@1", value: json(samplingInvocation(body)) };
  },
};
