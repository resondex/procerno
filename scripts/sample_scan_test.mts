/* eslint-disable @typescript-eslint/no-explicit-any -- a test over store rows and request objects */
/**
 * The Sample / Scan foundation (2026-12-07), zero spend: a fresh temporary sqlite store (never the test copy, never
 * live), every model key blank, no request ever sent. Checks:
 *
 *  1. defaults: a project, run and prompt created without the new fields read back as before (kind "tracker", no
 *     sample, no search cap, no own repeats, no own pieces); the test copy's trackers read the same way;
 *  2. storage: samples and their categories, the search cap on project and run, per-prompt repeats, own pieces,
 *     search queries stored with an answer and replaced with it;
 *  3. search cap request shapes on both vendors, live and batch: Anthropic's default is byte-identical to the old
 *     literal; OpenAI's default is the old literal plus include web_search_call.action.sources (2026-12-10, so the
 *     reply carries the pages each search returned); 0 leaves the cap out, N sends N;
 *  4. search queries read from a recorded OpenAI Responses search output, and from Anthropic's documented block
 *     shape (UNVERIFIED on a real answer);
 *  5. per-prompt repeats in the batch task list and every planned-answer count;
 *  6. names-only answers: the schema, the views, the coder skip, the row built from the brands pass, the question
 *     types and the measure rulebook's legality;
 *  7. own pieces matched in answer text, searches aimed at an own site;
 *  8. the Scan structure rules: the five hand edits of 2026-12-07 fail the string readings and the 58 kept wordings
 *     do not; scan_term is never reworded; tracker stages ignore the new seed argument;
 *  9. the product-kind predicates, the Sample stage menu, the kind rule, the brand profile request.
 * 10. reopening a Scan in setup: the form rebuilt from the store plans back to the same prompts and an equivalent
 *     record (grouped, flat, and with no record), and an edit replaces the Scan in place, keeping the dictionary.
 * 11. reworded questions and closing lines.
 * 12. a situation's own category and rivals and the rivals for every situation (stored on the group and the record,
 *     the project's rivals in order, round trips, a legacy record), and the setup screen's state (scan_state.ts): every
 *     stored Scan here goes through it to the same prompts and record, its preview joins to the stored prompts, and
 *     its wordings check blocks a short Paraphrase question.
 *
 *   npx tsx scripts/sample_scan_test.mts     (in scripts/check_all.sh as "samplescan")
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const ROOT = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "procerno-samplescan-"));
process.env.DATABASE_URL = "";
process.env.SQLITE_PATH = path.join(tmp, "fresh.db");
for (const k of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "XAI_API_KEY", "PERPLEXITY_API_KEY", "FIREWORKS_API_KEY"]) process.env[k] = "";

const { store } = await import(ROOT + "/src/lib/store/index.ts");
const sr = await import(ROOT + "/src/lib/engine/search_requests.ts");
const batch = await import(ROOT + "/src/lib/engine/batch.ts");
const surfaces = await import(ROOT + "/src/lib/engine/surfaces.ts");
const views = await import(ROOT + "/src/lib/engine/views.ts");
const coderPrompts = await import(ROOT + "/src/lib/engine/coder_prompts.ts");
const namesOnly = await import(ROOT + "/src/lib/engine/names_only.ts");
const basics = await import(ROOT + "/src/lib/engine/facts/basics.ts");
const mb = await import(ROOT + "/src/lib/engine/facts/measure_book.ts");
const own = await import(ROOT + "/src/lib/engine/facts/own_reads.ts");
const ss = await import(ROOT + "/src/lib/engine/stage_structure.ts");
const inst = await import(ROOT + "/src/lib/engine/instrument.ts");
const bc = await import(ROOT + "/src/lib/engine/battery_checks.ts");
const pk = await import(ROOT + "/src/lib/product_kind.ts");
const kind = await import(ROOT + "/src/lib/engine/prompt_kind.ts");
const suggest = await import(ROOT + "/src/lib/engine/suggest.ts");
const ownAssets = await import(ROOT + "/src/lib/own_assets.ts");

const failures: string[] = [];
let checks = 0;
const ok = (label: string, cond: boolean, detail = "") => {
  checks++;
  if (!cond) failures.push(`${label}${detail ? ` - ${detail}` : ""}`);
};
const same = (label: string, a: unknown, b: unknown) => {
  checks++;
  try {
    assert.deepStrictEqual(a, b);
  } catch {
    failures.push(`${label} - got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
  }
};

/* ---------------- 1 + 2: defaults and storage on a fresh store ---------------- */
const base = { competitors: ["Rival A"], category: "test widgets", audience: null, userId: null, reasonTaxonomy: [], engineSet: ["claude-sonnet-5"] };
const tracker = await store.createProject({ name: "T", brand: "Brand T", ...base });
ok("default project kind is tracker", tracker.kind === "tracker", tracker.kind);
ok("default project has no sample", tracker.sample_id === null);
ok("default project has no search cap", tracker.search_cap === null);
ok("default project has no own pieces", (await store.getOwnAssets(tracker.id)) === null);
const reread = await store.getProject(tracker.id);
ok("re-read project keeps the defaults", reread?.kind === "tracker" && reread?.sample_id === null && reread?.search_cap === null);
ok("a tracker is not one-shot", !surfaces.isOneShotProject(tracker));
ok("a tracker shows reason codes", pk.showsReasonCodes(tracker));

const run0 = await store.createRun({ projectId: tracker.id, model: "claude-sonnet-5", models: ["claude-sonnet-5"], repeats: 2 });
ok("default run has no search cap", run0.search_cap === null);
ok("re-read run has no search cap", (await store.getRun(run0.id))?.search_cap === null);
const [p0] = await store.insertPrompts(tracker.id, [{ text: "Which test widgets should I get?", theme: "discovery" }]);
ok("default prompt has no own repeats", p0.repeats == null, String(p0.repeats));

// Samples.
const sample = await store.createSample({ ownerId: null, name: "Sample one", brand: "Brand S" });
ok("sample created", !!sample.id && sample.name === "Sample one" && sample.brand === "Brand S");
same("getSample", (await store.getSample(sample.id))?.name, "Sample one");
ok("listSamples has it", (await store.listSamples()).some((s: any) => s.id === sample.id));
const cat1 = await store.createProject({ name: "S1", brand: "Brand S", ...base, kind: "sample", sampleId: sample.id });
const cat2 = await store.createProject({ name: "S2", brand: "Brand S", ...base, category: "other widgets", kind: "sample", sampleId: sample.id });
same("sample categories in creation order", (await store.listSampleProjects(sample.id)).map((p: any) => p.id), [cat1.id, cat2.id]);
ok("sample category kind", cat1.kind === "sample" && cat1.sample_id === sample.id);
ok("a sample category is one-shot", surfaces.isOneShotProject(cat1));
ok("a sample category hides reason codes", !pk.showsReasonCodes(cat1));
ok("the tracker list is unaffected by samples", (await store.listSampleProjects(sample.id)).every((p: any) => p.id !== tracker.id));

// Search cap.
const scan = await store.createProject({ name: "Sc", brand: "Brand Sc", ...base, kind: "scan", searchCap: 0 });
ok("scan kind and cap 0 stored", scan.kind === "scan" && scan.search_cap === 0);
ok("a scan is not one-shot", !surfaces.isOneShotProject(scan) && pk.isScanProject(scan));
await store.setProjectSearchCap(scan.id, 5);
ok("setProjectSearchCap", (await store.getProject(scan.id))?.search_cap === 5);
await store.setProjectSearchCap(scan.id, null);
ok("setProjectSearchCap back to default", (await store.getProject(scan.id))?.search_cap === null);
const runCap0 = await store.createRun({ projectId: scan.id, model: "claude-sonnet-5-search", models: ["claude-sonnet-5-search"], repeats: 1, searchCap: 0 });
ok("run search cap 0 stored", runCap0.search_cap === 0 && (await store.getRun(runCap0.id))?.search_cap === 0);

