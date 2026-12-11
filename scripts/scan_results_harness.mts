/* eslint-disable @typescript-eslint/no-explicit-any -- a test over store rows and payloads */
/**
 * The Scan results view (2026-12-07), zero spend: a fresh temporary sqlite store (never the test copy, never live),
 * every model key blank. A small Scan is created through the same createScan the route uses; stand-in answers,
 * citations, stored search queries and brands-pass results are written by this script (no model); names-only rows are
 * built by the foundation's namesOnlyRow and the "asks what to get" answers get hand-written choice rows. Then:
 *
 *  1. every number on the payload is recomputed from its fact id alone (statements.ts parseFactId + a fresh fact
 *     book) and must match its counts and printed text, with the floor applied;
 *  2. the base-size rule: no number's scope names one assistant AND one question, and scanNum refuses to make one;
 *  3. lists and blocks: who wrote the prompts, picked only with "asks what to get" prompts, your sites, your pieces,
 *     searches aimed at your site, the short-term row under the floor, example answers that are real hits;
 *  4. the scheduled-run gap: a names-only answer with no brands pass is found by the scan pipeline's helper.
 *
 *   npx tsx scripts/scan_results_harness.mts     (in scripts/check_all.sh as "scan")
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "procerno-scan-"));
process.env.DATABASE_URL = "";
process.env.SQLITE_PATH = path.join(tmp, "scan.db");
process.env.VIEW_CACHE = "off";
for (const k of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "XAI_API_KEY", "PERPLEXITY_API_KEY", "FIREWORKS_API_KEY"]) process.env[k] = "";

const { store } = await import(ROOT + "/src/lib/store/index.ts");
const create = await import(ROOT + "/src/lib/engine/scan_create.ts");
const sr = await import(ROOT + "/src/lib/engine/scan_results.ts");
const vd = await import(ROOT + "/src/lib/engine/view_data.ts");
const af = await import(ROOT + "/src/lib/engine/facts/answer_facts.ts");
const fact = await import(ROOT + "/src/lib/engine/facts/fact.ts");
const st = await import(ROOT + "/src/lib/engine/facts/statements.ts");
const mb = await import(ROOT + "/src/lib/engine/facts/measure_book.ts");
const no = await import(ROOT + "/src/lib/engine/names_only.ts");
const pipe = await import(ROOT + "/src/lib/engine/scan_pipeline.ts");

const failures: string[] = [];
let checks = 0;
const ok = (label: string, cond: boolean, detail = "") => {
  checks++;
  if (!cond) failures.push(`${label}${detail ? ` - ${detail}` : ""}`);
};

/* ---------------- the Scan ---------------- */
const ENGINES = ["gpt-6-luna-search", "sonar", "gemini-3.6-flash"];
const wordings = (stem: string) => Array.from({ length: 9 }, (_, i) => ({ text: `${stem} (wording ${i + 2})`, asker: null }));
const project = await create.createScan({
  name: "Acme - test scan",
  brand: "Acme",
  category: "widget research",
  competitors: ["Rival One", "Rival Two"],
  userId: null,
  engines: ENGINES,
  searchCap: 0,
  prompts: [
    { seed: "Where can I find research on widget reliability?", kind: "scan_find", origin: "customer", wordings: wordings("Where is widget reliability research") },
    { seed: "Where can I find widget benchmarks?", kind: "scan_find", origin: "customer", wordings: wordings("Point me to widget benchmarks") },
    { seed: "Which widget vendor should we pick?", kind: "scan_choice", origin: "engine", wordings: wordings("What widget vendor should we use") },
    { seed: "widget trends", kind: "scan_term", origin: "customer", repeats: 5 },
  ],
  assets: [{ name: "Widget Index", forms: ["the WI report"] }, { name: "Gizmo | Study", forms: [] }],
  ownSites: ["acme.com"],
  dictionary: create.bareDictionary,
});
ok("project is a scan", project.kind === "scan" && project.search_cap === 0, `${project.kind} ${project.search_cap}`);
const prompts = await store.listPrompts(project.id);
const intents = await store.listIntents(project.id);
ok("one intent per prompt family", intents.length === 4, String(intents.length));
ok("10 wordings per question, 1 per term", prompts.length === 31, String(prompts.length));
const term = prompts.find((p: any) => p.text === "widget trends");
ok("the term carries its repeat count", term?.repeats === 5, String(term?.repeats));
ok("no run created", (await store.listRuns(project.id)).length === 0);

