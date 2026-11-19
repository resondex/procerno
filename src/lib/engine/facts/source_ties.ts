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
import { BRAND_DOMINATED, COMMON_WORDS } from "../everyday_words";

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

/* ------------------------------- the attribution rule ------------------------------- */

/**
 * THE ATTRIBUTION RULE - the one place it lives (Tyler 2026-11-19: computed after coding, never coded; "whole line
 * for now, that can always change"). A source counts for EVERYTHING on the line it is marked on, and for nothing on
 * any other line. Given what each line points to and the lines a thing (a rule, the deciding sentence, a brand, the
 * pick) sits on, the sources that count for it: the union of its lines' sites, in line order then pointer order,
 * each once. Every reader of ties - the saved row, layer 1's brands and pick, the per-answer overlay - goes through
 * this function, so changing the rule (to a sentence, to a phrase) is a change here and a re-read of old waves.
 */
export function attributedSites(sitesOfLine: (line: number) => readonly string[], lineNos: readonly number[]): string[] {
  const out: string[] = [];
  for (const l of [...new Set(lineNos)].sort((a, b) => a - b)) for (const s of sitesOfLine(l)) if (!out.includes(s)) out.push(s);
  return out;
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
  /** Per decision rule (aligned): where it sits and the sites its line points to; null = not located. */
  rules: (LocatedTie | null)[];
  /** The deciding quote; null = not located (or no quote). */
  quote: LocatedTie | null;
  /** Per brand form asked about (aligned with the `forms` given): the lines it is found on. */
  brands: BrandLines[];
  lines: TieLine[];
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
  const read = readTies(text, citations);
  const prepared = prepareLines(read.lines);
  const sitesOfLine = (l: number) => read.lines[l]?.sites ?? [];
  const at = (loc: Located | null): LocatedTie | null => (loc ? { ...loc, sites: attributedSites(sitesOfLine, [loc.line]) } : null);
  let prev: number | null = null;
  const out: (LocatedTie | null)[] = [];
  for (const r of rules ?? []) {
    const loc = locate(prepared, r.condition ?? "", { after: prev, names: [r.choice ?? null, r.product ?? null] });
    if (loc) prev = loc.line;
    out.push(at(loc));
  }
  const q = quote && quote.trim() ? at(locate(prepared, quote)) : null;
  return { style: read.style, used: read.used, rules: out, quote: q, brands: brandLines(read.lines, forms, strong), lines: read.lines };
}

/* ------------------------------- the saved form ------------------------------- */

/** One answer in the run's saved row: s = 0 none / 1 marks / 2 links; u = used site indexes; r = per rule
 * [line, how, site indexes] or null; q = the quote, the same; l = [line, site indexes] for every line that points to
 * a site; b = [form index, lines] for every brand form found on a line (a form absent = not found in the text). */
export interface StoredAnswerTies {
  s: 0 | 1 | 2;
  u: number[];
  r: ([number, LocateHow, number[]] | null)[];
  q: [number, LocateHow, number[]] | null;
  l?: [number, number[]][];
  b?: [number, number[]][];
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
  const loc = (t: LocatedTie | null): [number, LocateHow, number[]] | null => (t ? [t.line, t.how, t.sites.map(idx)] : null);
  const answers: Record<string, StoredAnswerTies> = {};
  for (const { id, ties } of [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const l: [number, number[]][] = [];
    ties.lines.forEach((ln, i) => {
      if (ln.sites.length) l.push([i, ln.sites.map(idx)]);
    });
    const b: [number, number[]][] = [];
    const seen = new Set<string>();
    for (const bl of ties.brands ?? []) {
      if (!bl.lines.length || seen.has(bl.form)) continue;
      seen.add(bl.form);
      b.push([fidx(bl.form), bl.lines]);
    }
    answers[id] = { s: STYLE_CODE[ties.style], u: ties.used.map(idx), r: ties.rules.map(loc), q: loc(ties.quote), l, b };
  }
  return { answers, sites, forms };
}

/** One answer's saved entry read back. */
export interface DecodedTies {
  style: TieStyle;
  used: string[];
  rules: (LocatedTie | null)[];
  quote: LocatedTie | null;
  /** The sites each line points to (lines pointing nowhere are absent). */
  lineSites: Map<number, string[]>;
  /** Brand form as written -> the lines it is found on (a form absent = not found in the text). */
  brands: Map<string, number[]>;
}

export function decodeAnswerTies(row: StoredRunTies, id: string): DecodedTies | null {
  const a = row.answers[id];
  if (!a) return null;
  const site = (i: number) => row.sites[i];
  const loc = (t: [number, LocateHow, number[]] | null): LocatedTie | null => (t ? { line: t[0], how: t[1], sites: t[2].map(site) } : null);
  const lineSites = new Map<number, string[]>((a.l ?? []).map(([l, s]) => [l, s.map(site)]));
  const brands = new Map<string, number[]>((a.b ?? []).map(([f, ls]) => [row.forms?.[f] ?? "", ls]));
  return { style: STYLE_OF[a.s] ?? "none", used: a.u.map(site), rules: a.r.map(loc), quote: loc(a.q), lineSites, brands };
}
