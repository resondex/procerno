/* eslint-disable @typescript-eslint/no-explicit-any -- a test over the engine's payloads */
/**
 * The site type check and the type rules end to end, zero spend (site_type.ts, lib/site_types.ts, the Data page's
 * Site type dimension). Runs on a COPY of the test db in a temporary folder - the test copy itself is never written -
 * with every model key blank and a fake model function injected:
 *
 *  1. keyless: prewarmSiteTypes without a judge is a no-op (no row written);
 *  2. a fake judge: every call carries at most SITE_CHUNK sites; three passes, each a chunk per SITE_CHUNK sites plus
 *     one retry of left-out sites; a site the reply leaves out (twice) or types off the list stays untyped - never
 *     "other", nothing saved; the saved row carries the votes;
 *  3. a type is GLOBAL: a second tracker sends none of the sites the first one typed (they are cache hits), and a
 *     rerun on a typed tracker makes no call and keeps the snapshot;
 *  4. what a person entered beats the check; clearing it falls back to the check; the stamp (and so the workbench
 *     key) moves with each change; two views that do not read site types keep their exact keys;
 *  5. the Data page's Site type tables: every cell recomputes from its fact id on a fresh fact book (untyped sites,
 *     "type:none", included); the three ready-made tables show with types and hide without;
 *  6. views that do not load site types are unchanged: no source carries a `type`, the payload no `sourceType`;
 *  7. the vote (ty2): passes 2 and 3 send a different mix than pass 1 (the sha256 "<pass>:<site>" order); two agreeing
 *     passes win; a three-way split leaves the site untyped with nothing saved; a failed pass still types a site the
 *     other two agree on; a row without `votes` under the ty2 key still reads; the prompt equals the tested text.
 *
 *   npx tsx scripts/site_type_test.mts       (in scripts/check_all.sh as "sitetypes")
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "procerno-sitetypes-"));
const db = path.join(tmp, "copy.db");
fs.copyFileSync(ROOT + "/data/dashboard_fixture.db", db, fs.constants.COPYFILE_FICLONE);
// The test copy may carry live's saved site types (the snapshot copies them); this test starts from none.
{
  const Database = (await import("better-sqlite3")).default;
  const h = new Database(db);
  h.prepare("DELETE FROM llm_cache WHERE key LIKE 'site_type:%' OR key LIKE 'site_type_run:%'").run();
  try {
    h.prepare("UPDATE projects SET site_types = NULL").run();
  } catch {
    /* the column is added by the store on open */
  }
  h.close();
}
process.env.DATABASE_URL = "";
process.env.SQLITE_PATH = db;
delete process.env.VIEW_CACHE;
for (const k of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "XAI_API_KEY", "PERPLEXITY_API_KEY", "FIREWORKS_API_KEY"]) process.env[k] = "";

const { store } = await import(ROOT + "/src/lib/store/index.ts");
const ty = await import(ROOT + "/src/lib/engine/site_type.ts");
const owner = await import(ROOT + "/src/lib/engine/site_owner.ts");
const lib0 = await import(ROOT + "/src/lib/site_types.ts");
const { dashboardRun } = await import(ROOT + "/src/lib/engine/prompt_health.ts");
const { loadViewData } = await import(ROOT + "/src/lib/engine/view_data.ts");
const { computeWorkbench, computeWorkbenchCached } = await import(ROOT + "/src/lib/engine/workbench.ts");
const { computeBrandSummaryCached } = await import(ROOT + "/src/lib/engine/brand_summary.ts");
const { computeJourneyCached } = await import(ROOT + "/src/lib/engine/journey.ts");
const { buildAnswerFacts } = await import(ROOT + "/src/lib/engine/facts/answer_facts.ts");
const { factBook } = await import(ROOT + "/src/lib/engine/facts/fact.ts");
const { parseFactId } = await import(ROOT + "/src/lib/engine/facts/statements.ts");
const lib = await import(ROOT + "/src/app/projects/[id]/table_library.ts");
const pc = await import(ROOT + "/src/app/projects/[id]/pivot_compute.ts");

const failures: string[] = [];
const ok = (label: string, cond: boolean, detail = "") => {
  if (!cond) failures.push(`${label}${detail ? ` - ${detail}` : ""}`);
};