const run = await store.createRun({ projectId: project.id, model: ENGINES[0], models: ENGINES, repeats: 1, searchCap: 0 });
const stageOf = new Map(intents.map((i: any) => [i.id, i.stage]));
let n = 0;
for (const p of prompts) {
  const stage = stageOf.get(p.intent_id);
  const reps = p.repeats ?? 1;
  for (let r = 0; r < reps; r++) {
    for (const model of ENGINES) {
      n++;
      const search = model !== "gemini-3.6-flash";
      const mentionsAcme = n % 2 === 0;
      const citeAcme = search && n % 4 === 1;
      const text = `${mentionsAcme ? "Acme publishes the Widget Index. " : ""}${n % 7 === 0 ? "The Gizmo | Study helps. " : ""}Rival One is also known.${n % 5 === 0 ? " Rival Two too." : ""}`;
      await store.insertResponse({
        runId: run.id,
        promptId: p.id,
        repeatIdx: r,
        model,
        citations: search ? [citeAcme ? "https://www.acme.com/report" : "https://example.org/a", "https://news.example.net/b"] : null,
        searchQueries: model === "gpt-6-luna-search" ? [n % 4 === 0 ? "site:acme.com widget index" : "widget reliability study", "widget benchmarks 2026"] : null,
        text,
        mentions: [],
        coding: null,
      });
      void stage;
    }
  }
}
const meta = await store.listResponseMeta(run.id);
ok("answers stored", meta.length === n, `${meta.length} vs ${n}`);
const promptStage = new Map(prompts.map((p: any) => [p.id, stageOf.get(p.intent_id)]));

// The scheduled-run gap: before the brands pass, every names-only answer is "waiting".
const waiting = pipe.namesOnlyWaiting(meta, prompts, intents);
ok("names-only answers waiting for the brands pass are found", waiting.length === meta.filter((m: any) => promptStage.get(m.prompt_id) !== "scan_choice").length, String(waiting.length));

// The brands pass stand-in.
const texts = new Map((await store.getResponseTexts(meta.map((m: any) => m.id))).map((t: any) => [t.id, t.text]));
for (const m of meta) {
  const t = texts.get(m.id) as string;
  const brands = ["Acme", "Rival One", "Rival Two"].filter((b) => t.includes(b));
  await store.writeResponseDiscovery(m.id, { brands });
}
const meta2 = await store.listResponseMeta(run.id);
ok("nothing waits after the brands pass", pipe.namesOnlyWaiting(meta2, prompts, intents).length === 0);

const SOURCE = "coder:test";
const base = { source: SOURCE, run_id: run.id, project_id: project.id };
const rows: any[] = [];
for (const m of meta2) {
  const nr = no.namesOnlyRow(m, base);
  if (promptStage.get(m.prompt_id) !== "scan_choice") rows.push(nr);
  else {
    const pick = (texts.get(m.id) as string).includes("Acme") ? "Acme" : "Rival One";
    rows.push({ ...nr, contract: "test", schema: "choice", outcome: "pick", top_pick: pick, reasons: [], uncoded: null, quote: "", clarification_requested: false, includes_prices: false, includes_specs: false, mentions: nr.mentions.map((x: any) => ({ ...x, framing: x.brand === pick ? "recommended" : "mentioned" })) });
  }
}
await store.upsertAnswerCodes(rows);
await store.setCodesSource(project.id, SOURCE);

/* ---------------- the view ---------------- */
const fresh = (await store.getProject(project.id))!;
const view: any = await sr.computeScanResultsCached(run, fresh);
ok("the view computes", !!view);

