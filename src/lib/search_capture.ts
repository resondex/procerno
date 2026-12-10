/**
 * Row shapes for the two search-capture tables (2026-12-10, capture only - nothing reads them yet):
 * response_search_pages and response_cited_passages. Shared by both stores so the column lists and the read-back
 * grouping cannot drift. The tables are kept off the responses row so the run revision (which hashes responses rows
 * whole) does not move when an answer's pages are stored.
 */
import type { CitedPassage, SearchPage } from "./types";

export type SearchPageRow = {
  response_id: string;
  run_id: string;
  seq: number;
  search: number;
  pos: number;
  kind: string;
  url: string;
  title: string | null;
  date: string | null;
  snippet: string | null;
};

export type CitedPassageRow = {
  response_id: string;
  run_id: string;
  seq: number;
  url: string;
  title: string | null;
  passage: string;
  start_pos: number;
  end_pos: number;
};

export const SEARCH_PAGE_COLUMNS = ["response_id", "run_id", "seq", "search", "pos", "kind", "url", "title", "date", "snippet"] as const;
export const CITED_PASSAGE_COLUMNS = ["response_id", "run_id", "seq", "url", "title", "passage", "start_pos", "end_pos"] as const;

export function searchPageRows(responseId: string, runId: string, pages: SearchPage[] | null | undefined): SearchPageRow[] {
  return (pages ?? []).map((p, seq) => ({
    response_id: responseId,
    run_id: runId,
    seq,
    search: p.search,
    pos: p.pos,
    kind: p.kind,
    url: p.url,
    title: p.title,
    date: p.date,
    snippet: p.snippet,
  }));
}

export function citedPassageRows(responseId: string, runId: string, passages: CitedPassage[] | null | undefined): CitedPassageRow[] {
  return (passages ?? []).map((p, seq) => ({
    response_id: responseId,
    run_id: runId,
    seq,
    url: p.url,
    title: p.title,
    passage: p.passage,
    start_pos: p.start,
    end_pos: p.end,
  }));
}

/** Rows (any order) -> one entry per answer, each answer's rows in seq order. */
export function groupSearchPages(rows: SearchPageRow[]): { responseId: string; pages: SearchPage[] }[] {
  const by = new Map<string, SearchPageRow[]>();
  for (const r of rows) {
    const list = by.get(r.response_id);
    if (list) list.push(r);
    else by.set(r.response_id, [r]);
  }
  return [...by.entries()].map(([responseId, list]) => ({
    responseId,
    pages: list
      .sort((a, b) => Number(a.seq) - Number(b.seq))
      .map((r) => ({
        search: Number(r.search),
        pos: Number(r.pos),
        kind: r.kind === "opened" ? "opened" : "returned",
        url: r.url,
        title: r.title ?? null,
        date: r.date ?? null,
        snippet: r.snippet ?? null,
      })),
  }));
}

export function groupCitedPassages(rows: CitedPassageRow[]): { responseId: string; passages: CitedPassage[] }[] {
  const by = new Map<string, CitedPassageRow[]>();
  for (const r of rows) {
    const list = by.get(r.response_id);
    if (list) list.push(r);
    else by.set(r.response_id, [r]);
  }
  return [...by.entries()].map(([responseId, list]) => ({
    responseId,
    passages: list
      .sort((a, b) => Number(a.seq) - Number(b.seq))
      .map((r) => ({
        url: r.url,
        title: r.title ?? null,
        passage: r.passage,
        start: Number(r.start_pos),
        end: Number(r.end_pos),
      })),
  }));
}
