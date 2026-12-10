import { createHash } from "node:crypto";
import { store } from "../store";
import { wilson } from "./metrics";
import { cachedRunRevision } from "./run_revision";
import { viewsOf, type ViewKey } from "./views";
import { CONTEXT_JUDGE_MODEL, CONTEXT_JUDGE_VERSION, primeContextVerdicts } from "./context_judge";
import { RESOLVE_VERSION, expandCoNamed, writtenNames } from "./brand_resolve";
import { ENGINES, engineFacets, type EngineFacets } from "./providers";
import type { ConditionKeysCache } from "./condition_groups";
import { loadSiteOwnerInputs, siteOwnerStamp, type SiteOwnerLoad } from "./site_owner";
import { loadSiteTypeInputs, siteTypeStamp } from "./site_type";
import type { SiteType } from "../site_types";
import { readRunTiesRaw, sourceTiesStamp } from "./source_ties_run";
import type { StoredRunTies } from "./facts/source_ties";
import type { OwnReads } from "./facts/own_reads";
import { loadOwnReads, ownReadsStamp } from "./own_reads_run";
import { showsReasonCodes } from "../product_kind";
import type { AnswerCodes, DictionaryEntry, Intent, Project, Prompt, Run } from "../types";

/**
 * Shared plumbing for the per-type views (2026-10-27): one load per run
 * (codes under the project's codes_source, response meta, prompts, intents,
 * dictionary - never answer bodies), the core engine panel, the pool of
 * answers a view counts, and the revision-keyed cache.
 */

export interface RateCell {
  k: number;
  n: number;
  low: number;
  high: number;
}

export const cell = (k: number, n: number): RateCell => ({ k, n, ...wilson(k, n) });

export type { EngineFacets };
/** Vendor, tier and mode for a by-engine slice (2026-11-03): the client's
 * Group-by toggle pools slices on them without parsing labels. */
export const facetsOf = (model: string): EngineFacets => engineFacets(model);

export interface ViewData {
  run: Run;
  project: Project;
  source: string;
  codes: AnswerCodes[];
  /** response id -> prompt id, engine and the URLs it cites (null = none stored), bodies never loaded. */
  responses: { id: string; prompt_id: string; model: string | null; citations: string[] | null }[];
  prompts: Prompt[];
  intents: Intent[];
  dictionary: DictionaryEntry[];
  /** Every name as written in the coded answers (brand_resolve.ts writtenNames) - given to every resolver a view
   * builds, so every spelling of one match key resolves the same way whatever order it is met in (rs4). */
  names: string[];
  /** projects.setup_decision JSON - loaded only for views that ask for it. */
  setupDecision?: string | null;
  /** projects.code_groups JSON - loaded only for views that ask for it. */
  codeGroups?: string | null;
  /** Whose own site each cited site is, by the two rules above the name match (facts/sources.ts): what a person
   * entered and the run's saved model check, resolved to entry ids - loaded only for views that opt in
   * (ViewExtras.siteOwners); absent = the name match alone. */
  siteOwners?: SiteOwnerLoad;
  /** What kind of site each cited site is (lib/site_types.ts): what a person entered, else the run's saved model check
   * (site_type.ts), resolved - loaded only for views that opt in (ViewExtras.siteTypes); absent = types not read (a
   * source carries no `type`); a site missing from the map is untyped. */
  siteTypes?: Record<string, SiteType>;
  /** The run's saved source ties (source_ties_run.ts: which sources each answer's text points to and where each rule
   * sits) - loaded only for views that opt in (ViewExtras.sourceTies); absent or null = unknown (no saved row). */
  sourceTies?: StoredRunTies | null;
  /** Scan's own reads (facts/own_reads.ts: your pieces named, searches aimed at your sites) - loaded only for views
   * that opt in (ViewExtras.ownReads); absent or null = nothing to read. */
  ownReads?: OwnReads | null;
  /** Context-judge verdicts (matchKey -> maker) for names the dictionary
   * cannot place - loaded only for views that opt in. */
  judged?: Map<string, string>;
  /** True while judgeable names remain unjudged: the view computes but is
   * not cached, so the next open picks up where the slab ended. */
  judgeIncomplete?: boolean;
  /** The run's data revision when the view is computed through cachedView
   * (null on a store that cannot fingerprint). Computes use it to key their
   * own run-scoped caches (the condition grouping); never in a payload. */
  revision?: string | null;
}