// Recompute every number from its fact id.
const data = await vd.loadViewData(run, fresh, { ownReads: true, siteOwners: true, setupDecision: true, judge: true });
const set = af.buildAnswerFacts(data!);
const book = fact.factBook(set);
const nums: { path: string; num: any }[] = [];
const walk = (v: any, p: string) => {
  if (v && typeof v === "object") {
    if (typeof v.fact === "string" && "k" in v && "n" in v) nums.push({ path: p, num: v });
    for (const [k, x] of Object.entries(v)) if (k !== "refs") walk(x, `${p}.${k}`);
  }
};
walk(view, "view");
ok("the payload carries numbers", nums.length > 40, String(nums.length));
for (const { path: p, num } of nums) {
  const { measure, subject, scope } = st.parseFactId(num.fact);
  const f = book.fact(measure, subject, scope);
  ok(`${p} recomputes`, f.k === num.k && f.n === num.n, `${num.fact}: ${f.k}/${f.n} vs ${num.k}/${num.n}`);
  const want = f.n >= mb.FLOORS.minAnswers ? f.text : null;
  ok(`${p} prints its fact (floor applied)`, num.text === want, `${num.text} vs ${want}`);
  ok(`${p} base-size rule`, !(scope.intent !== undefined && scope.engines?.length === 1), num.fact);
  const hits = new Set(book.answers(measure, subject, scope).hit.map((h: any) => h.responseId));
  ok(`${p} examples are hits`, num.refs.every((r: any) => hits.has(r.responseId)) && num.refs.length <= 5);
}
let refused = false;
try {
  sr.scanNum(book, "named", "you", { types: ["scan_find"], intent: intents[0].id, engines: [ENGINES[0]] });
} catch {
  refused = true;
}
ok("one assistant on one question is refused", refused);

/* ---------------- blocks ---------------- */
ok("prompts from both writers", view.origin === "both", view.origin);
ok("picked shown with choice prompts", !!view.picked && view.picked.brands[0].you);
ok("named lists you first", view.named.all[0].you && view.named.all.length >= 2);
ok("per-prompt rows", view.named.prompts.length === 4);
const termRow = view.named.prompts.find((p: any) => p.kind === "scan_term");
ok("the term row: 1 wording, 5 repeats", termRow?.wordings === 1 && termRow?.repeats === 5);
ok("the term row is under the floor (15 answers)", termRow?.you.text === null && termRow?.you.n === 15, JSON.stringify(termRow?.you));
const qRow = view.named.prompts.find((p: any) => p.kind === "scan_find");
ok("a question row is over the floor (30 answers)", qRow?.you.text !== null && qRow?.you.n === 30, JSON.stringify(qRow?.you));
ok("your site listed", view.sources?.yourSites.some((s: any) => s.site === "acme.com" && s.yours));
ok("example.org nobody's", view.sources?.sites.some((s: any) => s.site === "example.org" && s.owners.length === 0));
ok("your pieces read", view.headline.pieces && view.headline.pieces.k > 0 && view.pieces?.names[0] === "Widget Index");
// Per piece: one row each, with its own fact (the piece in the subject), per prompt family and per assistant.
ok("one row per piece", view.pieces?.rows.length === 2);
const gizmo = view.pieces?.rows.find((r: any) => r.name === "Gizmo | Study");
ok("a piece's own number", gizmo && gizmo.all.k > 0 && gizmo.all.k < view.headline.pieces.k && gizmo.all.fact.startsWith("names_piece|ai/src:piece:Gizmo%20%7C%20Study|"), gizmo?.all.fact);
ok("per piece: one number per prompt family and per assistant", gizmo?.byPrompt.length === 4 && gizmo?.byAssistant.length === ENGINES.length);
ok("a piece's examples open on the piece", gizmo?.all.refs.every((r: any) => r.find === "Gizmo | Study"));
const sumParts = view.pieces.rows.reduce((s: number, r: any) => s + r.all.k, 0);
ok("the combined share is at most the pieces' sum and at least the largest", view.headline.pieces.k <= sumParts && view.headline.pieces.k >= Math.max(...view.pieces.rows.map((r: any) => r.all.k)));
ok("searches listed", view.searches?.top.length > 0 && view.searches.stored);
ok("searches aimed at your site", view.searches?.searchedOwn && view.searches.searchedOwn.k > 0, JSON.stringify(view.searches?.searchedOwn));
ok("which assistants report their searches", JSON.stringify(view.searches?.reporting) === JSON.stringify(["ChatGPT (free tier) + search"]) && view.searches?.notReporting.length === 1, JSON.stringify([view.searches?.reporting, view.searches?.notReporting]));
const acmeFilter = view.searches?.filterSites.find((f: any) => f.site === "acme.com");
ok("site-filter groups: acme.com, yours, base = answers that report searches", acmeFilter?.yours && acmeFilter.num.n === view.searches.anyFilter.n && acmeFilter.num.k === view.searches.anyFilter.k, JSON.stringify(acmeFilter?.num));
ok("own site named by search", view.searches?.ownNamed[0]?.site === "acme.com" && view.searches.ownNamed[0].num.k === view.searches.searchedOwn.k);
ok("the raw queries carry no numbers", view.searches.top.every((q: any) => typeof q === "string"));
ok("instinct assistant has no citation number", view.byAssistant.find((a: any) => a.id === "gemini-3.6-flash")?.cited === null);
ok("by kind has all three", view.byKind.length === 3);
ok("nothing uncoded", view.uncoded === 0, String(view.uncoded));

