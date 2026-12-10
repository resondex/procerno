/* eslint-disable @typescript-eslint/no-explicit-any -- a test over saved vendor replies and store rows */
/**
 * Search-page capture (2026-12-10), zero spend: real vendor replies saved on 2026-12-10
 * (scripts/fixtures/search_probe_replies.json - cut from ~/Documents/procerno_eval/search_probe_2026-12-10/raw.json,
 * every encrypted_content / encrypted_index / signature and every reasoning payload stripped) and a fresh temporary
 * sqlite store (never the test copy, never live), every model key blank, no request sent. Checks:
 *
 *  1. the OpenAI search body asks for the pages (include web_search_call.action.sources), live and batch;
 *  2. pages parsed from each vendor's reply: per search, the count and the first and last url match what the raw
 *     reply holds; OpenAI opened pages filed under the latest search; a reply to a request without include has no
 *     pages; a Claude reply that did not search has none; queries still parse;
 *  3. Claude's cited passages: storedText.slice(start, end) is exactly the text block the citation sits on, in the
 *     text as the batch path (and the live path - same join) stores it;
 *  4. storage round trip: an answer written with pages and passages reads back by run; a replace swaps them; a replace
 *     without them keeps them; deleting the run (and the project) empties both tables;
 *  5. the responses row is the same with or without pages, and neither store's run revision reads the new tables.
 *
 *   npx tsx scripts/search_capture_test.mts     (in scripts/check_all.sh as "searchpages")
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const ROOT = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "procerno-searchpages-"));
process.env.DATABASE_URL = "";
process.env.SQLITE_PATH = path.join(tmp, "fresh.db");
for (const k of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "XAI_API_KEY", "PERPLEXITY_API_KEY", "FIREWORKS_API_KEY"]) process.env[k] = "";

const { store } = await import(ROOT + "/src/lib/store/index.ts");
const sr = await import(ROOT + "/src/lib/engine/search_requests.ts");
const batch = await import(ROOT + "/src/lib/engine/batch.ts");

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
    failures.push(`${label} - got ${JSON.stringify(a)?.slice(0, 300)} want ${JSON.stringify(b)?.slice(0, 300)}`);
  }
};

const replies = JSON.parse(fs.readFileSync(ROOT + "/scripts/fixtures/search_probe_replies.json", "utf8")) as { name: string; engine: string; request: any; json: any }[];
const R = (name: string) => {
  const r = replies.find((x) => x.name === name);
  if (!r) throw new Error(`fixture reply missing: ${name}`);
  return r.json;
};
ok("fixture holds nothing encrypted", !JSON.stringify(replies).includes("encrypted") && !JSON.stringify(replies).includes("signature"));

/* ---------------- 1: the OpenAI request asks for the pages ---------------- */
const INC = ["web_search_call.action.sources"];
same("openai body includes action sources (default cap)", sr.openaiSearchBody("m", "q", null).include, INC);
same("openai body includes action sources (no cap)", sr.openaiSearchBody("m", "q", 0).include, INC);
same("openai batch body includes action sources", (batch.openaiBatchBody("m", "/v1/responses", "q", null) as any).include, INC);
ok("openai chat batch body has no include", !("include" in (batch.openaiBatchBody("m", "/v1/chat/completions", "q", null) as any)));
same("the saved probe request with sources is the body we now send", sr.openaiSearchBody(replies[0].request.model, replies[0].request.input, null), replies[0].request);
same("anthropic tool unchanged", sr.anthropicWebSearchTool(null), { type: "web_search_20250305", name: "web_search", max_uses: 3 });

/* ---------------- 2: pages per vendor, against the raw reply ---------------- */
type Page = { search: number; pos: number; kind: string; url: string; title: string | null; date: string | null; snippet: string | null };
const bySearch = (pages: Page[] | null, kind = "returned") => {
  const m = new Map<number, Page[]>();
  for (const p of pages ?? []) if (p.kind === kind) (m.get(p.search) ?? m.set(p.search, []).get(p.search)!).push(p);
  return m;
};