/** Project records a view can opt into; each one also keys the view's cache.
 * `judge` opts into the read-time context judge (context_judge.ts); its
 * version + model ride the cache key, the verdicts themselves do not (they
 * only grow, and an incomplete set blocks the cache write). */
export interface ViewExtras {
  setupDecision?: boolean;
  codeGroups?: boolean;
  judge?: boolean;
  /** The site owners a person entered and the run's saved model check (site_owner.ts) - only for views that read
   * whose own site a source is (the workbench). Their stamp rides the key (siteOwnerStamp). */
  siteOwners?: boolean;
  /** The site types a person entered and the run's saved type check (site_type.ts) - only for views that read what
   * kind of site a source is (the workbench). Their stamp rides the key (siteTypeStamp). */
  siteTypes?: boolean;
  /** The run's saved source ties (source_ties_run.ts) - only for views that read them (the workbench). The saved
   * row's hash rides the key (sourceTiesStamp); one cache read, never the answers' bodies. */
  sourceTies?: boolean;
  /** Scan's own reads (own_reads_run.ts) - only for views that read them; no view opts in yet. Loads the run's
   * answer bodies when the project has pieces. Their stamp rides the key (ownReadsStamp). */
  ownReads?: boolean;
}

/** One coded answer in a view's pool, with its cell and engine. */
export interface PoolRow {
  code: AnswerCodes;
  intent: Intent;
  model: string;
}

/** The core panel, as metrics.ts: the declared set where it was sampled. */
export function corePanel(data: ViewData): Set<string> {
  const sampled = [...new Set(data.responses.map((r) => r.model ?? data.run.model))];
  const declared = data.project.engine_set.filter((m) => sampled.includes(m));
  return new Set(declared.length > 0 ? declared : sampled);
}

/**
 * Request data a view can be asked for on top of its project records
 * (Journey's buyer filter, 2026-10-30). Each field rides the cache key only
 * when present, so an unfiltered request keys exactly as before.
 *
 * room: keep only cells whose situation is this room. Strict - a cell
 * asked across all buyers (situation null: head-to-heads, the worries
 * module, social validation, premium vs basic, category education) is
 * dropped, never counted as the room's. Only the room-pinned views take it.
 */
export interface ViewRequest {
  room?: string;
  /** The Panel lens (2026-11-03): keep only answers from these engines
   * (registry ids, sorted, deduped), intersected with the core panel - an
   * engine not on the core panel is ignored. Absent = the whole core panel.
   * Every view takes it; the by-engine tables shrink to the set. */
  engines?: string[];
}

/** The core panel narrowed to a request's engine set (order kept). */
export function coreOf(data: ViewData, opts: ViewRequest = {}): Set<string> {
  const core = corePanel(data);
  if (opts.engines === undefined) return core;
  const keep = new Set(opts.engines);
  return new Set([...core].filter((m) => keep.has(m)));
}

/** A request's engine set in canonical form: registry ids only, deduped,
 * sorted; undefined when none survive or none were asked. */
export function normalizeEngines(engines: readonly string[] | undefined): string[] | undefined {
  if (!engines) return undefined;
  const known = new Set(ENGINES.map((e) => e.id));
  const ids = [...new Set(engines.map((e) => e.trim()).filter((e) => known.has(e)))].sort();
  return ids.length > 0 ? ids : undefined;
}

/** The request a view route was asked for, with only the fields present -
 * an unfiltered request is `{}` and keys exactly as before. `room` is kept
 * only for the room-pinned views (`allowRoom`). */
export function requestOf(req: ViewRequest = {}, allowRoom = false): ViewRequest {
  const out: ViewRequest = {};
  if (allowRoom && req.room !== undefined) out.room = req.room;
  const engines = normalizeEngines(req.engines);
  if (engines) out.engines = engines;
  return out;
}

/**
 * A view request checked against the run before it reaches the cache (unknown values never compute and save a
 * row under a new key). `engines` is intersected with the run's panel as the run records it (the project's engine
 * set on the run's engines, else the run's engines - corePanel's rule without loading the answers); a set equal to
 * that panel keys as no set, and a set with nothing on it is refused. `room` must be a buying situation one of the
 * project's cells is pinned to, else refused. Null = refused (the caller answers as for no view).
 */
