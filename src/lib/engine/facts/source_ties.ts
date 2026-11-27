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
 *  2. The LINE each coded decision rule, the deciding quote and each brand form sit on, and WHERE on it. A line is
 *     one bullet, list item, heading, table row or paragraph line of the stored text (split on newlines; empty lines
 *     and table separator rows skipped).
 *
 * THE ATTRIBUTION RULE (Tyler 2026-11-26, CODING_DECISIONS.md "Source location rules"; `attribute` is the one place
 * it lives). Each line is cut into units - its sentences, or its cells on a table row - and a source counts by where
 * its pointer sits:
 *   - a paragraph line whose ONLY pointers sit at its very end (nothing but pointers and punctuation after the last
 *     word): they count for the whole line ("paragraph" mode);
 *   - a paragraph line with a pointer anywhere before its end: every pointer counts for its own sentence only, the
 *     one at the end included, and a sentence with no pointer gets no source ("sentence" mode). A pointer in the
 *     middle of a sentence counts for the whole sentence; a pointer right after a sentence's closing punctuation
 *     ("...flavor.[3] For plain...", "...sentence. ([site](url)) Next...") belongs to the sentence before it;
 *   - a bullet, list item or heading is its own line, by the same two rules;
 *   - a table row: a pointer counts for its own cell ("cells" mode); in a table with one product per row
 *     (productPerRow), a row whose only pointers sit in its LAST cell counts for the whole row ("row" mode);
 *   - nothing carries between lines.
 * Each tie records how close it is, the closest winning: "sentence" (the pointer is on the item's own sentence - an
 * item in the last sentence of a paragraph-mode line, or on a one-sentence line, included), "cell" (its own cell),
 * "paragraph" (its sentence has no pointer, it gets the sites only through the paragraph rule), "row" (the row
 * reading, the item not in the last cell). A line whose units cannot be mapped onto its display text falls back to
 * the whole line (mode "whole", counted in `fallbacks`).
 *
 * A line whose only content is links, URLs or marks (a "Sources:" footer, a reference list) still points, but is
 * flagged `footer` (mode "footer", whole line as before) and left out of the sites "pointed to next to a claim"
 * (`used`); `all` keeps both.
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
import { BRAND_DOMINATED, COMMON_WORDS } from "../everyday_words";

export type TieStyle = "marks" | "links" | "none";

/** How close a source sits to the item it counts for (see the module note); the closest wins. */
export type TieKind = "sentence" | "cell" | "paragraph" | "row";
/** Closest first. */
const TIE_RANK: Record<TieKind, number> = { sentence: 0, cell: 1, paragraph: 2, row: 3 };

/** How a line's pointers count (see the module note). "plain" = it points nowhere. */
export type LineMode = "plain" | "footer" | "paragraph" | "sentence" | "cells" | "row" | "whole";

/** One sentence (a paragraph line) or one cell (a table row) of a line. */
export interface TieUnit {
  /** Its text as a reader sees it (displayLine). */
  text: string;
  /** Its characters in the line's display text (displayLine(line)), the units covering the line end to end; -1 / -1
   * = not in the display text (a cell holding only pointers). */
  start: number;
  end: number;
  /** The sites its own pointers point to, in order, each once. */
  sites: string[];
}

export interface TieLine {
  /** The line as stored (trimmed). */
  text: string;
  /** Its sentences (plain text; a table row's cells) - the units' texts. */
  sentences: string[];
  /** The sites the line points to, in order of first pointer, each once. */
  sites: string[];
  /** The line's only content is links, URLs or marks. */
  footer: boolean;
  /** The line as a reader sees it (displayLine); every span and unit is in these characters. */
  display: string;
  mode: LineMode;
  units: TieUnit[];
}

export interface TieRead {
  style: TieStyle;
  lines: TieLine[];
  /** Sites pointed to on a non-footer line (next to a claim), in order of first pointer. */
  used: string[];
  /** Sites pointed to on any line, footers included. */
  all: string[];
  /** Lines with pointers whose units could not be mapped onto their display text (read as the whole line). */
  fallbacks: number;
  /** Tables with at least one pointer: judged one product per row (productPerRow), and the rest. */
  tables: { perRow: number; byCell: number };
}

export type LocateHow = "exact" | "words" | "best";

export interface Located {
  line: number;
  how: LocateHow;
}

