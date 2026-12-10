import { createHash } from "node:crypto";
import { withCostContext } from "../cost_log";
import { store } from "../store";
import { enteredTypes, isSiteType, parseSiteTypes, resolvedSiteTypes, type SiteType } from "../site_types";
import { SITE_CHUNK, SITE_MIN_ANSWERS, citedSitesOf, type CitedSite, type SiteToCheck } from "./site_owner";
import { SITE_TYPE_MODEL } from "./models";
import { apiKeyConfigured, openaiClient } from "./providers";
import type { Project, Run } from "../types";

/**
 * What kind of site a cited site is - the saved model check (2026-12-10, Tyler: "Yes, test it" -> build). A second
 * fact beside whose own site it is (site_owner.ts), independent of it. The second of two type rules
 * (lib/site_types.ts): what a person entered wins, then this check; else the site is untyped.
 *
 * A site's type is the SAME on every tracker, so the per-site verdict is GLOBAL, judged once and kept forever (the
 * saved-tracker rule):
 *   site_type:<SITE_TYPE_VERSION>:<model>:<sha256 of the site>  ->  {"type": "<type>", "votes": ["<t1>", "<t2>", "<t3>"]}
 * (votes = the valid votes in pass order; readers need only `type`, and a row without `votes` still reads.) A site
 * typed for one tracker is never judged again for another.
 *
 * Which sites are typed: every site cited by at least SITE_MIN_ANSWERS answers of the run the dashboard shows, each
 * with up to two of its cited URLs as written, SITE_CHUNK sites per call. Each never-typed site is typed in THREE
 * passes (SITE_TYPE_PASSES), each with a different mix of sites per call: pass 1 sends the sites most cited first,
 * passes 2 and 3 sort them by the sha256 of "<pass>:<site>". A site's votes are the valid types it got across the
 * passes; its type is the one at least two passes agree on. With no two agreeing votes (three different types, or
 * failed passes) the site stays untyped - nothing saved, the next prewarm asks again.
 *
 * Each reply item first says in a few words what the site covers or sells (`covers`, read and discarded - never
 * stored, never shown), then gives the type. The prompt, the user message, the schema and the request are
 * byte-identical to arm D of the test on 2026-12-10 (~/Documents/procerno_eval/site_types_fix_2026-12-10/): no
 * tracker context, no site, brand or category examples.
 *
 * The views never call the model. After a prewarm, the run's types are written as ONE snapshot row
 *   site_type_run:<SITE_TYPE_VERSION>:<model>:<project id>:<run id>  ->  {"types": {[site]: type}}
 * which is what a view reads; its hash (with what a person entered) rides the view's cache key (siteTypeStamp).
 *
 * Keyless environments judge nothing and write nothing. Ledger purpose views:site_type.
 */

// ty1 (2026-12-10): first rules - one call per site.
// ty2 (2026-12-10): three passes with a different mix of sites per call, the type at least two agree on; each reply
// item says what the site covers before its type; one rule added (a publication devoted to one field is specialist,
// not news). Why: under ty1 a site's type moved with the mix of sites in its call (nerdwallet.com was saved as company)
// and field publications were called news. Test: ~/Documents/procerno_eval/site_types_fix_2026-12-10/ (arm D).
// Bump when the prompt changes meaning; types then re-judge on the next prewarm.
export const SITE_TYPE_VERSION = "ty2";
/** Passes per never-typed site: each a different mix of sites per call; the type is the one two passes agree on. */
export const SITE_TYPE_PASSES = 3;
/** The saved-tracker rule: a self-versioned verdict reads forever. */
const CACHE_TTL_MS = 100 * 365 * 24 * 3600 * 1000;
/** Calls in flight at once. */
const CONCURRENCY = 4;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const siteTypeKey = (site: string, model = SITE_TYPE_MODEL) => `site_type:${SITE_TYPE_VERSION}:${model}:${sha(site)}`;
export const siteTypeSnapshotKey = (projectId: string, runId: string, model = SITE_TYPE_MODEL) =>
  `site_type_run:${SITE_TYPE_VERSION}:${model}:${projectId}:${runId}`;

/* ------------------------------- the prompt (as tested, do not reword) ------------------------------- */

