import { store } from "../store";
import { parseOwnAssets } from "../own_assets";
import { ENGINES, engineDisplayLabel } from "./providers";
import { cachedView, coreOf, type ViewData, type ViewRequest } from "./view_data";
import { buildAnswerFacts, type AnswerFact, type AnswerFactSet } from "./facts/answer_facts";
import { factBook, type FactBook } from "./facts/fact";
import { FLOORS, pieceSrc } from "./facts/measure_book";
import { ownSitesOf } from "./own_reads_run";
import type { Scope } from "./facts/fact_id";
import type { QuestionType } from "./facts/basics";
import type { AnswerRef } from "./analysis_types";
import type { Project, Run } from "../types";

/**
 * The Scan results view (2026-12-07, SCAN spec section 8): one cached payload built ONLY from fact-layer measures
 * (facts/measure_book.ts) over the run's answer facts. Every number carries its fact id, so a check can recompute it
 * from the id alone (scripts/scan_results_harness.mts).
 *
 * The base-size rule (spec section 8): a number is computed per question ACROSS assistants, or per assistant ACROSS
 * questions, or across both - never for one assistant on one question (no scope here carries both an intent and an
 * assistant). A number resting on fewer than FLOORS.minAnswers answers is served with text null ("too few answers").
 *
 * Lists here are rules over the facts, written down once:
 *  - brands named: brands in analysis named in the scope, ranked by the named fact (ties by name), top BRAND_TOP;
 *  - brands picked: brands in analysis with a pick in the scope, ranked by share of picks, top BRAND_TOP;
 *  - sites cited: sites cited by answers in the scope, ranked by the cites fact, top SITE_TOP;
 *  - searches: the assistants' stored queries, as written (case and spaces folded), ranked by how many answers ran
 *    them - shown as a ranked list with NO numbers (a query count is not a fact-layer measure).
 *
 * Not here (Phase 2 or separate to-dos): what a citation supports (line-level reads), kinds of site.
 */

export const SCAN_RESULTS_VERSION = "sr2";

/** Ranked list lengths. */
const BRAND_TOP = 10;
const SITE_TOP = 12;
const QUERY_TOP = 10;
const PROMPT_BRANDS = 3;
const REFS = 5;

export type ScanKind = "scan_choice" | "scan_find" | "scan_term";
export const SCAN_KINDS: readonly ScanKind[] = ["scan_choice", "scan_find", "scan_term"];
export const SCAN_KIND_LABEL: Record<ScanKind, string> = {
  scan_choice: "Asks what to get",
  scan_find: "Asks where to find",
  scan_term: "Short term",
};

/** One number on the page: its fact id, counts, printed text (null = fewer than the floor) and example answers. */
export interface ScanNum {
  fact: string;
  k: number;
  n: number;
  text: string | null;
  refs: AnswerRef[];
}

export interface ScanBrandRow {
  key: string;
  name: string;
  you: boolean;
  num: ScanNum;
}

export interface ScanPromptRow {
  intentId: string;
  text: string;
  kind: ScanKind;
  /** Wordings asked (a short term: 1). */
  wordings: number;
  /** Times each assistant was asked one wording (a short term's repeat count; null = the run's). */
  repeats: number | null;
  origin: "engine" | "customer" | null;
  answers: ScanNum;
  you: ScanNum;
  others: ScanBrandRow[];
  cited: ScanNum | null;
}

export interface ScanSiteRow {
  site: string;
  /** Whose own site it is (display names); [] = nobody's. */
  owners: string[];
  yours: boolean;
  num: ScanNum;
}

/** One named piece: its share of all answers, per prompt family (across assistants) and per assistant (across
 * questions). */
export interface ScanPieceRow {
  name: string;
  all: ScanNum;
  byPrompt: { intentId: string; text: string; num: ScanNum }[];
  byAssistant: { id: string; label: string; num: ScanNum }[];
}

/**
 * The searches block. Per-query shares were NOT made: queries are free text and almost never repeat exactly (on the
 * 1,970 GPT-5.6 search answers collected 2026-09-26, 3,698 distinct queries in 3,846, 97 repeated at all, the most
 * repeated in 15 answers), so a per-query share would be a long tail of single answers. Queries are grouped instead
 * by the site: filters they carry and by the own sites they name; each group's share is a fact. The raw queries stay
 * a ranked list with no numbers.
 */