export interface LocatedTie extends Located {
  sites: string[];
  /** How close the closest of its sites sits; null = no site counts for it. */
  tie: TieKind | null;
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

/* ------------------------------- units: sentences and cells ------------------------------- */

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const SEPARATOR_ROW = /^\s*\|?[\s:|-]+\|?\s*$/;
/** Every pointer kind in one pass, left to right (a markdown link before the bare URL inside it). */
const POINTER = new RegExp(`${MD_LINK.source}|${MARK.source}|${BARE_URL.source}`, "g");
/** A pointer's placeholder in a line being cut into sentences (URLs carry periods; a placeholder carries none). */
const PH = /(\d+)/g;
const ph = (i: number) => `${i}`;

/** A line with every pointer replaced by a placeholder, and what each placeholder stands for. A bare URL's trailing
 * punctuation stays prose. A link's label is hidden with the link (it is the pointer). */
function withPlaceholders(line: string, cites: readonly string[]): { p: string; ptrs: { raw: string; site: string | null }[] } {
  const ptrs: { raw: string; site: string | null }[] = [];
  const p = line.replace(POINTER, (m: string, _label: string | undefined, url: string | undefined, n: string | undefined) => {
    if (url !== undefined) {
      ptrs.push({ raw: m, site: siteOf(trimUrl(url)) });
      return ph(ptrs.length - 1);
    }
    if (n !== undefined) {
      const k = Number(n);
      ptrs.push({ raw: m, site: k >= 1 && k <= cites.length ? siteOf(cites[k - 1]) : null });
      return ph(ptrs.length - 1);
    }
    const u = trimUrl(m);
    ptrs.push({ raw: u, site: siteOf(u) });
    return ph(ptrs.length - 1) + m.slice(u.length);
  });
  return { p, ptrs };
}

/** Words a period does not end a sentence after (lower case, with their dots). */
const NO_SPLIT_AFTER = new Set(["e.g.", "i.e.", "vs.", "v.", "u.s.", "u.k.", "mr.", "mrs.", "ms.", "dr.", "st.", "no.", "approx.", "cf.", "fig.", "jr.", "sr.", "inc.", "co.", "ltd."]);
/** A sentence end: closing punctuation, any closing quotes / brackets / markup, any pointers right after it, then
 * white space. */
const SENTENCE_END = /[.!?]+["'”’)\]*_]*(?:\d+)*(\s+)/g;
const hasWords = (s: string) => /[\p{L}\p{N}]/u.test(s.replace(PH, ""));
/** A fragment's opening that is only pointers (with brackets and punctuation around them): it belongs to the
 * sentence before ("...sentence. ([site](url)) Next..."). */
const LEADING_POINTERS = /^(?:\s|[,;:.)\]]|\d+|\((?:\s*\d+[\s,;]*)+\))+/;

/** A placeholder line cut into its sentences (rule 2 of the module note): never at a listed abbreviation, an initial,
 * a list number opening the line, or before a lower-case word; pointers right after a sentence's end stay with it;
 * a fragment with no words joins the sentence before (or the next, when it opens the line). */
