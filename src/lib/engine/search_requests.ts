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
 */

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

/** The OpenAI Responses API body for one search answer. At the default cap this is byte-identical to the body the
 * batch path always wrote: { model, input, tools: [{ type: "web_search" }], max_tool_calls: 3 }. */
export function openaiSearchBody(model: string, input: string, cap: number | null | undefined): {
  model: string;
  input: string;
  tools: { type: "web_search" }[];
  max_tool_calls?: number;
} {
  const c = effectiveSearchCap(cap);
  return c === null
    ? { model, input, tools: [{ type: "web_search" }] }
    : { model, input, tools: [{ type: "web_search" }], max_tool_calls: c };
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
