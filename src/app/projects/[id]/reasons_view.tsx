"use client";

import { useEffect, useMemo, useState } from "react";
import type { ReasonRow, ReasonTypeKey, ReasonsView } from "@/lib/engine/view_types";
import { SortTable, Tip, type Col } from "./table";
import { BaseNote, fmtN, rate, rateCol, typeDetailUrl, useEngineSet, viewQuery } from "./view_parts";
import { useProduct } from "./product_context";

/**
 * The reasons view (2026-10-27): how often each confirmed reason code is
 * argued, pooled across question types or within one type by its verdict,
 * with the code_groups rollup when the tracker has a map. Renders nothing
 * until the run has a codes source.
 */

const POOLED = "pooled";
/** Smallest verdict group the you-vs-them gap is shown for. */
const GAP_MIN = 20;

const TIP_POOLED =
  "Answers that argue from this code, over every coded answer except criteria questions (criteria answers list what to check rather than argue, so they are kept apart).";

/**
 * `room` (Journey's buyer filter) asks for one room's cells - types asked
 * across all buyers drop out. `initialType` opens on one question type (a
 * view key, e.g. criteria_taught). Both absent = exactly today's behavior.
 */
/** The codebook's arguments by question type - reason codes, so never on a Sample category (product_context). */
export default function ReasonsSection(props: Parameters<typeof ReasonsSectionBody>[0]) {
  const { reasons } = useProduct();
  return reasons ? <ReasonsSectionBody {...props} /> : null;
}