// Per-prompt repeats.
const [pa, pb] = await store.insertPrompts(scan.id, [
  { text: "test widgets", theme: "discovery", repeats: 5 },
  { text: "Where can I find research on test widgets?", theme: "discovery" },
]);
ok("prompt repeats stored", pa.repeats === 5 && pb.repeats == null);
await store.setPromptRepeats(pb.id, 3);
const listed = await store.listPrompts(scan.id);
same("setPromptRepeats", listed.map((p: any) => p.repeats).sort(), [3, 5]);

// Own pieces.
await store.setOwnAssets(scan.id, JSON.stringify([{ name: "Annual Widget Report", forms: ["Widget Report"] }]));
same("own pieces round trip", ownAssets.parseOwnAssets(await store.getOwnAssets(scan.id)), [{ name: "Annual Widget Report", forms: ["Widget Report"] }]);
await store.setOwnAssets(scan.id, null);
ok("own pieces cleared", (await store.getOwnAssets(scan.id)) === null);
same("own pieces cleaned (dedupe, trim)", ownAssets.cleanOwnAssets([{ name: " A ", forms: ["a", "B", "b"] }, { name: "a", forms: [] }]), [{ name: "A", forms: ["B"] }]);
same("malformed own pieces read as none", ownAssets.parseOwnAssets("{nope"), []);

// Search queries stored with an answer.
const resp = { runId: runCap0.id, promptId: pb.id, model: "claude-sonnet-5-search", text: "answer", mentions: [], coding: null } as const;
await store.insertResponse({ ...resp, repeatIdx: 0, searchQueries: ["first query", "second query"] });
await store.insertResponse({ ...resp, repeatIdx: 1 });
const q1 = await store.listSearchQueries(runCap0.id);
same("queries stored only where given", q1.map((x: any) => x.queries), [["first query", "second query"]]);
const respId = q1[0].responseId;
await store.replaceResponseAnswer(respId, { text: "answer 2", finishReason: "end_turn", citations: null, searchCount: 1, inputTokens: 1, outputTokens: 1, searchQueries: ["third"] });
same("queries replaced with the answer", (await store.listSearchQueries(runCap0.id)).map((x: any) => x.queries), [["third"]]);
await store.replaceResponseAnswer(respId, { text: "answer 3", finishReason: "end_turn", citations: null, searchCount: 1, inputTokens: 1, outputTokens: 1 });
same("a replace without queries keeps them", (await store.listSearchQueries(runCap0.id)).map((x: any) => x.queries), [["third"]]);

/* ---------------- 1b: the test copy's trackers read as trackers ---------------- */
{
  const Database = (await import("better-sqlite3")).default;
  const fixture = ROOT + "/data/dashboard_fixture.db";
  if (fs.existsSync(fixture)) {
    const h = new Database(fixture, { readonly: true, fileMustExist: true });
    const cols = (t: string) => new Set((h.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name));
    const pc = cols("projects");
    if (pc.has("kind")) {
      const bad = h.prepare("SELECT COUNT(*) AS n FROM projects WHERE kind != 'tracker' OR sample_id IS NOT NULL OR search_cap IS NOT NULL OR own_assets IS NOT NULL").get() as { n: number };
      ok("test copy trackers carry the defaults", bad.n === 0, `${bad.n} rows`);
    }
    if (cols("runs").has("search_cap")) ok("test copy runs carry no cap", (h.prepare("SELECT COUNT(*) AS n FROM runs WHERE search_cap IS NOT NULL").get() as { n: number }).n === 0);
    if (cols("prompts").has("repeats")) ok("test copy prompts carry no own repeats", (h.prepare("SELECT COUNT(*) AS n FROM prompts WHERE repeats IS NOT NULL").get() as { n: number }).n === 0);
    h.close();
  }
}

/* ---------------- 3: search cap request shapes ---------------- */
same("anthropic tool, default = the old literal", JSON.stringify(sr.anthropicWebSearchTool(null)), JSON.stringify({ type: "web_search_20250305", name: "web_search", max_uses: 3 }));
same("anthropic tool, undefined = default", sr.anthropicWebSearchTool(undefined), { type: "web_search_20250305", name: "web_search", max_uses: 3 });
same("anthropic tool, 0 = no cap", sr.anthropicWebSearchTool(0), { type: "web_search_20250305", name: "web_search" });
same("anthropic tool, 7", sr.anthropicWebSearchTool(7), { type: "web_search_20250305", name: "web_search", max_uses: 7 });
same("openai body, default = the old literal plus include", JSON.stringify(sr.openaiSearchBody("m", "q", null)), JSON.stringify({ model: "m", input: "q", tools: [{ type: "web_search" }], max_tool_calls: 3, include: ["web_search_call.action.sources"] }));
same("openai body, 0 = no cap", sr.openaiSearchBody("m", "q", 0), { model: "m", input: "q", tools: [{ type: "web_search" }], include: ["web_search_call.action.sources"] });
same("openai body, 7", sr.openaiSearchBody("m", "q", 7).max_tool_calls, 7);
const oldAnthropicBatch = (model: string, text: string) => ({ model, max_tokens: 8192, messages: [{ role: "user", content: text }], tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }] });
same("anthropic batch params, default = old", JSON.stringify(batch.anthropicBatchParams({ id: "e", mode: "search" }, "q", null)), JSON.stringify(oldAnthropicBatch("e", "q")));
same("anthropic batch params, instinct has no tools", batch.anthropicBatchParams({ id: "e", apiModel: "api", mode: "instinct" }, "q", 0), { model: "api", max_tokens: 8192, messages: [{ role: "user", content: "q" }] });
same("anthropic batch params, 0", batch.anthropicBatchParams({ id: "e", mode: "search" }, "q", 0).tools, [{ type: "web_search_20250305", name: "web_search" }]);
same("openai batch body, responses default = old plus include", JSON.stringify(batch.openaiBatchBody("m", "/v1/responses", "q", null)), JSON.stringify({ model: "m", input: "q", tools: [{ type: "web_search" }], max_tool_calls: 3, include: ["web_search_call.action.sources"] }));
same("openai batch body, chat unchanged", batch.openaiBatchBody("m", "/v1/chat/completions", "q", 5), { model: "m", messages: [{ role: "user", content: "q" }] });
same("openai batch body, responses 5", (batch.openaiBatchBody("m", "/v1/responses", "q", 5) as any).max_tool_calls, 5);
same("effective cap", [sr.effectiveSearchCap(null), sr.effectiveSearchCap(0), sr.effectiveSearchCap(-1), sr.effectiveSearchCap(4.7)], [3, null, null, 4]);

/* ---------------- 4: search query capture ---------------- */
// Recorded shape: a gpt-5.6-sol-search batch output item (September collection), plus open_page / single-query forms.
const recorded = [
  { id: "ws_1", type: "web_search_call", status: "completed", action: { type: "search", queries: ["site:nist.gov log management planning guide", "site:example.com work management"] } },
  { id: "ws_2", type: "web_search_call", status: "completed", action: { type: "open_page", url: "https://example.com" } },
  { id: "ws_3", type: "web_search_call", status: "completed", action: { type: "search", query: "single form query" } },
  { id: "msg", type: "message", content: [] },
];
same("openai queries in order", sr.searchQueriesFromResponses(recorded), ["site:nist.gov log management planning guide", "site:example.com work management", "single form query"]);
same("openai no queries = null", sr.searchQueriesFromResponses([{ type: "message" }]), null);
same("openai bad output = null", sr.searchQueriesFromResponses("x"), null);
same("anthropic documented shape (UNVERIFIED on a real answer)", sr.searchQueriesFromAnthropic([
  { type: "text", text: "..." },
  { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "first" } },
  { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [] },
  { type: "server_tool_use", id: "srvtoolu_2", name: "web_search", input: { query: "second" } },
]), ["first", "second"]);
same("anthropic no searches = null", sr.searchQueriesFromAnthropic([{ type: "text", text: "x" }]), null);
const ext = batch.extractOpenAiResponses({ output: recorded, status: "completed" });
same("batch extract carries the queries", ext.searchQueries?.length, 3);