export interface ScanSearches {
  /** Labels of the assistants whose answers carry their searches, and of the search assistants that do not. */
  reporting: string[];
  notReporting: string[];
  stored: boolean;
  /** Of the answers that report their searches: any site: filter. */
  anyFilter: ScanNum | null;
  /** The sites the site: filters carry most, each with whose site it is. */
  filterSites: ScanSiteRow[];
  /** Each of your sites: searches that name it (filter or name). */
  ownNamed: { site: string; num: ScanNum }[];
  /** Any of your sites (searched_own_site). */
  searchedOwn: ScanNum | null;
  /** The most common queries as written, most common first - no numbers. */
  top: string[];
}

export interface ScanAssistantRow {
  id: string;
  label: string;
  search: boolean;
  answers: ScanNum;
  named: ScanNum;
  cited: ScanNum | null;
  share: ScanNum | null;
  searched: ScanNum | null;
}

export interface ScanKindRow {
  kind: ScanKind;
  label: string;
  answers: ScanNum;
  named: ScanNum;
  citesAny: ScanNum;
  cited: ScanNum;
  pieces: ScanNum | null;
}

export interface ScanResultsView {
  version: string;
  runId: string;
  brand: string;
  category: string;
  /** Who wrote the questions: the engine (made to look like real buyer questions), the customer, or both. */
  origin: "engine" | "customer" | "both" | "unknown";
  kinds: ScanKind[];
  /** Scan answers on the panel with no code row yet. */
  uncoded: number;
  /** Whether any assistant on the panel searches (only those return links). */
  anySearch: boolean;
  headline: { named: ScanNum; cited: ScanNum | null; pieces: ScanNum | null };
  named: { all: ScanBrandRow[]; prompts: ScanPromptRow[] };
  picked: { commit: ScanNum; brands: ScanBrandRow[] } | null;
  sources: {
    citesAny: ScanNum;
    brandSite: ScanNum;
    sites: ScanSiteRow[];
    yourSites: ScanSiteRow[];
  } | null;
  /** Your named pieces: the combined share (the headline) and one row per piece; null = none entered. */
  pieces: { names: string[]; named: ScanNum; rows: ScanPieceRow[] } | null;
  searches: ScanSearches | null;
  byAssistant: ScanAssistantRow[];
  byKind: ScanKindRow[];
}

/** The setup record a Scan stores in projects.setup_decision (scan_setup route, scripts/load_ms_scan.mts). */
export interface ScanSetupRecord {
  kind: "scan";
  version: 1;
  prompts: {
    seed: string;
    kind: ScanKind;
    kindSuggested?: ScanKind | null;
    origin: "engine" | "customer";
    repeats?: number | null;
    wordings?: { text: string; asker?: string | null; engineText?: string; edited?: boolean }[];
  }[];
}

export function parseScanSetup(json: string | null | undefined): ScanSetupRecord | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as Partial<ScanSetupRecord>;
    return v && v.kind === "scan" && Array.isArray(v.prompts) ? (v as ScanSetupRecord) : null;
  } catch {
    return null;
  }
}

const isScanKind = (t: string): t is ScanKind => (SCAN_KINDS as readonly string[]).includes(t);

/** Example answers behind a number: the hit answers, one per assistant first, at most REFS. */
function refsOf(hit: AnswerFact[], find: (f: AnswerFact) => string): AnswerRef[] {
  const out: AnswerRef[] = [];
  const seen = new Set<string>();
  for (const f of hit) {
    if (out.length >= REFS) break;
    if (seen.has(f.engine.id)) continue;
    seen.add(f.engine.id);
    out.push({ responseId: f.responseId, find: find(f) });
  }
  for (const f of hit) {
    if (out.length >= REFS) break;
    if (out.some((r) => r.responseId === f.responseId)) continue;
    out.push({ responseId: f.responseId, find: find(f) });
  }
  return out;
}

/** The number for (measure, subject, scope), with the floor applied. Exported for the check. */
export function scanNum(book: FactBook, measure: string, subject: string, scope: Scope, find: (f: AnswerFact) => string = () => ""): ScanNum {
  // The base-size rule, enforced where every number is made.
  if (scope.intent !== undefined && scope.engines !== undefined && scope.engines.length === 1)
    throw new Error("scan results: one assistant on one question is never a number (base-size rule)");
  const f = book.fact(measure, subject, scope);
  const { hit } = book.answers(measure, subject, scope);
  return { fact: f.id, k: f.k, n: f.n, text: f.n >= FLOORS.minAnswers ? f.text : null, refs: refsOf(hit, find) };
}