// OpenAI: the raw reply's search actions and their sources, read directly.
for (const name of ["openai_search_and_open_page", "openai_find_in_page"]) {
  const out = R(name).output as any[];
  const raw = out.filter((o) => o.type === "web_search_call" && o.action?.type === "search").map((o) => (o.action.sources ?? []).map((s: any) => s.url));
  const pages = sr.searchPagesFromResponses(out) as Page[] | null;
  const got = bySearch(pages);
  raw.forEach((urls: string[], i: number) => {
    const g = got.get(i) ?? [];
    same(`${name} search ${i} page count`, g.length, urls.length);
    same(`${name} search ${i} first url`, g[0]?.url, urls[0]);
    same(`${name} search ${i} last url`, g[g.length - 1]?.url, urls[urls.length - 1]);
    same(`${name} search ${i} pos runs 0..n-1`, g.map((p) => p.pos), urls.map((_, k) => k));
  });
  // Opened pages: each non-search action's url, under the latest search before it.
  let s = -1;
  const wantOpened: { search: number; url: string }[] = [];
  for (const o of out) {
    if (o.type !== "web_search_call") continue;
    if (o.action?.type === "search") s++;
    else if (o.action?.url) wantOpened.push({ search: Math.max(0, s), url: o.action.url });
  }
  ok(`${name} has an opened page`, wantOpened.length > 0);
  same(`${name} opened pages`, (pages ?? []).filter((p) => p.kind === "opened").map((p) => ({ search: p.search, url: p.url })), wantOpened);
  for (const o of (pages ?? []).filter((p) => p.kind === "opened")) {
    same(`${name} opened page continues its search's pos`, o.pos, (got.get(o.search)?.length ?? 0) + (pages ?? []).filter((p) => p.kind === "opened" && p.search === o.search && p.pos < o.pos).length);
  }
  ok(`${name} queries still parse`, (sr.searchQueriesFromResponses(out) ?? []).length > 0);
  const ext = batch.extractOpenAiResponses({ output: out, status: "completed" });
  same(`${name} batch extract carries the pages`, ext.searchPages, pages);
  same(`${name} batch extract has no passages`, ext.citedPassages, null);
}
same("openai_search_and_open_page: literal counts", [...bySearch(sr.searchPagesFromResponses(R("openai_search_and_open_page").output)).values()].map((g) => g.length), [33]);
same("openai_find_in_page: literal counts", [...bySearch(sr.searchPagesFromResponses(R("openai_find_in_page").output)).values()].map((g) => g.length), [18, 18, 18]);
{
  const out = R("openai_as_sent_today").output;
  same("a reply to a request without include has no pages", sr.searchPagesFromResponses(out), null);
  ok("... but its queries still parse", (sr.searchQueriesFromResponses(out) ?? []).length > 0);
}
same("openai bad output = null", sr.searchPagesFromResponses("x"), null);

// Anthropic: each web_search_tool_result's list, under the server_tool_use it answers.
{
  const content = R("claude_two_searches").content as any[];
  const order = content.filter((b) => b.type === "server_tool_use" && b.name === "web_search").map((b) => b.id);
  const pages = sr.searchPagesFromAnthropic(content) as Page[] | null;
  const got = bySearch(pages);
  ok("claude reply has two searches", order.length === 2, String(order.length));
  for (const b of content.filter((x) => x.type === "web_search_tool_result")) {
    const i = order.indexOf(b.tool_use_id);
    const urls = (b.content as any[]).map((x) => x.url);
    const g = got.get(i) ?? [];
    same(`claude search ${i} page count`, g.length, urls.length);
    same(`claude search ${i} first url`, g[0]?.url, urls[0]);
    same(`claude search ${i} last url`, g[g.length - 1]?.url, urls[urls.length - 1]);
    same(`claude search ${i} first title and age`, [g[0]?.title, g[0]?.date], [b.content[0].title, b.content[0].page_age]);
  }
  same("claude literal counts", [...got.entries()].sort((a, b) => a[0] - b[0]).map(([, g]) => g.length), [9, 10]);
  ok("claude pages carry no snippet", (pages ?? []).every((p) => p.snippet === null));
  same("claude queries still parse", sr.searchQueriesFromAnthropic(content)?.length, 2);
  same("claude error result adds nothing", sr.searchPagesFromAnthropic([{ type: "server_tool_use", id: "a", name: "web_search", input: { query: "q" } }, { type: "web_search_tool_result", tool_use_id: "a", content: { type: "web_search_tool_result_error", error_code: "unavailable" } }]), null);
  same("claude results filed by tool_use_id, not arrival order", sr.searchPagesFromAnthropic([
    { type: "server_tool_use", id: "a", name: "web_search", input: { query: "q1" } },
    { type: "server_tool_use", id: "b", name: "web_search", input: { query: "q2" } },
    { type: "web_search_tool_result", tool_use_id: "b", content: [{ type: "web_search_result", url: "https://b.example", title: "B" }] },
    { type: "web_search_tool_result", tool_use_id: "a", content: [{ type: "web_search_result", url: "https://a.example", title: "A" }] },
  ])?.map((p: Page) => [p.search, p.url]), [[1, "https://b.example"], [0, "https://a.example"]]);
}
same("claude reply that did not search: no pages", sr.searchPagesFromAnthropic(R("claude_no_search").content), null);
same("claude reply that did not search: no passages", sr.citedPassagesFromAnthropic(R("claude_no_search").content), null);