export async function checkRequest(run: Run, project: Project, request: ViewRequest): Promise<ViewRequest | null> {
  const out: ViewRequest = {};
  if (request.room !== undefined) {
    const intents = await store.listIntents(project.id);
    if (!intents.some((i) => i.situation === request.room)) return null;
    out.room = request.room;
  }
  if (request.engines !== undefined) {
    const panel = runPanel(run, project);
    const keep = request.engines.filter((e) => panel.has(e));
    if (keep.length === 0) return null;
    if (keep.length < panel.size) out.engines = keep;
  }
  return out;
}

/** The run's panel from its own record (see checkRequest). */
function runPanel(run: Run, project: Project): Set<string> {
  const sampled = new Set([...run.models, run.model]);
  const declared = project.engine_set.filter((m) => sampled.has(m));
  return new Set(declared.length > 0 ? declared : sampled);
}

/** True when the checked request is the asked one. The view computes from the asked request (its closure holds it),
 * so a view whose request was narrowed or collapsed by checkRequest is served from the checked key when saved there,
 * but a fresh compute of it is never saved under that key. */
export function sameRequest(asked: ViewRequest, checked: ViewRequest): boolean {
  return (asked.room ?? null) === (checked.room ?? null) && (asked.engines ?? []).join(",") === (checked.engines ?? []).join(",");
}

/** The answers a view counts on the core panel. `uncoded` = pool answers
 * with no code row under the source. With `room`, only that room's cells. */
export function poolOf(
  data: ViewData,
  view: ViewKey,
  opts: ViewRequest = {}
): { rows: PoolRow[]; uncoded: number; core: Set<string> } {
  const intentById = new Map(data.intents.map((i) => [i.id, i]));
  const intentOfPrompt = new Map<string, Intent>();
  for (const p of data.prompts) {
    const it = p.intent_id ? intentById.get(p.intent_id) : undefined;
    if (it && viewsOf(it.stage, it.angle).includes(view) && (opts.room === undefined || it.situation === opts.room))
      intentOfPrompt.set(p.id, it);
  }
  const core = coreOf(data, opts);
  const pool = new Map<string, { intent: Intent; model: string }>();
  for (const r of data.responses) {
    const intent = intentOfPrompt.get(r.prompt_id);
    const model = r.model ?? data.run.model;
    if (intent && core.has(model)) pool.set(r.id, { intent, model });
  }
  const rows: PoolRow[] = [];
  for (const code of data.codes) {
    const at = pool.get(code.response_id);
    if (at) rows.push({ code, ...at });
  }
  return { rows, uncoded: pool.size - rows.length, core };
}

/**
 * The shared load (2026-11-09): the heavy per-run reads, done once per
 * (run, source, dictionary version, data revision) and shared by every view
 * computed in this process - a cold dashboard open fires ~10 view routes at
 * once, and each used to pay its own full read of the run's coded rows.
 *
 * READ-ONLY BY CONTRACT: these arrays and their elements are shared across
 * concurrent computes. A compute that needs a different order or shape
 * copies locally (`[...data.codes].sort(...)`, `poolOf`'s fresh arrays);
 * nothing may sort, push, splice or assign into them or their elements.
 * The same holds for the shared `judged` Map below.
 */
interface SharedLoad {
  source: string;
  codes: AnswerCodes[];
  /** Already mapped to the ViewData shape - mapped once, shared. */
  responses: { id: string; prompt_id: string; model: string | null; citations: string[] | null }[];
  prompts: Prompt[];
  intents: Intent[];
  dictionary: DictionaryEntry[];
  names: string[];
}

/** Entries expire after this long - the backstop for anything the key cannot
 * see, and the whole invalidation story on a store that cannot fingerprint
 * (rev "null"). */
const SHARED_TTL_MS = 60 * 1000;
/** Each load holds several MB (a run's coded rows); keep only a few. */
const SHARED_MAX = 4;

interface MemoEntry<T> {
  at: number;
  promise: Promise<T>;
}

/** A promise memo with TTL (from insertion) and LRU eviction. Concurrent
 * callers share one in-flight promise; a rejected promise is evicted at
 * once, so a failure is never served to the next caller. */
