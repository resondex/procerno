/**
 * The Scan setup screen's state (2026-12-11, "Option E - like tracker setup"). Pure, no React: the screen, the draft
 * store and scripts/sample_scan_test.mts all use it.
 *
 * The screen thinks in situations (rows), questions (columns, by label) and the cell where they meet; the server thinks
 * in pairs (a situation and its questions) and loose prompts. `fromForm` turns a stored Scan's form into this state and
 * `toBody` turns it back into the create / edit route's body. A situation is a level 1 group (its name); a larger group
 * is a level 2 group.
 *
 * A column's kind, question mode (Same every time / Paraphrase) and closing-line mode are set for the whole column on
 * screen but kept per cell, so a stored Scan whose situations differ there reads back unchanged.
 */
import { scanPairPrompts } from "@/lib/engine/scan_pair_text";
import type { ScanFormInput } from "@/lib/engine/scan_edit";
import type { OwnAsset } from "@/lib/types";

export type QKind = "scan_choice" | "scan_find";
export type Kind = QKind | "scan_term";

export const WORDINGS = 10;
export const QUESTIONS_MAX = 6;
export const TERM_REPEATS = 5;

export interface Wording {
  text: string;
  asker: string | null;
  /** The writer's wording when a person edited it. */
  engineText?: string;
  edited?: boolean;
}
export interface RivalChip {
  name: string;
  /** Suggested, not yet kept (the dashed chip). Saved like a kept one. */
  sug: boolean;
}
export interface Sit {
  uid: string;
  on: boolean;
  /** Its group's name. */
  name: string;
  text: string;
  /** "" = the Scan's category. */
  category: string;
  rivals: RivalChip[];
  /** The larger group's uid, or null. */
  parent: string | null;
  /** The other wordings (null = not written yet). Blank ones are dropped on save. */
  wordings: Wording[] | null;
  /** The situation text the wordings were written for. */
  writtenFor?: string;
  origin?: "engine" | "customer";
}
export interface Col {
  uid: string;
  label: string;
  /** The column's closing line ("" = none); a cell may override it. */
  closing: string;
}
export interface Cell {
  on: boolean;
  text: string;
  kind: QKind | null;
  kindSuggested: Kind | null;
  /** Paraphrase (its own wordings, one per situation wording) or Same every time. */
  qPara: boolean;
  /** Aligned with the situation's wordings, index for index. */
  wordings: string[] | null;
  writtenFor?: string;
  /** null = the column's closing line; "" = none here; else this situation's own. */
  closing: string | null;
  cPara: boolean;
  /** Typed by hand, aligned with the situation's wordings. */
  closingWordings: string[];
}
export interface Larger {
  uid: string;
  name: string;
}
export interface Loose {
  uid: string;
  seed: string;
  kind: Kind | null;
  kindSuggested: Kind | null;
  origin: "engine" | "customer";
  repeats: number;
  wordings: Wording[] | null;
  writtenFor?: string;
  group: string;
  label: string;
}
export interface ScanState {
  v: 1;
  step: number;
  name: string;
  brand: string;
  /** "What this Scan covers" - the Scan's stored category. */
  category: string;
  audience: string;
  sites: string[];
  pieces: OwnAsset[];
  every: RivalChip[];
  larger: Larger[];
  sits: Sit[];
  cols: Col[];
  /** cells[sitUid][colUid] */
  cells: Record<string, Record<string, Cell>>;
  loose: Loose[];
  /** Groups that hold only prompts on their own and are part of a larger group (kept from a stored Scan). */
  looseParents: Record<string, string>;
  engines: string[];
  /** null = the usual limit, 0 = no limit. */
  searchCap: number | null;
  nextId: number;
}

const ci = (s: string) => s.trim().toLowerCase();
export const uniq = (names: string[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of names) {
    const t = n.trim();
    if (!t || seen.has(ci(t))) continue;
    seen.add(ci(t));
    out.push(t);
  }
  return out;
};

export function emptyCell(): Cell {
  return { on: true, text: "", kind: null, kindSuggested: null, qPara: false, wordings: null, closing: null, cPara: false, closingWordings: [] };
}