// Perplexity: search_results.
{
  const j = R("perplexity");
  const pages = sr.searchPagesFromPerplexity(j) as Page[] | null;
  const urls = (j.search_results as any[]).map((x) => x.url);
  same("perplexity page count", pages?.length, urls.length);
  same("perplexity first / last url", [pages?.[0]?.url, pages?.[pages.length - 1]?.url], [urls[0], urls[urls.length - 1]]);
  ok("perplexity all under search 0, pos 0..n-1", (pages ?? []).every((p, i) => p.search === 0 && p.pos === i && p.kind === "returned"));
  same("perplexity first title / date", [pages?.[0]?.title, pages?.[0]?.date], [j.search_results[0].title, j.search_results[0].date]);
  ok("perplexity snippets cut to 500", (pages ?? []).every((p) => p.snippet === null || p.snippet.length <= 500));
  same("perplexity snippet kept when short", pages?.[0]?.snippet, j.search_results[0].snippet.slice(0, 500));
  same("a chat reply without search_results has no pages", sr.searchPagesFromPerplexity({ choices: [] }), null);
}

/* ---------------- 3: Claude passages and their offsets in the stored text ---------------- */
let storedClaude = "";
let passagesClaude: any[] = [];
{
  const msg = R("claude_two_searches");
  const ext = batch.extractAnthropic(msg, true);
  storedClaude = ext.text;
  passagesClaude = ext.citedPassages ?? [];
  const textBlocks = (msg.content as any[]).filter((b) => b.type === "text");
  same("stored text is the text blocks joined with newlines", storedClaude, textBlocks.map((b) => b.text).join("\n"));
  const wantCites = textBlocks.flatMap((b) => (b.citations ?? []).map((c: any) => ({ block: b.text, url: c.url, passage: c.cited_text })));
  ok("claude reply has citations", wantCites.length > 0);
  same("one passage per citation", passagesClaude.length, wantCites.length);
  passagesClaude.forEach((p, i) => {
    same(`passage ${i}: slice(start, end) is its text block`, storedClaude.slice(p.start, p.end), wantCites[i].block);
    same(`passage ${i}: url and quote`, [p.url, p.passage], [wantCites[i].url, wantCites[i].passage.slice(0, 1000)]);
  });
  ok("passages cut to 1000", passagesClaude.every((p) => p.passage.length <= 1000));
  same("batch extract carries the pages", ext.searchPages, sr.searchPagesFromAnthropic(msg.content));
  same("instinct extract carries neither", [batch.extractAnthropic(msg, false).searchPages, batch.extractAnthropic(msg, false).citedPassages], [null, null]);
}