/* ---------------- 5: per-prompt repeats in every count ---------------- */
const run1 = { repeats: 2 };
same("promptRepeats own / run / bad", [surfaces.promptRepeats({ repeats: 5 }, run1), surfaces.promptRepeats({ repeats: null }, run1), surfaces.promptRepeats({ repeats: 0 }, run1)], [5, 2, 2]);
same("planned answers per engine", surfaces.plannedAnswersPerEngine([{ repeats: 5 }, { repeats: null }, {}], run1), 9);
same("planned answers, no own repeats = prompts x repeats", surfaces.plannedAnswersPerEngine([{}, {}, {}], run1), 6);
{
  const runB = await store.createRun({ projectId: scan.id, model: "claude-sonnet-5-search", models: ["claude-sonnet-5-search"], repeats: 1, searchCap: 2 });
  process.env.ANTHROPIC_API_KEY = "not-used-batchable-check-only";
  const { tasks, searchCap } = await batch.pendingTasks(runB.id);
  process.env.ANTHROPIC_API_KEY = "";
  same("batch tasks follow each prompt's repeats (5 + 3)", tasks.length, 8);
  same("batch task list carries the run's cap", searchCap, 2);
  same("batch repeat indexes for the term", tasks.filter((t: any) => t.promptId === pa.id).map((t: any) => t.repeatIdx), [0, 1, 2, 3, 4]);
}

/* ---------------- 6: names-only answers ---------------- */
same("schemas", ["scan_choice", "scan_find", "scan_term"].map((s) => views.schemaOf(s, "generic")), ["choice", "names", "names"]);
same("own views, never headline", ["scan_choice", "scan_find", "scan_term"].map((s) => views.viewsOf(s, "generic")), [["scan_choice"], ["scan_find"], ["scan_term"]]);
same("names schema asks mentions only", views.SCHEMA_FIELDS.names, ["mentions"]);
ok("every scan view has a station", ["scan_choice", "scan_find", "scan_term"].every((v) => views.STATION_ORDER.includes(views.STATION_OF[v])));
ok("names-only stages", views.isNamesOnlyStage("scan_find") && views.isNamesOnlyStage("scan_term") && !views.isNamesOnlyStage("scan_choice"));
const ctx = { brand: "B", codes: [], defs: {}, inputs: {} } as any;
same("coder skips names-only", coderPrompts.buildCoderRequest({ id: "c", stage: "scan_find", angle: "generic", concern: null } as any, "q", "a", ctx), null);
const row = namesOnly.namesOnlyRow({ id: "r1", discovery_brands: JSON.stringify(["Brand A", "brand a", "Brand B", " "]) }, { source: "coder:x", run_id: "run", project_id: "p" });
same("names-only row mentions", row?.mentions, [{ brand: "Brand A", framing: "mentioned", rank: 1 }, { brand: "Brand B", framing: "mentioned", rank: 2 }]);
ok("names-only row asks nothing else", row !== null && row.schema === "names" && row.outcome === null && row.reasons === null && row.top_pick === null && row.decision_rules === null && row.quote === null);
same("names-only row waits for the brands pass", namesOnly.namesOnlyRow({ id: "r2", discovery_brands: null }, { source: "s", run_id: "r", project_id: "p" }), null);
same("names-only row with no brands", namesOnly.namesOnlyRow({ id: "r3", discovery_brands: "[]" }, { source: "s", run_id: "r", project_id: "p" })?.mentions, []);
{
  const split = namesOnly.splitNamesOnly(
    [{ id: "a", prompt_id: "pf" }, { id: "b", prompt_id: "pc" }, { id: "c", prompt_id: "px" }] as any,
    [{ id: "pf", intent_id: "if" }, { id: "pc", intent_id: "ic" }, { id: "px", intent_id: null }],
    [{ id: "if", stage: "scan_find" }, { id: "ic", stage: "scan_choice" }]
  );
  same("split names-only from coded", [split.namesOnly.map((r: any) => r.id), split.rest.map((r: any) => r.id)], [["a"], ["b", "c"]]);
}
same("question types", ["scan_choice", "scan_find", "scan_term"].map((s) => basics.questionTypeOf(s, null)), ["scan_choice", "scan_find", "scan_term"]);
same("data pools", ["scan_choice", "scan_find", "scan_term"].map((t) => mb.dataPoolOf(t)), ["scan_choice", "scan_find", "scan_term"]);
same("tracker data pools keep their order", mb.DATA_POOLS.slice(0, 18).map((p: any) => p.key), ["problem", "learning", "what_to_buy", "popular", "criteria", "premium", "h2h", "h2h_class", "switching", "buyers_worries", "value", "customers_worries", "looking_around", "habit", "business_case", "expansion", "ecosystem", "advocacy"]);
const legal = (id: string, t: string) => mb.MEASURE_BY_ID.get(id)!.legal.includes(t);
ok("named legal on every scan type", ["scan_choice", "scan_find", "scan_term"].every((t) => legal("named", t) && legal("recommended", t) && legal("answers", t)));
ok("source measures legal on scan types", ["scan_find", "scan_term"].every((t) => legal("cites_any", t) && legal("cites", t) && legal("cites_site_of", t)));
ok("picked legal on scan_choice only", legal("picked", "scan_choice") && legal("share_of_picks", "scan_choice") && !legal("picked", "scan_find") && !legal("picked", "scan_term"));
ok("coded-field measures not legal on names-only", !legal("argues", "scan_find") && !legal("commit_rate", "scan_term"));
ok("tracker legality unchanged", legal("argues", "discovery") && legal("picked", "discovery") && !legal("picked", "criteria"));
ok("own-read measures legal on scan types", legal("names_own_piece", "scan_find") && legal("searched_own_site", "scan_term"));
ok("scan stages are blind", ["scan_choice", "scan_find", "scan_term"].every((s) => bc.BLIND_STAGES.has(s)));

/* ---------------- 7: own pieces and own-site searches ---------------- */
const assets = [{ name: "Annual Widget Report", forms: ["Widget Report", "AWR"] }, { name: "Widget Index", forms: [] }];
same("pieces named, any form, case-blind", own.piecesNamedIn("See the widget report from last year (awr).", assets), ["Annual Widget Report"]);
same("a trailing plural s counts", own.piecesNamedIn("The Widget Indexs and AWRs", assets), ["Annual Widget Report", "Widget Index"]);
same("token-bounded: no partial match", own.piecesNamedIn("A widgetindex, an awry plan", assets), []);
ok("site: filter on an own site", own.searchedOwnSite(["site:learn.example.com setup guide"], ["example.com"]));
ok("site: filter on another site", !own.searchedOwnSite(["site:other.com widget guide"], ["example.com"]));
ok("query naming the own site's main label", own.searchedOwnSite(["example widget pricing"], ["example.com"]));
ok("label as part of a word is not the site", !own.searchedOwnSite(["examples of widget pricing"], ["example.com"]));
ok("no own sites, no own searches", !own.searchedOwnSite(["site:example.com"], []));
same("nothing to read = null", own.computeOwnReads([{ id: "a", text: "x", queries: null }], [], ["example.com"]), null);
{
  const r = own.computeOwnReads([{ id: "a", text: "Widget Index", queries: ["site:example.com x"] }, { id: "b", text: "none", queries: null }], assets, ["example.com"])!;
  same("own reads", [r.pieces?.get("a"), r.pieces?.get("b"), r.searched.get("a"), r.searched.has("b")], [["Widget Index"], [], true, false]);
}