/** No site, brand or category examples (operating rule, 2026-10-03). */
export const SITE_TYPE_SYSTEM =
  "You decide what kind of website each site is. You are given websites that AI assistants cited, each with up to two of the addresses cited on it. For each site, first say in a few words what it covers or sells, then give it exactly one type.\n" +
  "Types:\n" +
  "- company: the site of a company or brand that sells its own product or service, including its store, help pages, blog and any other content it publishes there.\n" +
  "- retail: a retailer, marketplace, reseller, deal, coupon or cashback site - it sells, or sends buyers to, products made by many other companies.\n" +
  "- specialist: an editorial publication that covers one field or subject area, with articles, reviews and guides written by its own staff or contributors.\n" +
  "- news: a general news outlet, newspaper, magazine or portal that covers many unrelated subjects.\n" +
  "- comparison: a site whose main purpose is to compare, rank or rate products or providers, or to collect ratings and reviews from users.\n" +
  "- community: a site whose content is posted by its users - a forum, social network, video platform or question-and-answer site.\n" +
  "- official: a government body, regulator, professional or trade association, university, hospital or other non-commercial expert institution.\n" +
  "- small: an independent blog or small site with no recognizable publication, company or institution behind it.\n" +
  "- other: none of the above, or you cannot tell what the site is.\n" +
  "Rules:\n" +
  "- Judge what the site mainly is, not the one page cited. The addresses are only a hint.\n" +
  "- A company that mainly sells other companies' products is retail, not company.\n" +
  "- A company's own site stays company even when the page cited is an article or a comparison it published.\n" +
  "- A publication devoted to one field is specialist, however broad the field. Having the word news in its name, or reporting news about its field, does not make a site news. news is only for general-interest outlets whose coverage spans many unrelated fields.\n" +
  "- Return every site exactly once, written exactly as given.";

export function siteTypeUserMessage(sites: readonly SiteToCheck[]): string {
  return "Sites:\n" + sites.map((s, k) => `${k + 1}. ${s.site}${s.urls.slice(0, 2).map((u) => `\n   ${u}`).join("")}`).join("\n");
}

const TYPES_ENUM = ["company", "retail", "specialist", "news", "comparison", "community", "official", "small", "other"];
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    sites: {
      type: "array",
      items: { type: "object", additionalProperties: false, properties: { site: { type: "string" }, covers: { type: "string" }, type: { type: "string", enum: TYPES_ENUM } }, required: ["site", "covers", "type"] },
    },
  },
  required: ["sites"],
};

/** The model call, injectable for tests: sites in -> the type each was given, by the site as the reply wrote it
 * (lower-cased, trimmed), as written (validated by the caller). A site the reply leaves out is absent. Throws on a
 * failed or cut-off call. */
export type SiteTypeJudge = (input: { sites: readonly SiteToCheck[] }) => Promise<Map<string, string>>;

const openaiSiteTypeJudge: SiteTypeJudge = async ({ sites }) => {
  const res = await openaiClient().chat.completions.create({
    model: SITE_TYPE_MODEL,
    // As tested: completion cap 6000 (the `covers` field lengthens the reply), reasoning off (gpt-6 / gpt-5 family; an
    // override to another family gets the classic parameters).
    ...(/^gpt-[5-9]/.test(SITE_TYPE_MODEL) ? { max_completion_tokens: 6000, reasoning_effort: "none" as const } : { temperature: 0, max_tokens: 6000 }),
    messages: [
      { role: "system", content: SITE_TYPE_SYSTEM },
      { role: "user", content: siteTypeUserMessage(sites) },
    ],
    response_format: { type: "json_schema", json_schema: { name: "site_types", strict: true, schema: SCHEMA } },
  });
  if (res.choices[0]?.finish_reason === "length") throw new Error(`site type batch cut off (${sites.length} sites)`);
  // `covers` is read and discarded: it only makes the model say what the site is before it types it.
  const parsed = JSON.parse(res.choices[0]?.message?.content ?? '{"sites":[]}') as { sites?: { site?: unknown; type?: unknown }[] };
  const out = new Map<string, string>();
  for (const r of parsed.sites ?? []) {
    if (typeof r.site !== "string" || typeof r.type !== "string") continue;
    out.set(r.site.trim().toLowerCase(), r.type);
  }
  return out;
};

/* ------------------------------- reads ------------------------------- */

/** The saved per-site types (global), for the sites that have one. Cache read only. */
export async function readSiteTypeVerdicts(sites: readonly string[]): Promise<Map<string, SiteType>> {
  const out = new Map<string, SiteType>();
  if (sites.length === 0) return out;
  const keys = sites.map((s) => siteTypeKey(s));
  let hits = new Map<string, string>();
  for (let i = 0; i < keys.length; i += 500) {
    const got = await store.cacheGetMany(keys.slice(i, i + 500), CACHE_TTL_MS);
    hits = new Map([...hits, ...got]);
  }
  sites.forEach((s, i) => {
    const raw = hits.get(keys[i]);
    if (!raw) return;
    try {
      const v = JSON.parse(raw) as { type?: unknown };
      if (isSiteType(v.type)) out.set(s, v.type);
    } catch {
      /* a corrupt row is a miss */
    }
  });
  return out;
}