// A Scan with no "asks what to get" prompt shows no picked block.
const noChoice = await create.createScan({
  name: "no choice", brand: "Acme", category: "widget research", competitors: [], userId: null, engines: ENGINES, searchCap: null,
  prompts: [{ seed: "widget trends", kind: "scan_term", origin: "customer" }], assets: [], ownSites: [], dictionary: create.bareDictionary,
});
const t2 = (await store.listPrompts(noChoice.id))[0];
ok("a term defaults to 5 repeats", t2.repeats === 5, String(t2.repeats));
ok("a term is never reworded", (await store.listPrompts(noChoice.id)).length === 1);
const run2 = await store.createRun({ projectId: noChoice.id, model: ENGINES[0], models: ENGINES, repeats: 1 });
for (let r = 0; r < 5; r++) for (const model of ENGINES) await store.insertResponse({ runId: run2.id, promptId: t2.id, repeatIdx: r, model, citations: null, text: "Acme.", mentions: [], coding: null });
for (const m of await store.listResponseMeta(run2.id)) await store.writeResponseDiscovery(m.id, { brands: ["Acme"] });
await store.upsertAnswerCodes((await store.listResponseMeta(run2.id)).map((m: any) => no.namesOnlyRow(m, { source: SOURCE, run_id: run2.id, project_id: noChoice.id })));
await store.setCodesSource(noChoice.id, SOURCE);
const v2: any = await sr.computeScanResultsCached(run2, (await store.getProject(noChoice.id))!);
ok("no picked block without choice prompts", v2.picked === null);
ok("no pieces: no piece block and no piece fact anywhere", v2.pieces === null && !JSON.stringify(v2).includes("names_piece") && !JSON.stringify(v2).includes("names_own_piece"));
ok("customer-written", v2.origin === "customer");