function sentencesOf(p: string): string[] {
  const cuts: number[] = [];
  let from = 0;
  for (const m of p.matchAll(SENTENCE_END)) {
    const at = m.index! + m[0].length;
    if (at >= p.length) continue;
    const punct = m.index!;
    const token = (p.slice(from, punct + 1).match(/(\S+)$/)?.[1] ?? "").toLowerCase().replace(/^[("'“‘*_[]+/, "");
    const word = token.replace(/[.!?]+$/, "");
    if (NO_SPLIT_AFTER.has(token) || /^(?:[a-z]\.)+$/.test(token) || /^\p{L}$/u.test(word)) continue;
    if (/^\d+$/.test(word) && !/\p{L}/u.test(p.slice(from, punct).replace(PH, ""))) continue;
    const next = p.slice(at).replace(/^(?:[*_"'“‘(]|\d+)+/, "");
    if (/^\p{Ll}/u.test(next)) continue;
    cuts.push(at);
    from = at;
  }
  const frags: string[] = [];
  let a = 0;
  for (const c of [...cuts, p.length]) {
    frags.push(p.slice(a, c));
    a = c;
  }
  // Pointers opening a fragment go back to the sentence before.
  for (let i = 1; i < frags.length; i++) {
    const lead = frags[i].match(LEADING_POINTERS)?.[0] ?? "";
    if (lead && //.test(lead)) {
      frags[i - 1] += lead;
      frags[i] = frags[i].slice(lead.length);
    }
  }
  const out: string[] = [];
  let carry = "";
  for (const f of frags) {
    if (!f) continue;
    if (hasWords(f)) {
      out.push(carry + f);
      carry = "";
    } else if (out.length) out[out.length - 1] += f;
    else carry += f;
  }
  if (carry) {
    if (out.length) out[out.length - 1] += carry;
    else out.push(carry);
  }
  return out;
}

/** The units' display ranges, found in order in the line's display text (normalised words, token-bounded); units
 * with words cover the line end to end. null = a unit with words was not found (the line falls back). */
function unitRanges(display: string, texts: readonly string[]): { start: number; end: number }[] | null {
  const { norm, map } = normMap(display);
  const pad = ` ${norm} `;
  let cursor = 0;
  const starts: (number | null)[] = [];
  for (const t of texts) {
    const un = normMap(t).norm;
    if (!un) {
      starts.push(null);
      continue;
    }
    const at = pad.indexOf(` ${un} `, cursor);
    if (at < 0) return null;
    starts.push(map[at]);
    cursor = at + un.length + 1;
  }
  const out: { start: number; end: number }[] = texts.map(() => ({ start: -1, end: -1 }));
  const found = starts.map((s, i) => (s === null ? -1 : i)).filter((i) => i >= 0);
  found.forEach((i, k) => {
    out[i] = { start: k === 0 ? 0 : starts[i]!, end: k + 1 < found.length ? starts[found[k + 1]]! : display.length };
  });
  return out;
}

const uniq = (xs: readonly (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];

/** A paragraph line's sentences, its mode and whether its units mapped (rules 1 and 2). */
function proseUnits(t: string, cites: readonly string[], display: string): { mode: LineMode; units: TieUnit[]; mapped: boolean } {
  const { p, ptrs } = withPlaceholders(t, cites);
  const sitesIn = (s: string) => uniq([...s.matchAll(PH)].map((m) => ptrs[Number(m[1])].site));
  // Rule 1: every pointer with a site sits in the trailing run of pointers and punctuation.
  const body = p.replace(/(?:[\s.,;:!?()[\]"'“”‘’*_—–-]|\d+)+$/, "");
  const mode: LineMode = sitesIn(body).length === 0 ? "paragraph" : "sentence";
  const frags = sentencesOf(p);
  const texts = frags.map((f) => displayLine(f.replace(PH, (_m, i: string) => ptrs[Number(i)].raw)));
  const ranges = unitRanges(display, texts);
  if (!ranges) return { mode, units: [], mapped: false };
  return { mode, units: frags.map((f, i) => ({ text: texts[i], ...ranges[i], sites: sitesIn(f) })), mapped: true };
}

/** A table row's cells (raw), the outer pipes dropped. */
const cellsOf = (row: string) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");

/**
 * ONE PRODUCT PER ROW (rule 4's addition; the owner ruled the rule, not this detection - proposed 2026-11-26): fewer
 * than two header cells name a brand form, and at least half of the body rows name one somewhere in the row. Two or
 * more header cells naming a brand means one product per column; no brand forms given means nothing can be told - both read cell by
 * cell. Pointers in a column heading or a row's label cell are read as that cell's (counted on the test copy: 0
 * heading rows and 4 label rows, all in tables with no label column - so no column or label carry is built).
 */
function productPerRow(header: string[] | null, body: string[][], forms: readonly string[]): boolean {
  if (!forms.length || !body.length) return false;
  const names = (cells: string[]) => brandLines(cells.map((c) => ({ text: c })), forms, new Set(forms)).some((b) => b.lines.length > 0);
  // One product per column needs brands heading TWO columns ("Consideration | Linear | Jira"); one heading that only
  // mentions a brand ("Why pair it with Jira") does not make the columns products.
  if (header && header.filter((c) => names([c])).length >= 2) return false;
  return body.filter(names).length * 2 >= body.length;
}

/** Read an answer: its style, its lines with the sites each points to and how they count, and the sites used next
 * to a claim. `forms` (brand names as written) only tell a one-product-per-row table (productPerRow). */
export function readTies(text: string, citations: readonly string[] | null | undefined, forms: readonly string[] = []): TieRead {
  const cites = citations ?? [];
  const raws = (text ?? "").split(/\r?\n/).map((r) => r.trim());
  // Tables: runs of consecutive table rows; a run whose second row is a separator has a header.
  const tableOf = new Map<number, { perRow: boolean }>();
  const tables = { perRow: 0, byCell: 0 };
  for (let i = 0; i < raws.length; ) {
    if (!TABLE_ROW.test(raws[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j < raws.length && TABLE_ROW.test(raws[j])) j++;
    const rows = raws.slice(i, j).map((r, k) => ({ r, k: i + k })).filter((x) => !SEPARATOR_ROW.test(x.r) && !isEmptyLine(x.r));
    const hasHeader = j - i >= 2 && SEPARATOR_ROW.test(raws[i + 1]) && !SEPARATOR_ROW.test(raws[i]);
    const header = hasHeader ? cellsOf(raws[i]).map(displayLine) : null;
    const body = rows.filter((x) => !(hasHeader && x.k === i)).map((x) => cellsOf(x.r).map(displayLine));
    const t = { perRow: productPerRow(header, body, forms) };
    for (let k = i; k < j; k++) tableOf.set(k, t);
    if (rows.some((x) => pointersOf(x.r, cites).marks.length + pointersOf(x.r, cites).links.length > 0)) tables[t.perRow ? "perRow" : "byCell"]++;
    i = j;
  }
  const lines: TieLine[] = [];
  const used: string[] = [];
  const all: string[] = [];
  let anyMark = false;
  let anyLink = false;
  let fallbacks = 0;
  raws.forEach((t, ri) => {
    if (!t || isEmptyLine(t)) return;
    const p = pointersOf(t, cites);
    if (p.marks.length) anyMark = true;
    if (p.links.length) anyLink = true;
    const sites = [...new Set([...p.marks, ...p.links])];
    const footer = sites.length > 0 && isFooter(t);
    for (const s of sites) {
      if (!all.includes(s)) all.push(s);
      if (!footer && !used.includes(s)) used.push(s);
    }
    const display = displayLine(t);
    const whole = (mode: LineMode): TieLine => ({ text: t, sentences: [display], sites, footer, display, mode, units: [{ text: display, start: 0, end: display.length, sites }] });
    if (footer) return void lines.push(whole("footer"));
    const table = tableOf.get(ri);
    if (table) {
      const cells = cellsOf(t);
      const texts = cells.map(displayLine);
      const cellSites = cells.map((c) => {
        const q = pointersOf(c, cites);
        return [...new Set([...q.marks, ...q.links])];
      });
      const ranges = unitRanges(display, texts);
      if (!ranges) {
        if (sites.length) fallbacks++;
        return void lines.push(whole(sites.length ? "whole" : "plain"));
      }
      const last = cellSites.length - 1;
      const onlyLast = cellSites[last]?.length > 0 && cellSites.slice(0, last).every((s) => s.length === 0);
      const mode: LineMode = !sites.length ? "plain" : table.perRow && onlyLast ? "row" : "cells";
      lines.push({ text: t, sentences: texts, sites, footer, display, mode, units: texts.map((x, i) => ({ text: x, ...ranges[i], sites: cellSites[i] })) });
      return;
    }
    if (!sites.length) return void lines.push({ ...whole("plain"), sentences: [display] });
    const u = proseUnits(t, cites, display);
    if (!u.mapped) {
      fallbacks++;
      return void lines.push(whole("whole"));
    }
    lines.push({ text: t, sentences: u.units.map((x) => x.text), sites, footer, display, mode: u.mode, units: u.units });
  });
  return { style: anyMark ? "marks" : anyLink ? "links" : "none", lines, used, all, fallbacks, tables };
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

/* ------------------------------- the attribution rule ------------------------------- */

/** Where an item sits: its line, and its characters in the line's display text when known; with no characters, its
 * wording (a rule placed "best") picks the line's unit(s) holding the largest share of its stems; with neither, the
 * whole line. */
export interface TiePlace {
  line: number;
  start?: number;
  end?: number;
  wording?: string | null;
}

export interface Attribution {
  sites: string[];
  tie: TieKind | null;
}

/** The units of a line an item covers (indexes). */
function unitsAt(L: TieLine, place: TiePlace): number[] {
  const mapped = L.units.map((u, i) => (u.start >= 0 ? i : -1)).filter((i) => i >= 0);
  if (place.start != null && place.end != null) {
    const hit = mapped.filter((i) => L.units[i].start < place.end! && place.start! < L.units[i].end);
    if (hit.length) return hit;
  }
  if (place.wording) {
    const need = stemSeq(normForLocate(place.wording));
    const shares = mapped.map((i) => ({ i, share: shareOf(new Set(stemSeq(normForLocate(L.units[i].text))), need).share }));
    const top = Math.max(0, ...shares.map((x) => x.share));
    if (top > 0) return shares.filter((x) => x.share === top).map((x) => x.i);
  }
  return mapped;
}

/** The closer of two ties (null = none). */
export function closerTie(a: TieKind | null | undefined, b: TieKind | null | undefined): TieKind | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return TIE_RANK[a] <= TIE_RANK[b] ? a : b;
}

/**
 * THE ATTRIBUTION RULE - the one place it lives (Tyler 2026-11-26; see the module note). Computed after coding,
 * never coded. Given an answer's lines and the places a thing (a rule, the deciding sentence, a brand's occurrences)
 * sits, the sources that count for it - in place order, then unit order, then pointer order, each once - and how
 * close the closest of them sits. A place contributes only through its own line; nothing carries between lines.
 * Every reader of ties - the saved row, layer 1's brands and pick, the per-answer overlay - goes through this
 * function (or merges its results with mergeAttributions), so changing the rule is a change here and a re-read of
 * old waves.
 */
export function attribute(lines: readonly TieLine[], places: readonly TiePlace[]): Attribution {
  const sites: string[] = [];
  let tie: TieKind | null = null;
  const add = (ss: readonly string[], kind: TieKind) => {
    if (!ss.length) return;
    for (const s of ss) if (!sites.includes(s)) sites.push(s);
    tie = closerTie(tie, kind);
  };
  for (const place of places) {
    const L = lines[place.line];
    if (!L || !L.sites.length) continue;
    if (L.mode === "plain") continue;
    if (L.mode === "footer" || L.mode === "whole") {
      add(L.sites, "paragraph");
      continue;
    }
    const at = unitsAt(L, place);
    const last = L.units.length - 1;
    if (L.mode === "paragraph") add(L.sites, at.includes(last) ? "sentence" : "paragraph");
    else if (L.mode === "sentence") add(at.flatMap((i) => L.units[i].sites), "sentence");
    else if (L.mode === "cells") add(at.flatMap((i) => L.units[i].sites), "cell");
    else if (L.mode === "row") add(L.units[last].sites, at.includes(last) ? "cell" : "row");
  }
  return { sites, tie };
}

/** Several attributions as one (the pick: its brand's and its deciding sentence's): the union of sites in order and
 * the closest tie among those that carry a site. */
export function mergeAttributions(parts: readonly (Attribution | null | undefined)[]): Attribution {
  const sites: string[] = [];
  let tie: TieKind | null = null;
  for (const p of parts) {
    if (!p || !p.sites.length) continue;
    for (const s of p.sites) if (!sites.includes(s)) sites.push(s);
    tie = closerTie(tie, p.tie);
  }
  return { sites, tie };
}

/* ------------------------------- display text and brand lines ------------------------------- */

/** A link label that is only a site or URL (ChatGPT search's "([nerdwallet.com](...))") is a pointer, not words. */
const DOMAINISH = /^\s*(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?\s*$/i;

/**
 * A line as a reader sees it: numbered marks, link syntax and bare URLs out (a link keeps its label unless the label
 * is itself a site), markdown markers and list bullets out (plainText), empty brackets and the space before
 * punctuation left behind by a removed pointer tidied. Brand spans, rule spans and the deciding-sentence span are
 * character positions in THIS text.
 */
export function displayLine(raw: string): string {
  // A table row's cells read apart (" · "), never run together.
  const row = /^\s*\|.*\|\s*$/.test(raw ?? "") ? raw.trim().replace(/^\|\s*|\s*\|$/g, "").replace(/\s*\|\s*/g, " · ") : raw ?? "";
  const s = row
    .replace(MD_LINK, (_a, label: string) => (!label.trim() || DOMAINISH.test(label) ? " " : ` ${label} `))
    .replace(BARE_URL, " ")
    .replace(MARK, "");
  return plainText(s)
    .replace(/\(\s*[,;]?\s*\)/g, "")
    .replace(/\s+([.,;:!?)])/g, "$1")
    .replace(/\(\s+/g, "(")
    .replace(/\s+/g, " ")
    // A table cell emptied by a removed pointer leaves no stray separator.
    .replace(/(?:\s*·)+\s*$/, "")
    .replace(/^\s*(?:·\s*)+/, "")
    .replace(/·(?:\s*·)+/g, "·")
    .trim();
}

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const WORDCH = "\\p{L}\\p{N}+";
const HYPHEN = /[-‐‑–]/;
const ALNUM = /[\p{L}\p{N}]/u;

/** A form whose every word is everyday English (everyday_words.ts: COMMON_WORDS, not BRAND_DOMINATED) - "Teams",
 * "To Do", "Project" - names the brand only where the text writes it with the form's capitals; written lowercase it
 * is the everyday word ("software teams", "a project"). Opening the line, a table cell or a sentence any word is
 * capitalised, so there it counts only when two or more of its words are all capitalised ("Kettle Brand"), or when
 * the coder recorded the brand as recommended or the pick (`strong` - such a brand is the subject the answer opens
 * on: "Target is my pick..."). A named-only one-word everyday form opening a clause ("Teams wanting a visual
 * workspace...") is left uncounted - the residue the r15 brand judge exists for; this reader calls no model. */
function everydayForm(form: string): boolean {
  const words = form.toLowerCase().match(/[a-z]+/g) ?? [];
  return words.length > 0 && words.every((w) => (COMMON_WORDS.has(w) || w.length <= 2) && !BRAND_DOMINATED.has(w));
}

/** The text's words carry the form's capitals (each form word that opens with a capital opens with one in the text). */
function capitalsKept(form: string, written: string): boolean {
  const fw = form.split(/[\s\-\u2010\u2011\u2013\u2014]+/).filter(Boolean);
  const tw = written.split(/[\s\-\u2010\u2011\u2013]+/).filter(Boolean);
  return fw.every((w, i) => !/^\p{Lu}/u.test(w) || /^\p{Lu}/u.test(tw[i] ?? ""));
}

/** Two or more words, every one written with a capital ("Kettle Brand", "Food Network") - not mere sentence case. */
function allCapitalised(written: string): boolean {
  const ws = written.split(/[\s\-\u2010\u2011\u2013]+/).filter(Boolean);
  return ws.length >= 2 && ws.every((w) => /^\p{Lu}/u.test(w));
}

/** The position opens the line, a table cell or a sentence - where any word is written with a capital. */
function opensClause(text: string, at: number): boolean {
  const before = text.slice(0, at).trimEnd();
  return before === "" || /(?:[.!?:;·]|\s-|—|–)$/.test(before);
}

/** A brand form as a pattern over display text: case set aside, any run of spaces or hyphens between its words,
 * either apostrophe, token-bounded on both sides (a letter, digit or "+" on either side is no boundary), with a
 * plural or possessive tail allowed ("Jiras", "Jira's"). */
function formPattern(form: string): RegExp | null {
  // The display text drops ® and ™ (plainText); so does the form.
  const f = form.replace(/[®™]/g, "").trim();
  if (!f || !/[\p{L}\p{N}]/u.test(f)) return null;
  const body = f
    .split(/[\s\-‐‑–—]+/)
    .filter(Boolean)
    .map((w) => reEsc(w).replace(/['’]/g, "['’]"))
    .join("[\\s\\-\\u2010\\u2011\\u2013]+");
  return new RegExp(`(?<![${WORDCH}])(${body})(?:['’]s|s|es|['’])?(?![${WORDCH}])`, "giu");
}

/** A hyphenated word is ONE word (brand_family.ts splitsCompound, by characters): a match that covers only part of
 * one - "Microsoft" in "Microsoft-heavy", "Jira" in "Jira-style" - is a different word that shares letters. */
function splitsHyphenated(text: string, start: number, end: number): boolean {
  const before = start >= 2 && HYPHEN.test(text[start - 1]) && ALNUM.test(text[start - 2]);
  const after = end + 1 < text.length && HYPHEN.test(text[end]) && ALNUM.test(text[end + 1]);
  return before || after;
}

export interface CharSpan {
  line: number;
  start: number;
  end: number;
}

export interface BrandLines {
  /** The form as given (as the coder wrote it). */
  form: string;
  /** The lines it is found on, ascending, each once. */
  lines: number[];
  /** Where on each line (character positions in displayLine(text)). */
  spans: CharSpan[];
  /** The sites that count for it (attribute over every span) and how close the closest sits - filled by tiesOf. */
  sites?: string[];
  tie?: TieKind | null;
}

/**
 * The lines on which each written brand form occurs (token-bounded, case set aside, plural and possessive tolerant,
 * never part of a hyphenated word). Footer lines (a list of links) are not the answer naming a brand and are skipped.
 * A form made only of everyday words counts only where the text keeps its capitals (everydayForm); `strong` = the
 * forms of brands the coder recorded as recommended or the pick.
 * Every occurrence of every form is found first, then claimed LONGEST FIRST: an occurrence overlapping a longer one
 * already claimed is dropped, so a product name is never also counted as its shorter maker word on the same words.
 * Aligned with `forms`.
 */
export function brandLines(lines: readonly { text: string; footer?: boolean }[], forms: readonly string[], strong: ReadonlySet<string> = new Set()): BrandLines[] {
  const out: BrandLines[] = forms.map((form) => ({ form, lines: [], spans: [] }));
  const pats = forms.map(formPattern);
  const everyday = forms.map(everydayForm);
  lines.forEach((l, li) => {
    if (l.footer) return;
    const text = displayLine(l.text);
    const hits: { fi: number; start: number; end: number }[] = [];
    pats.forEach((re, fi) => {
      if (!re) return;
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) {
        const start = m.index!;
        const end = start + m[1].length;
        if (splitsHyphenated(text, start, start + m[0].length)) continue;
        if (everyday[fi] && (!capitalsKept(forms[fi], m[1]) || (opensClause(text, start) && !strong.has(forms[fi]) && !allCapitalised(m[1])))) continue;
        hits.push({ fi, start, end });
      }
    });
    hits.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start || a.fi - b.fi);
    const taken: { start: number; end: number }[] = [];
    for (const h of hits) {
      if (taken.some((t) => h.start < t.end && t.start < h.end)) continue;
      taken.push(h);
      const o = out[h.fi];
      if (!o.lines.includes(li)) o.lines.push(li);
      o.spans.push({ line: li, start: h.start, end: h.end });
    }
  });
  for (const o of out) {
    o.lines.sort((a, b) => a - b);
    o.spans.sort((a, b) => a.line - b.line || a.start - b.start);
  }
  return out;
}

/** Display text normalised the way locate compares (normForLocate), with each kept character's position. */
function normMap(s: string): { norm: string; map: number[] } {
  let norm = "";
  const map: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i].toLowerCase();
    if (/['‘’‛′]/.test(c)) continue;
    if (/[a-z0-9]/.test(c)) {
      norm += c;
      map.push(i);
    } else if (norm.length && !norm.endsWith(" ")) {
      norm += " ";
      map.push(i);
    }
  }
  if (norm.endsWith(" ")) {
    norm = norm.slice(0, -1);
    map.pop();
  }
  return { norm, map };
}

/**
 * The characters a located wording covers on its line's display text: "exact" - the wording's words in a row;
 * "words" - from the first to the last of its content stems, in order, the shortest such stretch. A "best" placement
 * has no span (only part of the wording is there); null too when the wording cannot be found in the display text.
 */
export function wordingSpan(display: string, wording: string, how: LocateHow): { start: number; end: number } | null {
  const { norm, map } = normMap(display);
  const w = normForLocate(wording);
  if (!w || !norm) return null;
  if (how === "exact" || how === "words") {
    const at = ` ${norm} `.indexOf(` ${w} `);
    if (at >= 0) {
      let end = map[at + w.length - 1] + 1;
      // A wording that ends its sentence keeps the sentence's closing mark.
      if (/[.!?]\s*$/.test(wording.replace(/\*+$/, "")) && /[.!?]/.test(display[end] ?? "")) end++;
      return { start: map[at], end };
    }
  }
  if (how !== "words") return null;
  const need = stemSeq(w);
  if (need.length === 0) return null;
  // Tokens of the display with their stems and character positions.
  const toks: { stem: string | null; start: number; end: number }[] = [];
  for (const m of norm.matchAll(/[a-z0-9]+/g)) {
    const st = stemSeq(m[0]);
    toks.push({ stem: st[0] ?? null, start: map[m.index!], end: map[m.index! + m[0].length - 1] + 1 });
  }
  let best: { start: number; end: number } | null = null;
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].stem !== need[0]) continue;
    let k = 1;
    let j = i;
    for (let x = i + 1; x < toks.length && k < need.length; x++) if (toks[x].stem === need[k]) {
      k++;
      j = x;
    }
    if (k < need.length) continue;
    const span = { start: toks[i].start, end: toks[j].end };
    if (!best || span.end - span.start < best.end - best.start) best = span;
  }
  return best;
}

/** The citation URLs (0-based indexes) an answer's text points to next to a claim: a numbered mark on a line that is
 * not a footer points to its URL; a link points to every cited URL of its site. */
export function pointedUrls(text: string, citations: readonly string[] | null | undefined): Set<number> {
  const cites = citations ?? [];
  const out = new Set<number>();
  const usedSites = new Set<string>();
  for (const raw of (text ?? "").split(/\r?\n/)) {
    const t = raw.trim();
    if (!t || isEmptyLine(t)) continue;
    const p = pointersOf(t, cites);
    if ((p.marks.length || p.links.length) && isFooter(t)) continue;
    for (const m of t.matchAll(MARK)) {
      const n = Number(m[1]);
      if (n >= 1 && n <= cites.length) out.add(n - 1);
    }
    for (const s of p.links) usedSites.add(s);
  }
  cites.forEach((u, i) => {
    const s = siteOf(u);
    if (s && usedSites.has(s)) out.add(i);
  });
  return out;
}

/* ------------------------------- one answer ------------------------------- */

export interface AnswerTies {
  style: TieStyle;
  /** Sites pointed to next to a claim (non-footer lines). */
  used: string[];
  /** Per decision rule (aligned): where it sits, the sites that count for it and how close; null = not located. */
  rules: (LocatedTie | null)[];
  /** The deciding quote; null = not located (or no quote). */
  quote: LocatedTie | null;
  /** Per brand form asked about (aligned with the `forms` given): the lines it is found on, its spans, and the sites
   * that count for it. */
  brands: BrandLines[];
  lines: TieLine[];
  /** Lines read as the whole line because their units could not be mapped (readTies). */
  fallbacks: number;
}

/** A located wording's place on its line: its characters when found (exact / words), else its wording (best). */
function placeOf(lines: readonly TieLine[], loc: Located, wording: string): TiePlace {
  const display = lines[loc.line]?.display ?? "";
  const span = loc.how === "best" ? null : wordingSpan(display, wording, loc.how);
  return span ? { line: loc.line, ...span } : { line: loc.line, wording };
}

/** The whole reading for one answer. `forms` = the brand names as the coder wrote them (mentions and the pick);
 * `strong` = those of them the coder framed recommended or made the pick (brandLines). */
export function tiesOf(
  text: string,
  citations: readonly string[] | null | undefined,
  rules: readonly { condition: string; choice?: string | null; product?: string | null }[] | null | undefined,
  quote: string | null | undefined,
  forms: readonly string[] = [],
  strong: ReadonlySet<string> = new Set()
): AnswerTies {
  const read = readTies(text, citations, forms);
  const prepared = prepareLines(read.lines);
  const at = (loc: Located | null, wording: string): LocatedTie | null => (loc ? { ...loc, ...attribute(read.lines, [placeOf(read.lines, loc, wording)]) } : null);
  let prev: number | null = null;
  const out: (LocatedTie | null)[] = [];
  for (const r of rules ?? []) {
    const loc = locate(prepared, r.condition ?? "", { after: prev, names: [r.choice ?? null, r.product ?? null] });
    if (loc) prev = loc.line;
    out.push(at(loc, r.condition ?? ""));
  }
  const q = quote && quote.trim() ? at(locate(prepared, quote), quote) : null;
  const brands = brandLines(read.lines, forms, strong).map((b) => ({ ...b, ...attribute(read.lines, b.spans.map((sp) => ({ line: sp.line, start: sp.start, end: sp.end }))) }));
  return { style: read.style, used: read.used, rules: out, quote: q, brands, lines: read.lines, fallbacks: read.fallbacks };
}

/* ------------------------------- the saved form ------------------------------- */

/** A tie in the saved row: s sentence / c cell / p paragraph / r row; 0 = no site counts. */
type TieCode = "s" | "c" | "p" | "r" | 0;
const TIE_CODE: Record<TieKind, TieCode> = { sentence: "s", cell: "c", paragraph: "p", row: "r" };
const TIE_OF: Record<string, TieKind> = { s: "sentence", c: "cell", p: "paragraph", r: "row" };
const tieCode = (t: TieKind | null | undefined): TieCode => (t ? TIE_CODE[t] : 0);
const tieOf = (c: TieCode | undefined): TieKind | null => (c ? TIE_OF[c] ?? null : null);

/** One answer in the run's saved row: s = 0 none / 1 marks / 2 links; u = used site indexes; r = per rule
 * [line, how, site indexes, tie] or null; q = the quote, the same; l = [line, site indexes] for every line that points
 * to a site (all its sites, whatever counts for what); b = [form index, lines, site indexes, tie] for every brand form
 * found on a line (a form absent = not found in the text). */
export interface StoredAnswerTies {
  s: 0 | 1 | 2;
  u: number[];
  r: ([number, LocateHow, number[], TieCode] | null)[];
  q: [number, LocateHow, number[], TieCode] | null;
  l?: [number, number[]][];
  b?: [number, number[], number[], TieCode][];
}

export interface StoredRunTies {
  answers: Record<string, StoredAnswerTies>;
  sites: string[];
  /** Brand forms as written, indexed by the answers' `b`. */
  forms?: string[];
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
  const forms: string[] = [];
  const formAt = new Map<string, number>();
  const fidx = (s: string) => {
    let i = formAt.get(s);
    if (i === undefined) {
      i = forms.length;
      forms.push(s);
      formAt.set(s, i);
    }
    return i;
  };
  const loc = (t: LocatedTie | null): [number, LocateHow, number[], TieCode] | null => (t ? [t.line, t.how, t.sites.map(idx), tieCode(t.tie)] : null);
  const answers: Record<string, StoredAnswerTies> = {};
  for (const { id, ties } of [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const l: [number, number[]][] = [];
    ties.lines.forEach((ln, i) => {
      if (ln.sites.length) l.push([i, ln.sites.map(idx)]);
    });
    const b: [number, number[], number[], TieCode][] = [];
    const seen = new Set<string>();
    for (const bl of ties.brands ?? []) {
      if (!bl.lines.length || seen.has(bl.form)) continue;
      seen.add(bl.form);
      b.push([fidx(bl.form), bl.lines, (bl.sites ?? []).map(idx), tieCode(bl.tie)]);
    }
    answers[id] = { s: STYLE_CODE[ties.style], u: ties.used.map(idx), r: ties.rules.map(loc), q: loc(ties.quote), l, b };
  }
  return { answers, sites, forms };
}

/** A brand form's place read back. */
export interface DecodedBrand {
  lines: number[];
  sites: string[];
  tie: TieKind | null;
}

/** One answer's saved entry read back. */
export interface DecodedTies {
  style: TieStyle;
  used: string[];
  rules: (LocatedTie | null)[];
  quote: LocatedTie | null;
  /** The sites each line points to (lines pointing nowhere are absent). */
  lineSites: Map<number, string[]>;
  /** Brand form as written -> the lines it is found on and the sites that count for it (a form absent = not found in
   * the text). */
  brands: Map<string, DecodedBrand>;
}

export function decodeAnswerTies(row: StoredRunTies, id: string): DecodedTies | null {
  const a = row.answers[id];
  if (!a) return null;
  const site = (i: number) => row.sites[i];
  const loc = (t: [number, LocateHow, number[], TieCode?] | null): LocatedTie | null => (t ? { line: t[0], how: t[1], sites: t[2].map(site), tie: tieOf(t[3]) } : null);
  const lineSites = new Map<number, string[]>((a.l ?? []).map(([l, s]) => [l, s.map(site)]));
  const brands = new Map<string, DecodedBrand>((a.b ?? []).map(([f, ls, ss, tc]) => [row.forms?.[f] ?? "", { lines: ls, sites: (ss ?? []).map(site), tie: tieOf(tc) }]));
  return { style: STYLE_OF[a.s] ?? "none", used: a.u.map(site), rules: a.r.map(loc), quote: loc(a.q), lineSites, brands };
}
