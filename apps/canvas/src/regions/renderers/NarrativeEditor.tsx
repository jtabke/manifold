import { useMemo, useRef } from "react";
import type { Page, RegionSession } from "../document";
import { project } from "../worksheetProjection";
import { drawings } from "../drawing";
import {
  narrativeKinds,
  filterValues,
  type NarrativeBlock,
} from "../calculationNarrative";
import { CalculationNarrative, referenceName } from "./CalculationNarrative";

export function NarrativeEditor({
  page,
  document,
  members,
  blocks,
  change,
}: {
  page: Page;
  document: RegionSession["document"];
  members: readonly string[];
  blocks: readonly NarrativeBlock[];
  change: (blocks: readonly NarrativeBlock[]) => void;
}) {
  const p = project(page);
  const inputs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const choices = members.filter(
    (id) => p.statements.get(id)?.relation === "=",
  );
  const hasBlocks = blocks.length > 0;
  const sources = useMemo(
    () =>
      hasBlocks
        ? [
            ...[...page.regions, ...page.plots].map(({ id }) => [
              id,
              referenceName(id, page, p),
            ]),
            ...drawings(document).map(({ id, view, mark }) => [
              id,
              `Drawing · ${mark.text || mark.kind} (${Math.round(view.x)}, ${Math.round(view.y)})`,
            ]),
          ]
        : [],
    [hasBlocks, page, p, document],
  );
  return (
    <fieldset className="er-narrative-editor">
      <legend>Engineering narrative</legend>
      {blocks.map((b, index) => {
        const update = (next: NarrativeBlock) =>
          change(blocks.map((item, i) => (i === index ? next : item)));
        const values = b.values ?? [];
        return (
          <div key={index} className="er-narrative-entry">
            <label>
              After row
              <select
                value={b.row}
                onChange={(e) => update({ ...b, row: e.target.value })}
              >
                {members.map((id) => (
                  <option key={id} value={id}>
                    {p.texts[id] || id}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Kind
              <select
                value={b.kind}
                onChange={(e) =>
                  update({
                    ...b,
                    kind: e.target.value as NarrativeBlock["kind"],
                  })
                }
              >
                {narrativeKinds.map((kind) => (
                  <option key={kind}>{kind}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              aria-label={`Remove narrative ${index + 1}`}
              onClick={() => change(blocks.filter((_, i) => i !== index))}
            >
              Remove
            </button>
            <textarea
              required
              ref={(el) => {
                inputs.current[index] = el;
              }}
              aria-label={`Narrative text ${index + 1}`}
              maxLength={800}
              rows={2}
              value={b.text}
              placeholder="Explain the calculation or cite a source…"
              onChange={(e) => update({ ...b, text: e.target.value })}
            />
            <label>
              Insert value
              <select
                value=""
                disabled={values.length >= 8 || b.text.length > 795}
                onChange={(e) => {
                  const input = inputs.current[index]!;
                  const start = input.selectionStart;
                  const id = e.target.value;
                  const marker = `{{${values.length + 1}}}`;
                  update({
                    ...b,
                    text:
                      b.text.slice(0, start) +
                      marker +
                      b.text.slice(input.selectionEnd),
                    values: [...values, id],
                  });
                  requestAnimationFrame(() => {
                    input.focus();
                    input.setSelectionRange(
                      start + marker.length,
                      start + marker.length,
                    );
                  });
                }}
              >
                <option disabled value="">
                  Live quantity…
                </option>
                {choices.map((id) => (
                  <option key={id} value={id}>
                    {p.statements.get(id)?.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Link source
              <select
                value={b.target ?? ""}
                onChange={(e) => {
                  const { target, ...rest } = b;
                  update(
                    e.target.value ? { ...rest, target: e.target.value } : rest,
                  );
                }}
              >
                <option value="">No link</option>
                {sources.map(([id, label]) => (
                  <option value={id} key={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {values.length > 0 && (
              <div className="er-narrative-bindings">
                {values.map((id, i) => (
                  <button
                    type="button"
                    key={i}
                    title="Remove value"
                    onClick={() => {
                      update(filterValues(b, (_, j) => j !== i));
                    }}
                  >{`{{${i + 1}}} ${p.statements.get(id)?.name ?? "Unresolved"} ×`}</button>
                ))}
              </div>
            )}
            <CalculationNarrative blocks={[b]} row={b.row} p={p} page={page} />
          </div>
        );
      })}
      <button
        type="button"
        onClick={() => {
          change([
            ...blocks,
            { row: members.at(-1)!, kind: "explanation", text: "" },
          ]);
          requestAnimationFrame(() => inputs.current[blocks.length]?.focus());
        }}
      >
        Add narrative
      </button>
    </fieldset>
  );
}
