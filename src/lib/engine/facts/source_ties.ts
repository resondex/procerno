/**
 * Which sources an answer's TEXT points to, and on which line (fact layer, layer 1, 2026-11-19). Every other source
 * number is answer-level ("this answer cites nerdwallet.com"); this reader adds two facts read from the stored answer
 * text, with no model:
 *
 *  1. How the text points to its sources - the tie style:
 *       "marks"  numbered marks [n] after a sentence or bullet, [n] = the n-th URL (1-based) of the answer's
 *                citations (the Perplexity engines);
 *       "links"  markdown links [label](https://...) or bare URLs next to the claim (the ChatGPT search engines);
 *       "none"   nothing in the text points anywhere (the Claude search engines store only the list) - the tie is
 *                UNKNOWN, never "unsourced".
 *     The style is read from the text, not the engine: marks win when any [n] resolves to a citation, else links when
 *     any link or bare URL resolves to a site.
 *
 *  2. The LINE each coded decision rule and the deciding quote sit on. A line is one bullet, list item, heading,
 *     table row or paragraph line of the stored text (split on newlines; empty lines and table separator rows
 *     skipped). The agreed first rule: a source is tied to the WHOLE line it is marked on, never to a phrase inside
 *     it, and nothing is inherited from other lines.
 *
 * A line whose only content is links, URLs or marks (a "Sources:" footer, a reference list) still points, but is
 * flagged `footer` and left out of the sites "pointed to next to a claim" (`used`); `all` keeps both.
 *
 * locate(): exact (the wording's words in a row, punctuation and case set aside), else words (every content-word
 * stem of the wording present in the line, in order, gaps allowed - the coder compresses), else best (the line with
 * the largest share of the wording's stems: at least 0.6 of them and at least 2, and a clear winner - the runner-up
 * at least 0.15 lower, or exactly one of the near lines naming the rule's choice or product); otherwise unlocated.
 * Stems are definition_overlap.ts's (first five letters of a content word). When a wording matches several lines
 * equally (exact or words), the rules' order decides: the coder lists rules in answer order, so the first matching
 * line at or after the previous located rule's line, else the first match.
 *
 * Pure and browser-safe: imports only pure helpers.
 */
import { plainText } from "../../answer_passage";
import { definitionStems } from "../definition_overlap";
import { siteOf } from "./sources";

export type TieStyle = "marks" | "links" | "none";

export interface TieLine {
  /** The line as stored (trimmed). */
  text: string;
  /** Its sentences (plain text) - recorded, not counted: every number uses the line. */
  sentences: string[];
  /** The sites the line points to, in order of first pointer, each once. */
  sites: string[];
  /** The line's only content is links, URLs or marks. */
  footer: boolean;
}

export interface TieRead {
  style: TieStyle;
  lines: TieLine[];
  /** Sites pointed to on a non-footer line (next to a claim), in order of first pointer. */
  used: string[];
  /** Sites pointed to on any line, footers included. */
  all: string[];
}

export type LocateHow = "exact" | "words" | "best";

export interface Located {
  line: number;
  how: LocateHow;
}

export interface LocatedTie extends Located {
  sites: string[];
}

/* ------------------------------- pointers ------------------------------- */