const live = (await store.listProjects()).filter((p: any) => !p.archived_at);
const project = live.find((p: any) => p.brand === "Jira");
if (!project) throw new Error("the test copy has no Jira tracker");
const run = await dashboardRun(project.id);
const snapKey = ty.siteTypeSnapshotKey(project.id, run.id);

// 1. Keyless: nothing judged, nothing written.
const planA = await ty.planSiteTypeCheck(run, project);
ok("plan has sites", !!planA && planA.sites.length > 2 * owner.SITE_CHUNK, String(planA?.sites.length));
const k0 = await ty.prewarmSiteTypes(run, project, { deadlineMs: Date.now() + 60_000 });
ok("keyless prewarm is a no-op", JSON.stringify(k0) === JSON.stringify({ sites: 0, cached: 0, judged: 0, failed: 0, calls: 0 }), JSON.stringify(k0));
ok("keyless prewarm writes no snapshot", (await store.cacheGet(snapKey, 1e15)) === null);
ok("keyless prewarm writes no type", (await ty.readSiteTypeVerdicts(planA!.sites.map((s: any) => s.site))).size === 0);

// The fake model: a fixed type per site (by its position in a sorted list), one site always left out, one typed off
// the list.
const hashType = (site: string) => lib0.SITE_TYPES[[...site].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % lib0.SITE_TYPES.length];
const omitted = planA!.sites[planA!.sites.length - 1].site;
const offList = planA!.sites[planA!.sites.length - 2].site;
const calls: string[][] = [];
const judge = async ({ sites }: any) => {
  calls.push(sites.map((s: any) => s.site));
  ok("every call carries at most SITE_CHUNK sites", sites.length <= owner.SITE_CHUNK, String(sites.length));
  ok("every site carries at most two URLs", sites.every((s: any) => s.urls.length <= 2));
  const out = new Map<string, string>();
  for (const s of sites) {
    if (s.site === omitted) continue;
    out.set(s.site, s.site === offList ? "blog" : hashType(s.site));
  }
  return out;
};

// 2. The first tracker.
const stamp0 = await ty.siteTypeStamp(project.id, run.id);
const w1 = await ty.prewarmSiteTypes(run, project, { judge, deadlineMs: Date.now() + 60_000 });
const chunks = Math.ceil(planA!.sites.length / owner.SITE_CHUNK);
// Per pass: one call per chunk, plus one retry per chunk holding the left-out or off-list site (1 or 2 per pass).
const retryCalls = calls.filter((c) => c.every((s) => s === omitted || s === offList));
ok("first run: three passes, one call per chunk each, plus the retries", calls.length === 3 * chunks + retryCalls.length && retryCalls.length >= 3 && retryCalls.length <= 6, `${calls.length} calls for ${chunks} chunks, ${retryCalls.length} retries`);
ok("first run: the retries carry only the untyped sites", retryCalls.every((c) => c.length >= 1 && c.length <= 2));
ok("first run: counts", w1.sites === planA!.sites.length && w1.cached === 0 && w1.failed === 2 && w1.judged === planA!.sites.length - 2 && w1.calls === calls.length, JSON.stringify(w1));
const v1 = await ty.readSiteTypeVerdicts(planA!.sites.map((s: any) => s.site));
ok("left out twice: untyped, nothing saved", !v1.has(omitted));
ok("typed off the list: untyped, nothing saved", !v1.has(offList));
ok("no site typed other by default", [...v1.values()].every((t, i) => t === hashType([...v1.keys()][i])));
ok("the saved key is global (no project id)", !ty.siteTypeKey("example.com").includes(project.id));
ok("the saved key is ty2", ty.SITE_TYPE_VERSION === "ty2" && ty.siteTypeKey("example.com").startsWith("site_type:ty2:"));
{
  const typedSite = [...v1.keys()][0];
  const raw = JSON.parse((await store.cacheGet(ty.siteTypeKey(typedSite), 1e15)) ?? "{}");
  ok("the saved row carries the three votes", raw.type === v1.get(typedSite) && JSON.stringify(raw.votes) === JSON.stringify([raw.type, raw.type, raw.type]), JSON.stringify(raw));
}
const snapA = await ty.readSiteTypeSnapshot(project.id, run.id);
ok("snapshot written", !!snapA.raw && Object.keys(snapA.types).length === planA!.sites.length - 2);
ok("snapshot leaves the untyped out", !(omitted in snapA.types) && !(offList in snapA.types));
const stamp1 = await ty.siteTypeStamp(project.id, run.id);
ok("the snapshot moves the stamp", stamp1 !== stamp0);