export function blankState(brand: string, category: string, engines: string[]): ScanState {
  return {
    v: 1,
    step: 0,
    name: "",
    brand,
    category,
    audience: "",
    sites: [],
    pieces: [],
    every: [],
    larger: [],
    sits: [],
    cols: [],
    cells: {},
    loose: [],
    looseParents: {},
    engines,
    searchCap: null,
    nextId: 1,
  };
}

/** The screen's state for a stored Scan's form. */
export function fromForm(form: ScanFormInput): ScanState {
  let id = 1;
  const uid = (p: string) => `${p}${id++}`;
  const larger: Larger[] = form.level2.map((g) => ({ uid: uid("g"), name: g.name }));
  const largerByName = new Map(larger.map((g) => [ci(g.name), g.uid] as const));
  const parentOf = new Map(form.groups.map((g) => [ci(g.name), g.parent] as const));
  const sits: Sit[] = form.pairs.map((p) => {
    const parent = parentOf.get(ci(p.group));
    return {
      uid: uid("s"),
      on: true,
      name: p.group,
      text: p.situation,
      category: p.category ?? "",
      rivals: (p.rivals ?? []).map((name) => ({ name, sug: false })),
      parent: parent ? largerByName.get(ci(parent)) ?? null : null,
      wordings: p.situationWordings.length > 0 ? p.situationWordings.map((w) => ({ text: w.text, asker: w.asker ?? null, ...(w.edited && w.engineText ? { engineText: w.engineText, edited: true } : {}) })) : null,
      ...(p.situationWordings.length > 0 ? { writtenFor: p.situation } : {}),
      origin: p.origin,
    };
  });
  // Columns: each label once, in order of first appearance; the closing line used most becomes the column's.
  const cols: Col[] = [];
  const colOf = new Map<string, Col>();
  for (const p of form.pairs)
    for (const q of p.questions) {
      if (colOf.has(ci(q.label))) continue;
      const col = { uid: uid("c"), label: q.label, closing: "" };
      colOf.set(ci(q.label), col);
      cols.push(col);
    }
  for (const col of cols) {
    const tally = new Map<string, number>();
    for (const p of form.pairs) {
      const q = p.questions.find((x) => ci(x.label) === ci(col.label));
      if (q) tally.set(q.closing ?? "", (tally.get(q.closing ?? "") ?? 0) + 1);
    }
    let best = "";
    let n = -1;
    for (const [c, k] of tally) if (k > n) [best, n] = [c, k];
    col.closing = best;
  }
  const cells: ScanState["cells"] = {};
  form.pairs.forEach((p, i) => {
    const row: Record<string, Cell> = {};
    for (const col of cols) {
      const q = p.questions.find((x) => ci(x.label) === ci(col.label));
      if (!q) {
        row[col.uid] = { ...emptyCell(), on: false };
        continue;
      }
      const closing = q.closing ?? "";
      row[col.uid] = {
        on: true,
        text: q.text,
        kind: q.kind,
        kindSuggested: q.kindSuggested ?? null,
        qPara: !!q.wordings?.length,
        wordings: q.wordings?.length ? [...q.wordings] : null,
        ...(q.wordings?.length ? { writtenFor: q.text } : {}),
        closing: closing === col.closing ? null : closing,
        cPara: !!q.closingWordings?.length,
        closingWordings: q.closingWordings?.length ? [...q.closingWordings] : [],
      };
    }
    cells[sits[i].uid] = row;
  });
  const sitNames = new Set(form.pairs.map((p) => ci(p.group)));
  const looseParents: Record<string, string> = {};
  for (const g of form.groups) if (g.parent && !sitNames.has(ci(g.name))) looseParents[ci(g.name)] = g.parent;
  const loose: Loose[] = form.prompts.map((p) => ({
    uid: uid("p"),
    seed: p.seed,
    kind: p.kind,
    kindSuggested: p.kindSuggested,
    origin: p.origin,
    repeats: p.kind === "scan_term" ? p.repeats ?? TERM_REPEATS : TERM_REPEATS,
    wordings: p.kind !== "scan_term" && p.wordings.length > 0 ? p.wordings.map((w) => ({ text: w.text, asker: w.asker ?? null, ...(w.edited && w.engineText ? { engineText: w.engineText, edited: true } : {}) })) : null,
    ...(p.kind !== "scan_term" && p.wordings.length > 0 ? { writtenFor: p.seed } : {}),
    group: p.group ?? "",
    label: p.label ?? "",
  }));
  return {
    v: 1,
    step: 0,
    name: form.name,
    brand: form.brand,
    category: form.category,
    audience: form.audience ?? "",
    sites: [...form.ownSites],
    pieces: form.assets.map((a) => ({ name: a.name, forms: [...a.forms] })),
    every: (form.everyRivals ?? form.competitors).map((name) => ({ name, sug: false })),
    larger,
    sits,
    cols,
    cells,
    loose,
    looseParents,
    engines: [...form.engines],
    searchCap: form.searchCap,
    nextId: id,
  };
}