const MARK = /\[(\d{1,3})\](?!\()/g;
const MD_LINK = /\[([^\]\n]*)\]\(\s*<?(https?:\/\/[^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const BARE_URL = /https?:\/\/[^\s<>()[\]"'`]+/g;

/** A bare URL's trailing punctuation is prose, not URL. */
const trimUrl = (u: string) => u.replace(/[.,;:!?'"*_]+$/g, "");

/** The sites a stretch of text points to, in order (marks resolved through the citations). */
function pointersOf(text: string, citations: readonly string[]): { marks: string[]; links: string[] } {
  const marks: string[] = [];
  const links: string[] = [];
  for (const m of text.matchAll(MARK)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= citations.length) {
      const s = siteOf(citations[n - 1]);
      if (s) marks.push(s);
    }
  }
  // Markdown links first; then bare URLs outside them.
  const rest = text.replace(MD_LINK, (_all, _label, url: string) => {
    const s = siteOf(trimUrl(url));
    if (s) links.push(s);
    return " ";
  });
  for (const m of rest.matchAll(BARE_URL)) {
    const s = siteOf(trimUrl(m[0]));
    if (s) links.push(s);
  }
  return { marks, links };
}

/** The answer's tie style (see the module note). */
export function tieStyle(text: string, citations: readonly string[] | null | undefined): TieStyle {
  const p = pointersOf(text ?? "", citations ?? []);
  if (p.marks.length > 0) return "marks";
  if (p.links.length > 0) return "links";
  return "none";
}

/* ------------------------------- lines ------------------------------- */

/** Words that may stand beside links on a footer line ("Sources:", "References"). */
const FOOTER_WORDS = new Set(["source", "sources", "reference", "references", "citation", "citations", "link", "links", "further", "reading", "read", "more", "see", "also", "learn", "via", "and"]);

/** Table separator rows and lines with nothing to read. */
const isEmptyLine = (l: string) => !/[A-Za-z0-9]/.test(l);

/** What is left of a line once links (labels included), URLs and marks go - the footer test. */
function withoutPointers(line: string): string {
  return line.replace(MD_LINK, " ").replace(BARE_URL, " ").replace(MARK, " ");
}

function isFooter(line: string): boolean {
  const words = (withoutPointers(line).toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !/^\d+$/.test(w));
  return words.every((w) => FOOTER_WORDS.has(w));
}

/** Read an answer: its style, its lines with the sites each points to, and the sites used next to a claim. */
export function readTies(text: string, citations: readonly string[] | null | undefined): TieRead {
  const cites = citations ?? [];
  const lines: TieLine[] = [];
  const used: string[] = [];
  const all: string[] = [];
  let anyMark = false;
  let anyLink = false;
  for (const raw of (text ?? "").split(/\r?\n/)) {
    const t = raw.trim();
    if (!t || isEmptyLine(t)) continue;
    const p = pointersOf(t, cites);
    if (p.marks.length) anyMark = true;
    if (p.links.length) anyLink = true;
    const sites = [...new Set([...p.marks, ...p.links])];
    const footer = sites.length > 0 && isFooter(t);
    for (const s of sites) {
      if (!all.includes(s)) all.push(s);
      if (!footer && !used.includes(s)) used.push(s);
    }
    const plain = plainText(t.replace(MARK, ""));
    lines.push({ text: t, sentences: plain.split(/(?<=[.!?])\s+/).filter(Boolean), sites, footer });
  }
  return { style: anyMark ? "marks" : anyLink ? "links" : "none", lines, used, all };
}

/* ------------------------------- locate ------------------------------- */

/** A stretch of text as locate compares it: marks, link syntax and markup out, quotes straightened, lower case,
 * every run of non-letters/digits one space. */
export function normForLocate(s: string): string {
  return plainText(
    (s ?? "")
      .replace(MARK, " ")
      .replace(MD_LINK, (_a, label: string) => ` ${label} `)
      .replace(BARE_URL, " ")
      .replace(/\(\s*\)/g, " ")
  )
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .toLowerCase()
    .replace(/'s\b/g, "s")
    .replace(/'/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const NO_EXCLUDE = new Set<string>();

/** The content-word stems of a stretch of normalised text, in order, every occurrence (definition_overlap's stems,
 * after a plural "s" is dropped from a word of four letters or more, so "team" and "teams" meet - five-letter stems
 * already fold longer words). */
function stemSeq(norm: string): string[] {
  const out: string[] = [];
  for (const raw of norm.split(" ")) {
    if (!raw) continue;
    const w = raw.length >= 4 && /[^s]s$/.test(raw) ? raw.slice(0, -1) : raw;
    const st = definitionStems(w, NO_EXCLUDE);
    for (const k of st.keys()) out.push(k);
  }
  return out;
}

/** Every item of `need` present in `seq` in order, gaps allowed. */
function inOrder(seq: readonly string[], need: readonly string[]): boolean {
  let i = 0;
  for (const s of seq) {
    if (s === need[i]) i++;
    if (i === need.length) return true;
  }
  return need.length === 0;
}

/** The share of `need`'s distinct stems present in `have`, and how many. */
function shareOf(have: ReadonlySet<string>, need: readonly string[]): { share: number; present: number } {
  const distinct = [...new Set(need)];
  const present = distinct.filter((s) => have.has(s)).length;
  return { share: distinct.length ? present / distinct.length : 0, present };
}

/** Prepared lines for repeated locate calls on one answer. */
export interface LocateLines {
  norm: string[];
  stems: string[][];
  stemSets: Set<string>[];
}

export function prepareLines(lines: readonly { text: string }[]): LocateLines {
  const norm = lines.map((l) => normForLocate(l.text));
  const stems = norm.map(stemSeq);
  return { norm, stems, stemSets: stems.map((s) => new Set(s)) };
}

export interface LocateOpts {
  /** The previous located rule's line: among equal matches, the first at or after it wins. */
  after?: number | null;
  /** Names the rule chooses (its choice, its product): break a "best" tie. */
  names?: readonly (string | null | undefined)[];
  /** Methods allowed (default all three). */
  methods?: readonly LocateHow[];
}

/** Of several equally matching lines, the one the rules' order points at. */
function byOrder(cands: readonly number[], after: number | null | undefined): number {
  if (after != null) {
    const next = cands.find((i) => i >= after);
    if (next !== undefined) return next;
  }
  return cands[0];
}

const BEST_MIN_SHARE = 0.6;
const BEST_MIN_PRESENT = 2;
const BEST_CLEAR = 0.15;
const WORDS_MIN = 2;

/** The line a piece of wording sits on (see the module note), or null. `lines` may be the raw lines or prepared. */
export function locate(lines: readonly { text: string }[] | LocateLines, wording: string, opts: LocateOpts = {}): Located | null {
  const L: LocateLines = "norm" in lines ? (lines as LocateLines) : prepareLines(lines as readonly { text: string }[]);
  const methods = new Set(opts.methods ?? ["exact", "words", "best"]);
  const w = normForLocate(wording);
  if (!w) return null;
  // (a) exact: the wording's words in a row.
  if (methods.has("exact")) {
    const pad = ` ${w} `;
    const hits = L.norm.map((l, i) => (` ${l} `.includes(pad) ? i : -1)).filter((i) => i >= 0);
    if (hits.length) return { line: byOrder(hits, opts.after), how: "exact" };
  }
  const need = stemSeq(w);
  // (b) words: every content stem in order, gaps allowed.
  if (methods.has("words") && need.length >= WORDS_MIN) {
    const hits = L.stems.map((s, i) => (inOrder(s, need) ? i : -1)).filter((i) => i >= 0);
    if (hits.length) return { line: byOrder(hits, opts.after), how: "words" };
  }
  // (c) best: the largest share of the wording's stems, with a clear winner.
  if (methods.has("best") && need.length >= BEST_MIN_PRESENT) {
    const scored = L.stemSets
      .map((set, i) => ({ i, ...shareOf(set, need) }))
      .filter((x) => x.share >= BEST_MIN_SHARE && x.present >= BEST_MIN_PRESENT)
      .sort((a, b) => b.share - a.share || a.i - b.i);
    if (scored.length === 0) return null;
    const top = scored[0];
    const near = scored.filter((x) => top.share - x.share < BEST_CLEAR);
    if (near.length === 1) return { line: top.i, how: "best" };
    const names = (opts.names ?? []).map((n) => normForLocate(n ?? "")).filter(Boolean);
    if (names.length) {
      const naming = near.filter((x) => names.some((n) => ` ${L.norm[x.i]} `.includes(` ${n} `)));
      if (naming.length === 1) return { line: naming[0].i, how: "best" };
    }
    return null;
  }
  return null;
}

/* ------------------------------- one answer ------------------------------- */

export interface AnswerTies {
  style: TieStyle;
  /** Sites pointed to next to a claim (non-footer lines). */
  used: string[];
  /** Per decision rule (aligned): where it sits and the sites its line points to; null = not located. */
  rules: (LocatedTie | null)[];
  /** The deciding quote; null = not located (or no quote). */
  quote: LocatedTie | null;
  lines: TieLine[];
}

/** The whole reading for one answer. */
export function tiesOf(
  text: string,
  citations: readonly string[] | null | undefined,
  rules: readonly { condition: string; choice?: string | null; product?: string | null }[] | null | undefined,
  quote: string | null | undefined
): AnswerTies {
  const read = readTies(text, citations);
  const prepared = prepareLines(read.lines);
  const at = (loc: Located | null): LocatedTie | null => (loc ? { ...loc, sites: [...read.lines[loc.line].sites] } : null);
  let prev: number | null = null;
  const out: (LocatedTie | null)[] = [];
  for (const r of rules ?? []) {
    const loc = locate(prepared, r.condition ?? "", { after: prev, names: [r.choice ?? null, r.product ?? null] });
    if (loc) prev = loc.line;
    out.push(at(loc));
  }
  const q = quote && quote.trim() ? at(locate(prepared, quote)) : null;
  return { style: read.style, used: read.used, rules: out, quote: q, lines: read.lines };
}

/* ------------------------------- the saved form ------------------------------- */

/** One answer in the run's saved row: s = 0 none / 1 marks / 2 links; u = used site indexes; r = per rule
 * [line, how, site indexes] or null; q = the quote, the same. */
export interface StoredAnswerTies {
  s: 0 | 1 | 2;
  u: number[];
  r: ([number, LocateHow, number[]] | null)[];
  q: [number, LocateHow, number[]] | null;
}

export interface StoredRunTies {
  answers: Record<string, StoredAnswerTies>;
  sites: string[];
}

const STYLE_CODE: Record<TieStyle, 0 | 1 | 2> = { none: 0, marks: 1, links: 2 };
const STYLE_OF: TieStyle[] = ["none", "marks", "links"];

/** The saved row for a run: one entry per answer read, sites indexed. Deterministic for identical input order. */
export function encodeRunTies(items: readonly { id: string; ties: AnswerTies }[]): StoredRunTies {
  const sites: string[] = [];
  const at = new Map<string, number>();
  const idx = (s: string) => {
    let i = at.get(s);
    if (i === undefined) {
      i = sites.length;
      sites.push(s);
      at.set(s, i);
    }
    return i;
  };
  const loc = (t: LocatedTie | null): [number, LocateHow, number[]] | null => (t ? [t.line, t.how, t.sites.map(idx)] : null);
  const answers: Record<string, StoredAnswerTies> = {};
  for (const { id, ties } of [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    answers[id] = { s: STYLE_CODE[ties.style], u: ties.used.map(idx), r: ties.rules.map(loc), q: loc(ties.quote) };
  }
  return { answers, sites };
}

/** One answer's saved entry read back. */
export interface DecodedTies {
  style: TieStyle;
  used: string[];
  rules: (LocatedTie | null)[];
  quote: LocatedTie | null;
}

export function decodeAnswerTies(row: StoredRunTies, id: string): DecodedTies | null {
  const a = row.answers[id];
  if (!a) return null;
  const site = (i: number) => row.sites[i];
  const loc = (t: [number, LocateHow, number[]] | null): LocatedTie | null => (t ? { line: t[0], how: t[1], sites: t[2].map(site) } : null);
  return { style: STYLE_OF[a.s] ?? "none", used: a.u.map(site), rules: a.r.map(loc), quote: loc(a.q) };
}
