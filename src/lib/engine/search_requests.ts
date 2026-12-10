/**
 * Search settings and search-query capture for the answer engines (2026-12-07, Sample / Scan foundation). Pure: no
 * client, no store - the live path (providers.completeWithEngine) and the batch path (batch.ts) build their search
 * fields and read the assistant's searches through these, and the zero-spend check (scripts/sample_scan_test.mts)
 * builds the same request objects without sending them.
 *
 * The cap a run collects under is runs.search_cap, copied from projects.search_cap at run creation:
 *   null / undefined = the product default SEARCH_CAP (every tracker, unchanged);
 *   0                = no cap - the cap field is left out of the request;
 *   N > 0            = cap N.
 * Anthropic carries the cap as the web_search tool's max_uses; OpenAI's Responses API as max_tool_calls (web_search
 * is the only tool, so the two bound the same thing). Perplexity has no search-count control.
 *
 * Search pages (2026-12-10, capture only): every page each search returned, cited or not, and Claude's cited
 * passages. Parsed here from the vendor reply; stored in response_search_pages / response_cited_passages; nothing
 * reads them yet. OpenAI returns its pages only when the request asks for them (include
 * web_search_call.action.sources, below).
 */
import type { CitedPassage, SearchPage } from "../types";

/** Web searches one search-mode answer may run by default, on every vendor that lets us bound it (Anthropic
 * max_uses, OpenAI max_tool_calls; Perplexity is always-grounded and unbounded by design). Uncapped, gpt-5-search ran
 * 7+ searches on 22-36% of answers and search fees dominated its cost. */
export const SEARCH_CAP = 3;

/** The cap to send: a number, or null = send no cap. */
export function effectiveSearchCap(cap: number | null | undefined): number | null {
  if (cap == null) return SEARCH_CAP;
  if (!Number.isFinite(cap) || cap <= 0) return null;
  return Math.floor(cap);
}

/** Anthropic's server-side web search tool for one request. At the default cap this is byte-identical to the object
 * the live and batch paths always sent: { type, name, max_uses: 3 }. */
export function anthropicWebSearchTool(cap: number | null | undefined): {
  type: "web_search_20250305";
  name: "web_search";
  max_uses?: number;
} {
  const c = effectiveSearchCap(cap);
  return c === null
    ? { type: "web_search_20250305", name: "web_search" }
    : { type: "web_search_20250305", name: "web_search", max_uses: c };
}

/** What every OpenAI search request includes: the pages each search returned (action.sources). Without it the reply
 * carries the queries but no pages (measured 2026-12-10). It changes what comes back, not what is billed. */
export const OPENAI_SEARCH_INCLUDE = ["web_search_call.action.sources"] as const;

/** The OpenAI Responses API body for one search answer, live and batch alike. Since 2026-12-10 it always asks for the
 * search pages (include), so it is no longer byte-identical to the body sent before that date; at the default cap it
 * is { model, input, tools: [{ type: "web_search" }], max_tool_calls: 3, include: ["web_search_call.action.sources"] }. */
export function openaiSearchBody(model: string, input: string, cap: number | null | undefined): {
  model: string;
  input: string;
  tools: { type: "web_search" }[];
  max_tool_calls?: number;
  include: string[];
} {
  const c = effectiveSearchCap(cap);
  const include = [...OPENAI_SEARCH_INCLUDE];
  return c === null
    ? { model, input, tools: [{ type: "web_search" }], include }
    : { model, input, tools: [{ type: "web_search" }], max_tool_calls: c, include };
}

const clean = (q: unknown): string | null => (typeof q === "string" && q.trim() ? q.trim() : null);

/**
 * What an OpenAI Responses answer searched for, in order: each web_search_call item's action.queries (the list), or
 * action.query when only the single form is present. open_page / find_in_page actions carry no query and are skipped.
 * Confirmed on saved September answers (gpt-5.6-sol-search batch output). null = no query found.
 */