// 3. A second tracker sends none of the sites the first typed; a rerun on the first makes no call.
const typedA = new Set(v1.keys());
let best: any = null;
for (const p of live) {
  if (p.id === project.id || !(await store.getCodesSource(p.id))) continue;
  const r = await dashboardRun(p.id);
  if (!r) continue;
  const plan = await ty.planSiteTypeCheck(r, p);
  const shared = plan ? plan.sites.filter((s: any) => typedA.has(s.site)).length : 0;
  if (!best || shared > best.shared) best = { project: p, run: r, plan, shared };
}
ok("a second tracker shares typed sites", !!best && best.shared > 0, String(best?.shared));
ok("the second tracker's plan reads them as cached", !!best && best.plan.cached.size === best.shared, `${best?.plan.cached.size} vs ${best?.shared}`);
calls.length = 0;
const w2 = await ty.prewarmSiteTypes(best.run, best.project, { judge, deadlineMs: Date.now() + 60_000 });
const sentB = new Set(calls.flat());
ok("second tracker: no typed site sent again", [...sentB].every((s) => !typedA.has(s) || s === omitted || s === offList), [...sentB].filter((s) => typedA.has(s)).join(", "));
ok("second tracker: counts", w2.cached === best.shared, JSON.stringify(w2));
calls.length = 0;
const w3 = await ty.prewarmSiteTypes(run, project, { judge: async (x: any) => { calls.push(x.sites.map((s: any) => s.site)); return new Map(); }, deadlineMs: Date.now() + 60_000 });
ok("rerun: only the untyped sites are asked again", calls.flat().every((s) => s === omitted || s === offList), calls.flat().join(", "));
ok("rerun: counts", w3.cached === planA!.sites.length - 2 && w3.judged === 0, JSON.stringify(w3));
ok("rerun: the stamp holds", (await ty.siteTypeStamp(project.id, run.id)) === stamp1);

// 4. Keys: capture the cache keys three views look up (a spy answering "null" for them).
const orig = store.cacheGet.bind(store);
async function keysNow(): Promise<Record<string, string>> {
  const got: Record<string, string> = {};
  (store as any).cacheGet = async (key: string, age: number) => {
    const m = key.match(/^(workbench|brand_summary|journey):/);
    if (m) {
      got[m[1]] = key;
      return "null";
    }
    return orig(key, age);
  };
  await computeWorkbenchCached(run, project);
  await computeBrandSummaryCached(run, project);
  await computeJourneyCached(run, project);
  (store as any).cacheGet = orig;
  return got;
}
const checkedSite = [...typedA].find((s) => v1.get(s) !== "official")!;
const checkedType = v1.get(checkedSite)!;
const keysBefore = await keysNow();
const at = new Date().toISOString();
let map = lib0.withSiteType({}, checkedSite, "official", at);
await store.setSiteTypes(project.id, JSON.stringify(map));
const rules1 = await ty.loadSiteTypeRules(project.id, run.id);
ok("entered beats the check", lib0.resolveSiteType(checkedSite, rules1.entered, rules1.checked).type === "official" && lib0.resolveSiteType(checkedSite, rules1.entered, rules1.checked).from === "entered");
ok("entered beats the check, resolved map", (await ty.loadSiteTypeInputs(project.id, run.id))[checkedSite] === "official");
const keysEntered = await keysNow();
ok("an entered type moves the workbench key", keysEntered.workbench !== keysBefore.workbench);
ok("brand_summary keeps its key", keysEntered.brand_summary === keysBefore.brand_summary);
ok("journey keeps its key", keysEntered.journey === keysBefore.journey);
const stampEntered = await ty.siteTypeStamp(project.id, run.id);
ok("an entered type moves the stamp", stampEntered !== stamp1);
// An entered type for a site the check left untyped.
map = lib0.withSiteType(map, omitted, "community", at);
await store.setSiteTypes(project.id, JSON.stringify(map));
ok("an entered type types a site the check left untyped", (await ty.loadSiteTypeInputs(project.id, run.id))[omitted] === "community");
// Clearing falls back to the check.
map = lib0.withSiteType(map, checkedSite, null, at);
await store.setSiteTypes(project.id, JSON.stringify(map));
const rules2 = await ty.loadSiteTypeRules(project.id, run.id);
const back = lib0.resolveSiteType(checkedSite, rules2.entered, rules2.checked);
ok("clearing falls back to the check", back.type === checkedType && back.from === "check", JSON.stringify(back));
ok("a cleared record is gone from the map", !(checkedSite in lib0.parseSiteTypes(await store.getSiteTypes(project.id))));
ok("the stamp moves again", (await ty.siteTypeStamp(project.id, run.id)) !== stampEntered);
// Parsing: bad JSON, bad records and off-list types read as absent.
ok("parse: bad json", JSON.stringify(lib0.parseSiteTypes("{not json")) === "{}");
ok("parse: bad records left out", JSON.stringify(lib0.parseSiteTypes(JSON.stringify({ "a.com": { type: "news", at: "t" }, "www.b.com": { type: "news" }, "c.com": { type: "blog" }, "d.com": "news" }))) === JSON.stringify({ "a.com": { type: "news", at: "t" } }));
ok("the source slot: a type, untyped, not a type", lib0.typeOfSrc("type:news") === "news" && lib0.typeOfSrc("type:none") === null && lib0.typeOfSrc("news.com") === undefined && lib0.typeOfSrc("type:blog") === undefined);