/* ---------------- the reading pipeline, no model ---------------- */
// A Scan with no "asks what to get" prompt: the codebook is ratified empty with no census and no model call, and the
// coding chunk writes the names-only rows from the brands pass and sets the Scan's codes source.
const runner = await import(ROOT + "/src/lib/engine/runner.ts");
const third = await create.createScan({
  name: "pipeline", brand: "Acme", category: "widget research", competitors: ["Rival One"], userId: null, engines: ENGINES, searchCap: null,
  prompts: [{ seed: "widget trends", kind: "scan_term", origin: "customer", repeats: 2 }], assets: [], ownSites: [], dictionary: create.bareDictionary,
});
await pipe.scanCodebook(third, []);
const p3 = (await store.getProject(third.id))!;
ok("codebook ratified empty with no census", p3.taxonomy_status === "ratified" && p3.reason_taxonomy.length === 0, `${p3.taxonomy_status} ${JSON.stringify(p3.reason_taxonomy)}`);
await store.confirmDictionary(third.id);
const run3 = await store.createRun({ projectId: third.id, model: ENGINES[0], models: ENGINES, repeats: 1 });
const t3 = (await store.listPrompts(third.id))[0];
for (let r = 0; r < 2; r++) for (const model of ENGINES) await store.insertResponse({ runId: run3.id, promptId: t3.id, repeatIdx: r, model, citations: null, text: "Rival One.", mentions: [], coding: null });
for (const m of await store.listResponseMeta(run3.id)) await store.writeResponseDiscovery(m.id, { brands: ["Rival One"] });
const held = process.env.RUN_COLLECT_ONLY;
delete process.env.RUN_COLLECT_ONLY;
const outcome = await runner.codeCollectedChunk(run3.id, "collected", (await store.getProject(third.id))!, Date.now() + 30_000, { expected: 6 });
if (held !== undefined) process.env.RUN_COLLECT_ONLY = held;
const p3b = (await store.getProject(third.id))!;
ok("coding chunk finishes a names-only Scan", outcome === "finalize", String(outcome));
ok("names-only rows written for every answer", (await store.listAnswerCodes(run3.id, p3b.codes_source ?? "")).length === 6);
ok("the Scan's codes source is set", !!p3b.codes_source, String(p3b.codes_source));
// With the coding hold set, nothing is written.
const run4 = await store.createRun({ projectId: third.id, model: ENGINES[0], models: ENGINES, repeats: 1 });
await store.insertResponse({ runId: run4.id, promptId: t3.id, repeatIdx: 0, model: ENGINES[0], citations: null, text: "x", mentions: [], coding: null });
process.env.RUN_COLLECT_ONLY = "1";
const heldOutcome = await runner.codeCollectedChunk(run4.id, "collected", p3b, Date.now() + 30_000, { expected: 1 });
if (held === undefined) delete process.env.RUN_COLLECT_ONLY;
ok("the coding hold holds names-only rows too", heldOutcome === "coding_blocked" && (await store.listAnswerCodes(run4.id, p3b.codes_source!)).length === 0, String(heldOutcome));

/* ---------------- groups, labels and paired prompts (2026-12-11) ---------------- */
// The flat Scan above carries no groups: a version 1 record, and the view adds no group fields.
const rec1 = JSON.parse((await store.getSetupDecision(project.id)) ?? "null");
ok("a flat Scan's record stays version 1", rec1?.version === 1 && !("groups" in rec1) && rec1.prompts.every((p: any) => !("group" in p) && !("label" in p) && !("pair" in p)), JSON.stringify(rec1?.version));
ok("a version 1 record parses unchanged", JSON.stringify(sr.parseScanSetup(JSON.stringify(rec1))) === JSON.stringify(rec1));
ok("a flat Scan's view has no group fields", !("groups" in view) && !("byLabel" in view) && view.version === "sr3");
// A hand-written version 1 record (as stored before 2026-12-11) still renders: origin read, no groups.
await store.setSetupDecision(noChoice.id, JSON.stringify({ kind: "scan", version: 1, prompts: [{ seed: "widget trends", kind: "scan_term", origin: "engine", repeats: 5, wordings: [] }] }));
const v1view: any = await sr.computeScanResultsCached(run2, (await store.getProject(noChoice.id))!);
ok("an old version 1 record renders", v1view.origin === "engine" && !("groups" in v1view), v1view.origin);

