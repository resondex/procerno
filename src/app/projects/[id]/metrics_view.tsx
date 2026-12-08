"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WorkbenchView } from "@/lib/engine/workbench_rows";
import { DATA_POOL_BY_KEY, type DataPoolKey } from "@/lib/engine/facts/measure_book";
import { STATION_LABEL } from "@/lib/engine/views";
import EvidencePanel, { type EvidenceRequest } from "./evidence_panel";
import { SortTable, downloadCsv, downloadXlsx, sortRows, type Col, type SortState } from "./table";
import { QUESTION_TYPE_LABEL, QUESTION_TYPE_ORDER } from "./question_types";
import type { Focus } from "./data_search";
import { Choice, Segments } from "./pivot_controls";
import {
  DIMS,
  DIM_LABEL,
  MEASURES,
  illegalReason,
  legalPools,
  type MeasureDef,
  DIM_NOUN,
  MAX_MEASURES,
  THIN,
  changePts,
  computePivot,
  dimReason,
  matchPrev,
  mLabel,
  mTip,
  pct,
  resolveSettings,
  settingsOf,
  shortText,
  wilson,
  type Acc,
  type DimKey,
  type DimValue,
  type PivotCol,
  type PivotSettings,
} from "./pivot_compute";
import {
  BarsChart,
  CHART_AWAY,
  CHART_OTHER,
  CHART_YOU,
  DotsChart,
  MAX_SERIES,
  downloadChart,
  shadeAt,
  type ChartRow,
  type ChartSeries,
} from "./table_charts";
import { T } from "./type_scale";
import { useProduct } from "./product_context";

/**
 * The Data page's pivot (2026-11-11 rebuild; the 2026-10-30 Metrics chassis,
 * WORKBENCH_REDESIGN_2026-10-30.md): CONTROLLED by the Data page, which owns
 * the settings (a library entry sets them; any change here hands them back
 * and the page highlights "Build your own table") and the workbench payload
 * (one fetch per open, plus the previous wave's on first use).
 *
 * - Questions (the pool), one measure - or up to four side by side when
 *   Columns is None - Rows, Columns, and the brand / argument / source a
 *   measure reads. Legality is the measure book's alone (engine/facts/measure_book.ts;
 *   pivot_compute.ts resolves): measures and dimensions the questions do not
 *   ask are hidden. Every cell is a fact and prints by its measure's rule.
 * - Show as: Table | Bars | Dots. Lines is not offered until three waves
 *   exist (hidden, not greyed - 2026-11-16).
 * - Waves: This wave | Wave over wave - the same table computed on the
 *   previous coded wave (computePivot on its payload), matched by label;
 *   the table gains a Change column in points after each number, the charts
 *   draw the previous wave quiet beside this one, one column at a time. The
 *   whole control is hidden until a previous coded wave exists.
 * - A ready-made table opens with the numbered controls folded away
 *   (`controls` false): its title, one sentence (`desc`), Show as and the
 *   downloads; "Change this table" opens the controls in place.
 *
 * Cells print the rate only; the 95% range is on hover; cells under 20
 * answers are muted and starred and get no change. Clicking a cell opens
 * the answers it counts (the numerator) in the evidence panel.
 *
 * Colours (2026-11-16): a brand row (or brand column) is blue for the
 * tracker's own brand and grey for every other; rows that are not brands
 * draw blue only when the number is about you (a brand measure read for
 * your brand, "You win"), pink for "Rival wins", grey otherwise.
 */

export type ShowAs = "table" | "bars" | "dots" | "lines";
export type Waves = "this" | "prev";

const POOL_LABEL = QUESTION_TYPE_LABEL;
/** Charts draw at most this many rows; the table lists every row. */
const CHART_ROWS = 30;

type PivotRow = { v: DimValue };

