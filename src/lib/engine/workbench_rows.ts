/**
 * The Data page's payload and its decoder (fact layer step 6, 2026-11-17) - pure, so the browser reads it. The
 * server (workbench.ts) writes the run's answer facts in a compact form; `decodeFacts` reads them back into the
 * AnswerFact shape the measure book's numerators and bases read (facts/measure_book.ts), so a Data page cell is
 * counted by the very rule every other screen counts with.
 *
 * Only the fields the measures read are carried. Left out on purpose: brands outside of analysis among the brands
 * an answer names (ruling 8 - never a subject; the measures that read the bucket read only brands in analysis), the
 * written forms, conditions, pairings, decision rules and products (no Data page number reads them). The sites an
 * answer cites ride as indexes into `sources` (null = the assistant does not search), each site with its owners;
 * where the text points to them (`ties`, source_ties.ts) rides as the tie style, the cited sites pointed to next to a
 * claim, and the sites the deciding sentence's line points to.
 */
import type { AnswerFact, Bucket, NamedBrand, QuestionType } from "./facts/answer_facts";
import { VERDICT_FIELDS, VERDICT_VALUES } from "./facts/basics";
import type { DataPoolKey } from "./facts/measure_book";
import type { EngineMode, EngineTier } from "./providers";
import { SITE_TYPES } from "../site_types";

export interface WbBrand {
  /** The dictionary entry id ("?<...>" for a name the dictionary cannot place). */
  key: string;
  name: string;
  role: "target" | "competitor" | "emerged";
  /** Parent company (the company rows); null = its own company. */
  parent: string | null;
  /** Ruling 8: in analysis, outside of analysis, or outside the category. */
  bucket: Bucket;
  /** In analysis - a brand the page lists (rows, pickers). */
  listed: boolean;
  /** The dictionary's other names for it (the Data page's search). */
  aliases?: string[];
}

export interface WbEngine {
  id: string;
  label: string;
  vendor: string;
  tier: EngineTier;
  mode: EngineMode;
}

export interface WbPrompt {
  text: string;
  stage: string;
  type: QuestionType;
  /** The Data page group it sits in (measure_book.ts DATA_POOLS). */
  pool: DataPoolKey;
  /** Index into `rooms`; -1 = asked of no particular buyer. */
  room: number;
  /** Index into `worries`; -1 = carries no worry. */
  worry: number;
  /** Index into `angles` on head-to-heads and switching; -1 elsewhere. */
  angle: number;
  /** Index into `brands` of the rival or class brand the question names; -1 = none. */
  rival: number;
  /** Index into `cells` / `cellIds`: the question (a seed and its rewordings). */
  cell: number;
}

/** [engine, prompt, response, pick, brands, args, verdicts, sent, price, sources, ties] - see workbench.ts. */
export type WbFact = [
  number,
  number,
  number,
  number,
  ([number, number] | [number, number, number[]])[],
  number[],
  number[],
  [number[], number] | null,
  [number, number[]] | null,
  number[] | null,
  WbTies | null,
];
/** [style 0 none / 1 marks / 2 links, used: indexes into `sources`, quote: indexes into `sources` its line points to
 * (null = not located), pick: indexes into `sources` the pick's lines point to (null = no pick, or not found; absent on
 * an older payload)]; the row's ties are null when the answer cites nothing or the run has no saved row. */
export type WbTies = [number, number[], number[] | null, (number[] | null)?];
export const R = { engine: 0, prompt: 1, response: 2, pick: 3, brands: 4, args: 5, verdicts: 6, sent: 7, price: 8, sources: 9, ties: 10 } as const;
const TIE_STYLE = ["none", "marks", "links"] as const;

export interface WorkbenchView {
  runId: string;
  projectId: string;
  source: string;
  brand: string;
  /** Index of the tracker in `brands`. */
  target: number;
  /** What to buy answers coded on the panel, and those with no code row. */
  answers: number;
  uncoded: number;
  /** The assistants the payload was cut to (the Panel lens); null = the whole core panel. Every cell's fact scope
   * carries it. */
  engineScope: string[] | null;
  brands: WbBrand[];
  engines: WbEngine[];
  prompts: WbPrompt[];
  rooms: string[];
  worries: string[];
  angles: string[];
  /** Each question's seed wording, index-addressed by prompts' `cell`. */
  cells: string[];
  /** Each question's id (its intent), index-addressed by prompts' `cell` - a fact scope's `intent`. */
  cellIds: string[];
  /** Arguments and topics, most carried first. */
  args: string[];
  /** The sites the answers cite (facts/sources.ts), most cited first. */
  sources: string[];
  /** Whose own site each source is: indexes into `brands`, [] = nobody's (aligned with `sources`). */
  sourceOwner: number[][];
  /** What kind of site each source is: an index into SITE_TYPES, -1 = untyped (aligned with `sources`); absent when the
   * payload was built without the site types (lib/site_types.ts). */
  sourceType?: number[];
  /** Answer ids, index-addressed by facts (the evidence drill). */
  responseIds: string[];
  facts: WbFact[];
}