/* ------------------------------- reading the state ------------------------------- */

export const liveSits = (s: ScanState) => s.sits.filter((x) => x.on);
export const cellOf = (s: ScanState, sit: string, col: string): Cell => s.cells[sit]?.[col] ?? { ...emptyCell(), on: false };
/** The questions asked after a situation: switched on, in column order. */
export const onCols = (s: ScanState, sit: Sit) => s.cols.filter((c) => cellOf(s, sit.uid, c.uid).on);
export const closingOf = (col: Col, cell: Cell) => (cell.closing ?? col.closing).trim();
/** The situation's other wordings that are sent: their places in the list. */
export const keptAt = (sit: Sit) => (sit.wordings ?? []).map((w, k) => (w.text.trim() ? k : -1)).filter((k) => k >= 0);
/** Wordings a situation is asked in: the first and its other non-blank ones (the full ten until they are written). */
export const sitCount = (sit: Sit) => (sit.wordings ? 1 + keptAt(sit).length : WORDINGS);
export const isQuestion = (l: Loose) => l.kind !== "scan_term";
export const looseCount = (l: Loose) => (l.kind === "scan_term" ? l.repeats : l.wordings ? 1 + l.wordings.filter((w) => w.text.trim()).length : WORDINGS);
/** Every rival the answers are read against: the ones for every situation, then each live situation's. */
export const allRivals = (s: ScanState) => uniq([...s.every.map((r) => r.name), ...liveSits(s).flatMap((x) => x.rivals.map((r) => r.name))]);
export const sitRivals = (s: ScanState, sit: Sit) => uniq([...sit.rivals.map((r) => r.name), ...s.every.map((r) => r.name)]);
export const sitCategory = (s: ScanState, sit: Sit) => sit.category.trim() || s.category.trim();

/** The footer's count: situations with a question, questions, prompts (answers per assistant), assistants, answers. */
export function counts(s: ScanState) {
  let sits = 0;
  let questions = 0;
  let prompts = 0;
  for (const sit of liveSits(s)) {
    const q = onCols(s, sit).length;
    if (q > 0) sits++;
    questions += q;
    prompts += q * sitCount(sit);
  }
  for (const l of s.loose) {
    if (isQuestion(l)) questions++;
    prompts += looseCount(l);
  }
  return { sits, questions, prompts, assistants: s.engines.length, answers: prompts * s.engines.length };
}

/** The three parts of prompt n (0 = the first) for a situation and a question, exactly as stored when every part is
 * there (scanPairPrompts), else what is there with the missing parts null. */
export function promptParts(s: ScanState, sit: Sit, col: Col, n: number): { sit: string | null; q: string | null; c: string | null; hasClosing: boolean } {
  const cell = cellOf(s, sit.uid, col.uid);
  const closing = closingOf(col, cell);
  const raw = {
    sit: n === 0 ? sit.text.trim() : sit.wordings?.[n - 1]?.text.trim() ?? "",
    q: n === 0 || !cell.qPara ? cell.text.trim() : cell.wordings?.[n - 1]?.trim() ?? "",
    c: !closing ? "" : n === 0 || !cell.cPara ? closing : cell.closingWordings[n - 1]?.trim() ?? "",
  };
  const out = { sit: raw.sit || null, q: raw.q || null, c: closing ? raw.c || null : null, hasClosing: !!closing };
  if (!out.sit || !out.q || (closing && !out.c)) return out;
  // Every part is there: read it back from the joined prompt the server stores.
  try {
    const keep = keptAt(sit);
    const j = n === 0 ? 0 : keep.indexOf(n - 1) + 1;
    if (j < 0 || (n > 0 && j === 0)) return out;
    const q = questionOut(sit, cell, closing);
    const stored = scanPairPrompts({
      situation: sit.text.trim(),
      situationWordings: keep.map((k) => sit.wordings![k].text.trim()),
      question: cell.text.trim(),
      questionWordings: q.wordings ?? null,
      closing: q.closing ?? null,
      closingWordings: q.closingWordings ?? null,
    })[j];
    const sitPart = stored.slice(0, out.sit.length);
    const qPart = stored.slice(out.sit.length + 1, out.sit.length + 1 + out.q.length);
    const cPart = out.c ? stored.slice(out.sit.length + 1 + out.q.length + 1) : null;
    return { sit: sitPart, q: qPart, c: cPart, hasClosing: !!closing };
  } catch {
    return out;
  }
}