const sitWordings = (stem: string) => Array.from({ length: 9 }, (_, i) => ({ text: `${stem}, version ${i + 2}.`, asker: null }));
const QS = (n: number) => [
  { label: "Sources", text: `Where can I find research on this for team ${n}?`, kind: "scan_find" as const },
  { label: "Pick", text: `Which widget vendor should we pick for team ${n}?`, kind: "scan_choice" as const },
];
const gp = await create.createScan({
  name: "Acme - grouped", brand: "Acme", category: "widget research", competitors: ["Rival One", "Rival Two"], userId: null, engines: ENGINES, searchCap: 0,
  prompts: [
    { seed: "Where can I find widget case studies?", kind: "scan_find", origin: "customer", wordings: wordings("Widget case studies, where"), group: "Role C", label: "Sources" },
    { seed: "widget trends", kind: "scan_term", origin: "customer", repeats: 5 },
  ],
  pairs: [
    { group: "Role A", situation: "I run operations at a mid-size maker. Costs rose.", situationWordings: sitWordings("I head operations at a mid-size maker and costs went up"), questions: QS(1) },
    { group: "Role B", situation: "I run finance at a small maker. Margins fell.", situationWordings: sitWordings("I lead finance at a small maker and margins dropped"), questions: QS(2) },
  ],
  groups: [{ name: "Role A", parent: "Function X" }, { name: "Role B", parent: "Function X" }],
  level2: [{ name: "Function X" }],
  assets: [], ownSites: ["acme.com"], dictionary: create.bareDictionary,
});
const gIntents = await store.listIntents(gp.id);
const gPrompts = await store.listPrompts(gp.id);
ok("grouped: one intent per family (2 loose + 2 x 2 paired)", gIntents.length === 6, String(gIntents.length));
const promptsOfIntent = (id: string) => gPrompts.filter((p: any) => p.intent_id === id).map((p: any) => p.text);
const grec = JSON.parse((await store.getSetupDecision(gp.id))!);
ok("grouped: version 2 record with three groups and a larger one", grec.version === 2 && grec.groups.length === 4 && grec.groups.filter((g: any) => g.level === 2).length === 1, JSON.stringify(grec.groups));
for (const pr of grec.prompts.filter((p: any) => p.pair)) {
  const it = gIntents.find((i: any) => i.text === pr.seed);
  const texts = promptsOfIntent(it?.id);
  ok(`paired family ${pr.label}: ten prompts, each a situation + the question verbatim`, texts.length === 10 && texts.every((t: string) => t.endsWith(` ${pr.pair.question}`)), JSON.stringify(texts.slice(0, 2)));
  ok(`paired family ${pr.label}: its seed is the situation and the question joined`, pr.seed === `${pr.pair.situation} ${pr.pair.question}`);
  const sits = texts.map((t: string) => t.slice(0, t.length - pr.pair.question.length - 1));
  ok(`paired family ${pr.label}: the situations, in order`, JSON.stringify(sits) === JSON.stringify([pr.pair.situation, ...pr.pair.situationWordings]));
}
const pairIds = [...new Set(grec.prompts.filter((p: any) => p.pair).map((p: any) => p.pair.id))];
for (const id of pairIds) {
  const fams = grec.prompts.filter((p: any) => p.pair?.id === id);
  const lists = fams.map((pr: any) => promptsOfIntent(gIntents.find((i: any) => i.text === pr.seed)?.id).map((t: string) => t.slice(0, t.length - pr.pair.question.length - 1)));
  ok(`pair ${id}: every question asked on the identical ten situations`, lists.every((l: string[]) => JSON.stringify(l) === JSON.stringify(lists[0])) && lists.length === 2);
}
const gRun = await store.createRun({ projectId: gp.id, model: ENGINES[0], models: ENGINES, repeats: 1, searchCap: 0 });
const gStage = new Map(gIntents.map((i: any) => [i.id, i.stage]));
let gn = 0;
for (const p of gPrompts) {
  for (let r = 0; r < (p.repeats ?? 1); r++)
    for (const model of ENGINES) {
      gn++;
      const search = model !== "gemini-3.6-flash";
      const text = `${gn % 3 === 0 ? "Acme leads. " : ""}Rival One is known.${gn % 4 === 0 ? " Rival Two too." : ""}`;
      await store.insertResponse({ runId: gRun.id, promptId: p.id, repeatIdx: r, model, citations: search ? [gn % 5 === 0 ? "https://acme.com/x" : "https://example.org/y"] : null, text, mentions: [], coding: null });
    }
}
const gMeta = await store.listResponseMeta(gRun.id);
const gPromptStage = new Map(gPrompts.map((p: any) => [p.id, gStage.get(p.intent_id)]));
const gTexts = new Map((await store.getResponseTexts(gMeta.map((m: any) => m.id))).map((t: any) => [t.id, t.text]));
for (const m of gMeta) await store.writeResponseDiscovery(m.id, { brands: ["Acme", "Rival One", "Rival Two"].filter((b) => (gTexts.get(m.id) as string).includes(b)) });
const gRows: any[] = [];
for (const m of await store.listResponseMeta(gRun.id)) {
  const nr = no.namesOnlyRow(m, { source: SOURCE, run_id: gRun.id, project_id: gp.id });
  if (gPromptStage.get(m.prompt_id) !== "scan_choice") gRows.push(nr);
  else {
    const pick = (gTexts.get(m.id) as string).includes("Acme") ? "Acme" : "Rival One";
    gRows.push({ ...nr, contract: "test", schema: "choice", outcome: "pick", top_pick: pick, reasons: [], uncoded: null, quote: "", clarification_requested: false, includes_prices: false, includes_specs: false, mentions: nr.mentions.map((x: any) => ({ ...x, framing: x.brand === pick ? "recommended" : "mentioned" })) });
  }
}
await store.upsertAnswerCodes(gRows);
await store.setCodesSource(gp.id, SOURCE);
const gFresh = (await store.getProject(gp.id))!;
const gv: any = await sr.computeScanResultsCached(gRun, gFresh);
ok("grouped view has groups and a by-label grid", Array.isArray(gv.groups) && !!gv.byLabel, Object.keys(gv).join(","));
const gData = await vd.loadViewData(gRun, gFresh, { ownReads: true, siteOwners: true, setupDecision: true, judge: true });
const gBook = fact.factBook(af.buildAnswerFacts(gData!));
const gNums: { path: string; num: any }[] = [];
const walk2 = (v: any, p: string) => {
  if (v && typeof v === "object") {
    if (typeof v.fact === "string" && "k" in v && "n" in v) gNums.push({ path: p, num: v });
    for (const [k, x] of Object.entries(v)) if (k !== "refs") walk2(x, `${p}.${k}`);
  }
};
walk2({ groups: gv.groups, byLabel: gv.byLabel }, "gv");
ok("the group blocks carry numbers", gNums.length > 40, String(gNums.length));
for (const { path: p, num } of gNums) {
  const { measure, subject, scope } = st.parseFactId(num.fact);
  const f = gBook.fact(measure, subject, scope);
  ok(`${p} recomputes from its id`, f.k === num.k && f.n === num.n, `${num.fact}: ${f.k}/${f.n} vs ${num.k}/${num.n}`);
  ok(`${p} prints its fact (floor applied)`, num.text === (f.n >= mb.FLOORS.minAnswers ? f.text : null));
  const hits = new Set(gBook.answers(measure, subject, scope).hit.map((h: any) => h.responseId));
  ok(`${p} examples are hits`, num.refs.every((r: any) => hits.has(r.responseId)));
}
// Pooling: a group's numbers are its families' answers pooled (k and n add up), never an average.
const additive = ["answers", "you", "cited", "share", "picked"];
const sumOf = (fams: any[], key: string, part: "k" | "n") => fams.reduce((s, f) => s + (f[key]?.[part] ?? 0), 0);
const checkPool = (label: string, node: any, fams: any[]) => {
  for (const key of additive) {
    if (!node[key]) continue;
    const users = fams.filter((f) => f[key]);
    ok(`${label}: ${key} pools its families`, node[key].k === sumOf(users, key, "k") && node[key].n === sumOf(users, key, "n"), `${node[key].k}/${node[key].n} vs ${sumOf(users, key, "k")}/${sumOf(users, key, "n")}`);
  }
};
const fx = gv.groups.find((t: any) => t.name === "Function X");
ok("Function X holds Role A and Role B", fx && fx.groups.map((g: any) => g.name).join("|") === "Role A|Role B");
for (const t of gv.groups) {
  for (const g of t.groups) if (g.nums) checkPool(`group ${g.name}`, g.nums, g.families);
  if (t.nums) checkPool(`larger group ${t.name}`, t.nums, t.groups.flatMap((g: any) => g.families));
}
const bucket = gv.groups.find((t: any) => t.id === null);
ok("the bucket: Role C (no larger group) and the ungrouped term, no numbers on the buckets", bucket && bucket.nums === null && bucket.groups.some((g: any) => g.name === "Role C") && bucket.groups.some((g: any) => g.id === null && g.nums === null && g.families[0].kind === "scan_term"));
const flatById = new Map(gv.named.prompts.map((p: any) => [p.intentId, p]));
const allFams = gv.groups.flatMap((t: any) => t.groups.flatMap((g: any) => g.families));
ok("every family appears once in the tree", allFams.length === gv.named.prompts.length && new Set(allFams.map((f: any) => f.intentId)).size === allFams.length);
ok("a family's numbers are its flat row's own facts", allFams.every((f: any) => f.you.fact === (flatById.get(f.intentId) as any).you.fact && f.answers.fact === (flatById.get(f.intentId) as any).answers.fact));
ok("a pick family carries share and picked; a find family none", allFams.every((f: any) => (f.kind === "scan_choice") === !!f.share && (f.kind === "scan_choice") === !!f.picked));
ok("paired families carry their label and question", allFams.filter((f: any) => f.pair).every((f: any) => f.label && f.text.endsWith(f.pair.question)));
// The by-label grid.
const grid = gv.byLabel;
ok("labels in first-written order", JSON.stringify(grid.labels) === JSON.stringify(["Sources", "Pick"]), JSON.stringify(grid.labels));
ok("rows: Role A, Role B, Function X pooled, Role C, All", grid.rows.map((r: any) => `${r.kind}:${r.name}`).join("|") === "group:Role A|group:Role B|pool:Function X|group:Role C|all:All", grid.rows.map((r: any) => `${r.kind}:${r.name}`).join("|"));
const roleC = grid.rows.find((r: any) => r.name === "Role C");
ok("Role C has Sources and no Pick", !!roleC.cells[0] && roleC.cells[1] === null);
const famsWith = (label: string, groups: string[]) => allFams.filter((f: any) => f.label === label && groups.some((g) => gv.groups.some((t: any) => t.groups.some((x: any) => x.name === g && x.families.includes(f)))));
const allRow = grid.rows.find((r: any) => r.kind === "all");
const poolRow = grid.rows.find((r: any) => r.kind === "pool");
const chk = (label: string, cell: any, fams: any[]) => {
  ok(`${label}: you pools`, cell.you.k === sumOf(fams, "you", "k") && cell.you.n === sumOf(fams, "you", "n"));
  if (cell.share) ok(`${label}: share pools`, cell.share.k === sumOf(fams, "share", "k") && cell.share.n === sumOf(fams, "share", "n"));
};
chk("All, Sources", allRow.cells[0], famsWith("Sources", ["Role A", "Role B", "Role C"]));
chk("All, Pick", allRow.cells[1], famsWith("Pick", ["Role A", "Role B", "Role C"]));
chk("Function X, Sources", poolRow.cells[0], famsWith("Sources", ["Role A", "Role B"]));
ok("a pick column carries share", !!allRow.cells[1].share && allRow.cells[0].share === null);
ok("the grid's group cell is the family's own fact", grid.rows[0].cells[0].you.fact === famsWith("Sources", ["Role A"])[0].you.fact);
ok("a pooled scope names its intents, sorted", /\|q=[^|]+\+/.test(allRow.cells[0].you.fact), allRow.cells[0].you.fact);
let refusedQ = false;
try {
  sr.scanNum(gBook, "named", "you", { types: ["scan_find"], intents: [gIntents[0].id], engines: [ENGINES[0]] });
} catch {
  refusedQ = true;
}
ok("one assistant on a one-question pool is refused", refusedQ);

fs.rmSync(tmp, { recursive: true, force: true });
if (failures.length > 0) {
  console.log(`FAIL scan results: ${failures.length} of ${checks} checks`);
  for (const f of failures.slice(0, 40)) console.log("  " + f);
  process.exit(1);
}
console.log(`PASS scan results: ${checks} checks (${nums.length} numbers recomputed from their fact ids)`);
