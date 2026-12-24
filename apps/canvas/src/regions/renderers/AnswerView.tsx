import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Check, ChevronDown, CircleHelp, TriangleAlert, X } from "lucide-react";
import { quantityLiteral, type Quantity } from "../../notebook/math";
import { typesetUnit } from "../../notebook/numberFormat";
import {
  answerModel,
  answerParts,
  answerSpans,
  optionTrial,
  readingUnits,
  type AnswerAssumption,
  type AnswerCheck,
  type AnswerDecision,
  type AnswerModel,
  type AnswerPage,
  type AnswerRange,
  type AnswerSpan,
  type AnswerTrial,
} from "../answerPage";
import type { Page } from "../document";
import { batched } from "../liveModels";
import { responseQuantity } from "../responsePlot";
import {
  displayWorksheetValue,
  preferredWorksheetUnit,
} from "../worksheetDisplayUnit";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { worksheetProjection } from "../worksheetProjection";
import "../styles/answerView.css";

type Props = {
  page: Page;
  answer: AnswerPage;
  /** Absent while the page is only proposed. */
  onKeep?: (values: Record<string, number>) => void;
  onShowRow?: (id: string) => void;
  onAsk?: (question: string) => void;
};

const near = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
const short = (value: number) => {
  if (value === 0) return "0";
  const size = Math.abs(value);
  if (size >= 1e6 || size < 1e-3) return value.toPrecision(3);
  return Number(
    size >= 1000 ? value.toFixed(0) : value.toPrecision(3),
  ).toLocaleString("en", { maximumFractionDigits: 6 });
};
/** Lower-case the first letter, unless the word is a name or an abbreviation. */
const lower = (text: string) =>
  /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
const joined = (names: readonly string[]) =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** Results use a unit the author wrote for the same kind of quantity: energy reads in
 * Wh when the battery is given in Wh, not in joules. */
function useReadings(page: Page, model: AnswerModel) {
  return useMemo(() => {
    const { projection: p } = model;
    const unitOf = readingUnits(p);
    return (q: Quantity | undefined, id?: string, share = false) => {
      if (!q || !Number.isFinite(q.value)) return "–";
      /** Every power is zero except at `index`. */
      const only = (index: number) =>
        !q.absolute && q.dimension.every((n, i) => !n === (i !== index));
      if (share && only(-1)) return `${short(q.value * 100)}%`;
      if (only(2) && q.dimension[2] === 1) {
        // People say 10 days and 20 seconds, whatever unit the sum needed.
        if (Math.abs(q.value) >= 2 * 86_400)
          return `${short(q.value / 86_400)} days`;
        if (q.value !== 0 && Math.abs(q.value) < 60)
          return `${short(q.value)} s`;
      }
      const s = id ? p.statements.get(id) : undefined;
      const own =
        s && quantityLiteral(s.expression)
          ? worksheetInputUnit(s, q)
          : undefined;
      const chosen = id && page.regions.find((r) => r.id === id)?.displayUnit;
      const unit = own ?? preferredWorksheetUnit(q, chosen || unitOf(q));
      if (!unit) return displayWorksheetValue(q, undefined, 3);
      const text = short(unit.fromBase(q.value));
      const name = typesetUnit(unit.label);
      return name ? `${text} ${name}` : text;
    };
  }, [page, model]);
}