// 5. The Data page's Site type tables on the loaded types.
const data: any = await loadViewData(run, project, { setupDecision: true, judge: true, siteOwners: true, siteTypes: true });
const wb: any = computeWorkbench(data, {});
const book = factBook(buildAnswerFacts({ ...data }, {}));
ok("the payload carries a type per site", Array.isArray(wb.sourceType) && wb.sourceType.length === wb.sources.length);
const present = pc.presentSiteTypes(wb);
ok("untyped sites present (Not typed)", present.includes("none"), present.join(","));
ok("types in the fixed order, Not typed last", JSON.stringify(present) === JSON.stringify([...lib0.SITE_TYPES.filter((t: string) => present.includes(t)), "none"]));
const tables: any[] = [];
for (const e of lib.LIBRARY) if (e.kind === "pivot" && e.needsTypes) {
  ok(`library ${e.id} shows with types`, lib.entryAvailable(e, wb));
  tables.push(lib.entrySettings(e));
}
ok("three ready-made type tables", tables.length === 3, String(tables.length));
const base = { brand: null, arg: null, src: null, where: null };
tables.push(
  { ...base, pool: "what_to_buy", measures: ["cites_type"], row: "sitetype", col: "mode" },
  { ...base, pool: "what_to_buy", measures: ["cites_type"], row: "engine", col: "none", stype: "none" },
  { ...base, pool: "what_to_buy", measures: ["cites_type"], row: "engine", col: "none" },
  { ...base, pool: "what_to_buy", measures: ["picked", "share_of_picks"], row: "sitetype", col: "none" },
  { ...base, pool: "what_to_buy", measures: ["named"], row: "brand", col: "sitetype" },
  { ...base, pool: "what_to_buy", measures: ["cites"], row: "source", col: "sitetype" },
  { ...base, pool: "h2h", measures: ["cites_type_when_picked", "cites_type_when_other_picked"], row: "sitetype", col: "none" },
  { ...base, pool: "customers_worries", measures: ["cites_type"], row: "sitetype", col: "worry" }
);
let cells = 0;
let noneCells = 0;
let typeCells = 0;
for (const t of tables) {
  const res = pc.resolveSettings(t, wb);
  if (!res) continue;
  const asked = t.measures.filter((id: string) => res.measures.some((m: any) => m.id === id));
  ok(`table resolves as asked: ${t.measures.join("+")} by ${t.row} x ${t.col}`, res.rowDim === t.row && res.colDim === t.col && asked.length === t.measures.length);
  for (const [key, a] of pc.computePivot(res, wb).cells as Map<string, any>) {
    cells++;
    if (a.fact.includes("type:none") || a.fact.includes("srctype:none")) noneCells++;
    if (a.fact.includes("/src:type:") || a.fact.includes("srctype:")) typeCells++;
    const { measure, subject, scope } = parseFactId(a.fact);
    const f = book.fact(measure, subject, scope);
    if (f.id !== a.fact || f.k !== a.k || f.n !== a.n || f.text !== a.text) failures.push(`cell ${key} ${a.fact}: ${a.k}/${a.n} ${a.text} vs ${f.k}/${f.n} ${f.text}`);
  }
}
ok("type tables computed", cells > 50, String(cells));
ok("untyped cells covered", noneCells > 0, String(noneCells));
ok("type cells covered", typeCells > 20, String(typeCells));
// The site-type dimension is illegal with no types; the source dimension is illegal for a type number.
const wbNoTypes: any = computeWorkbench({ ...data, siteTypes: {} }, {});
for (const e of lib.LIBRARY) if (e.kind === "pivot" && e.needsTypes) ok(`library ${e.id} hides with no type`, !lib.entryAvailable(e, wbNoTypes));
const r0 = pc.resolveSettings({ ...base, pool: "what_to_buy", measures: ["cites_type"], row: "sitetype", col: "none" }, wbNoTypes);
ok("no types: the type number and the dimension resolve away", !!r0 && r0.rowDim === "none" && r0.measures.every((m: any) => !m.stype));
const rs = pc.resolveSettings({ ...base, pool: "what_to_buy", measures: ["cites_type"], row: "source", col: "none" }, wb);
ok("a type number refuses the Source dimension", !!rs && rs.rowDim !== "source");