export function searchQueriesFromResponses(output: unknown): string[] | null {
  if (!Array.isArray(output)) return null;
  const out: string[] = [];
  for (const item of output) {
    if (!item || typeof item !== "object" || (item as { type?: unknown }).type !== "web_search_call") continue;
    const action = (item as { action?: unknown }).action;
    if (!action || typeof action !== "object") continue;
    const a = action as { queries?: unknown; query?: unknown };
    const list = Array.isArray(a.queries) ? a.queries.map(clean).filter((q): q is string => q !== null) : [];
    if (list.length > 0) out.push(...list);
    else {
      const one = clean(a.query);
      if (one) out.push(one);
    }
  }
  return out.length > 0 ? out : null;
}

/**
 * What an Anthropic answer searched for, in order: each server_tool_use block named web_search carries input.query.
 * UNVERIFIED (2026-12-07): this follows Anthropic's documented block shape, but no saved Claude answer carries its
 * content blocks (we stored only the text), so it has not been checked against a real response - confirm on the first
 * Claude search collection before any page shows Claude's searches. Written defensively: any other shape reads as
 * no query. null = no query found.
 */
export function searchQueriesFromAnthropic(content: unknown): string[] | null {
  if (!Array.isArray(content)) return null;
  const out: string[] = [];
  for (const b of content) {
    if (!b || typeof b !== "object") continue;
    const block = b as { type?: unknown; name?: unknown; input?: unknown };
    if (block.type !== "server_tool_use" || block.name !== "web_search") continue;
    const input = block.input;
    const q = input && typeof input === "object" ? clean((input as { query?: unknown }).query) : null;
    if (q) out.push(q);
  }
  return out.length > 0 ? out : null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const cut = (v: string | null, n: number): string | null => (v === null ? null : v.length > n ? v.slice(0, n) : v);

/**
 * The pages an OpenAI Responses answer's searches returned (action.sources of each "search" action, present only when
 * the request carried OPENAI_SEARCH_INCLUDE) and opened (open_page / find_in_page action urls, kind "opened", filed
 * under the latest search before them, 0 if none). search = index of the search action among the answer's search
 * actions; pos runs within a search over its returned pages, then the pages opened after it. null = no page found
 * (instinct answers, and every reply to a request without include).
 */
export function searchPagesFromResponses(output: unknown): SearchPage[] | null {
  if (!Array.isArray(output)) return null;
  const out: SearchPage[] = [];
  const nextPos = new Map<number, number>();
  const take = (search: number) => {
    const p = nextPos.get(search) ?? 0;
    nextPos.set(search, p + 1);
    return p;
  };
  let searches = 0;
  for (const item of output) {
    if (!item || typeof item !== "object" || (item as { type?: unknown }).type !== "web_search_call") continue;
    const action = (item as { action?: unknown }).action;
    if (!action || typeof action !== "object") continue;
    const a = action as { type?: unknown; sources?: unknown; url?: unknown };
    if (a.type === "search") {
      const search = searches++;
      if (!Array.isArray(a.sources)) continue;
      for (const s of a.sources) {
        const url = s && typeof s === "object" ? str((s as { url?: unknown }).url) : null;
        if (!url) continue;
        out.push({ search, pos: take(search), kind: "returned", url, title: null, date: null, snippet: null });
      }
    } else {
      const url = str(a.url);
      if (!url) continue;
      const search = Math.max(0, searches - 1);
      out.push({ search, pos: take(search), kind: "opened", url, title: null, date: null, snippet: null });
    }
  }
  return out.length > 0 ? out : null;
}

/**
 * The pages an Anthropic answer's web searches returned: each web_search_tool_result block's result list, filed under
 * the web_search server_tool_use block it answers (by tool_use_id; Claude may issue two searches before either result
 * block arrives), else under the order the result blocks arrive in. An error result (an object, not a list) adds
 * nothing. encrypted_content is never kept. null = no page found.
 */
export function searchPagesFromAnthropic(content: unknown): SearchPage[] | null {
  if (!Array.isArray(content)) return null;
  const searchOf = new Map<string, number>();
  let searches = 0;
  for (const b of content) {
    if (!b || typeof b !== "object") continue;
    const block = b as { type?: unknown; name?: unknown; id?: unknown };
    if (block.type !== "server_tool_use" || block.name !== "web_search") continue;
    const id = str(block.id);
    if (id) searchOf.set(id, searches);
    searches++;
  }
  const out: SearchPage[] = [];
  let results = 0;
  for (const b of content) {
    if (!b || typeof b !== "object") continue;
    const block = b as { type?: unknown; tool_use_id?: unknown; content?: unknown };
    if (block.type !== "web_search_tool_result") continue;
    const id = str(block.tool_use_id);
    const search = id && searchOf.has(id) ? searchOf.get(id)! : results;
    results++;
    if (!Array.isArray(block.content)) continue;
    let pos = 0;
    for (const r of block.content) {
      if (!r || typeof r !== "object") continue;
      const x = r as { type?: unknown; url?: unknown; title?: unknown; page_age?: unknown };
      if (x.type !== undefined && x.type !== "web_search_result") continue;
      const url = str(x.url);
      if (!url) continue;
      out.push({ search, pos: pos++, kind: "returned", url, title: str(x.title), date: str(x.page_age), snippet: null });
    }
  }
  return out.length > 0 ? out : null;
}

/**
 * The pages a Perplexity answer was grounded on: its top-level search_results (one list per answer, so search is 0),
 * with title, date and the snippet cut to 500 characters. The citations field (urls only) is stored as before on the
 * answer. null = no search_results.
 */
export function searchPagesFromPerplexity(json: unknown): SearchPage[] | null {
  if (!json || typeof json !== "object") return null;
  const list = (json as { search_results?: unknown }).search_results;
  if (!Array.isArray(list)) return null;
  const out: SearchPage[] = [];
  for (const r of list) {
    if (!r || typeof r !== "object") continue;
    const x = r as { url?: unknown; title?: unknown; date?: unknown; snippet?: unknown };
    const url = str(x.url);
    if (!url) continue;
    out.push({
      search: 0,
      pos: out.length,
      kind: "returned",
      url,
      title: str(x.title),
      date: str(x.date),
      snippet: cut(str(x.snippet), 500),
    });
  }
  return out.length > 0 ? out : null;
}

/**
 * The passage each Claude citation quoted (cited_text, cut to 1000 characters), with the character range of the text
 * block it is attached to in the answer text AS STORED: the live and batch paths store the text blocks joined with
 * "\n", so block i starts after the earlier blocks plus one newline each. encrypted_index is never kept. null = no
 * citation with a url and a passage.
 */
export function citedPassagesFromAnthropic(content: unknown): CitedPassage[] | null {
  if (!Array.isArray(content)) return null;
  const out: CitedPassage[] = [];
  let offset = 0;
  let first = true;
  for (const b of content) {
    if (!b || typeof b !== "object") continue;
    const block = b as { type?: unknown; text?: unknown; citations?: unknown };
    if (block.type !== "text") continue;
    if (!first) offset += 1;
    first = false;
    const text = typeof block.text === "string" ? block.text : "";
    const start = offset;
    const end = offset + text.length;
    offset = end;
    if (!Array.isArray(block.citations)) continue;
    for (const c of block.citations) {
      if (!c || typeof c !== "object") continue;
      const x = c as { url?: unknown; title?: unknown; cited_text?: unknown };
      const url = str(x.url);
      if (!url || typeof x.cited_text !== "string") continue;
      out.push({ url, title: str(x.title), passage: x.cited_text.slice(0, 1000), start, end });
    }
  }
  return out.length > 0 ? out : null;
}