/* ---------------- 8: Scan structure rules ---------------- */
const findCell = { stage: "scan_find", angle: "generic" };
ok("scan_find has a structure", ss.stageStructure(findCell, "B")?.properties.length === 5);
ok("scan_choice has a structure", (ss.stageStructure({ stage: "scan_choice", angle: "generic" }, "B")?.properties.length ?? 0) > 0);
ok("scan_term has no structure", ss.stageStructure({ stage: "scan_term", angle: "generic" }, "B") === null);
ok("structure text names no brand", !JSON.stringify(ss.stageStructure(findCell, "Zzbrand")).includes("Zzbrand"));
const fx = JSON.parse(fs.readFileSync(ROOT + "/scripts/fixtures/scan_find_wordings_2026-12-07.json", "utf8")) as { seed: string; kept: string[]; edited: string[] }[];
let edits = 0, caught = 0, kept = 0;
const falsePos: string[] = [];
for (const c of fx) {
  for (const t of c.edited) { edits++; if (ss.structureStringFail(findCell, t, c.seed)?.clear) caught++; }
  for (const t of c.kept) { kept++; if (ss.structureStringFail(findCell, t, c.seed)) falsePos.push(t); }
}
same("the five hand edits", edits, 5);
same("every hand edit fails a string reading", caught, 5);
ok("no kept wording fails", falsePos.length === 0, falsePos.join(" | "));
same("kept wordings read", kept, 63);
ok("no seed, no Scan reading", ss.structureStringFail(findCell, "What's a solid source for research?") === null);
{
  const cmp = { stage: "comparison", angle: "Rival" };
  const t1 = "Would you pick Brand or Rival, or the other way around?";
  const t2 = "Which would you pick, Brand or Rival?";
  same("tracker stage ignores the seed argument", [ss.structureStringFail(cmp, t1, "seed"), ss.structureStringFail(cmp, t2, "seed")], [ss.structureStringFail(cmp, t1), ss.structureStringFail(cmp, t2)]);
}
ok("scan keep notes", typeof inst.STAGE_KEEP.scan_find === "string" && typeof inst.STAGE_KEEP.scan_choice === "string" && inst.STAGE_KEEP.scan_term === undefined);
ok("short terms are never reworded", inst.UNREWORDED_STAGES.has("scan_term"));
{
  const got = await inst.generatePhrasings({ brand: "B", category: "test widgets", competitors: [], audience: null, base: inst.SCAN_BASE, scenarios: [], cells: [{ stage: "scan_term", situation: null, angle: "generic", text: "test widgets" }], count: 10 });
  same("a short-term-only set returns empty with no call", got, [[]]);
}

/* ---------------- 9: predicates, menu, kind rule, profile request ---------------- */
{
  const menu = pk.stageMenuFor(cat1, [{ key: "discovery" }, { key: "criteria" }, { key: "use_case" }]);
  same("sample menu leaves out What to look for", [menu.offered.map((s: any) => s.key), menu.leftOut.map((s: any) => s.key)], [["discovery", "use_case"], ["criteria"]]);
  ok("left-out line given", menu.leftOut[0]?.why.length > 0);
  same("tracker menu unchanged", pk.stageMenuFor(tracker, [{ key: "criteria" }]).offered.map((s: any) => s.key), ["criteria"]);
}
const seeds = fx.map((c) => c.seed);
ok("kind rule: every 'where can I find' seed is a find", seeds.every((s) => kind.kindByRule(s) === "scan_find"), seeds.filter((s) => kind.kindByRule(s) !== "scan_find").join(" | "));
same("kind rule: a short term", kind.kindByRule("enterprise ai platforms"), "scan_term");
same("kind rule: asks what to get", kind.kindByRule("Which enterprise AI platforms should I look at?"), "scan_choice");
same("kind rule: undecided goes to the model", kind.kindByRule("Tell me about the history of widgets and their uses"), null);
same("profile request, no category = the brand alone", suggest.brandProfileUserContent("Brand T", null), "Brand T");
ok("profile request with category names it", suggest.brandProfileUserContent("Brand T", "test widgets").includes("test widgets"));

/* ---------------- 10: situations with several questions, groups and labels (2026-12-11) ---------------- */
{
  const ctxCell = { stage: "scan_context", angle: "generic" };
  ok("scan_context has a structure of five properties", ss.stageStructure(ctxCell, "B")?.properties.length === 5);
  ok("scan_context structure names no brand", !JSON.stringify(ss.stageStructure(ctxCell, "Zzbrand")).includes("Zzbrand"));
  const seed = "I'm the operations lead at a mid-size maker. Costs rose this year and we don't know why.";
  ok("a situation reworded as a question fails the string reading", ss.structureStringFail(ctxCell, "I run operations at a mid-size maker - why did our costs rise?", seed)?.property === 4);
  ok("a faithful situation rewording passes the string reading", ss.structureStringFail(ctxCell, "I lead operations at a mid-size maker, and our costs went up this year for reasons we can't pin down.", seed) === null);
  ok("scan_context keep note", typeof inst.STAGE_KEEP.scan_context === "string" && inst.STAGE_KEEP.scan_context.length > 0);
  ok("existing Scan readings unchanged by the new stage", ss.structureStringFail({ stage: "scan_find", angle: "generic" }, "Where can I find research?", "Where can I find research?") === null);
  ok("scan_context is blind and never a tracker stage", bc.BLIND_STAGES.has("scan_context"));
}
{
  const sc = await import(ROOT + "/src/lib/engine/scan_create.ts");
  const sw = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `We are a small team, take ${i + 2}.` }));
  const pair = (over: any = {}) => ({ group: "Role A", situation: "We are a small team.", situationWordings: sw(9), questions: [{ label: "Sources", text: "Where can I find research on it?", kind: "scan_find" }, { label: "Pick", text: "Which vendor should we pick?", kind: "scan_choice" }], ...over });
  const fams = sc.expandScanPairs([pair({ situationWordings: [...sw(8), { text: "  we are a SMALL team.  " }] })]);
  same("one family per question", fams.length, 2);
  same("seed = situation + one space + question", fams.map((f: any) => f.seed), ["We are a small team. Where can I find research on it?", "We are a small team. Which vendor should we pick?"]);
  ok("a wording equal to the situation (case-blind) is dropped once, for every question alike", fams.every((f: any) => f.wordings.length === 8));
  ok("questions verbatim on every wording", fams.every((f: any) => f.wordings.every((w: any) => w.text.endsWith(` ${f.pair.question}`))));
  same("identical situation order across a pair's questions", fams[0].wordings.map((w: any) => w.text.replace(/ Where can I find research on it\?$/, "")), fams[1].wordings.map((w: any) => w.text.replace(/ Which vendor should we pick\?$/, "")));
  same("kinds come from each question", fams.map((f: any) => f.kind), ["scan_find", "scan_choice"]);
  ok("labels and group carried", fams[0].label === "Sources" && fams[0].group === "Role A" && fams[0].pair.id === "p1");
  const refuse = (label: string, f: () => unknown) => {
    let msg = "";
    try { f(); } catch (e) { msg = e instanceof sc.ScanInputError ? "refused" : `other: ${String(e)}`; }
    ok(`refused: ${label}`, msg === "refused", msg);
  };
  refuse("no group name", () => sc.expandScanPairs([pair({ group: " " })]));
  refuse("a situation that asks", () => sc.expandScanPairs([pair({ situation: "Are we a small team?" })]));
  refuse("more than nine situation wordings", () => sc.expandScanPairs([pair({ situationWordings: sw(10) })]));
  refuse("no questions", () => sc.expandScanPairs([pair({ questions: [] })]));
  refuse("seven questions", () => sc.expandScanPairs([pair({ questions: Array.from({ length: 7 }, (_, i) => ({ label: `L${i}`, text: `Which vendor ${i}?`, kind: "scan_choice" })) })]));
  refuse("a repeated label", () => sc.expandScanPairs([pair({ questions: [{ label: "A", text: "Which one?", kind: "scan_choice" }, { label: " a ", text: "Which two?", kind: "scan_choice" }] })]));
  refuse("a missing label", () => sc.expandScanPairs([pair({ questions: [{ label: "", text: "Which one?", kind: "scan_choice" }] })]));
  refuse("a short term after a situation", () => sc.expandScanPairs([pair({ questions: [{ label: "T", text: "widgets", kind: "scan_term" }] })]));
  const loose = (seed: string, extra: any = {}) => ({ seed, kind: "scan_find", origin: "customer", wordings: [], ...extra });
  refuse("a missing larger group", () => sc.planScan({ prompts: [loose("Where can I find x?", { group: "G" })], groups: [{ name: "G", parent: "Nope" }], level2: [] }));
  refuse("two groups of one name", () => sc.planScan({ prompts: [], pairs: [pair()], groups: [{ name: "G" }, { name: "g" }] }));
  refuse("two larger groups of one name", () => sc.planScan({ prompts: [], pairs: [pair()], level2: [{ name: "F" }, { name: "F " }] }));
  refuse("a paired family colliding with a loose one", () => sc.planScan({ prompts: [loose("We are a small team. Which vendor should we pick?")], pairs: [pair()] }));
  refuse("a label twice in one group", () => sc.planScan({ prompts: [loose("Where can I find y?", { group: "Role A", label: "pick" })], pairs: [pair()] }));
  refuse("more than 80 families", () => sc.planScan({ prompts: Array.from({ length: 79 }, (_, i) => loose(`Where can I find item ${i}?`)), pairs: [pair()] }));
  const plan = sc.planScan({ prompts: [loose("Where can I find y?", { group: "role a", label: "Other" }), loose("Where can I find z?")], pairs: [pair()], groups: [{ name: "Role A", parent: "Fn" }, { name: "Unused" }], level2: [{ name: "Fn" }, { name: "Empty" }] });
  same("groups resolved case-blind; empty groups left out", plan.groups, [{ id: "l2_1", name: "Fn", level: 2, parent: null }, { id: "l1_1", name: "Role A", level: 1, parent: "l2_1" }]);
  const rec = sc.scanSetupRecord(plan.prompts, plan.groups);
  ok("version 2 record: group ids, labels and pairs", rec.version === 2 && rec.prompts[0].group === "l1_1" && rec.prompts[1].group === null && rec.prompts[2].pair?.situation === "We are a small team." && rec.prompts[2].label === "Sources");
  ok("pair joined text never taken from the client: the joined seed is built server-side", rec.prompts[2].seed === "We are a small team. Where can I find research on it?");
  // Version 1 stays byte-identical when nothing is grouped, labelled or paired.
  const flat = sc.cleanScanPrompts([{ seed: "Where can I find x?", kind: "scan_find", origin: "customer", wordings: [{ text: "Where is x?" }] }, { seed: "x trends", kind: "scan_term", origin: "engine" }]);
  same("a flat record is version 1, as before", JSON.stringify(sc.scanSetupRecord(flat)), JSON.stringify({ kind: "scan", version: 1, prompts: [{ seed: "Where can I find x?", kind: "scan_find", kindSuggested: null, origin: "customer", repeats: null, wordings: [{ text: "Where is x?" }] }, { seed: "x trends", kind: "scan_term", kindSuggested: null, origin: "engine", repeats: 5, wordings: [] }] }));
  same("blank group and label inputs keep version 1", sc.scanSetupRecord(flat.map((p: any) => ({ ...p, group: " ", label: "" }))).version, 1);
  // createScan on the fresh store: a paired Scan's intents and prompts.
  const made = await sc.createScan({ name: "Paired", brand: "Brand P", category: "test widgets", competitors: [], userId: null, engines: ["claude-sonnet-5"], searchCap: null, prompts: [], pairs: [pair()], assets: [], ownSites: [], dictionary: sc.bareDictionary });
  const its = await store.listIntents(made.id);
  const ps = await store.listPrompts(made.id);
  same("paired create: two intents of the question kinds", its.map((i: any) => [i.stage, i.text]), [["scan_find", "We are a small team. Where can I find research on it?"], ["scan_choice", "We are a small team. Which vendor should we pick?"]]);
  same("paired create: ten prompts per family", its.map((i: any) => ps.filter((p: any) => p.intent_id === i.id).length), [10, 10]);
  ok("paired create: record version 2", JSON.parse((await store.getSetupDecision(made.id))!).version === 2);
  let badCreate = "";
  try {
    await sc.createScan({ name: "Bad", brand: "Brand Q", category: "test widgets", competitors: [], userId: null, engines: ["claude-sonnet-5"], searchCap: null, prompts: [], pairs: [pair({ group: "" })], assets: [], ownSites: [], dictionary: sc.bareDictionary });
  } catch (e) {
    badCreate = e instanceof sc.ScanInputError ? "refused" : String(e);
  }
  ok("a refused create writes no project", badCreate === "refused" && !(await store.listProjects()).some((p: any) => p.brand === "Brand Q"), badCreate);
}