// 6. Views that do not load site types are unchanged.
const plain: any = await loadViewData(run, project, { setupDecision: true, judge: true, siteOwners: true });
const plainFacts = buildAnswerFacts({ ...plain }, {});
ok("no source carries a type without the types loaded", plainFacts.facts.every((f: any) => (f.sources ?? []).every((s: any) => !("type" in s))));
ok("the payload carries no sourceType without the types loaded", !("sourceType" in computeWorkbench(plain, {})));

// 7. The vote. Start the Jira tracker from no saved types, then a judge that answers by pass: it knows a call's pass by
// its exact mix of sites, worked out here independently of the engine (pass 1 = most cited first; pass n = sorted by
// the sha256 hex of "<n>:<site>").
await store.setSiteTypes(project.id, null);
for (const s of planA!.sites) await store.cacheDelete(ty.siteTypeKey(s.site));
await store.cacheDelete(snapKey);
const planV = await ty.planSiteTypeCheck(run, project);
ok("vote: starts from no saved type", !!planV && planV.misses.length === planV.sites.length && planV.misses.length > owner.SITE_CHUNK, String(planV?.misses.length));
const shaHex = (x: string) => createHash("sha256").update(x).digest("hex");
const orderOf = (n: number) => (n === 1 ? [...planV!.misses] : [...planV!.misses].sort((a: any, b: any) => (shaHex(`${n}:${a.site}`) < shaHex(`${n}:${b.site}`) ? -1 : 1)));
const memberKey = (sites: string[]) => [...sites].sort().join("|");
const passOfMix = new Map<string, number>();
const chunkSets: Record<number, string[]> = {};
for (let n = 1; n <= 3; n++) {
  const o = orderOf(n);
  chunkSets[n] = [];
  for (let i = 0; i < o.length; i += owner.SITE_CHUNK) {
    const k = memberKey(o.slice(i, i + owner.SITE_CHUNK).map((s: any) => s.site));
    passOfMix.set(k, n);
    chunkSets[n].push(k);
  }
}
ok("vote: passes 2 and 3 send a different mix than pass 1", [2, 3].every((n) => chunkSets[n].some((k) => !chunkSets[1].includes(k))));
ok("vote: the engine's pass order is the tested order", [1, 2, 3].every((n) => JSON.stringify(ty.siteTypePassOrder(planV!.misses, n).map((s: any) => s.site)) === JSON.stringify(orderOf(n).map((s: any) => s.site))));
const siteMaj = planV!.misses[0].site; // passes 1 and 2 say news, pass 3 specialist -> news
const siteSplit = planV!.misses[1].site; // three different types -> untyped
const siteFail = planV!.misses[planV!.misses.length - 1].site; // its pass-1 chunk fails; passes 2 and 3 agree
const seenMixes: Record<number, string[]> = { 1: [], 2: [], 3: [] };
let unknownMix = 0;
const voteJudge = async ({ sites }: any) => {
  const k = memberKey(sites.map((s: any) => s.site));
  const pass = passOfMix.get(k);
  if (!pass) {
    unknownMix++;
    return new Map();
  }
  seenMixes[pass].push(k);
  if (pass === 1 && sites.some((s: any) => s.site === siteFail)) throw new Error("a failed call (test)");
  const out = new Map<string, string>();
  for (const s of sites) {
    if (s.site === siteMaj) out.set(s.site, pass === 3 ? "specialist" : "news");
    else if (s.site === siteSplit) out.set(s.site, ["company", "retail", "small"][pass - 1]);
    else out.set(s.site, hashType(s.site));
  }
  return out;
};
const wv = await ty.prewarmSiteTypes(run, project, { judge: voteJudge, deadlineMs: Date.now() + 60_000 });
ok("vote: every call is one of the three passes' mixes", unknownMix === 0, String(unknownMix));
ok("vote: every pass sent every one of its chunks", [1, 2, 3].every((n) => memberKey(seenMixes[n]) === memberKey(chunkSets[n])));
ok("vote: counts", wv.judged === planV!.misses.length - 1 && wv.failed === 1 && wv.calls === 3 * Math.ceil(planV!.misses.length / owner.SITE_CHUNK), JSON.stringify(wv));
const vv = await ty.readSiteTypeVerdicts(planV!.misses.map((s: any) => s.site));
ok("vote: two agreeing passes win", vv.get(siteMaj) === "news", String(vv.get(siteMaj)));
const rowMaj = JSON.parse((await store.cacheGet(ty.siteTypeKey(siteMaj), 1e15)) ?? "{}");
ok("vote: the saved row carries the votes in pass order", JSON.stringify(rowMaj) === JSON.stringify({ type: "news", votes: ["news", "news", "specialist"] }), JSON.stringify(rowMaj));
ok("vote: a three-way split stays untyped", !vv.has(siteSplit));
ok("vote: a three-way split saves nothing", (await store.cacheGet(ty.siteTypeKey(siteSplit), 1e15)) === null);
ok("vote: a split site is left out of the snapshot", !(siteSplit in (await ty.readSiteTypeSnapshot(project.id, run.id)).types));
ok("vote: a failed pass still types a site the other two agree on", vv.get(siteFail) === hashType(siteFail), String(vv.get(siteFail)));
const rowFail = JSON.parse((await store.cacheGet(ty.siteTypeKey(siteFail), 1e15)) ?? "{}");
ok("vote: the failed pass gives no vote", JSON.stringify(rowFail.votes) === JSON.stringify([hashType(siteFail), hashType(siteFail)]), JSON.stringify(rowFail));
// A row without votes (the ty1 shape) under the ty2 key still reads.
await store.cacheSet(ty.siteTypeKey(siteSplit), JSON.stringify({ type: "official" }), { projectId: project.id });
ok("a row without votes still reads", (await ty.readSiteTypeVerdicts([siteSplit])).get(siteSplit) === "official");
// The prompt is the tested text (arm D, ~/Documents/procerno_eval/site_types_fix_2026-12-10/prompt_D.txt), byte for byte.
const TESTED_PROMPT_D =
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
ok("the prompt equals the tested text", ty.SITE_TYPE_SYSTEM === TESTED_PROMPT_D);

await store.setSiteTypes(project.id, null);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`site type check on ${project.brand} + ${best?.project.brand}: ${planA!.sites.length} sites, ${chunks} chunks; ${best?.shared} shared sites never re-sent`);
console.log(`  ${cells} Site type table cells recomputed from their fact ids (${typeCells} type cells, ${noneCells} Not typed)`);
for (const f of failures) console.log(`FAIL ${f}`);
console.log(failures.length ? `FAIL: ${failures.length} failures` : "PASS");
process.exit(failures.length ? 1 : 0);