function promiseMemo<T>() {
  const m = new Map<string, MemoEntry<T>>();
  const drop = (key: string, entry: MemoEntry<T>) => {
    if (m.get(key) === entry) m.delete(key);
  };
  return {
    get(key: string, make: () => Promise<T>): Promise<T> {
      // Expired entries are released on any access, so a warm instance never
      // keeps a run's rows resident past the TTL for want of a re-read.
      const now = Date.now();
      for (const [k, e] of m) if (k !== key && now - e.at > SHARED_TTL_MS) m.delete(k);
      const hit = m.get(key);
      if (hit && Date.now() - hit.at <= SHARED_TTL_MS) {
        // Refresh recency (LRU), never the insertion time (TTL).
        m.delete(key);
        m.set(key, hit);
        return hit.promise;
      }
      if (hit) m.delete(key);
      const entry: MemoEntry<T> = { at: Date.now(), promise: make() };
      m.set(key, entry);
      entry.promise.catch(() => drop(key, entry));
      while (m.size > SHARED_MAX) {
        const oldest = m.keys().next().value as string;
        m.delete(oldest);
      }
      return entry.promise;
    },
    /** Evict `key` if it still holds `promise`. */
    evict(key: string, promise: Promise<T>) {
      const hit = m.get(key);
      if (hit && hit.promise === promise) m.delete(key);
    },
    /** Test hook: the entry for a key (to age it or inspect it). */
    peek(key: string): MemoEntry<T> | undefined {
      return m.get(key);
    },
    clear() {
      m.clear();
    },
  };
}

const loadMemo = promiseMemo<SharedLoad>();
const judgeMemo = promiseMemo<{ judged: Map<string, string>; incomplete: boolean }>();

/** Test/diagnostic hooks for the shared load (scripts only). */
export const sharedLoadMemo = {
  load: loadMemo,
  judge: judgeMemo,
  clear() {
    loadMemo.clear();
    judgeMemo.clear();
  },
  keyOf: async (run: Run, project: Project, source: string) => sharedKey(run, project, source),
};

/* ---------------------------- compute memos ---------------------------- */

/**
 * Per-process memos for the inner computes several views re-derive (the
 * brand summary, the analysis map, the run's rules with their capture), one
 * level above the shared load: a cold dashboard open fires the summary, map,
 * dossiers and brief routes at once, and each used to pay the same seconds
 * of CPU for the same objects.
 *
 * Keying: a WeakMap on `data.codes` - the shared load's array identity IS
 * the load epoch, so entries die with the load's TTL/LRU eviction (no second
 * TTL) - then a string over everything else the compute reads that the load
 * key cannot see: the engine set, the project records the view opted into,
 * the judged-verdict Map's identity, the data revision and the project
 * fields. A load whose judge prime is incomplete is never memoized (its
 * verdicts differ call to call; those views are never cached anyway).
 *
 * The compute runs on a shallow copy of the caller's ViewData, so a flag a
 * compute raises (judgeIncomplete on a failed theme pass) is captured with
 * the result and re-raised on EVERY caller's own data, and such a result is
 * evicted once settled so the next open retries. A rejected promise is
 * evicted at once.
 *
 * READ-ONLY BY CONTRACT, like SharedLoad: the memoized results are shared
 * across concurrent computes; nothing may sort, push, splice or assign into
 * them or anything they reach.
 */
const objectIds = new WeakMap<object, number>();
let nextObjectId = 1;
const idOf = (o: object | undefined): string => {
  if (!o) return "-";
  let id = objectIds.get(o);
  if (id === undefined) {
    id = nextObjectId++;
    objectIds.set(o, id);
  }
  return String(id);
};
const sha12 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);

/** Diagnostic counters per memo (scripts only): fresh computes stored,
 * memo hits, and unmemoized computes (incomplete judge). */
export const computeMemoStats: Record<string, { computes: number; hits: number; unmemoized: number }> = {};

interface Settled<T> {
  value: T;
  incomplete: boolean;
}