/** Row / column choices in the dashboard's words, with a one-line hint. */
const DIM_CHOICE_LABEL: Partial<Record<DimKey, string>> = {};
const DIM_HINT: Partial<Record<DimKey, string>> = {
  room: "The kinds of buyer the questions were asked for",
  worry: "Each worry buyers or customers raised",
  rival: "Each rival you were asked about against",
  stage: "How the question was set up",
  question: "Each question, its rewordings pooled",
  engine: "Each AI assistant",
  vendor: "Each AI company, its assistants added together",
  tier: "Free assistants beside paid ones",
  mode: "Searching the web, or answering from memory",
  brand: "Every brand on your board",
  parent: "Brands added up by the company that owns them",
  argument: "Each argument the AI makes",
  source: "Each site the AI cites (assistants that search the web)",
};
/** Why a number is greyed: which question types do ask for it. */
const askedIn = (m: MeasureDef) => {
  const where = legalPools(m).map((k) => QUESTION_TYPE_LABEL[k]);
  return where.length ? `these questions do not ask for it. Asked in: ${where.join(", ")}` : "these questions do not ask for it";
};
/** A measure's explanation, kept to one short line for the list. */
/** A measure's explanation without its denominator clause. */
const plainTip = (m: MeasureDef) => mTip(m).replace(/,? over (every answer|answers)[^.]*\./i, ".");
const shortTip = (m: MeasureDef) => {
  const t = plainTip(m);
  return t.length > 110 ? `${t.slice(0, 107).trimEnd()}...` : t;
};

const rateOf = (a: Acc | undefined) => (a && a.n > 0 ? Math.round((a.k / a.n) * 1000) / 10 : null);
const rangeTip = (a: Acc) => {
  const w = wilson(a.k, a.n);
  return `95% range ${pct(w.low)}-${pct(w.high)}${a.n < THIN ? " - too few answers to read, take with care" : ""}`;
};