const brandFind = (set: AnswerFactSet, key: string) => (f: AnswerFact) =>
  f.brands.find((b) => b.key === key)?.written ?? set.nameOf(key);

/** Brands in analysis (not the tracker) named in the rows. */
function namedKeys(rows: AnswerFact[], target: string): string[] {
  const keys = new Set<string>();
  for (const f of rows) for (const b of f.brands) if (b.bucket === "in_analysis" && b.key !== target && !b.key.startsWith("?")) keys.add(b.key);
  return [...keys];
}

export async function computeScanResults(data: ViewData, opts: ViewRequest = {}): Promise<ScanResultsView> {
  const set = buildAnswerFacts(data, opts.engines ? { engines: opts.engines } : {});
  const book = factBook(set);
  const target = set.target.key;
  const scanFacts = set.facts.filter((f) => isScanKind(f.type));
  const kinds = SCAN_KINDS.filter((k) => scanFacts.some((f) => f.type === k));
  const types: QuestionType[] = kinds.length > 0 ? [...kinds] : [...SCAN_KINDS];
  const ALL: Scope = { types };
  const setup = parseScanSetup(data.setupDecision);
  const originOfSeed = new Map((setup?.prompts ?? []).map((p) => [p.seed.trim(), p.origin] as const));
  const assets = parseOwnAssets(await store.getOwnAssets(data.project.id));
  const queries = await store.listSearchQueries(data.run.id);
  const ownSites = await ownSitesOf(data.project, data.dictionary);
  const inPanel = new Set(scanFacts.map((f) => f.responseId));
  const panelQueries = queries.filter((q) => inPanel.has(q.responseId) && q.queries.length > 0);

  const youFind = brandFind(set, target);
  const brandRows = (keys: string[], scope: Scope, measure: string, top: number): ScanBrandRow[] =>
    keys
      .map((key) => ({ key, name: set.nameOf(key), you: false, num: scanNum(book, measure, key, scope, brandFind(set, key)) }))
      .filter((r) => r.num.k > 0)
      .sort((a, b) => b.num.k - a.num.k || a.name.localeCompare(b.name))
      .slice(0, top);

  const anySearch = scanFacts.some((f) => f.sources !== null);
  const citesSomething = scanFacts.some((f) => (f.sources?.length ?? 0) > 0);
  const youRow = (scope: Scope, measure: string): ScanBrandRow => ({ key: target, name: set.target.name, you: true, num: scanNum(book, measure, "you", scope, youFind) });

  // Headline.
  const headline = {
    named: scanNum(book, "named", "you", ALL, youFind),
    cited: citesSomething ? scanNum(book, "cites_site_of", "you", ALL) : null,
    pieces: assets.length > 0 ? scanNum(book, "names_own_piece", "ai", ALL, (f) => f.ownPieces?.[0] ?? "") : null,
  };

  // Named: across all prompts, and per prompt.
  const allKeys = namedKeys(scanFacts, target);
  const namedAll = [youRow(ALL, "named"), ...brandRows(allKeys, ALL, "named", BRAND_TOP)];
  const intentsById = new Map(data.intents.map((i) => [i.id, i]));
  const promptsOf = new Map<string, typeof data.prompts>();
  for (const p of data.prompts) {
    if (!p.intent_id) continue;
    const it = intentsById.get(p.intent_id);
    if (!it || !isScanKind(it.stage)) continue;
    promptsOf.set(it.id, [...(promptsOf.get(it.id) ?? []), p]);
  }
  const promptRows: ScanPromptRow[] = data.intents
    .filter((it) => isScanKind(it.stage) && scanFacts.some((f) => f.intentId === it.id))
    .map((it) => {
      const kind = it.stage as ScanKind;
      const scope: Scope = { types: [kind], intent: it.id };
      const rows = scanFacts.filter((f) => f.intentId === it.id);
      const ps = promptsOf.get(it.id) ?? [];
      return {
        intentId: it.id,
        text: it.text,
        kind,
        wordings: ps.length,
        repeats: ps.find((p) => p.repeats != null)?.repeats ?? null,
        origin: originOfSeed.get(it.text.trim()) ?? null,
        answers: scanNum(book, "answers", "ai", scope),
        you: scanNum(book, "named", "you", scope, youFind),
        others: brandRows(namedKeys(rows, target), scope, "named", PROMPT_BRANDS),
        cited: rows.some((f) => (f.sources?.length ?? 0) > 0) ? scanNum(book, "cites_site_of", "you", scope) : null,
      };
    });

  // Picked: only when the list has "asks what to get" prompts.
  let picked: ScanResultsView["picked"] = null;
  if (kinds.includes("scan_choice")) {
    const CH: Scope = { types: ["scan_choice"] };
    const chRows = scanFacts.filter((f) => f.type === "scan_choice");
    const pickKeys = [...new Set(chRows.filter((f) => f.pick.state === "in_analysis" && f.pick.key).map((f) => f.pick.key!))].filter((k) => k !== target);
    picked = {
      commit: scanNum(book, "commit_rate", "ai", CH, (f) => f.pick.written ?? ""),
      brands: [youRow(CH, "share_of_picks"), ...brandRows(pickKeys, CH, "share_of_picks", BRAND_TOP)],
    };
  }

  // Sources.
  let sources: ScanResultsView["sources"] = null;
  if (anySearch) {
    const counts = new Map<string, { n: number; owners: string[] }>();
    for (const f of scanFacts) for (const s of f.sources ?? []) {
      const c = counts.get(s.site) ?? { n: 0, owners: s.owners };
      c.n++;
      counts.set(s.site, c);
    }
    const siteRow = (site: string, owners: string[]): ScanSiteRow => ({
      site,
      owners: owners.map((o) => set.nameOf(o)),
      yours: owners.includes(target),
      num: scanNum(book, "cites", `ai/src:${site}`, ALL, () => site),
    });
    const ranked = [...counts.entries()].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]));
    sources = {
      citesAny: scanNum(book, "cites_any", "ai", ALL),
      brandSite: scanNum(book, "cites_site_of", "you", ALL),
      sites: ranked.slice(0, SITE_TOP).map(([site, c]) => siteRow(site, c.owners)),
      yourSites: ranked.filter(([, c]) => c.owners.includes(target)).map(([site, c]) => siteRow(site, c.owners)),
    };
  }
  // One row per piece (names_piece: the piece in the subject), on every Scan with pieces - searching or not.
  const pieceRows: ScanPieceRow[] = assets.map((a) => {
    const subject = `ai/src:${pieceSrc(a.name)}`;
    const find = () => a.name;
    return {
      name: a.name,
      all: scanNum(book, "names_piece", subject, ALL, find),
      byPrompt: promptRows.map((p) => ({ intentId: p.intentId, text: p.text, num: scanNum(book, "names_piece", subject, { types: [p.kind], intent: p.intentId }, find) })),
      byAssistant: [] as { id: string; label: string; num: ScanNum }[],
    };
  });

  const order = new Map(ENGINES.map((e, i) => [e.id, i]));
  // Searches: grouped by site (see ScanSearches).
  let searches: ScanResultsView["searches"] = null;
  if (anySearch) {
    const tally = new Map<string, { n: number; shown: string }>();
    for (const q of panelQueries) {
      const seen = new Set<string>();
      for (const raw of q.queries) {
        const key = raw.toLowerCase().replace(/\s+/g, " ").trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const t = tally.get(key) ?? { n: 0, shown: raw.trim() };
        t.n++;
        tally.set(key, t);
      }
    }
    const top = [...tally.entries()].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0])).slice(0, QUERY_TOP).map(([, t]) => t.shown);
    const reported = scanFacts.filter((f) => f.searchSites != null);
    const stored = reported.length > 0;
    const label = (id: string) => {
      const e = ENGINES.find((x) => x.id === id);
      return e ? engineDisplayLabel(e) : id;
    };
    const reportingIds = new Set(reported.map((f) => f.engine.id));
    const searchIds = [...new Set(scanFacts.filter((f) => f.sources !== null).map((f) => f.engine.id))].sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999));
    const filterCounts = new Map<string, number>();
    for (const f of reported) for (const site of f.searchSites!.filters) filterCounts.set(site, (filterCounts.get(site) ?? 0) + 1);
    const ownerOf = new Map<string, string[]>();
    for (const f of scanFacts) for (const src of f.sources ?? []) if (!ownerOf.has(src.site)) ownerOf.set(src.site, src.owners);
    searches = {
      reporting: searchIds.filter((id) => reportingIds.has(id)).map(label),
      notReporting: searchIds.filter((id) => !reportingIds.has(id)).map(label),
      stored,
      anyFilter: stored ? scanNum(book, "searched_any_filter", "ai", ALL) : null,
      filterSites: stored
        ? [...filterCounts.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .slice(0, SITE_TOP)
            .map(([site]) => {
              const owners = ownerOf.get(site) ?? [];
              return { site, owners: owners.map((o) => set.nameOf(o)), yours: owners.includes(target), num: scanNum(book, "searched_site_filter", `ai/src:${site}`, ALL) };
            })
        : [],
      ownNamed: stored ? ownSites.map((site) => ({ site, num: scanNum(book, "searched_names_site", `ai/src:${site}`, ALL) })) : [],
      searchedOwn: stored && ownSites.length > 0 ? scanNum(book, "searched_own_site", "ai", ALL) : null,
      top,
    };
  }

  // By assistant (each across every question).
  const engineIds = [...new Set(scanFacts.map((f) => f.engine.id))];
  engineIds.sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999));
  const byAssistant: ScanAssistantRow[] = engineIds.map((id) => {
    const scope: Scope = { types, engines: [id] };
    const rows = scanFacts.filter((f) => f.engine.id === id);
    const search = rows.some((f) => f.sources !== null);
    const e = ENGINES.find((x) => x.id === id);
    return {
      id,
      label: e ? engineDisplayLabel(e) : id,
      search,
      answers: scanNum(book, "answers", "ai", scope),
      named: scanNum(book, "named", "you", scope, youFind),
      cited: search && rows.some((f) => (f.sources?.length ?? 0) > 0) ? scanNum(book, "cites_site_of", "you", scope) : null,
      share: kinds.includes("scan_choice") ? scanNum(book, "share_of_picks", "you", { types: ["scan_choice"], engines: [id] }, youFind) : null,
      searched: search && rows.some((f) => f.searchedOwn != null) ? scanNum(book, "searched_own_site", "ai", scope) : null,
    };
  });

  for (const r of pieceRows) {
    const subject = `ai/src:${pieceSrc(r.name)}`;
    r.byAssistant = byAssistant.map((a) => ({ id: a.id, label: a.label, num: scanNum(book, "names_piece", subject, { types, engines: [a.id] }, () => r.name) }));
  }
  const pieces = assets.length > 0 ? { names: assets.map((a) => a.name), named: headline.pieces!, rows: pieceRows } : null;

  // Short term against question: one row per kind, across assistants and questions.
  const byKind: ScanKindRow[] = kinds.map((kind) => {
    const scope: Scope = { types: [kind] };
    return {
      kind,
      label: SCAN_KIND_LABEL[kind],
      answers: scanNum(book, "answers", "ai", scope),
      named: scanNum(book, "named", "you", scope, youFind),
      citesAny: scanNum(book, "cites_any", "ai", scope),
      cited: scanNum(book, "cites_site_of", "you", scope),
      pieces: assets.length > 0 ? scanNum(book, "names_own_piece", "ai", scope, (f) => f.ownPieces?.[0] ?? "") : null,
    };
  });

  const origins = new Set(promptRows.map((p) => p.origin).filter((o): o is "engine" | "customer" => o !== null));
  const origin = origins.size === 0 ? "unknown" : origins.size === 2 ? "both" : [...origins][0];

  // Scan answers on the panel with no code row.
  const coded = new Set(data.codes.map((c) => c.response_id));
  const scanPrompt = new Set([...promptsOf.values()].flat().map((p) => p.id));
  const panel = coreOf(data, opts);
  const uncoded = data.responses.filter((r) => scanPrompt.has(r.prompt_id) && panel.has(r.model ?? data.run.model) && !coded.has(r.id)).length;

  return {
    version: SCAN_RESULTS_VERSION,
    runId: data.run.id,
    brand: data.project.brand,
    category: data.project.category,
    origin,
    kinds,
    uncoded,
    anySearch,
    headline,
    named: { all: namedAll, prompts: promptRows },
    picked,
    sources,
    pieces,
    searches,
    byAssistant,
    byKind,
  };
}

/** The view through the cache: own reads (pieces, searches), entered and checked site owners, the setup record
 * (who wrote the prompts) and the context judge all ride the key. */
export function computeScanResultsCached(run: Run, project: Project, request: ViewRequest = {}) {
  return cachedView(
    "scan_results",
    SCAN_RESULTS_VERSION,
    run,
    project,
    (data) => computeScanResults(data, request),
    { ownReads: true, siteOwners: true, setupDecision: true, judge: true },
    request
  );
}