// 10. Reopening a Scan in setup (2026-12-11): the form rebuilt from the store plans back to the same prompts and an
// equivalent record, and an edit replaces the Scan in place.
{
  const sc = await import(ROOT + "/src/lib/engine/scan_create.ts");
  const se = await import(ROOT + "/src/lib/engine/scan_edit.ts");
  // The record with group ids read as names (ids are positional and may renumber).
  const norm = (rec: any) => {
    const nameOf = new Map((rec.groups ?? []).map((g: any) => [g.id, g.name]));
    return {
      version: rec.version,
      groups: (rec.groups ?? []).map((g: any) => ({ name: g.name, level: g.level, parent: g.parent ? nameOf.get(g.parent) : null })),
      prompts: rec.prompts.map((p: any) => ({ ...p, group: p.group ? nameOf.get(p.group) : p.group ?? undefined, pair: p.pair ? { ...p.pair, id: undefined } : p.pair })),
    };
  };
  const famTexts = (ps: any[]) => ps.map((p: any) => [p.kind, p.seed, (p.wordings ?? []).map((w: any) => [w.text, w.asker ?? null])]);
  const storedTexts = async (id: string) => {
    const its = (await store.listIntents(id)).sort((a: any, b: any) => a.seq - b.seq);
    const ps = await store.listPrompts(id);
    return its.map((i: any) => [i.stage, i.text, ps.filter((p: any) => p.intent_id === i.id).map((p: any) => p.text)]);
  };
  const sw = (n: number, tag: string) => Array.from({ length: n }, (_, k) => ({ text: `${tag} wording ${k + 1}.`, asker: k % 2 ? "a buyer" : null }));
  const input: any = {
    name: "Edit me",
    brand: "Brand E",
    category: "test widgets",
    competitors: ["Rival One", "Rival Two"],
    audience: "small teams",
    userId: null,
    engines: ["claude-sonnet-5"],
    searchCap: 0,
    prompts: [
      { seed: "Which widget should I buy?", kind: "scan_choice", kindSuggested: "scan_choice", origin: "engine", wordings: [{ text: "What widget is best?", asker: "a buyer" }, { text: "Best widget to get?", asker: null, engineText: "Top widget to get?", edited: true }], group: "Loose group", label: "Pick" },
      { seed: "widget trends", kind: "scan_term", kindSuggested: "scan_find", origin: "customer", repeats: 7 },
      { seed: "Where do I read about widgets?", kind: "scan_find", origin: "customer", wordings: [] },
    ],
    pairs: [
      { group: "Role A", situation: "We are a small team.", situationWordings: [...sw(7, "A"), { text: "Edited A.", asker: null, engineText: "Engine A.", edited: true }], origin: "engine", questions: [{ label: "Sources", text: "Where can I find research on it?", kind: "scan_find", kindSuggested: "scan_find" }, { label: "Pick", text: "Which vendor should we pick?", kind: "scan_choice" }] },
      { group: "Role B", situation: "I run a large shop.", situationWordings: sw(9, "B"), questions: [{ label: "Sources", text: "Where can I find research on it?", kind: "scan_find" }] },
    ],
    groups: [{ name: "Role A", parent: "Buyers" }, { name: "Role B", parent: "Buyers" }],
    level2: [{ name: "Buyers" }],
    assets: [{ name: "Widget Index", forms: ["the index"] }],
    ownSites: ["https://www.brand-e.example/about", "brand-e-blog.example"],
    dictionary: sc.bareDictionary,
  };
  const made = await sc.createScan(input);
  const planned = sc.planScanInput(input);
  const project = await store.getProject(made.id);
  const form = await se.loadScanForm(project);
  ok("edit form: project fields", form.name === "Edit me" && form.brand === "Brand E" && form.category === "test widgets" && form.audience === "small teams" && form.searchCap === 0 && JSON.stringify(form.competitors) === JSON.stringify(["Rival One", "Rival Two"]) && JSON.stringify(form.engines) === JSON.stringify(project.engine_set));
  same("edit form: pieces", form.assets, [{ name: "Widget Index", forms: ["the index"] }]);
  same("edit form: own sites", [...form.ownSites].sort(), ["brand-e-blog.example", "brand-e.example"]);
  same("edit form: two situations, their questions and wordings", form.pairs.map((p: any) => [p.group, p.situation, p.situationWordings.length, p.questions.map((q: any) => q.label)]), [["Role A", "We are a small team.", 8, ["Sources", "Pick"]], ["Role B", "I run a large shop.", 9, ["Sources"]]]);
  same("edit form: an edited situation wording keeps the engine's wording", form.pairs[0].situationWordings[7], { text: "Edited A.", asker: null, engineText: "Engine A.", edited: true });
  same("edit form: groups and larger groups", [form.groups, form.level2], [[{ name: "Role A", parent: "Buyers" }, { name: "Role B", parent: "Buyers" }, { name: "Loose group", parent: null }], [{ name: "Buyers" }]]);
  const replanned = sc.planScanInput(form);
  same("round trip: same prompts, same order, same wordings", famTexts(replanned.prompts), famTexts(planned.prompts));
  same("round trip: equivalent setup record", norm(sc.scanSetupRecord(replanned.prompts, replanned.groups)), norm(JSON.parse((await store.getSetupDecision(made.id))!)));

  // Version 1 (nothing grouped, labelled or paired) round-trips too, through the plain path.
  const flatIn: any = { ...input, name: "Flat", brand: "Brand F", prompts: input.prompts.map((p: any) => ({ ...p, group: null, label: null })), pairs: [], groups: [], level2: [], ownSites: [] };
  const flat = await sc.createScan(flatIn);
  ok("version 1 stored for a flat Scan", JSON.parse((await store.getSetupDecision(flat.id))!).version === 1);
  const flatForm = await se.loadScanForm(await store.getProject(flat.id));
  same("version 1 round trip: prompts", famTexts(sc.planScanInput(flatForm).prompts), famTexts(sc.planScanInput(flatIn).prompts));
  same("version 1 round trip: record", JSON.stringify(sc.scanSetupRecord(sc.planScanInput(flatForm).prompts)), (await store.getSetupDecision(flat.id))!);

  // No record: each stored family is an ordinary prompt with its stored wordings.
  const fb = se.scanFormInput({ project, record: null, intents: await store.listIntents(made.id), prompts: await store.listPrompts(made.id), assets: [], ownSites: [] });
  same("no record: every stored family comes back as a prompt", fb.prompts.map((p: any) => [p.kind, p.seed, p.wordings.length]), (await storedTexts(made.id)).map(([k, t, ps]: any) => [k, t, k === "scan_term" ? 0 : ps.length - 1]));

  // The edit: replaces in place, keeps the dictionary, adds a bare entry for a new rival, moves the own sites.
  const dictBefore = await store.getDictionary(made.id);
  const edited: any = { ...form, name: "Edited", competitors: ["Rival One", "Rival Three"], searchCap: null, prompts: form.prompts.slice(1), pairs: [form.pairs[0]], assets: [], ownSites: ["brand-e.example", "new-site.example"] };
  await se.updateScan(project, edited);
  const after = await store.getProject(made.id);
  ok("edit: same project, fields replaced", after.id === made.id && after.name === "Edited" && after.search_cap === null && JSON.stringify(after.competitors) === JSON.stringify(["Rival One", "Rival Three"]));
  const ep = sc.planScanInput(edited);
  same("edit: stored prompts are the edited ones, none doubled", await storedTexts(made.id), ep.prompts.map((p: any) => [p.kind, p.seed, [p.seed, ...(p.wordings ?? []).map((w: any) => w.text)]]));
  const dictAfter = await store.getDictionary(made.id);
  ok("edit: every dictionary entry kept, by id", dictBefore.every((e: any) => dictAfter.some((x: any) => x.id === e.id && x.canonical === e.canonical)));
  ok("edit: a bare entry for the new rival only", dictAfter.length === dictBefore.length + 1 && dictAfter.some((e: any) => e.canonical === "Rival Three" && e.aliases.length === 0));
  same("edit: own sites replaced", [...(await se.loadScanForm(after)).ownSites].sort(), ["brand-e.example", "new-site.example"]);
  ok("edit: pieces cleared", (await store.getOwnAssets(made.id)) === null);
  same("edit: record rewritten", norm(JSON.parse((await store.getSetupDecision(made.id))!)), norm(sc.scanSetupRecord(ep.prompts, ep.groups)));
  // A brand rename keeps the old entry and moves the own sites to the new one.
  await se.updateScan(after, { ...edited, brand: "Brand E2" });
  const renamed = await store.getProject(made.id);
  const d2 = await store.getDictionary(made.id);
  ok("rename: brand stored, old entry kept, new bare entry", renamed.brand === "Brand E2" && d2.some((e: any) => e.canonical === "Brand E") && d2.some((e: any) => e.canonical === "Brand E2"));
  same("rename: own sites follow the brand", [...(await se.loadScanForm(renamed)).ownSites].sort(), ["brand-e.example", "new-site.example"]);
  const owners = JSON.parse((await store.getSiteOwners(made.id))!);
  const oldId = d2.find((e: any) => e.canonical === "Brand E").id;
  ok("rename: the old brand owns none of them", Object.values(owners).every((r: any) => !r.owners.includes(oldId)));

  // 11. Reworded questions and closing lines (2026-12-11 ruling): question wording j and closing wording j are matched
  // one to one with situation wording j; with neither, everything is exactly as before.
  {
    const base = { group: "Role R", situation: "We run a mid-size shop.", situationWordings: sw(9, "R"), questions: [{ label: "Pick", text: "Which vendor should we pick?", kind: "scan_choice" }] };
    const plainFam = sc.expandScanPairs([base]);
    const emptyFam = sc.expandScanPairs([{ ...base, questions: [{ ...base.questions[0], wordings: [], closing: "  ", closingWordings: [] }] }]);
    same("no question wordings, no closing: families byte-identical", JSON.stringify(emptyFam), JSON.stringify(plainFam));
    same("no question wordings, no closing: record byte-identical", JSON.stringify(sc.scanSetupRecord(emptyFam)), JSON.stringify(sc.scanSetupRecord(plainFam)));
    same("pair record keeps only its four fields when none is used", Object.keys(plainFam[0].pair), ["id", "situation", "question", "situationWordings"]);
    const qw = Array.from({ length: 9 }, (_, k) => `Which vendor fits us best, take ${k + 2}?`);
    const cw = Array.from({ length: 9 }, (_, k) => `Answer briefly, take ${k + 2}.`);
    const one = sc.expandScanPairs([{ ...base, questions: [{ ...base.questions[0], wordings: qw, closing: "Answer briefly." }] }])[0];
    same("reworded question: first prompt = original situation + question + closing", one.seed, "We run a mid-size shop. Which vendor should we pick? Answer briefly.");
    same("reworded question: prompt j joins situation wording j, question wording j and the closing", one.wordings.map((w: any) => w.text), sw(9, "R").map((w, k) => `${w.text} ${qw[k]} Answer briefly.`));
    same("record keeps question wordings and closing", [one.pair.questionWordings, one.pair.closing, one.pair.closingWordings], [qw, "Answer briefly.", undefined]);
    const two = sc.expandScanPairs([{ ...base, questions: [{ ...base.questions[0], closing: "Answer briefly.", closingWordings: cw }] }])[0];
    same("closing wordings without question wordings: the question stays, the closing varies", two.wordings.map((w: any) => w.text), sw(9, "R").map((w, k) => `${w.text} Which vendor should we pick? ${cw[k]}`));
    const plainClose = sc.expandScanPairs([{ ...base, questions: [{ ...base.questions[0], closing: "Answer briefly." }] }])[0];
    ok("a closing with no wordings is appended to every prompt", [plainClose.seed, ...plainClose.wordings.map((w: any) => w.text)].every((t: string) => t.endsWith(" Which vendor should we pick? Answer briefly.")));
    same("scanPairPrompts gives the stored prompts", sc.scanPairPrompts({ situation: base.situation, situationWordings: base.situationWordings.map((w) => w.text), question: "Which vendor should we pick?", questionWordings: qw, closing: "Answer briefly." }), [one.seed, ...one.wordings.map((w: any) => w.text)]);
    // A situation wording dropped as a repeat drops the question wording at the same place.
    const dup = sc.expandScanPairs([{ ...base, situationWordings: [...sw(8, "R"), { text: " we run a MID-SIZE shop. " }], questions: [{ ...base.questions[0], wordings: [...qw.slice(0, 8), "Dropped with its situation?"] }] }])[0];
    ok("a dropped situation wording drops the matching question wording", dup.wordings.length === 8 && dup.pair.questionWordings.length === 8 && !dup.wordings.some((w: any) => w.text.includes("Dropped")));
    const refuse2 = (label: string, f: () => unknown) => {
      let msg = "";
      try { f(); } catch (e) { msg = e instanceof sc.ScanInputError ? "refused" : `other: ${String(e)}`; }
      ok(`refused: ${label}`, msg === "refused", msg);
    };
    refuse2("question wordings of the wrong count", () => sc.expandScanPairs([{ ...base, questions: [{ ...base.questions[0], wordings: qw.slice(1) }] }]));
    refuse2("closing wordings of the wrong count", () => sc.expandScanPairs([{ ...base, questions: [{ ...base.questions[0], closing: "Answer briefly.", closingWordings: cw.slice(1) }] }]));
    refuse2("closing wordings with no closing line", () => sc.expandScanPairs([{ ...base, questions: [{ ...base.questions[0], closingWordings: cw }] }]));
    refuse2("an empty question wording", () => sc.expandScanPairs([{ ...base, questions: [{ ...base.questions[0], wordings: [...qw.slice(0, 8), "  "] }] }]));
    let msg = "";
    try { sc.expandScanPairs([{ ...base, questions: [{ ...base.questions[0], wordings: qw.slice(2) }] }]); } catch (e) { msg = String((e as Error).message); }
    ok("the count refusal names the question and the situation's group", msg.includes('"Pick"') && msg.includes('"Role R"') && msg.includes("7") && msg.includes("9"), msg);

    // Round trip through the store: a situation whose questions have wordings and closings, with an edited situation
    // wording.
    const rwIn: any = {
      name: "Reworded",
      brand: "Brand W",
      category: "test widgets",
      competitors: [],
      audience: null,
      userId: null,
      engines: ["claude-sonnet-5"],
      searchCap: null,
      prompts: [],
      pairs: [
        {
          group: "Role W",
          situation: "We run a mid-size shop.",
          situationWordings: [...sw(8, "W"), { text: "Edited W.", asker: null, engineText: "Engine W.", edited: true }],
          origin: "engine",
          questions: [
            { label: "Pick", text: "Which vendor should we pick?", kind: "scan_choice", wordings: qw, closing: "Answer briefly.", closingWordings: cw },
            { label: "Sources", text: "Where can I find research on it?", kind: "scan_find", closing: "List sources." },
            { label: "Plain", text: "Which tool should we try first?", kind: "scan_choice" },
          ],
        },
      ],
      groups: [],
      level2: [],
      assets: [],
      ownSites: [],
      dictionary: sc.bareDictionary,
    };
    const rw = await sc.createScan(rwIn);
    const rwPlan = sc.planScanInput(rwIn);
    same("reworded create: stored prompts are the one-to-one joins", await storedTexts(rw.id), rwPlan.prompts.map((p: any) => [p.kind, p.seed, [p.seed, ...p.wordings.map((w: any) => w.text)]]));
    ok("reworded create: the edited situation wording's engine text carries the same tail", rwPlan.prompts[0].wordings[8].engineText === `Engine W. ${qw[8]} ${cw[8]}`);
    const rwForm = await se.loadScanForm(await store.getProject(rw.id));
    same("reworded form: questions with their wordings and closings", rwForm.pairs[0].questions.map((q: any) => [q.label, q.wordings ?? null, q.closing ?? null, q.closingWordings ?? null]), [["Pick", qw, "Answer briefly.", cw], ["Sources", null, "List sources.", null], ["Plain", null, null, null]]);
    same("reworded form: the edited situation wording comes back clean", rwForm.pairs[0].situationWordings[8], { text: "Edited W.", asker: null, engineText: "Engine W.", edited: true });
    const rwRe = sc.planScanInput(rwForm);
    same("reworded round trip: same prompts in the same order", famTexts(rwRe.prompts), famTexts(rwPlan.prompts));
    same("reworded round trip: equivalent record", norm(sc.scanSetupRecord(rwRe.prompts, rwRe.groups)), norm(JSON.parse((await store.getSetupDecision(rw.id))!)));
    await se.updateScan(await store.getProject(rw.id), rwForm);
    same("reworded save unchanged: stored prompts identical", await storedTexts(rw.id), rwPlan.prompts.map((p: any) => [p.kind, p.seed, [p.seed, ...p.wordings.map((w: any) => w.text)]]));
  }

  // 12. A situation's own category and rivals, and the rivals for every situation (2026-12-11, the Scan setup screen):
  // stored on the group and the record, the project's rivals in order, round trips; with none of it, unchanged.
  {
    const st = await import(ROOT + "/src/app/scan/new/scan_state.ts");
    const grp = (rec: any) => (rec.groups ?? []).map((g: any) => [g.name, g.category ?? null, g.rivals ?? null]);
    const two = (extra: any) => ({
      name: "Extras",
      brand: "Brand X",
      category: "AI tools",
      competitors: ["Old Rival"],
      audience: null,
      userId: null,
      engines: ["claude-sonnet-5"],
      searchCap: null,
      prompts: [],
      pairs: [
        { group: "CFO", situation: "I run finance.", situationWordings: sw(9, "F"), questions: [{ label: "Pick", text: "Which tool tracks AI value?", kind: "scan_choice" }], ...(extra.a ?? {}) },
        { group: "CHRO", situation: "I run people.", situationWordings: sw(9, "H"), questions: [{ label: "Pick", text: "Which training should we buy?", kind: "scan_choice" }], ...(extra.b ?? {}) },
      ],
      groups: [],
      level2: [],
      assets: [],
      ownSites: [],
      dictionary: sc.bareDictionary,
      ...(extra.top ?? {}),
    });
    // None used: everyRivals alone changes nothing - the rivals are `competitors`, the record as before.
    const plainIn: any = two({});
    const plainEvery: any = two({ top: { everyRivals: ["Something Else"] } });
    same("no extras: rivals are the competitors as given", sc.scanCompetitorList(plainEvery), ["Old Rival"]);
    same("no extras: record byte-identical with or without everyRivals", JSON.stringify(sc.scanSetupRecord(sc.planScanInput(plainEvery).prompts, sc.planScanInput(plainEvery).groups, sc.planScanInput(plainEvery).everyRivals)), JSON.stringify(sc.scanSetupRecord(sc.planScanInput(plainIn).prompts, sc.planScanInput(plainIn).groups)));
    ok("no extras: no rivals on the record or its groups", !("rivals" in sc.scanSetupRecord(sc.planScanInput(plainEvery).prompts, sc.planScanInput(plainEvery).groups, sc.planScanInput(plainEvery).everyRivals)) && grp(sc.scanSetupRecord(sc.planScanInput(plainIn).prompts, sc.planScanInput(plainIn).groups)).every((g: any) => g[1] === null && g[2] === null));
    same("no extras: families identical", famTexts(sc.planScanInput(plainEvery).prompts), famTexts(sc.planScanInput(plainIn).prompts));

    // Used: per-situation category and rivals, rivals for every situation; the union in order, first spelling wins.
    const xIn: any = two({
      a: { category: "AI value measurement", rivals: ["Deloitte", "McKinsey", "openai"] },
      b: { rivals: ["IBM", "deloitte", "Google"] },
      top: { everyRivals: ["OpenAI", "Google"] },
    });
    same("extras: project rivals = every-situation rivals, then each situation's, no repeats", sc.scanCompetitorList(xIn), ["OpenAI", "Google", "Deloitte", "McKinsey", "IBM"]);
    const xPlan = sc.planScanInput(xIn);
    same("extras: families unchanged by the extras", famTexts(xPlan.prompts), famTexts(sc.planScanInput(plainIn).prompts));
    const xRec = sc.scanSetupRecord(xPlan.prompts, xPlan.groups, xPlan.everyRivals);
    same("extras: groups carry category and rivals only when given", grp(xRec), [["CFO", "AI value measurement", ["Deloitte", "McKinsey", "openai"]], ["CHRO", null, ["IBM", "deloitte", "Google"]]]);
    same("extras: the record keeps the rivals for every situation", xRec.rivals, ["OpenAI", "Google"]);
    // A category alone (no rivals anywhere) still keeps the record's rivals, so the form reads back right.
    const catOnly: any = two({ a: { category: "Finance AI" }, top: { everyRivals: ["Old Rival"] } });
    const cp = sc.planScanInput(catOnly);
    same("category only: record rivals written", sc.scanSetupRecord(cp.prompts, cp.groups, cp.everyRivals).rivals, ["Old Rival"]);
    same("category only: project rivals are the every-situation rivals", sc.scanCompetitorList(catOnly), ["Old Rival"]);

    // Through the store: create, read the form back, save it unchanged.
    const made = await sc.createScan(xIn);
    const proj = await store.getProject(made.id);
    same("extras create: project rivals stored in order", proj.competitors, ["OpenAI", "Google", "Deloitte", "McKinsey", "IBM"]);
    same("extras create: a dictionary entry for every rival", (await store.getDictionary(made.id)).map((e: any) => e.canonical).sort(), ["Brand X", "Deloitte", "Google", "IBM", "McKinsey", "OpenAI"]);
    const xForm = await se.loadScanForm(proj);
    same("extras form: rivals for every situation", xForm.everyRivals, ["OpenAI", "Google"]);
    same("extras form: each situation's category and rivals", xForm.pairs.map((p: any) => [p.group, p.category ?? null, p.rivals ?? null]), [["CFO", "AI value measurement", ["Deloitte", "McKinsey", "openai"]], ["CHRO", null, ["IBM", "deloitte", "Google"]]]);
    const before = await store.getSetupDecision(made.id);
    const dictBefore = await store.getDictionary(made.id);
    await se.updateScan(proj, xForm);
    same("extras save unchanged: record byte-identical", await store.getSetupDecision(made.id), before);
    same("extras save unchanged: rivals unchanged", (await store.getProject(made.id)).competitors, proj.competitors);
    same("extras save unchanged: dictionary unchanged", (await store.getDictionary(made.id)).map((e: any) => [e.id, e.canonical]), dictBefore.map((e: any) => [e.id, e.canonical]));
    // An edit that adds a rival to one situation: a bare entry for it, nothing deleted.
    const added: any = { ...xForm, pairs: xForm.pairs.map((p: any, i: number) => (i === 1 ? { ...p, rivals: [...p.rivals, "Anthropic"] } : p)) };
    await se.updateScan(await store.getProject(made.id), added);
    same("extras edit: the new rival joins the end of the list", (await store.getProject(made.id)).competitors, ["OpenAI", "Google", "Deloitte", "McKinsey", "IBM", "Anthropic"]);
    const dAfter = await store.getDictionary(made.id);
    ok("extras edit: a bare entry for the new rival, every old entry kept", dAfter.length === dictBefore.length + 1 && dAfter.some((e: any) => e.canonical === "Anthropic" && e.aliases.length === 0) && dictBefore.every((e: any) => dAfter.some((x: any) => x.id === e.id)));

    // A legacy record (no extras) reads every project rival as a rival for every situation, no per-situation ones.
    const legacy = await sc.createScan(plainIn);
    const lForm = await se.loadScanForm(await store.getProject(legacy.id));
    same("legacy form: every project rival is a rival for every situation", lForm.everyRivals, ["Old Rival"]);
    ok("legacy form: no per-situation category or rivals", lForm.pairs.every((p: any) => p.category === undefined && p.rivals === undefined));

    // The setup screen's state: a stored form round-trips through it to the same body the form would send.
    const viaState = (form: any) => {
      const body: any = st.toBody(st.fromForm(form));
      return { ...form, ...body, name: body.name ?? form.name, audience: body.audience ?? null };
    };
    for (const [label, form] of [["extras", xForm], ["legacy", lForm], ["grouped", await se.loadScanForm(await store.getProject(made.id))]] as [string, any][]) {
      const b = viaState(form);
      const p1 = sc.planScanInput(form);
      const p2 = sc.planScanInput(b);
      same(`screen state ${label}: same prompts`, famTexts(p2.prompts), famTexts(p1.prompts));
      same(`screen state ${label}: same record`, JSON.stringify(sc.scanSetupRecord(p2.prompts, p2.groups, p2.everyRivals)), JSON.stringify(sc.scanSetupRecord(p1.prompts, p1.groups, p1.everyRivals)));
      same(`screen state ${label}: same rivals`, sc.scanCompetitorList(b), sc.scanCompetitorList(form));
    }
    // The section 10 and 11 Scans (loose prompts, groups with larger groups, reworded questions, closings).
    const all = await store.listProjects();
    const scans = all.filter((x: any) => x.kind === "scan");
    ok("screen state: the stored Scans checked include grouped, flat, reworded and extras ones", scans.length >= 5 && ["Edited", "Flat", "Reworded", "Extras"].every((n) => scans.some((x: any) => x.name === n)), scans.map((x: any) => x.name).join(", "));
    for (const pj of scans) {
      const form = await se.loadScanForm(pj);
      const b = viaState(form);
      const p1 = sc.planScanInput(form);
      const p2 = sc.planScanInput(b);
      same(`screen state "${pj.name}": same prompts`, famTexts(p2.prompts), famTexts(p1.prompts));
      same(`screen state "${pj.name}": same record`, JSON.stringify(sc.scanSetupRecord(p2.prompts, p2.groups, p2.everyRivals)), JSON.stringify(sc.scanSetupRecord(p1.prompts, p1.groups, p1.everyRivals)));
    }
    // The preview reads exactly the stored prompt.
    const rwForm = await se.loadScanForm(all.find((x: any) => x.name === "Reworded"));
    const rs = st.fromForm(rwForm);
    const sit = rs.sits[0];
    const stored = sc.planScanInput(rwForm).prompts;
    let match = 0;
    rs.cols.forEach((col: any, qi: number) => {
      const fam = stored[qi];
      const texts = [fam.seed, ...fam.wordings.map((w: any) => w.text)];
      texts.forEach((t: string, n: number) => {
        const p = st.promptParts(rs, sit, col, n);
        if ([p.sit, p.q, p.c].filter(Boolean).join(" ") === t) match++;
      });
    });
    same("preview: every prompt part joins to the stored prompt", match, 30);
    // The screen's checks: a Paraphrase question short of its situation's wordings blocks the wordings step.
    const blocked = st.fromForm(rwForm);
    const pick = blocked.cols.find((c: any) => c.label === "Pick");
    blocked.cells[blocked.sits[0].uid][pick.uid].wordings = blocked.cells[blocked.sits[0].uid][pick.uid].wordings.slice(1);
    ok("check: a short Paraphrase question blocks the wordings step", /has 9 wordings; its situation has 10/.test(st.stepProblem(blocked, 3) ?? ""), String(st.stepProblem(blocked, 3)));
    blocked.cells[blocked.sits[0].uid][pick.uid].qPara = false;
    ok("check: switched to Same it needs nothing", st.stepProblem(blocked, 3) === null, String(st.stepProblem(blocked, 3)));
  }
}

fs.rmSync(tmp, { recursive: true, force: true });
if (failures.length) {
  console.log(`FAIL ${failures.length} of ${checks} checks:`);
  for (const f of failures) console.log("  - " + f);
  process.exit(1);
}
console.log(`PASS sample/scan foundation: ${checks} checks`);