export function computeMemo<T>(name: string) {
  const byLoad = new WeakMap<object, Map<string, Promise<Settled<T>>>>();
  const stats = (computeMemoStats[name] = { computes: 0, hits: 0, unmemoized: 0 });
  const keyOf = (data: ViewData, eng: ViewRequest) => {
    const p = data.project;
    return [
      (eng.engines ?? []).join(","),
      sha12(JSON.stringify(data.setupDecision ?? null)),
      sha12(JSON.stringify(data.codeGroups ?? null)),
      `j${idOf(data.judged)}`,
      `r${data.revision ?? "null"}`,
      sha12(JSON.stringify([p.id, p.brand, p.category, p.competitors, p.engine_set])),
    ].join("|");
  };
  return {
    async get(data: ViewData, eng: ViewRequest, make: (d: ViewData) => Promise<T>): Promise<T> {
      if (data.judgeIncomplete) {
        stats.unmemoized++;
        return make(data);
      }
      let inner = byLoad.get(data.codes);
      if (!inner) {
        inner = new Map();
        byLoad.set(data.codes, inner);
      }
      const key = keyOf(data, eng);
      let promise = inner.get(key);
      if (promise) stats.hits++;
      else {
        stats.computes++;
        const scratch: ViewData = { ...data };
        promise = make(scratch).then((value) => ({ value, incomplete: !!scratch.judgeIncomplete }));
        const own = promise;
        const mine = inner;
        mine.set(key, own);
        own.then(
          (s) => {
            if (s.incomplete && mine.get(key) === own) mine.delete(key);
          },
          () => {
            if (mine.get(key) === own) mine.delete(key);
          }
        );
      }
      const settled = await promise;
      if (settled.incomplete) data.judgeIncomplete = true;
      return settled.value;
    },
  };
}

async function sharedKey(run: Run, project: Project, source: string): Promise<string> {
  const rev = await cachedRunRevision(run.id);
  return `${run.id}:${source}:${project.dictionary_version}:${rev === null ? "null" : rev}`;
}

async function readShared(run: Run, project: Project, source: string): Promise<SharedLoad> {
  const [codes, responses, prompts, intents, dictionary] = await Promise.all([
    store.listAnswerCodes(run.id, source),
    store.listResponseMeta(run.id),
    store.listPrompts(project.id),
    store.listIntents(project.id),
    store.getDictionary(project.id),
  ]);
  // A name carrying two tracked brands counts as naming both (rs3).
  const expanded = expandCoNamed(codes, dictionary);
  return {
    source,
    codes: expanded,
    names: writtenNames(expanded),
    responses: responses.map((r) => ({ id: r.id, prompt_id: r.prompt_id, model: r.model, citations: Array.isArray(r.citations) ? r.citations : null })),
    prompts,
    intents,
    dictionary,
  };
}

/**
 * A Sample category shows no codebook reasons (SAMPLE spec section 6, 2026-12-07): its coder's reason codes and
 * topics are stored and never read by a view. The views read the codes with both lists emptied (an asked list
 * stays an asked, empty list; a list the schema never asked stays null), so every block that reads them - "What
 * the answer weighs", arguments by who is picked, argument findings, topics covered, the Data page's arguments -
 * has nothing to show, on every page and share link alike. A tracker's codes pass through untouched.
 * Memoized on the shared load's array, so the compute memos (keyed on its identity) still hit.
 */
const noReasonCodes = new WeakMap<AnswerCodes[], AnswerCodes[]>();
function viewCodesFor(project: Project, codes: AnswerCodes[]): AnswerCodes[] {
  if (showsReasonCodes(project)) return codes;
  let out = noReasonCodes.get(codes);
  if (!out) {
    out = codes.map((c) =>
      (c.reasons && c.reasons.length > 0) || (c.topics && c.topics.length > 0)
        ? { ...c, reasons: c.reasons ? [] : c.reasons, topics: c.topics ? [] : c.topics }
        : c
    );
    noReasonCodes.set(codes, out);
  }
  return out;
}

/** The cache-key stamp for a project that shows no reason codes; absent on a tracker (its keys stay byte-identical). */
export function reasonCodesStamp(project: Project): string[] {
  return showsReasonCodes(project) ? [] : ["reasons:off"];
}

/** Everything the views read. null = the project reads no codes source yet.
 * The heavy reads come from the shared load (read-only, see SharedLoad);
 * the ViewData wrapper is fresh per call. */