export function PivotTable({
  runId,
  data,
  settings,
  onSettings,
  show,
  onShow,
  waves,
  onWaves,
  hasPrev,
  prevData,
  name,
  evidence = true,
  focus = null,
  onClearFocus,
  onReset,
  resetTo = null,
  controls = true,
  onControls,
  desc,
}: {
  runId: string;
  data: WorkbenchView;
  settings: PivotSettings;
  /** A control changed by hand. */
  onSettings: (s: PivotSettings) => void;
  show: ShowAs;
  onShow: (s: ShowAs) => void;
  waves: Waves;
  onWaves: (w: Waves) => void;
  /** A previous coded wave exists. */
  hasPrev: boolean;
  /** The previous wave's payload: undefined while it loads, null when it failed. */
  prevData: WorkbenchView | null | undefined;
  /** The table's name (the library entry, or "your own table"), for downloads. */
  name: string;
  evidence?: boolean;
  /** A row to highlight (search opened the table pointed at it). */
  focus?: Focus | null;
  onClearFocus?: () => void;
  /** Back to the table the reader started from. */
  onReset?: () => void;
  /** That table's name; null = nothing to reset. */
  resetTo?: string | null;
  /** Show the numbered controls (false = a ready-made table, folded). */
  controls?: boolean;
  /** Fold or open the controls ("Change this table" / "Hide the controls"). */
  onControls?: (open: boolean) => void;
  /** A ready-made table's one sentence (shown while the controls are folded). */
  desc?: string;
}) {
  // A Sample category shows no reason codes: the argument numbers and the Argument dimension are not offered.
  const { reasons } = useProduct();
  const [drill, setDrill] = useState<EvidenceRequest | null>(null);
  const closeDrill = useCallback(() => setDrill(null), []);
  // The table's sort, kept per table signature so the charts follow it.
  const [sortPick, setSortPick] = useState<(SortState & { sig: string }) | null>(null);
  // Wave over wave charts draw one column at a time (matched by `match`).
  const [chartColPick, setChartCol] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  // Bring a highlighted row into view once (a DOM read, no state).
  const focusKey = focus ? `${focus.dim}|${focus.match}` : "";
  useEffect(() => {
    if (!focusKey) return;
    const t = window.setTimeout(() => {
      const row = boxRef.current?.querySelector("tr.bg-primary-soft\\/25, g[data-focus]");
      row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, 60);
    return () => window.clearTimeout(t);
  }, [focusKey]);

  const res = useMemo(() => resolveSettings(settings, data), [settings, data]);
  const pivot = useMemo(() => (res ? computePivot(res, data) : null), [res, data]);
  const comparing = waves === "prev" && hasPrev;
  const prevPivot = useMemo(() => {
    if (!comparing || !res || !prevData?.facts) return null;
    const pr = resolveSettings(settingsOf(res, data), prevData);
    return pr && pr.pool === res.pool ? computePivot(pr, prevData) : null;
  }, [comparing, res, data, prevData]);
  const prevOf = useMemo(() => matchPrev(prevPivot), [prevPivot]);

  if (!res || !pivot) {
    return (
      <div className="card px-6 py-10">
        <p className="text-sm text-ink-3">No coded answers to build a table from yet.</p>
      </div>
    );
  }
  const { pool, measures, rowDim, colDim, brand, arg, src, present, poolRows } = res;
  const lead = measures[0];
  const base = settingsOf(res, data);
  const change = (patch: Partial<PivotSettings>) => onSettings({ ...base, ...patch });
  const legalMeasures = MEASURES.filter((m) => !illegalReason(m, pool));
  const chosenBrand = data.brands[brand];
  // Brand rows / columns: the tracker's own brand (or its company) is "you".
  const brandDim = (d: string) => d === "brand" || d === "parent";
  const isYou = (v: { brands?: Set<number> }) => !!v.brands?.has(data.target);
  const youRow = (v: DimValue) => brandDim(rowDim) && isYou(v);

  // ---- the table columns ----
  const byQuestion = rowDim === "question";
  const cellOf = (r: PivotRow, c: PivotCol) => pivot.cells.get(`${r.v.key}|${c.key}`);
  const colHead = (c: PivotCol) => (colDim === "none" ? mLabel(c.measure) : c.full ? shortText(c.full, 40) : c.label);
  const valueCol = (c: PivotCol): Col<PivotRow> => ({
    id: `c:${c.key}`,
    label: colHead(c),
    tip: colDim === "none" ? mTip(c.measure) : c.full ? `${c.group} - ${c.full} (answers pool across its rewordings)` : undefined,
    num: true,
    val: (r) => rateOf(cellOf(r, c)),
    render: (r) => {
      const a = cellOf(r, c);
      if (!a || a.n === 0) return <span className="text-ink-3/50">-</span>;
      const thin = a.n < THIN;
      const body = (
        <span className={`inline-flex items-center leading-tight ${thin ? "opacity-50" : ""}`} title={rangeTip(a)}>
          {a.text}
          {thin && <span className="ml-0.5 align-super text-[10px] text-ink-3">*</span>}
        </span>
      );
      if (!evidence || a.k === 0) return body;
      return (
        <button
          type="button"
          className="rounded px-1 hover:bg-primary-soft/40"
          onClick={() =>
            setDrill({
              title: `${mLabel(c.measure)} - ${[r.v.label, colDim === "none" ? null : c.label].filter(Boolean).join(" x ")}`,
              subtitle: `${POOL_LABEL[pool]}${c.measure.brand && !r.v.brands && !c.brands ? ` - ${chosenBrand.name}` : ""}${res.where ? ` - only ${res.where.label}` : ""}`,
              ids: a.ids,
              total: a.k,
              highlight: c.measure.brand ? [...(r.v.brands ?? c.brands ?? new Set([brand]))].map((i) => data.brands[i].name) : [],
            })
          }
        >
          {body}
        </button>
      );
    },
  });
  const changeCol = (c: PivotCol): Col<PivotRow> => ({
    id: `d:${c.key}`,
    label: "Change",
    tip: `${colHead(c)}: points since the previous wave. Blank where either wave has under 20 answers or no such cell.`,
    num: true,
    val: (r) => (prevOf ? changePts(cellOf(r, c), prevOf(r.v, c)) : null),
    render: (r) => {
      const before = prevOf?.(r.v, c);
      const d = prevOf ? changePts(cellOf(r, c), before) : null;
      if (d === null) return <span className="text-ink-3/50"> </span>;
      const tip = before ? `Previous wave ${pct(before.k / before.n)}` : undefined;
      return (
        <span
          className="tabular-nums"
          title={tip}
          style={{ color: d > 0 ? "var(--pa-good-ink)" : d < 0 ? "var(--pa-bad-ink)" : "var(--ink-3)", fontWeight: d === 0 ? 400 : 600 }}
        >
          {d > 0 ? `+${d}` : d}
        </span>
      );
    },
  });
  const cols: Col<PivotRow>[] = [
    ...(byQuestion
      ? [
          {
            id: "stage",
            label: "Question type",
            val: (r: PivotRow) => r.v.group ?? "",
            render: (r: PivotRow) => <span className="text-[11px] uppercase tracking-wide text-ink-3">{r.v.group}</span>,
          },
        ]
      : []),
    {
      id: "label",
      label: DIM_LABEL[rowDim] === "None" ? "" : DIM_LABEL[rowDim],
      val: (r) => r.v.full ?? r.v.label,
      render: (r) =>
        r.v.full ? (
          <span className="block max-w-[34rem] font-medium text-ink" title={`${r.v.full}\n(the seed wording; answers pool across its rewordings)`}>
            {r.v.label}
          </span>
        ) : youRow(r.v) ? (
          <span className="font-semibold" style={{ color: CHART_YOU }}>
            {r.v.label}
          </span>
        ) : (
          <span className="font-medium text-ink">{r.v.label}</span>
        ),
    },
    ...pivot.cols.flatMap((c) => (comparing ? [valueCol(c), changeCol(c)] : [valueCol(c)])),
  ];
  const rows: PivotRow[] = pivot.rows.map((v) => ({ v }));
  const sig = `${pool}|${measures.map((m) => m.id).join(",")}|${rowDim}|${colDim}|${comparing ? 1 : 0}`;
  const defaultSort: SortState = byQuestion ? { id: "stage", dir: 1 } : { id: cols[1]?.id ?? "label", dir: -1 };
  const sort: SortState = sortPick && sortPick.sig === sig && cols.some((c) => c.id === sortPick.id) ? sortPick : defaultSort;
  const ordered = sortRows(cols, rows, sort);
  const filename = name.replace(/[^\w -]+/g, "").trim().replace(/\s+/g, "_").toLowerCase() || "table";

  // ---- the chart ----
  const tooMany = !comparing && pivot.cols.length > MAX_SERIES;
  const chartCol = comparing ? (pivot.cols.find((c) => c.match === chartColPick) ?? pivot.cols[0]) : null;
  const chartValue = (a: Acc | undefined) => (a && a.n > 0 ? { v: a.k / a.n, thin: a.n < THIN, tip: rangeTip(a) } : null);
  // A column's colour: a brand column by whose brand it is, else by what
  // its number is about (a brand measure read for you, "You win" -> blue;
  // "Rival wins" -> pink; anything else grey).
  const measureColor = (m: MeasureDef) =>
    m.id === "h2h_you" || (m.brand && brand === data.target && !brandDim(rowDim)) ? CHART_YOU : m.id === "h2h_rival" ? CHART_AWAY : CHART_OTHER;
  const colColor = (c: PivotCol) => (brandDim(rowDim) ? CHART_OTHER : brandDim(colDim) ? (isYou(c) ? CHART_YOU : CHART_OTHER) : measureColor(c.measure));
  // Series sharing a colour are told apart by shade; with brand rows the row
  // carries the colour, so every series is shaded in turn.
  const shaded = (cs: PivotCol[]): ChartSeries[] => {
    const seen = new Map<string, number>();
    return cs.map((c, i) => {
      const color = colColor(c);
      const k = brandDim(rowDim) ? i : (seen.get(color) ?? 0);
      seen.set(color, k + 1);
      return { key: c.key, label: colHead(c), color, shade: shadeAt(k) };
    });
  };
  const series: ChartSeries[] = chartCol
    ? [
        { key: "prev", label: `Previous wave - ${colHead(chartCol)}`, color: CHART_OTHER, muted: true },
        { key: "now", label: `This wave - ${colHead(chartCol)}`, color: colColor(chartCol) },
      ]
    : shaded(pivot.cols);
  const chartRows: ChartRow[] = ordered.slice(0, CHART_ROWS).map((r) => ({
    key: r.v.key,
    label: r.v.label,
    full: r.v.full,
    ...(brandDim(rowDim) ? { color: isYou(r.v) ? CHART_YOU : CHART_OTHER, you: isYou(r.v) } : {}),
    values: chartCol ? [chartValue(prevOf?.(r.v, chartCol)), chartValue(cellOf(r, chartCol))] : pivot.cols.map((c) => chartValue(cellOf(r, c))),
  }));
  const charted = show !== "table" && !tooMany;

  // ---- controls ----
  const others = (i: number) => measures.filter((_, j) => j !== i).map((m) => m.id);
  const measureChoices = (i: number) =>
    MEASURES.filter((m) => reasons || !m.arg).map((m) => {
      const bad = illegalReason(m, pool);
      const taken = !bad && others(i).includes(m.id);
      return {
        value: m.id,
        label: mLabel(m),
        group: bad ? "Not asked by these questions" : m.group,
        hint: bad || taken ? undefined : shortTip(m),
        disabled: bad ? askedIn(m) : taken ? "already on the table" : null,
      };
    }).sort((x, y) => Number(!!x.disabled) - Number(!!y.disabled));
  const setMeasureAt = (i: number, id: string) => {
    const ids = measures.map((m) => m.id);
    ids[i] = id;
    change({ measures: ids });
  };
  const addMeasure = () => {
    const next = legalMeasures.find((m) => !measures.some((x) => x.id === m.id));
    if (next) change({ measures: [...measures.map((m) => m.id), next.id] });
  };
  const dimWhy = (k: DimKey, other: DimKey | null): string | null => {
    if (k === "none") return null;
    if (k === other) return "it is already the other way of splitting the table";
    for (const m of measures) {
      const r = dimReason(data, pool, m, poolRows, k);
      if (r) return r;
    }
    return null;
  };
  const dimChoices = (other: DimKey | null, noneLabel: string, noneHint: string) =>
    DIMS.filter((d) => reasons || d.key !== "argument").map((d) => ({
      value: d.key,
      label: d.key === "none" ? noneLabel : DIM_CHOICE_LABEL[d.key] ?? d.label,
      hint: d.key === "none" ? noneHint : DIM_HINT[d.key],
      disabled: dimWhy(d.key, other),
    })).sort((x, y) => Number(!!x.disabled) - Number(!!y.disabled));
  const poolChoices = QUESTION_TYPE_ORDER.map((k) => ({
    value: k,
    label: POOL_LABEL[k],
    group: STATION_LABEL[DATA_POOL_BY_KEY.get(k)!.station],
    disabled: present.includes(k) ? null : "this tracker does not ask these questions",
  }));
  const where = res.where;

  const downloadTable = () =>
    downloadCsv(
      `${filename}.csv`,
      cols.map((c) => c.label),
      ordered.map((r) => cols.map((c) => c.val(r)))
    );

  // The table in one sentence.
  const lcFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
  const mList = measures.map((m, i) => (i === 0 ? mLabel(m) : lcFirst(mLabel(m))));
  const mPhrase = mList.length > 1 ? `${mList.slice(0, -1).join(", ")} and ${mList[mList.length - 1]}` : mList[0];
  const sentence = [
    res.needsBrand ? `${chosenBrand.name} - ${lcFirst(mPhrase)}` : mPhrase,
    res.needsArg && data.args[arg] ? ` for the argument "${data.args[arg]}"` : "",
    res.needsSrc && data.sources?.[src] ? ` for the source ${data.sources[src]}` : "",
    rowDim === "none" ? " across all answers" : ` for each ${DIM_NOUN[rowDim]}`,
    colDim === "none" ? "" : `, split by ${DIM_NOUN[colDim]}`,
    `. ${POOL_LABEL[pool]} questions`,
    where ? `, only where the ${DIM_NOUN[where.dim]} is "${where.label}"` : "",
    ".",
  ].join("");
  const focusRow = focus && focus.dim === rowDim ? pivot.rows.find((r) => r.match === focus.match) : undefined;

  // Shared controls (the folded and the full layout both draw these).
  const showAsCtl = (label: string) => (
    <Segments<ShowAs>
      label={label}
      value={show === "lines" ? "table" : show}
      // Lines waits for three measured waves: not offered until then.
      options={[
        { value: "table", label: "Table" },
        { value: "bars", label: "Bars" },
        { value: "dots", label: "Dots" },
      ]}
      onChange={onShow}
    />
  );
  // Wave over wave needs a second measured wave: the control is hidden until then.
  const wavesCtl = hasPrev ? (
    <Segments<Waves>
      label="Waves"
      value={comparing ? "prev" : "this"}
      options={[
        { value: "this", label: "This wave" },
        { value: "prev", label: "Wave over wave" },
      ]}
      onChange={onWaves}
    />
  ) : null;
  const chartColCtl =
    comparing && show !== "table" && pivot.cols.length > 1 && chartCol ? (
      <Choice label="Chart the column" value={chartCol.match} options={pivot.cols.map((c) => ({ value: c.match, label: colHead(c) }))} onChange={setChartCol} />
    ) : null;
  const whereChip = where ? (
    <div className="grid gap-1">
      <span className={T.label}>Only</span>
      <span className={`inline-flex items-center gap-1 rounded-full border border-[var(--color-primary)] bg-primary-soft py-1 pl-3 pr-1.5 ${T.cap} text-primary`}>
        {where.label}
        <button
          type="button"
          onClick={() => change({ where: null })}
          aria-label={`Show every ${DIM_NOUN[where.dim]} again`}
          title={`Show every ${DIM_NOUN[where.dim]} again`}
          className="rounded-full px-1 hover:bg-surface"
        >
          ×
        </button>
      </span>
    </div>
  ) : null;
  const link = `${T.cap} font-medium text-primary hover:opacity-80`;
  const downloads =
    pivot.rows.length > 0 && pivot.cols.length > 0 ? (
      charted ? (
        <button type="button" onClick={() => svgRef.current && downloadChart(svgRef.current, filename)} className={link}>
          Download this chart
        </button>
      ) : (
        <>
          <button type="button" onClick={downloadTable} className={link}>
            Download this table
          </button>
          <button
            type="button"
            onClick={() =>
              downloadXlsx(
                filename,
                cols.map((c) => c.label),
                ordered.map((r) => cols.map((c) => c.val(r)))
              )
            }
            className={link}
          >
            Excel
          </button>
        </>
      )
    ) : null;
  // The one short line under the sentence: what the number is (when the
  // sentence does not already say it), how to open the answers, and the
  // star only when a starred number is on show. The range tip is still on
  // every number (table cells' title, chart marks' <title>), so hover stays.
  const shownCells = (charted ? chartRows.flatMap((r) => r.values) : [...pivot.cells.values()].map((a) => (a.n > 0 ? { thin: a.n < THIN } : null))).filter(
    (c): c is { thin: boolean } => !!c
  );
  const anyThin = shownCells.some((c) => c.thin);
  const howTo = charted ? "Hover a mark for its range." : evidence ? "Hover a number for its range; click it to read the answers behind it." : "Hover a number for its range.";
  const hint = [controls && measures.length === 1 ? plainTip(lead) : "", howTo, anyThin ? "A starred number rests on few answers." : ""].filter(Boolean).join(" ");

  return (
    <div className="card" ref={boxRef}>
      {controls ? (
        <div className="grid gap-3 border-b border-line px-4 py-3.5">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <Choice
            label="1. Which questions"
            tip="Each kind of question the AI was asked. Numbers are only ever read inside one kind."
            value={pool}
            options={poolChoices}
            onChange={(v) => change({ pool: v as DataPoolKey })}
            width="min-w-[12rem]"
          />
          <Choice
            label="2. One row for each"
            tip="What the table's rows are."
            value={rowDim}
            options={dimChoices(null, "Nothing - one row", "All the answers together")}
            onChange={(v) => change({ row: v as DimKey })}
          />
          <Choice
            label="3. Split columns by"
            tip="Split each number into columns. With nothing here you can show up to four numbers side by side."
            value={colDim}
            options={dimChoices(rowDim, "Nothing - numbers side by side", "Show up to four numbers next to each other")}
            // A real column dimension keeps only the first measure.
            onChange={(v) => change({ col: v as DimKey, measures: v === "none" ? measures.map((m) => m.id) : [lead.id] })}
          />
          <div className="flex flex-wrap items-end gap-2">
            {measures.map((m, i) => (
              <div key={m.id} className="flex items-end gap-0.5">
                <Choice
                  label={i === 0 ? (measures.length > 1 ? "4. Numbers" : "4. Number") : " "}
                  tip={i === 0 ? "What each cell counts. Hover a number in the table for its range." : undefined}
                  value={m.id}
                  options={measureChoices(i)}
                  onChange={(v) => setMeasureAt(i, v)}
                  width="min-w-[9rem]"
                />
                {i > 0 && (
                  <button
                    type="button"
                    onClick={() => change({ measures: measures.filter((x) => x.id !== m.id).map((x) => x.id) })}
                    aria-label={`Remove ${mLabel(m)}`}
                    title="Remove this number"
                    className="mb-1.5 rounded px-1 text-[13px] text-ink-3 hover:text-ink"
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
            {measures.length < MAX_MEASURES && legalMeasures.length > measures.length && (
              <button
                type="button"
                onClick={colDim === "none" ? addMeasure : undefined}
                disabled={colDim !== "none"}
                title={colDim !== "none" ? "Numbers side by side need the columns set to Nothing" : "Show another number beside this one"}
                className={`mb-1.5 ${T.ctl} ${colDim === "none" ? "text-primary hover:opacity-80" : "cursor-not-allowed text-ink-3/60"}`}
              >
                + Add a number
              </button>
            )}
          </div>
          {res.needsBrand && (
            <Choice
              label="For brand"
              tip="These numbers are read for one brand."
              value={String(brand)}
              options={data.brands.flatMap((b, i) => (b.listed ? [{ value: String(i), label: i === data.target ? `${b.name} (you)` : b.name }] : []))}
              onChange={(v) => {
                const i = Number(v);
                change({ brand: i === data.target ? null : data.brands[i].name });
              }}
            />
          )}
          {res.needsArg && data.args.length > 0 && (
            <Choice
              label="For argument"
              value={String(arg)}
              options={data.args.map((a, i) => ({ value: String(i), label: a }))}
              onChange={(v) => change({ arg: data.args[Number(v)] ?? null })}
              width="min-w-[12rem]"
            />
          )}
          {res.needsSrc && (data.sources?.length ?? 0) > 0 && (
            <Choice
              label="For source"
              tip="These numbers are read for one site the AI cites. Sites are listed most cited first."
              value={String(src)}
              options={data.sources.map((x, i) => ({ value: String(i), label: x }))}
              onChange={(v) => change({ src: data.sources[Number(v)] ?? null })}
              width="min-w-[12rem]"
            />
          )}
        </div>
          <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
            {showAsCtl("5. Show as")}
            {wavesCtl}
            {chartColCtl}
            {whereChip}
            <span className="ml-auto mb-1 flex items-center gap-3">
              {onControls && (
                <button type="button" onClick={() => onControls(false)} className={`${T.ctl} text-primary hover:opacity-80`}>
                  Hide the controls
                </button>
              )}
              {onReset && (
                <button
                  type="button"
                  onClick={onReset}
                  disabled={!resetTo}
                  title={resetTo ? `Back to "${resetTo}"` : "Nothing changed yet"}
                  className={`rounded-lg border px-3 py-1 ${T.ctl} ${resetTo ? "border-line text-ink-2 hover:border-ink-3 hover:text-ink" : "cursor-not-allowed border-line/60 text-ink-3/50"}`}
                >
                  Reset
                </button>
              )}
            </span>
          </div>
        </div>
      ) : (
        // A ready-made table: its one sentence, Show as and the downloads.
        <div className="grid gap-3 border-b border-line px-4 py-3.5">
          <p className={`${T.body} max-w-[75ch] text-ink`}>{desc}</p>
          <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
            {showAsCtl("Show as")}
            {wavesCtl}
            {chartColCtl}
            {whereChip}
            <span className="ml-auto mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              {downloads}
              {onControls && (
                <button type="button" onClick={() => onControls(true)} className={`${T.ctl} text-ink-3 hover:text-ink`}>
                  Change this table
                </button>
              )}
            </span>
          </div>
        </div>
      )}
      <div className="px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <div className="grid max-w-[75ch] gap-1">
            {controls && <p className={`${T.body} font-medium text-ink`}>{sentence}</p>}
            <p className={`${T.cap} text-ink-3`}>{hint}</p>
            {focus && (
              <p className={`${T.cap} text-ink-2`}>
                {focusRow ? (
                  <>
                    Highlighted: <b className="font-semibold text-ink">{focusRow.label}</b>
                  </>
                ) : (
                  <>&ldquo;{focus.match}&rdquo; is not a row of this table.</>
                )}{" "}
                {onClearFocus && (
                  <button type="button" onClick={onClearFocus} className="font-medium text-primary hover:opacity-80">
                    Clear
                  </button>
                )}
              </p>
            )}
          </div>
          {controls && downloads && <span className="flex gap-3">{downloads}</span>}
        </div>
        {comparing && prevData === undefined && <p className="mt-2 text-[12px] text-ink-3">Reading the previous wave...</p>}
        {comparing && prevData === null && <p className="mt-2 text-[12px] text-ink-3">The previous wave could not be read.</p>}
        {pivot.rows.length === 0 || pivot.cols.length === 0 ? (
          <p className="mt-3 text-[13px] text-ink-3">No answers count toward this measure here.</p>
        ) : charted ? (
          <div className="mt-3 grid gap-2">
            {show === "bars" ? (
              <BarsChart series={series} rows={chartRows} svgRef={svgRef} highlight={focusRow?.key} />
            ) : (
              <DotsChart series={series} rows={chartRows} svgRef={svgRef} highlight={focusRow?.key} />
            )}
            {ordered.length > CHART_ROWS && (
              <p className="text-[12px] text-ink-3">The chart shows the first rows in the table&apos;s order; the table lists every row.</p>
            )}
          </div>
        ) : (
          <>
            {show !== "table" && tooMany && (
              <p className="mt-3 text-[12px] text-ink-3">This table has too many columns to chart, so it is shown as a table.</p>
            )}
            <SortTable
              key={sig}
              cols={cols}
              rows={rows}
              filename={`${filename}.csv`}
              defaultSort={sort}
              onSort={(s) => setSortPick({ ...s, sig })}
              activeRow={focusRow ? (r) => r.v.key === focusRow.key : undefined}
              noDownload
            />
          </>
        )}
      </div>
      {drill && <EvidencePanel runId={runId} request={drill} onClose={closeDrill} />}
    </div>
  );
}