export function AnswerView({ page, answer, onKeep, onShowRow, onAsk }: Props) {
  const [trial, setTrial] = useState<AnswerTrial>({});
  // A trial belongs to the design it started from.
  useEffect(() => setTrial({}), [page]);
  const model = useMemo(() => answerModel(page, answer), [page, answer]);
  const { projection: p } = model;
  const read = useReadings(page, model);
  const nominal = (id: string) => responseQuantity(p, id)?.value ?? NaN;
  const valueOf = (id: string) => trial[id] ?? nominal(id);
  const set = (values: Readonly<Record<string, number>>) =>
    setTrial((now) =>
      Object.fromEntries(
        Object.entries({ ...now, ...values }).filter(
          ([id, value]) => !near(value, nominal(id)),
        ),
      ),
    );

  const checks = useMemo(() => model.checks(trial), [model, trial]);
  const solve = useMemo(
    () =>
      worksheetProjection.studySolver(
        page,
        answerParts(answer.answer).flatMap((part) =>
          "id" in part && part.id ? [part.id] : [],
        ),
      ),
    [page, answer],
  );
  /** Values in the answer under the trial. */
  const live = useMemo(() => {
    const overrides: Record<string, Quantity> = {};
    for (const [id, value] of Object.entries(trial)) {
      const s = p.statements.get(id);
      const q = responseQuantity(p, id);
      if (s && q) overrides[s.name] = { ...q, value };
    }
    const solved = solve(overrides);
    return (id: string) => {
      const name = p.statements.get(id)?.name ?? "";
      return overrides[name] ?? solved.values.get(name);
    };
  }, [solve, trial, p]);

  // Ranges take many evaluations, so they follow a moving value a moment later.
  const settled = useDeferredValue(trial);
  const spans = useMemo(
    () =>
      new Map(
        answerSpans(
          page,
          model,
          [
            ...answer.decisions.filter((d) => !d.options),
            ...answer.assumptions,
          ],
          settled,
        ).map((s) => [s.region, s]),
      ),
    [page, model, answer, settled],
  );
  const options = useMemo(
    () =>
      batched(
        () =>
          new Map(
            answer.decisions.map((d) => [
              d.region,
              (d.options ?? []).map((option) => {
                const values = optionTrial(option);
                return {
                  option,
                  values,
                  checks: model.checks({ ...settled, ...values }),
                };
              }),
            ]),
          ),
      ),
    [answer, model, settled],
  );

  const failing = checks.filter((c) => c.state === "fail");
  const unknown = checks.filter((c) => c.state === "unknown");
  const works = checks.length > 0 && !failing.length && !unknown.length;
  const changed = Object.keys(trial);

  /** The one option that would repair a failing design, if there is one. */
  const repair =
    failing.length > 0
      ? answer.decisions
          .flatMap((d) =>
            (options.get(d.region) ?? []).map((o) => ({ ...o, decision: d })),
          )
          .find((o) => o.checks.every((c) => c.state === "pass"))
      : undefined;

  // Order and grouping are set when the page opens. Nothing moves under a drag, and a
  // row stays where the reader left it after they keep a value.
  const contents = JSON.stringify(answer);
  const saved = useMemo(() => {
    const byRow = new Map(
      answerSpans(page, model, answer.assumptions, {}).map((s) => [
        s.region,
        s,
      ]),
    );
    return {
      works: model.checks({}).every((c) => c.state === "pass"),
      rows: answer.assumptions.map((row) => ({
        row,
        ...influence(byRow.get(row.region), nominal(row.region)),
      })),
    };
  }, [contents]);
  const { rows } = saved;
  const matters = rows.filter((r) => r.matters).sort((a, b) => a.room - b.room);
  const rest = rows.filter((r) => !r.matters);
  const slider = (
    row: AnswerRange,
    extra: { tone?: "estimate"; children?: ReactNode } = {},
  ) => (
    <Slider
      key={row.region}
      row={row}
      span={spans.get(row.region)}
      value={valueOf(row.region)}
      nominal={nominal(row.region)}
      read={(value) => {
        const q = responseQuantity(p, row.region);
        return read(q && { ...q, value }, row.region, isShare(row));
      }}
      onChange={(value) => set({ [row.region]: value })}
      {...extra}
    />
  );

  return (
    <article
      className="an-page"
      data-answer-view=""
      data-proposed={!onKeep || undefined}
      data-answer-state={works ? "works" : failing.length ? "fails" : "unknown"}
    >
      <div className="an-body">
        <header className="an-head">
          <p className="an-question">{answer.question}</p>
          <h1>
            {answerParts(answer.answer).map((part, i) => {
              if (!("id" in part) || !part.id) {
                // "a 80 W panel" must read "an 80 W panel", whatever the value.
                const next = answerParts(answer.answer)[i + 1];
                const value =
                  next && "id" in next && next.id
                    ? read(live(next.id), next.id)
                    : "";
                if (!value) return part.text;
                return part.text?.replace(
                  /\b([Aa])n? $/,
                  /^(8|11(?!\d)|18(?!\d))/.test(value) ? "$1n " : "$1 ",
                );
              }
              const { id } = part;
              const text = read(live(id), id);
              const before = read(responseQuantity(p, id), id);
              return (
                <button
                  key={i}
                  type="button"
                  className="an-value"
                  data-changed={text !== before || undefined}
                  title={
                    text !== before
                      ? `Was ${before}`
                      : "Show how this is worked out"
                  }
                  onClick={() => onShowRow?.(id)}
                >
                  {text}
                </button>
              );
            })}
          </h1>
          <div className="an-verdict">
            <Status
              works={works}
              failing={failing}
              unknown={unknown}
              total={checks.length}
              approximate={checks.some((c) => c.approximate)}
              read={read}
            />
            {repair && (
              <p className="an-repair">
                {repair.decision.label} <b>{repair.option.label}</b> would work.
                <button type="button" onClick={() => set(repair.values)}>
                  Try it
                </button>
              </p>
            )}
          </div>
        </header>

        <div className="an-main">
          {answer.decisions.length > 0 && (
            <section aria-labelledby="an-choices">
              <h2 id="an-choices">What you can choose</h2>
              {answer.decisions.map((d) =>
                d.options ? (
                  <Options
                    key={d.region}
                    decision={d}
                    options={options.get(d.region) ?? []}
                    valueOf={valueOf}
                    current={read(
                      live(d.region) ?? responseQuantity(p, d.region),
                      d.region,
                    )}
                    onChoose={set}
                  />
                ) : (
                  slider(d)
                ),
              )}
            </section>
          )}

          {rows.length > 0 && (
            <section aria-labelledby="an-depends">
              <h2 id="an-depends">What it depends on</h2>
              {matters.length > 0 ? (
                <p className="an-lead">
                  {saved.works
                    ? "The answer changes if one of these is wrong. The closest is first."
                    : "One of these alone could make it work."}
                </p>
              ) : (
                <p className="an-lead">
                  No single one of these changes the outcome within its range.
                </p>
              )}
              {matters.slice(0, FIRST).map(({ row }) =>
                slider(row, {
                  children: <Assumption row={row} onAsk={onAsk} />,
                }),
              )}
              {matters.length > FIRST && (
                <More
                  label={`${matters.length - FIRST} more with further to go before the answer changes`}
                >
                  {matters.slice(FIRST).map(({ row }) =>
                    slider(row, {
                      children: <Assumption row={row} onAsk={onAsk} />,
                    }),
                  )}
                </More>
              )}
              {rest.length > 0 && (
                <More
                  open={matters.length === 0}
                  label={
                    matters.length === 0
                      ? "All assumptions"
                      : `${rest.length} that ${rest.length === 1 ? "does" : "do"} not change the outcome`
                  }
                >
                  {rest.map(({ row }) =>
                    slider(row, {
                      children: <Assumption row={row} onAsk={onAsk} />,
                    }),
                  )}
                </More>
              )}
            </section>
          )}
        </div>

        <aside className="an-side">
          <section aria-labelledby="an-checks">
            <h2 id="an-checks">What must be true</h2>
            <ul className="an-checks">
              {checks.map((c) => (
                <CheckRow key={c.region} check={c} read={read} />
              ))}
            </ul>
          </section>
          {answer.cautions && answer.cautions.length > 0 && (
            <section aria-labelledby="an-before">
              <h2 id="an-before">Before you rely on this</h2>
              <ul className="an-cautions">
                {answer.cautions.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>

      {changed.length > 0 && (
        <div className="an-trial" role="status">
          <p>
            <b>Trying</b>{" "}
            {joined(
              changed.map((id) => {
                const label =
                  [...answer.decisions, ...answer.assumptions].find(
                    (r) => r.region === id,
                  )?.label ??
                  p.statements.get(id)?.name ??
                  id;
                const q = responseQuantity(p, id);
                const row = [...answer.decisions, ...answer.assumptions].find(
                  (r) => r.region === id,
                );
                return `${lower(label)} ${read(q && { ...q, value: trial[id] }, id, row && isShare(row))}`;
              }),
            )}
          </p>
          <div>
            <button type="button" onClick={() => setTrial({})}>
              Put back
            </button>
            {onKeep && (
              <button
                type="button"
                className="an-primary"
                onClick={() => onKeep({ ...trial })}
              >
                Keep
              </button>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

/** Assumptions shown at once. More than this is a list, not a reading. */
const FIRST = 5;

function More({
  label,
  open,
  children,
}: {
  label: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="an-rest" open={open}>
      <summary>
        <ChevronDown size={15} aria-hidden="true" />
        {label}
      </summary>
      {children}
    </details>
  );
}

/** A fraction between nothing and all of something reads as a percentage. */
const isShare = (row: AnswerRange) =>
  row.low !== undefined && row.low >= 0 && row.high! <= 1;

/** Whether this row alone can change the outcome, and how near that is. */
function influence(
  span: AnswerSpan | undefined,
  value: number,
): { matters: boolean; room: number; below?: number; above?: number } {
  if (!span) return { matters: false, room: Infinity };
  const size = span.high - span.low;
  const inside = span.works.find(
    (w) => value >= w.from - 1e-9 * size && value <= w.to + 1e-9 * size,
  );
  if (!inside) return { matters: span.works.length > 0, room: 0 };
  const below = inside.from > span.low + 1e-6 * size ? inside.from : undefined;
  const above = inside.to < span.high - 1e-6 * size ? inside.to : undefined;
  return {
    matters: below !== undefined || above !== undefined,
    room: Math.min(
      below === undefined ? Infinity : (value - below) / size,
      above === undefined ? Infinity : (above - value) / size,
    ),
    below,
    above,
  };
}

function Status({
  works,
  failing,
  unknown,
  total,
  approximate,
  read,
}: {
  works: boolean;
  failing: readonly AnswerCheck[];
  unknown: readonly AnswerCheck[];
  total: number;
  approximate: boolean;
  read: (q: Quantity | undefined) => string;
}) {
  if (works)
    return (
      <p className="an-status" data-state="works">
        <Check size={18} aria-hidden="true" />
        {approximate
          ? "Works, by an estimate of a slow model. Run it to confirm."
          : `Works under these assumptions. ${total === 1 ? "The check passes." : total === 2 ? "Both checks pass." : `All ${total} checks pass.`}`}
      </p>
    );
  if (failing.length)
    return (
      <p className="an-status" data-state="fails">
        <X size={18} aria-hidden="true" />
        <span>
          Does not meet “{failing[0].label}”
          {failing[0].actual && failing[0].bound
            ? `: ${read(failing[0].actual)}, ${isMinimum(failing[0]) ? "needs" : "limit"} ${read(failing[0].bound)}`
            : ""}
          {failing.length > 1
            ? `. ${failing.length - 1} more ${failing.length === 2 ? "fails" : "fail"}`
            : ""}
          .
        </span>
      </p>
    );
  return (
    <p className="an-status" data-state="unknown">
      <CircleHelp size={18} aria-hidden="true" />
      {total === 0
        ? "Nothing here is checked yet."
        : `Not known yet: ${lower(unknown[0].label)}.`}
    </p>
  );
}

const isMinimum = (c: AnswerCheck) => !!c.relation?.startsWith(">");

function CheckRow({
  check,
  read,
}: {
  check: AnswerCheck;
  read: (q: Quantity | undefined) => string;
}) {
  const { margin } = check;
  // Half the bar is the limit; the fill shows how far past it the design is.
  const fill =
    margin === undefined ? 0 : Math.max(0.02, Math.min(1, 0.5 + margin / 2));
  return (
    <li data-state={check.state}>
      <span className="an-check-name">
        {check.state === "pass" ? (
          <Check size={15} aria-label="Passes" />
        ) : check.state === "fail" ? (
          <X size={15} aria-label="Fails" />
        ) : (
          <CircleHelp size={15} aria-label="Not known" />
        )}
        {check.label}
      </span>
      {check.actual && check.bound ? (
        <>
          <span className="an-gauge" aria-hidden="true">
            <i style={{ width: `${fill * 100}%` }} />
          </span>
          <span className="an-check-values">
            <b>{read(check.actual)}</b>
            <span>
              {isMinimum(check) ? "needs" : "limit"} {read(check.bound)}
              {check.corner && check.corner !== "Original"
                ? ` · ${check.corner}`
                : ""}
            </span>
          </span>
        </>
      ) : (
        <span className="an-check-values">
          <span>{check.reason ?? ""}</span>
        </span>
      )}
    </li>
  );
}

function Options({
  decision,
  options,
  valueOf,
  current,
  onChoose,
}: {
  decision: AnswerDecision;
  options: readonly {
    option: NonNullable<AnswerDecision["options"]>[number];
    values: Record<string, number>;
    checks: readonly AnswerCheck[];
  }[];
  valueOf: (id: string) => number;
  current: string;
  onChoose: (values: Record<string, number>) => void;
}) {
  const chosen = options.findIndex(({ values }) =>
    Object.entries(values).every(([id, v]) => near(v, valueOf(id))),
  );
  const label = useId();
  return (
    <div className="an-decision">
      <div className="an-row-head">
        <h3 id={label}>{decision.label}</h3>
        {chosen < 0 && <span className="an-now">Now {current}</span>}
      </div>
      {decision.note && <p className="an-why">{decision.note}</p>}
      <div className="an-options" role="radiogroup" aria-labelledby={label}>
        {options.map(({ option, values, checks }, i) => {
          const fails = checks.filter((c) => c.state !== "pass");
          return (
            <button
              key={option.label}
              type="button"
              role="radio"
              aria-checked={i === chosen}
              // One tab stop, as in any set of radio buttons.
              tabIndex={i === chosen || (chosen < 0 && i === 0) ? 0 : -1}
              data-works={!fails.length}
              onClick={() => onChoose(values)}
              onKeyDown={(e) => {
                const step = {
                  ArrowRight: 1,
                  ArrowDown: 1,
                  ArrowLeft: -1,
                  ArrowUp: -1,
                }[e.key];
                if (!step) return;
                e.preventDefault();
                const next = (i + step + options.length) % options.length;
                onChoose(options[next].values);
                (
                  e.currentTarget.parentElement?.children[next] as HTMLElement
                )?.focus();
              }}
            >
              <b>{option.label}</b>
              {option.detail && <span>{option.detail}</span>}
              <small>
                {fails.length ? (
                  <>
                    <X size={13} aria-hidden="true" />
                    <span title={fails[0].label}>
                      Fails: {lower(fails[0].label)}
                    </span>
                  </>
                ) : (
                  <>
                    <Check size={13} aria-hidden="true" /> Works
                  </>
                )}
              </small>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const BASIS: Record<AnswerAssumption["basis"], string> = {
  given: "You said",
  estimate: "Estimate",
  source: "Source",
};

function Assumption({
  row,
  onAsk,
}: {
  row: AnswerAssumption;
  sentence?: string;
  onAsk?: (question: string) => void;
}) {
  return (
    <p className="an-why">
      <em data-basis={row.basis}>
        {row.basis === "estimate" && (
          <TriangleAlert size={12} aria-hidden="true" />
        )}
        {BASIS[row.basis]}
      </em>
      {row.why}
      {row.basis === "estimate" && onAsk && (
        <button
          type="button"
          onClick={() =>
            onAsk(
              `How can I check "${row.label}" for my situation, and what value would you use?`,
            )
          }
        >
          How do I check this?
        </button>
      )}
    </p>
  );
}

function Slider({
  row,
  span,
  value,
  nominal,
  read,
  onChange,
  children,
}: {
  row: AnswerRange;
  span?: AnswerSpan;
  value: number;
  nominal: number;
  read: (value: number) => string;
  onChange: (value: number) => void;
  children?: ReactNode;
}) {
  const id = useId();
  if (!span)
    return (
      <div className="an-slider">
        <div className="an-row-head">
          <h3>{row.label}</h3>
          <output>{read(value)}</output>
        </div>
        {children}
      </div>
    );
  const size = span.high - span.low;
  const at = (v: number) => Math.min(1, Math.max(0, (v - span.low) / size));
  const { below, above, matters } = influence(span, value);
  const works = span.works.length > 0;
  const inside = span.works.some(
    (w) => value >= w.from - 1e-9 * size && value <= w.to + 1e-9 * size,
  );
  const first = span.works[0];
  const sentence = !matters
    ? undefined
    : inside
      ? below !== undefined && above !== undefined
        ? `Works from ${read(below)} to ${read(above)}`
        : below !== undefined
          ? `Stops working below ${read(below)}`
          : `Stops working above ${read(above!)}`
      : first.from > span.low + 1e-6 * size
        ? `Would work from ${read(first.from)}`
        : `Would work up to ${read(first.to)}`;
  const moved = !near(value, nominal);
  return (
    <div className="an-slider" data-moved={moved || undefined}>
      <div className="an-row-head">
        <h3>
          <label htmlFor={id}>{row.label}</label>
        </h3>
        <output htmlFor={id}>
          {read(value)}
          {moved && <s>{read(nominal)}</s>}
        </output>
      </div>
      <div className="an-track" data-works={works}>
        {span.works.map((w) => (
          <i
            key={w.from}
            style={
              {
                left: `${at(w.from) * 100}%`,
                right: `${(1 - at(w.to)) * 100}%`,
              } as CSSProperties
            }
          />
        ))}
        {moved && (
          <span className="an-was" style={{ left: `${at(nominal) * 100}%` }} />
        )}
        <input
          id={id}
          type="range"
          min={0}
          max={1000}
          step={1}
          value={Math.round(at(value) * 1000)}
          aria-valuetext={`${read(value)}${sentence ? `. ${sentence}.` : ""}`}
          onChange={(e) => {
            const raw = span.low + (Number(e.target.value) / 1000) * size;
            // Returning to the start gives exactly the saved value.
            onChange(
              Math.abs(raw - nominal) < size / 400
                ? nominal
                : rounded(raw, size),
            );
          }}
        />
      </div>
      <div className="an-ends">
        <span>{read(span.low)}</span>
        {sentence && <b data-inside={inside}>{sentence}</b>}
        <span>{read(span.high)}</span>
      </div>
      {children}
    </div>
  );
}

/** A value that a person would type, close to the slider position. */
function rounded(value: number, size: number): number {
  const step = 10 ** Math.floor(Math.log10(size / 100));
  return Number((Math.round(value / step) * step).toPrecision(12));
}