function ReasonsSectionBody({
  runId,
  room,
  initialType,
  types,
}: {
  runId: string;
  room?: string;
  initialType?: ReasonTypeKey;
  /** Inside a station: only this station's question kinds are offered (and
   * the pooled all-types column is not). Absent = every kind + pooled (the
   * Why lens). */
  types?: ReasonTypeKey[];
}) {
  const [view, setView] = useState<ReasonsView | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState<string>(initialType ?? types?.[0] ?? POOLED);
  const [grouped, setGrouped] = useState(true);

  const q = viewQuery({ room, engines: useEngineSet() });
  useEffect(() => {
    let live = true;
    fetch(typeDetailUrl(runId, "reasons", q))
      .then(async (r) => {
        if (!r.ok) throw new Error(`reasons view failed (${r.status})`);
        const d = (await r.json()) as { view: ReasonsView | null };
        if (live) setView(d.view);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [runId, q]);

  // The kinds this mount offers; a scoped mount whose kinds the tracker never
  // asked renders nothing.
  const offered = view ? (types ? view.types.filter((t) => types.includes(t.key)) : view.types) : [];
  const selected = offered.find((t) => t.key === type) ?? (types ? offered[0] ?? null : null);

  const cols = useMemo((): Col<ReasonRow>[] => {
    if (!view) return [];
    const first: Col<ReasonRow> = {
      id: "label",
      label: "Argument",
      val: (r) => r.label,
      render: (r) => {
        const mix = selected ? r.mixed[selected.key] : undefined;
        const [a, b] = selected?.verdicts ?? [];
        return (
          <span className={r.isGroup ? "font-medium" : ""}>
            {r.label}
            {r.isGroup && <span className="ml-2 text-[11px] text-ink-3">{r.codes.length} codes</span>}
            {!r.isGroup && r.group && <span className="ml-2 text-[11px] text-ink-3">{r.group}</span>}
            {mix && a && b && (
              <Tip
                tip={`This group's arguments pull opposite ways, so the group row can read close to even. Argued more in "${a.label}" answers: ${mix.toward.join(", ")}. Argued more in "${b.label}" answers: ${mix.away.join(", ")}. Untick "Group related arguments" to see each one.`}
              >
                <span className="ml-2 cursor-help rounded bg-warning/15 px-1.5 py-0.5 text-[11px] font-normal text-warning">
                  pulls both ways
                </span>
              </Tip>
            )}
          </span>
        );
      },
    };
    if (!selected) {
      return [
        first,
        rateCol("pooled", "All types", TIP_POOLED, (r) => r.pooled),
        ...view.types.map((t) =>
          rateCol<ReasonRow>(t.key, t.label, `Answers to ${t.label.toLowerCase()} questions that argue from this code.`, (r) => r.byType[t.key] ?? { k: 0, n: 0, low: 0, high: 0 })
        ),
      ];
    }
    const k = selected.key;
    // Types with no verdict split (criteria) carry one fallback bucket
    // keyed "all" - identical to the All column, and its id collided with
    // it (duplicate React keys in the table header). Skip it.
    const verdictCols = selected.verdicts.filter((v) => v.key !== "all").map((v) =>
      rateCol<ReasonRow>(
        v.key,
        v.label,
        `Of the ${v.answers} ${selected.label.toLowerCase()} answers that ${v.label.toLowerCase()}, the share arguing from this code.`,
        (r) => r.byVerdict[k]?.[v.key] ?? { k: 0, n: 0, low: 0, high: 0 }
      )
    );
    const [a, b] = selected.verdicts;
    const gap: Col<ReasonRow>[] =
      b && a.answers >= GAP_MIN && b.answers >= GAP_MIN
        ? [
            {
              id: "gap",
              label: `${a.label} minus ${b.label.toLowerCase()}`,
              tip: `Points by which the code is argued more often when the answer ${a.label.toLowerCase()} than when it ${b.label.toLowerCase()}. Negative = the code comes up more on the ${b.label.toLowerCase()} side.`,
              num: true,
              val: (r) => {
                const x = r.byVerdict[k];
                return x ? Math.round((rate(x[a.key]) - rate(x[b.key])) * 1000) / 10 : null;
              },
              render: (r) => {
                const x = r.byVerdict[k];
                if (!x) return "-";
                const d = Math.round((rate(x[a.key]) - rate(x[b.key])) * 100);
                return <span className={d > 0 ? "text-primary" : d < 0 ? "text-danger" : ""}>{d > 0 ? `+${d}` : d}</span>;
              },
            },
          ]
        : [];
    return [first, rateCol("all", "All", `${selected.label} answers that argue from this code (${selected.answers} answers).`, (r) => r.byType[k] ?? { k: 0, n: 0, low: 0, high: 0 }), ...verdictCols, ...gap];
  }, [view, selected]);

  if (error) return <div className="card px-5 py-4 text-[13px] text-danger">{error}</div>;
  // A station's scoped mount whose question kinds the tracker never asked shows nothing (not the every-type table).
  if (!view || view.types.length === 0 || (types && offered.length === 0)) return null;
  const rows = grouped && view.groups ? view.groups : view.codes;

  return (
    <section className="card p-6 grid gap-4">
      <div>
        <h2 className="section-label mb-1">The arguments - every one in your codebook</h2>
        <p className="text-[13px] text-ink-3">
          How often each argument in your confirmed codebook comes up, whichever brand it argues for. Pick a question type to
          compare the arguments behind each verdict.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-ink-2">
        {/* Question type as chips (2026-11-10), matching every sibling control. */}
        <div className="flex flex-wrap items-center gap-1 text-[12px]" role="group" aria-label="Question type">
          <span className="mr-0.5 text-ink-3">Question type:</span>
          {[...(!types ? [{ key: POOLED, label: "All types (criteria apart)" }] : []), ...offered].map((t) => {
            const on = (selected ? selected.key : POOLED) === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setType(t.key)}
                aria-pressed={on}
                className={`rounded-full border px-2 py-0.5 transition-colors ${
                  on ? "border-[var(--color-primary)] bg-primary-soft text-primary" : "border-line text-ink-2 hover:border-ink-3"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
        {view.groups ? (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} />
            Group related arguments
          </label>
        ) : (
          <span className="text-[12px] text-ink-3">No argument groups are set for this tracker, so every argument shows on its own.</span>
        )}
      </div>
      {selected?.key === "criteria_taught" && (
        <p className="text-[12px] text-ink-3">
          Criteria answers list what to check rather than argue for a pick, so these are what the AI tells buyers to look for. They stay
          out of the all-types column.
        </p>
      )}
      {selected && selected.noReason.k > 0 && (
        <p className="text-[12px] text-ink-3">
          {Math.max(1, Math.round((selected.noReason.k / Math.max(1, selected.noReason.n)) * 100))}% of these answers make no argument in
          the codebook.
        </p>
      )}
      <SortTable
        key={type}
        cols={cols}
        rows={rows}
        filename={`reasons_${selected?.key ?? POOLED}.csv`}
        defaultSort={{ id: selected ? "all" : "pooled", dir: -1 }}
      />
      {view.unknownGroupCodes.length > 0 && (
        <p className="text-[12px] text-warning">
          The argument groups name codes your codebook does not hold: {view.unknownGroupCodes.join(", ")}.
        </p>
      )}
      <BaseNote>
        {selected
          ? `Based on ${fmtN(selected.answers)} ${selected.label.toLowerCase()} answers.`
          : `Based on ${fmtN(view.pooledAnswers)} answers, criteria questions kept apart.`}
      </BaseNote>
    </section>
  );
}