/* ---------------- 4: storage round trip ---------------- */
const base = { competitors: [], category: "test widgets", audience: null, userId: null, reasonTaxonomy: [], engineSet: ["claude-sonnet-5-search"] };
const proj = await store.createProject({ name: "P", brand: "Brand P", ...base });
const run = await store.createRun({ projectId: proj.id, model: "claude-sonnet-5-search", models: ["claude-sonnet-5-search"], repeats: 2 });
const [prompt] = await store.insertPrompts(proj.id, [{ text: "Which test widgets should I get?", theme: "discovery" }]);
const claudePages = sr.searchPagesFromAnthropic(R("claude_two_searches").content);
const pplxPages = sr.searchPagesFromPerplexity(R("perplexity"));
const resp = { runId: run.id, promptId: prompt.id, model: "claude-sonnet-5-search", finishReason: "end_turn", citations: ["https://x.example"], searchCount: 2, text: storedClaude, mentions: [], coding: null } as const;
await store.insertResponse({ ...resp, repeatIdx: 0, searchPages: claudePages, citedPassages: passagesClaude });
await store.insertResponse({ ...resp, repeatIdx: 1 });
const metas = await store.listResponseMeta(run.id);
const withId = metas.find((m: any) => m.repeat_idx === 0)!.id;
const withoutId = metas.find((m: any) => m.repeat_idx === 1)!.id;
{
  const pages = await store.listSearchPages(run.id);
  same("pages stored only where given", pages.map((x: any) => x.responseId), [withId]);
  same("pages read back exactly", pages[0].pages, claudePages);
  const pass = await store.listCitedPassages(run.id);
  same("passages stored only where given", pass.map((x: any) => x.responseId), [withId]);
  same("passages read back exactly", pass[0].passages, passagesClaude);
  ok("read-back offsets still slice their block", pass[0].passages.every((p: any, i: number) => storedClaude.slice(p.start, p.end) === storedClaude.slice(passagesClaude[i].start, passagesClaude[i].end)));
}
await store.replaceResponseAnswer(withId, { text: "answer 2", finishReason: "stop", citations: null, searchCount: 1, inputTokens: 1, outputTokens: 1, searchPages: pplxPages, citedPassages: null });
same("a replace swaps the pages", (await store.listSearchPages(run.id))[0]?.pages, pplxPages);
same("a replace with null passages clears them", await store.listCitedPassages(run.id), []);
await store.replaceResponseAnswer(withId, { text: "answer 3", finishReason: "stop", citations: null, searchCount: 1, inputTokens: 1, outputTokens: 1 });
same("a replace without pages keeps them", (await store.listSearchPages(run.id))[0]?.pages, pplxPages);

/* ---------------- 5: the responses row and the run revision ---------------- */
{
  const Database = (await import("better-sqlite3")).default;
  const h = new Database(process.env.SQLITE_PATH!, { readonly: true });
  const row = (id: string) => {
    const r = h.prepare("SELECT * FROM responses WHERE id = ?").get(id) as Record<string, unknown>;
    const skip = new Set(["id", "repeat_idx", "created_at", "text", "finish_reason", "citations", "search_count", "input_tokens", "output_tokens"]);
    return Object.fromEntries(Object.entries(r).filter(([k]) => !skip.has(k)));
  };
  // The pair written above with the same input, one with pages and passages and one without (the first has since been
  // replaced, so what the answer is - text, finish, citations, counts - is left out of the comparison).
  const cols = (h.prepare("PRAGMA table_info(responses)").all() as { name: string }[]).map((c) => c.name);
  ok("responses has no page or passage column", !cols.some((c) => /page|passage/.test(c)), cols.join(","));
  same("responses row identical with or without pages (apart from what the answer is)", row(withId), row(withoutId));
  h.close();
  for (const f of ["src/lib/store/postgres.ts", "src/lib/store/sqlite.ts"]) {
    const src = fs.readFileSync(ROOT + "/" + f, "utf8");
    for (const fn of ["runDataRevision", "runDataSignature"]) {
      const at = src.indexOf(`async ${fn}(`);
      ok(`${f} has ${fn}`, at >= 0);
      const body = src.slice(at, src.indexOf("\n  },", at));
      ok(`${f} ${fn} does not read the new tables`, !/response_search_pages|response_cited_passages/.test(body));
    }
  }
}

await store.deleteRun(run.id);
same("deleteRun empties pages", await store.listSearchPages(run.id), []);
same("deleteRun empties passages", await store.listCitedPassages(run.id), []);
{
  const run2 = await store.createRun({ projectId: proj.id, model: "m", models: ["claude-sonnet-5-search"], repeats: 1 });
  await store.insertResponse({ ...resp, runId: run2.id, repeatIdx: 0, searchPages: claudePages, citedPassages: passagesClaude });
  ok("written before the project delete", (await store.listSearchPages(run2.id)).length === 1);
  await store.deleteProject(proj.id);
  const Database = (await import("better-sqlite3")).default;
  const h = new Database(process.env.SQLITE_PATH!, { readonly: true });
  same("deleteProject empties both tables", [
    (h.prepare("SELECT COUNT(*) AS n FROM response_search_pages").get() as { n: number }).n,
    (h.prepare("SELECT COUNT(*) AS n FROM response_cited_passages").get() as { n: number }).n,
  ], [0, 0]);
  h.close();
}

fs.rmSync(tmp, { recursive: true, force: true });
if (failures.length) {
  console.log(`FAIL ${failures.length} of ${checks} checks:`);
  for (const f of failures) console.log("  - " + f);
  process.exit(1);
}
console.log(`PASS search-page capture: ${checks} checks`);