export async function loadViewData(
  run: Run,
  project: Project,
  opts: ViewExtras = {},
  /** Values the caller already read before its cache check (cachedView, the brief) - not read again. */
  pre: { source?: string; setupDecision?: string | null; codeGroups?: string | null } = {}
): Promise<ViewData | null> {
  const source = pre.source ?? (await store.getCodesSource(project.id));
  if (!source) return null;
  const key = await sharedKey(run, project, source);
  const [shared, setupDecision, codeGroups] = await Promise.all([
    loadMemo.get(key, () => readShared(run, project, source)),
    !opts.setupDecision ? Promise.resolve(undefined) : pre.setupDecision !== undefined ? Promise.resolve(pre.setupDecision) : store.getSetupDecision(project.id),
    !opts.codeGroups ? Promise.resolve(undefined) : pre.codeGroups !== undefined ? Promise.resolve(pre.codeGroups) : store.getCodeGroups(project.id),
  ]);
  const { responses, prompts, intents, dictionary, names } = shared;
  const codes = viewCodesFor(project, shared.codes);
  const data: ViewData = {
    run,
    project,
    source,
    codes,
    names,
    responses,
    prompts,
    intents,
    dictionary,
    ...(setupDecision !== undefined && { setupDecision }),
    ...(codeGroups !== undefined && { codeGroups }),
  };
  if (opts.siteOwners) data.siteOwners = await loadSiteOwnerInputs(project, run.id, dictionary);
  if (opts.siteTypes) data.siteTypes = await loadSiteTypeInputs(project.id, run.id);
  if (opts.sourceTies) data.sourceTies = (await readRunTiesRaw(project.id, run.id, source, await cachedRunRevision(run.id))).row;
  if (opts.ownReads) data.ownReads = await loadOwnReads(project, run.id, dictionary);
  if (opts.judge) {
    const jkey = `${key}:judge`;
    const primed = judgeMemo.get(jkey, () =>
      primeContextVerdicts({
        project,
        dictionary,
        codes,
        meta: { brand: project.brand, category: project.category, projectId: project.id },
      })
    );
    const { judged, incomplete } = await primed;
    // An incomplete slab is never kept: the next call re-primes and judging
    // picks up where the slab ended (the per-name verdict cache).
    if (incomplete) judgeMemo.evict(jkey, primed);
    data.judged = judged;
    data.judgeIncomplete = incomplete;
  }
  return data;
}

/**
 * A view through the cache, keyed on everything that feeds it: the run's
 * data revision (responses, mentions, labels, prompts, answer_codes), the
 * codes source, the dictionary version and the project fields the views
 * read. A store that cannot fingerprint (local SQLite) computes fresh.
 *
 * Request data (ViewRequest) is appended to the key as a suffix ONLY when
 * present - `:room:<sha-12 of the room>`, then `:eng:<sha-12 of the sorted
 * engine ids>` - so an unfiltered request keys,
 * reads, writes and purges exactly as before (cache-era rule case 1). The
 * purge always keeps the unfiltered key as its LIKE prefix, so one
 * generation's unfiltered and per-room entries live side by side and only
 * older generations are dropped, whichever request computes first.
 */
/** The view cache's read horizon: forever in practice (the saved-tracker
 * rule, 2026-11-09, Tyler) - a cached view is re-keyed by a version bump,
 * a recode (revision), a dictionary edit or a project change, never aged
 * out. There is no age-based sweep; cachePurge drops older generations. */
export const VIEW_CACHE_MS = 100 * 365 * 24 * 3600 * 1000;
/** VIEW_CACHE=off: views are never read from or written to the cache (local snapshot development). */
export const viewCacheOff = () => process.env.VIEW_CACHE === "off";