/** The run's type snapshot (what a view reads): its raw row (null = no prewarm wrote one) and site -> type. */
export async function readSiteTypeSnapshot(projectId: string, runId: string): Promise<{ raw: string | null; types: Record<string, SiteType> }> {
  const raw = await store.cacheGet(siteTypeSnapshotKey(projectId, runId), CACHE_TTL_MS);
  if (!raw) return { raw: null, types: {} };
  try {
    const v = JSON.parse(raw) as { types?: Record<string, unknown> };
    const types: Record<string, SiteType> = {};
    for (const [site, t] of Object.entries(v.types ?? {})) if (isSiteType(t)) types[site] = t;
    return { raw, types };
  } catch {
    return { raw: null, types: {} };
  }
}

/** What the two type rules read for one run: what a person entered and the run's saved check (site -> type each). */
export interface SiteTypeLoad {
  entered: Record<string, SiteType>;
  checked: Record<string, SiteType>;
}

export async function loadSiteTypeRules(projectId: string, runId: string): Promise<SiteTypeLoad> {
  const [enteredRaw, snap] = await Promise.all([store.getSiteTypes(projectId), readSiteTypeSnapshot(projectId, runId)]);
  return { entered: enteredTypes(parseSiteTypes(enteredRaw)), checked: snap.types };
}

/** Every site either rule types, resolved (entered over the check) - what a view reads (ViewData.siteTypes). */
export async function loadSiteTypeInputs(projectId: string, runId: string): Promise<Record<string, SiteType>> {
  const r = await loadSiteTypeRules(projectId, runId);
  return resolvedSiteTypes(r.entered, r.checked);
}

/** The part of a view's cache key the site types ride: the rules version and model, the entered map and the run's
 * type snapshot (each by a short hash of its stored row). Two small reads; never the run's answers. */
export async function siteTypeStamp(projectId: string, runId: string): Promise<string> {
  const [entered, snap] = await Promise.all([store.getSiteTypes(projectId), store.cacheGet(siteTypeSnapshotKey(projectId, runId), CACHE_TTL_MS)]);
  const h = (s: string | null) => (s ? sha(s).slice(0, 12) : "none");
  return `types:${SITE_TYPE_VERSION}:${SITE_TYPE_MODEL}:${h(entered)}:${h(snap)}`;
}

/* ------------------------------- the check ------------------------------- */

export interface SiteTypePlan {
  /** The sites to type (cited by at least SITE_MIN_ANSWERS answers), most cited first. */
  sites: CitedSite[];
  /** The saved types among them (global). */
  cached: Map<string, SiteType>;
  /** The sites with no saved type, in the order pass 1 sends them (passes 2 and up reorder them: siteTypePassOrder). */
  misses: CitedSite[];
}

/** What a prewarm would send for one run. Reads only (the run and the cache); no model call. */
export async function planSiteTypeCheck(run: Run, project: Project): Promise<SiteTypePlan | null> {
  const { loadViewData } = await import("./view_data");
  const data = await loadViewData(run, project);
  if (!data) return null;
  const sites = (await citedSitesOf(data)).filter((s) => s.answers >= SITE_MIN_ANSWERS);
  const cached = await readSiteTypeVerdicts(sites.map((s) => s.site));
  return { sites, cached, misses: sites.filter((s) => !cached.has(s.site)) };
}

export interface SiteTypeWarmCounts {
  /** Sites to type on the run. */
  sites: number;
  /** Already typed before this call (on any tracker). */
  cached: number;
  /** Typed by this call (at least two passes agreed). */
  judged: number;
  /** Left untyped: no two passes agreed (three different types, or passes that gave no vote - a failed call, a site
   * the reply left out twice or typed off the list, or out of time). */
  failed: number;
  /** Model calls made (retries of left-out sites included). */
  calls: number;
}

/** The order pass n sends the misses in: pass 1 most cited first (the plan's order), passes 2 and up sorted by the
 * sha256 hex of "<n>:<site>" - a different mix of sites per call on each pass. */
export function siteTypePassOrder<T extends { site: string }>(misses: readonly T[], n: number): T[] {
  if (n === 1) return [...misses];
  return [...misses].sort((a, b) => {
    const ha = sha(`${n}:${a.site}`);
    const hb = sha(`${n}:${b.site}`);
    return ha < hb ? -1 : ha > hb ? 1 : 0;
  });
}

/** The type at least two of a site's votes agree on, else null. */
function majorityOf(votes: readonly SiteType[]): SiteType | null {
  const n = new Map<SiteType, number>();
  for (const v of votes) n.set(v, (n.get(v) ?? 0) + 1);
  for (const v of votes) if ((n.get(v) ?? 0) >= 2) return v;
  return null;
}

