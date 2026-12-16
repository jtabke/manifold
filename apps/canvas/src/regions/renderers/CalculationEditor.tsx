import { Star } from "lucide-react";
import { useRef, useState } from "react";
import { defaultCalculation } from "../calculationGroup";
import type { Calculation, CanvasGroup } from "../canvasScene";
import { NarrativeEditor } from "./NarrativeEditor";
import { project, type Page, type RegionSession } from "../document";
import { DisplaySettings } from "./DisplaySettings";
import "../styles/calculationEditor.css";

export function CalculationEditor({
  group,
  page,
  document,
  close,
  save,
}: {
  group: CanvasGroup;
  page: Page;
  document: RegionSession["document"];
  close: () => void;
  save: (calculation: Calculation, name: string) => void;
}) {
  const [title, setTitle] = useState(group.name);
  const [draft, setDraft] = useState<Calculation>(
    () => group.calculation ?? defaultCalculation(page, group.members),
  );
  const { sections, descriptions, important = [] } = draft;
  const { texts, statements } = project(page);
  const focusName = useRef<string | null>(null);

  function split(index: number, row: number) {
    const section = sections[index];
    const next = {
      id: `section-${crypto.randomUUID()}`,
      name: "New section",
      members: section.members.slice(row),
    };
    focusName.current = next.id;
    setDraft({
      ...draft,
      sections: [
        ...sections.slice(0, index),
        { ...section, members: section.members.slice(0, row) },
        next,
        ...sections.slice(index + 1),
      ],
    });
  }

  function merge(index: number) {
    const above = sections[index - 1];
    focusName.current = above.id;
    setDraft({
      ...draft,
      sections: [
        ...sections.slice(0, index - 1),
        { ...above, members: [...above.members, ...sections[index].members] },
        ...sections.slice(index + 1),
      ],
    });
  }

  return (
    <DisplaySettings
      title="Calculation setup"
      close={close}
      save={() => {
        const name = title.trim();
        if (!name || name.length > 80 || /[\r\n]/.test(name))
          throw Error(
            "Enter a single-line calculation name (1–80 characters).",
          );
        save(
          {
            ...draft,
            sections: sections.map((s) => ({ ...s, name: s.name.trim() })),
            descriptions: Object.fromEntries(
              Object.entries(descriptions)
                .filter(([, text]) => text.trim())
                .map(([id, text]) => [id, text.trim()]),
            ),
          },
          name,
        );
      }}
    >
      <label className="er-calculation-name">
        Calculation name
        <input
          type="text"
          required
          maxLength={80}
          value={title}
          onChange={(e) => setTitle(e.currentTarget.value)}
        />
      </label>
      <p className="er-calculation-guide">
        Name each section and add optional row descriptions. Use Add section to
        start a new section at the selected row. Star inputs or results to show
        when collapsed. Leave either category unstarred for automatic selection.
      </p>
      <div className="er-calculation-editor">
        {sections.map((section, index) => (
          <fieldset key={section.id} aria-label={`Section ${index + 1}`}>
            <div className="er-calculation-heading">
              <span>Section {index + 1}</span>
              <input
                type="text"
                aria-label={`Section ${index + 1} name`}
                required
                pattern=".*\S.*"
                title="Enter a section name"
                maxLength={80}
                ref={(input) => {
                  if (input && focusName.current === section.id) {
                    focusName.current = null;
                    input.focus();
                    input.select();
                  }
                }}
                value={section.name}
                onChange={(e) => {
                  const name = e.currentTarget.value;
                  setDraft({
                    ...draft,
                    sections: sections.map((s) =>
                      s === section ? { ...s, name } : s,
                    ),
                  });
                }}
              />
              {index > 0 && (
                <button
                  type="button"
                  aria-label={`Merge up: ${section.name} into ${sections[index - 1].name}`}
                  onClick={() => merge(index)}
                >
                  Merge up
                </button>
              )}
            </div>
            {section.members.map((id, row) => {
              const text = texts[id] || id;
              return (
                <div className="er-calculation-row" key={id}>
                  <div className="er-summary-choice">
                    {(statements.get(id)?.relation === "=" ||
                      important.includes(id)) && (
                      <button
                        type="button"
                        aria-label={`Important row: ${text}`}
                        title="Show when collapsed"
                        aria-pressed={important.includes(id)}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            important: important.includes(id)
                              ? important.filter((item) => item !== id)
                              : [...important, id],
                          })
                        }
                      >
                        <Star
                          size={15}
                          fill={
                            important.includes(id) ? "currentColor" : "none"
                          }
                        />
                      </button>
                    )}
                    <code title={text}>{text}</code>
                  </div>
                  <input
                    type="text"
                    aria-label={`Description for ${text}`}
                    placeholder="Description"
                    maxLength={240}
                    value={descriptions[id] ?? ""}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        descriptions: {
                          ...descriptions,
                          [id]: e.currentTarget.value,
                        },
                      })
                    }
                  />
                  {row > 0 && (
                    <button
                      type="button"
                      aria-label={`Add section before ${text}`}
                      onClick={() => split(index, row)}
                    >
                      Add section
                    </button>
                  )}
                </div>
              );
            })}
          </fieldset>
        ))}
        <NarrativeEditor
          page={page}
          document={document}
          members={group.members}
          blocks={draft.narrative ?? []}
          change={(narrative) => setDraft({ ...draft, narrative })}
        />
      </div>
    </DisplaySettings>
  );
}