export async function cachedView<T>(
  name: string,
  version: string,
  run: Run,
  project: Project,
  compute: (data: ViewData) => T | Promise<T>,
  opts: ViewExtras = {},
  request: ViewRequest = {}
): Promise<T | null> {
  const asked = request;
  const checked = await checkRequest(run, project, request);
  if (!checked) return null;
  request = checked;
  // The independent reads before a cache hit run together.
  const [source, rev, setupDecision, codeGroups, siteStamp] = await Promise.all([
    store.getCodesSource(project.id),
    cachedRunRevision(run.id),
    opts.setupDecision ? store.getSetupDecision(project.id) : Promise.resolve(null),
    opts.codeGroups ? store.getCodeGroups(project.id) : Promise.resolve(null),
    opts.siteOwners ? siteOwnerStamp(project.id, run.id) : Promise.resolve(null),
  ]);
  if (!source) return null;
  // A view that reads a project record keys on it too (it can change without a prompt changing).
  const extras: (string | null)[] = [];
  if (opts.setupDecision) extras.push(setupDecision);
  if (opts.codeGroups) extras.push(codeGroups);
  if (opts.judge) extras.push(`ctx:${CONTEXT_JUDGE_VERSION}:${CONTEXT_JUDGE_MODEL}`);
  if (opts.siteOwners) extras.push(siteStamp);
  if (opts.siteTypes) extras.push(await siteTypeStamp(project.id, run.id));
  if (opts.sourceTies) extras.push(await sourceTiesStamp(project.id, run.id, source, rev));
  if (opts.ownReads) extras.push(await ownReadsStamp(project.id));
  extras.push(...reasonCodesStamp(project));
  // Every view resolves names through brand_resolve; its version re-keys them all.
  extras.push(`resolve:${RESOLVE_VERSION}`);
  const projectHash = createHash("sha256")
    // The category rides the key: a category edit changes what views say (nouns, the AI's own words for the products).
    .update(JSON.stringify([project.brand, project.category, project.competitors, project.engine_set, ...extras]))
    .digest("hex")
    .slice(0, 12);
  const prefix = `${name}:${version}:${run.id}:`;
  const base = `${prefix}${source}:${project.dictionary_version}:${projectHash}:${rev}`;
  // Fixed suffix order: room, then engines - each only when present.
  let key = base;
  if (request.room !== undefined)
    key += `:room:${createHash("sha256").update(request.room).digest("hex").slice(0, 12)}`;
  if (request.engines !== undefined)
    key += `:eng:${createHash("sha256").update(request.engines.join(",")).digest("hex").slice(0, 12)}`;
  // VIEW_CACHE=off (the snapshot dev server): every view is computed fresh from the code as it stands, while the
  // revision still rides the data so the saved groupings under it are read.
  const cacheOn = rev !== null && !viewCacheOff();
  if (cacheOn) {
    const raw = await store.cacheGet(key, VIEW_CACHE_MS);
    if (raw) return JSON.parse(raw) as T;
  }
  const data = await loadViewData(run, project, opts, {
    source,
    ...(opts.setupDecision && { setupDecision }),
    ...(opts.codeGroups && { codeGroups }),
  });
  if (!data) return null;
  data.revision = rev;
  const view = await compute(data);
  // A half-judged view is served but never cached: the per-name verdict
  // cache makes the next compute pay only for the remaining slab. Nor is one computed
  // from a request checkRequest narrowed (see sameRequest).
  if (cacheOn && !data.judgeIncomplete && sameRequest(asked, request)) {
    await store.cacheSet(key, JSON.stringify(view), {
      brand: project.brand,
      category: project.category,
      projectId: project.id,
    });
    // Older generations of this run's view stop being addressed; drop them.
    // `base` keeps this generation's per-room entries too (LIKE base%).
    await store.cachePurge(prefix, base);
  }
  return view;
}

/** The `?room=` query param of a room-pinned view route; empty or absent =
 * every buyer (the unfiltered request). */
export function roomParam(req: Request): string | undefined {
  const room = new URL(req.url).searchParams.get("room");
  return room ? room : undefined;
}

/** The `?engines=a,b,c` query param (the Panel lens): registry ids only,
 * deduped and sorted; absent, empty or all-unknown = the whole core panel. */
export function enginesParam(req: Request): string[] | undefined {
  const raw = new URL(req.url).searchParams.get("engines");
  if (!raw) return undefined;
  return normalizeEngines(raw.split(","));
}

/** Both request fields a view route reads from its query string. */
export function viewRequestParams(req: Request): ViewRequest {
  const out: ViewRequest = {};
  const room = roomParam(req);
  if (room !== undefined) out.room = room;
  const engines = enginesParam(req);
  if (engines) out.engines = engines;
  return out;
}

/** The run-scoped cache a view's condition grouping may use (see
 * condition_groups.conditionKeysFor): null outside cachedView or on a store
 * that cannot fingerprint. The room rides the scope - a room's conditions
 * are their own population. */
export function condCache(data: ViewData, scope: string, request: ViewRequest = {}): ConditionKeysCache | null {
  if (!data.revision) return null;
  const room =
    request.room !== undefined ? `:room:${createHash("sha256").update(request.room).digest("hex").slice(0, 12)}` : "";
  return {
    runId: data.run.id,
    revision: data.revision,
    scope: scope + room,
    meta: { brand: data.project.brand, category: data.project.category, projectId: data.project.id },
    // A failed grouping call (key present, stem fallback) leaves the compute unsaved, like a half-judged one.
    onFail: () => {
      data.judgeIncomplete = true;
    },
  };
}