function questionOut(sit: Sit, cell: Cell, closing: string) {
  const keep = keptAt(sit);
  return {
    ...(cell.qPara && cell.wordings ? { wordings: keep.map((k) => (cell.wordings?.[k] ?? "").trim()) } : {}),
    ...(closing ? { closing } : {}),
    ...(closing && cell.cPara ? { closingWordings: keep.map((k) => (cell.closingWordings[k] ?? "").trim()) } : {}),
  };
}

/* ------------------------------------ checks ------------------------------------ */

const label = (col: Col) => col.label.trim() || "a question";

/** The first thing missing on a step (null = the step is complete). Steps: 0 brand, 1 situations, 2 questions,
 * 3 wordings, 4 assistants. */
export function stepProblem(s: ScanState, step: number): string | null {
  if (step === 0) {
    if (!s.brand.trim()) return "Name the brand.";
    if (!s.category.trim()) return "Say what this Scan covers.";
    return null;
  }
  if (step === 1) {
    const live = liveSits(s);
    const names = new Set<string>();
    for (const sit of live) {
      if (!sit.name.trim()) return "Every situation needs a name.";
      if (names.has(ci(sit.name))) return `Two situations are named "${sit.name.trim()}".`;
      names.add(ci(sit.name));
      if (!sit.text.trim()) return `Write the situation for "${sit.name.trim()}".`;
      if (sit.text.includes("?")) return `The situation for "${sit.name.trim()}" is a statement - its questions go on the next step.`;
    }
    for (const g of s.larger) if (!g.name.trim()) return "Every larger group needs a name.";
    if (uniq(s.larger.map((g) => g.name)).length !== s.larger.length) return "Two larger groups share a name.";
    return null;
  }
  if (step === 2) {
    const labels = new Set<string>();
    for (const col of s.cols) {
      const used = liveSits(s).some((sit) => cellOf(s, sit.uid, col.uid).on);
      if (!used) continue;
      if (!col.label.trim()) return "Every question needs a label.";
      if (labels.has(ci(col.label))) return `Two questions share the label "${col.label.trim()}".`;
      labels.add(ci(col.label));
    }
    for (const sit of liveSits(s)) {
      const on = onCols(s, sit);
      if (on.length === 0) return `"${sit.name.trim()}" has no question - switch one on, or untick the situation.`;
      if (on.length > QUESTIONS_MAX) return `"${sit.name.trim()}" has ${on.length} questions; a situation takes at most ${QUESTIONS_MAX}.`;
      const texts = new Set<string>();
      for (const col of on) {
        const cell = cellOf(s, sit.uid, col.uid);
        if (!cell.text.trim()) return `Write the ${label(col)} question for "${sit.name.trim()}".`;
        if (!cell.kind) return `Pick a kind for the ${label(col)} question.`;
        if (texts.has(ci(cell.text))) return `"${sit.name.trim()}" asks the same question twice.`;
        texts.add(ci(cell.text));
      }
    }
    for (const l of s.loose) {
      if (!l.seed.trim()) return l.kind === "scan_term" ? "A short term is empty." : "A plain question is empty.";
      if (!l.kind) return `Pick a kind for "${l.seed.trim()}".`;
    }
    if (counts(s).prompts === 0) return "Add a situation with a question, or a prompt on its own.";
    return null;
  }
  if (step === 3) {
    for (const sit of liveSits(s)) {
      const on = onCols(s, sit);
      if (on.length === 0) continue;
      const nm = sit.name.trim();
      if (!sit.wordings || keptAt(sit).length === 0) return `"${nm}" has no wordings of its situation yet - write them.`;
      const n = sit.wordings.length;
      const keep = keptAt(sit);
      for (const col of on) {
        const cell = cellOf(s, sit.uid, col.uid);
        if (cell.qPara) {
          if (!cell.wordings || cell.wordings.length === 0) return `The ${label(col)} question for "${nm}" is set to Paraphrase but has no wordings yet.`;
          if (cell.wordings.length !== n) return `The ${label(col)} question for "${nm}" has ${1 + cell.wordings.length} wordings; its situation has ${1 + n} - give one for each.`;
          if (keep.some((k) => !cell.wordings![k]?.trim())) return `A wording of the ${label(col)} question for "${nm}" is empty.`;
        }
        if (closingOf(col, cell) && cell.cPara) {
          if (cell.closingWordings.filter((x) => x.trim()).length === 0) return `The closing line of ${label(col)} for "${nm}" is set to Paraphrase but has no wordings yet.`;
          if (cell.closingWordings.length !== n || keep.some((k) => !cell.closingWordings[k]?.trim()))
            return `The closing line of ${label(col)} for "${nm}" needs one wording for each of its situation's ${1 + n} wordings.`;
        }
      }
    }
    for (const l of s.loose)
      if (isQuestion(l) && (!l.wordings || l.wordings.every((w) => !w.text.trim()))) return `"${l.seed.trim()}" has no wordings yet - write them.`;
    return null;
  }
  if (step === 4) return s.engines.length === 0 ? "Pick at least one assistant." : null;
  return null;
}