const PRICE = ["rival", "own", "nowhere"] as const;

const memo = new WeakMap<WorkbenchView, AnswerFact[]>();

/** The payload's rows as answer facts (aligned with `view.facts`), memoized per payload. */
export function decodeFacts(view: WorkbenchView): AnswerFact[] {
  const hit = memo.get(view);
  if (hit) return hit;
  const B = view.brands;
  const brand = (i: number) => ({ key: B[i].key, name: B[i].name });
  const out = view.facts.map((r): AnswerFact => {
    const p = view.prompts[r[R.prompt]];
    const e = view.engines[r[R.engine]];
    const pickIdx = r[R.pick];
    const verdicts: AnswerFact["verdicts"] = {};
    VERDICT_FIELDS.forEach((f, i) => {
      const v = r[R.verdicts][i];
      if (v >= 0) verdicts[f] = VERDICT_VALUES[f][v];
    });
    const sent = r[R.sent];
    const price = r[R.price];
    const srcs = r[R.sources];
    const tie = r[R.ties] ?? null;
    const readable = !!tie && tie[0] !== 0;
    const usedSet = new Set((tie?.[1] ?? []).map((i) => view.sources[i]));
    return {
      responseId: view.responseIds[r[R.response]],
      promptId: String(r[R.prompt]),
      intentId: view.cellIds[p.cell],
      stage: p.stage,
      type: p.type,
      schema: "choice",
      situation: p.room >= 0 ? view.rooms[p.room] : null,
      worry: p.worry >= 0 ? view.worries[p.worry] : null,
      angle: p.angle >= 0 ? view.angles[p.angle] : null,
      rival: p.rival >= 0 ? brand(p.rival) : null,
      line: null,
      engine: { id: e.id, vendor: e.vendor, tier: e.tier, mode: e.mode },
      pick:
        pickIdx < 0
          ? { state: "none", key: null, name: null, written: null }
          : { state: B[pickIdx].bucket, ...brand(pickIdx), written: null, ...(readable ? { at: tie![3] ? { lines: [0], sites: tie![3].map((x) => view.sources[x]) } : { lines: [], sites: [] } } : {}) },
      // Line numbers are not carried: a found brand or pick reads as one placeholder line (the measures read only
      // whether it was found and the sites).
      brands: r[R.brands].map(
        ([i, bits, sites], order): NamedBrand => ({
          ...brand(i),
          bucket: "in_analysis",
          recommended: (bits & 1) === 1,
          framedRecommended: false,
          negative: (bits & 2) === 2,
          order,
          mentioned: true,
          written: "",
          forms: [],
          recForms: [],
          ...(readable ? { at: { lines: (bits & 4) === 4 ? [0] : [], sites: (sites ?? []).map((x) => view.sources[x]) } } : {}),
        })
      ),
      verdicts,
      args: r[R.args].map((a) => view.args[a]),
      argsKind: null,
      sent: sent ? { brands: sent[0].map((i) => ({ ...brand(i), forms: [] })), own: Array<string>(sent[1]).fill(""), outside: [] } : null,
      price: price ? { bucket: PRICE[price[0]], rivals: price[1].map(brand), own: [] } : null,
      pairings: null,
      rules: null,
      conds: null,
      sources: srcs
        ? srcs.map((i) => ({
            site: view.sources[i],
            owners: (view.sourceOwner[i] ?? []).map((j) => B[j].key),
            ...(readable ? { used: usedSet.has(view.sources[i]) } : {}),
            ...(view.sourceType ? { type: SITE_TYPES[view.sourceType[i]] ?? null } : {}),
          }))
        : null,
      ties: tie ? { style: TIE_STYLE[tie[0]] ?? "none", used: [...usedSet] } : null,
      ...(readable ? { quoteAt: tie![2] ? { line: 0, how: "exact" as const, sites: tie![2].map((i) => view.sources[i]) } : null } : {}),
    };
  });
  memo.set(view, out);
  return out;
}