/**
 * Type the run's never-typed sites and write the run's snapshot. No key (and no injected judge) = a no-op that reads
 * nothing and writes nothing. Each never-typed site is sent in SITE_TYPE_PASSES passes (a different mix of sites per
 * call each pass) and takes the type at least two passes agree on. Within a pass, a site the reply leaves out (or types
 * off the list) is sent once more on its own chunk; still without a type it gets no vote from that pass. A chunk that
 * fails, or is not started before the deadline, gives its sites no vote from that pass - logged, never thrown. A site
 * with no two agreeing votes is left untyped - never "other", nothing cached, the next prewarm asks again.
 */
export async function prewarmSiteTypes(
  run: Run,
  project: Project,
  opts: { deadlineMs?: number; judge?: SiteTypeJudge } = {}
): Promise<SiteTypeWarmCounts> {
  const zero: SiteTypeWarmCounts = { sites: 0, cached: 0, judged: 0, failed: 0, calls: 0 };
  const judge = opts.judge ?? (apiKeyConfigured() && /^gpt-/.test(SITE_TYPE_MODEL) ? openaiSiteTypeJudge : null);
  if (!judge) return zero;
  const plan = await planSiteTypeCheck(run, project);
  if (!plan || plan.sites.length === 0) return zero;
  const counts: SiteTypeWarmCounts = { sites: plan.sites.length, cached: plan.cached.size, judged: 0, failed: 0, calls: 0 };
  const types = new Map(plan.cached);
  const meta = { brand: project.brand, category: project.category, projectId: project.id };
  const late = () => opts.deadlineMs !== undefined && Date.now() > opts.deadlineMs;

  const ask = async (chunk: readonly CitedSite[]): Promise<Map<string, SiteType>> => {
    counts.calls++;
    const got = await judge({ sites: chunk.map(({ site, urls }) => ({ site, urls })) });
    const out = new Map<string, SiteType>();
    for (const s of chunk) {
      const t = got.get(s.site);
      if (isSiteType(t)) out.set(s.site, t);
    }
    return out;
  };
  // Every chunk of every pass in one queue, pass 1 first; votes[site][pass - 1] = the type that pass gave it.
  const jobs: { pass: number; chunk: CitedSite[] }[] = [];
  for (let pass = 1; pass <= SITE_TYPE_PASSES; pass++) {
    const order = siteTypePassOrder(plan.misses, pass);
    for (let i = 0; i < order.length; i += SITE_CHUNK) jobs.push({ pass, chunk: order.slice(i, i + SITE_CHUNK) });
  }
  const votes = new Map<string, (SiteType | undefined)[]>(plan.misses.map((s) => [s.site, new Array(SITE_TYPE_PASSES).fill(undefined)]));

  await withCostContext({ purpose: "views:site_type", projectId: project.id }, async () => {
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, async () => {
        while (next < jobs.length) {
          const { pass, chunk } = jobs[next++];
          if (late()) continue; // not started before the deadline: no vote from this pass
          try {
            const got = await ask(chunk);
            const omitted = chunk.filter((s) => !got.has(s.site));
            if (omitted.length > 0 && !late()) {
              try {
                for (const [s, t] of await ask(omitted)) got.set(s, t);
              } catch (err) {
                console.error(`site type check: pass ${pass} retry of ${omitted.length} omitted sites failed for ${project.id}:`, err);
              }
            }
            for (const [s, t] of got) {
              const v = votes.get(s);
              if (v) v[pass - 1] = t;
            }
          } catch (err) {
            console.error(`site type check: pass ${pass}, a chunk of ${chunk.length} sites failed for ${project.id}:`, err);
          }
        }
      })
    );
  });

  for (const s of plan.misses) {
    const v = (votes.get(s.site) ?? []).filter((t): t is SiteType => t !== undefined);
    const t = majorityOf(v);
    if (!t) {
      counts.failed++;
      continue;
    }
    types.set(s.site, t);
    counts.judged++;
    await store.cacheSet(siteTypeKey(s.site), JSON.stringify({ type: t, votes: v }), meta).catch(() => {});
  }

  // The run's snapshot: every checked site with a type, sorted, no timestamp - an unchanged set writes the same row,
  // so the views' key does not move.
  const snapshot = JSON.stringify({
    types: Object.fromEntries(plan.sites.filter((s) => types.has(s.site)).map((s) => [s.site, types.get(s.site)!]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  });
  const prior = await store.cacheGet(siteTypeSnapshotKey(project.id, run.id), CACHE_TTL_MS);
  if (prior !== snapshot) await store.cacheSet(siteTypeSnapshotKey(project.id, run.id), snapshot, meta);
  return counts;
}