/* ------------------------------------ the body ------------------------------------ */

const wordingOut = (w: Wording) => ({ text: w.text.trim(), asker: w.asker, ...(w.edited && w.engineText ? { engineText: w.engineText, edited: true } : {}) });

/** The create / edit route's body (less setupId). */
export function toBody(s: ScanState) {
  const live = liveSits(s);
  const every = uniq(s.every.map((r) => r.name));
  const pairs = live.map((sit) => {
    const rivals = uniq(sit.rivals.map((r) => r.name));
    return {
      ...(sit.origin ? { origin: sit.origin } : {}),
      group: sit.name.trim(),
      situation: sit.text.trim(),
      situationWordings: (sit.wordings ?? []).filter((w) => w.text.trim()).map(wordingOut),
      ...(sit.category.trim() ? { category: sit.category.trim() } : {}),
      ...(rivals.length > 0 ? { rivals } : {}),
      questions: onCols(s, sit).map((col) => {
        const cell = cellOf(s, sit.uid, col.uid);
        return { label: col.label.trim(), text: cell.text.trim(), kind: cell.kind as QKind, kindSuggested: cell.kindSuggested, ...questionOut(sit, cell, closingOf(col, cell)) };
      }),
    };
  });
  const groupNames = uniq([...live.map((x) => x.name), ...s.loose.map((l) => l.group)]);
  const parentOf = (name: string) => {
    const sit = live.find((x) => ci(x.name) === ci(name));
    if (sit) return s.larger.find((g) => g.uid === sit.parent)?.name.trim() ?? null;
    return s.looseParents[ci(name)] ?? null;
  };
  const groups = groupNames.map((name) => ({ name, parent: parentOf(name) }));
  const level2 = uniq([...s.larger.map((g) => g.name), ...groups.map((g) => g.parent ?? "")]).map((name) => ({ name }));
  return {
    name: s.name.trim() || undefined,
    brand: s.brand.trim(),
    category: s.category.trim(),
    competitors: allRivals(s),
    everyRivals: every,
    audience: s.audience.trim() || undefined,
    engines: s.engines,
    searchCap: s.searchCap,
    prompts: s.loose.map((l) => ({
      seed: l.seed.trim(),
      kind: l.kind as Kind,
      kindSuggested: l.kindSuggested,
      origin: l.origin,
      repeats: l.kind === "scan_term" ? l.repeats : null,
      wordings: l.kind === "scan_term" ? [] : (l.wordings ?? []).filter((w) => w.text.trim()).map(wordingOut),
      ...(l.group.trim() ? { group: l.group.trim() } : {}),
      ...(l.label.trim() ? { label: l.label.trim() } : {}),
    })),
    ...(pairs.length > 0 ? { pairs } : {}),
    ...(groupNames.length > 0 ? { groups, level2 } : {}),
    assets: s.pieces,
    ownSites: s.sites,
  };
}
