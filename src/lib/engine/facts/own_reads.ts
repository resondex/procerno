import type { OwnAsset } from "@/lib/types";
import { siteOf } from "./sources";

/**
 * Two per-answer reads for Scan (2026-12-07, SCAN spec section 7), pure, no model:
 *  - your pieces named: which of the tracker's own named pieces (projects.own_assets) the answer's text names, by any
 *    of their name forms, token-bounded and case-blind (a trailing plural "s" also counts);
 *  - searched your site: whether the assistant's own searches (responses' stored search queries) were aimed at one of
 *    the tracker's own sites - a site: filter on it, or a query naming the site's main label.
 * They reach the answer facts only for views that opt in (view_data.ts ViewExtras.ownReads); a project with no
 * pieces and a run with no stored queries carry neither field anywhere.
 */

export interface OwnReads {
  /** response id -> the pieces' names (as entered) its text names; absent = the project has no pieces. */
  pieces: Map<string, string[]> | null;
  /** response id -> whether a search was aimed at one of the own sites; only answers with stored queries. */
  searched: Map<string, boolean>;
  /** response id -> the sites its searches name, only answers with stored queries (2026-12-07 follow-up):
   * `filters` = the registrable sites its site: filters carry (any site, each once); `named` = the own sites a query
   * names, by a site: filter on it or its main label as a word (searchedOwnSite's rule, per site). */
  searchSites?: Map<string, { filters: string[]; named: string[] }>;
}

/** The registrable sites a set of queries' site: filters carry, each once, in order (siteOf - "learn.example.com"
 * -> "example.com"). */
export function siteFiltersOf(queries: string[]): string[] {
  const out: string[] = [];
  for (const q of queries) {
    for (const m of q.toLowerCase().matchAll(/\bsite:\s*([^\s"')]+)/g)) {
      const s = siteOf(m[1].replace(/^https?:\/\//, "").replace(/\/.*$/, ""));
      if (s && !out.includes(s)) out.push(s);
    }
  }
  return out;
}

/** Lowercase, every run of non-letters and non-digits one space, padded: token-bounded matching by substring. */
function tokens(s: string): string {
  return ` ${s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
}

/** The pieces a text names (each piece once, entered order). */
export function piecesNamedIn(text: string, assets: OwnAsset[]): string[] {
  const t = tokens(text);
  const out: string[] = [];
  for (const a of assets) {
    const forms = [a.name, ...a.forms].map((f) => tokens(f).trim()).filter((f) => f.length > 0);
    if (forms.some((f) => t.includes(` ${f} `) || t.includes(` ${f}s `))) out.push(a.name);
  }
  return out;
}

/** The main label of a registrable site ("example.co.uk" -> "example"). */
export function siteLabel(site: string): string {
  return site.toLowerCase().split(".")[0] ?? "";
}

/** Whether any query is aimed at one of the sites: a site: filter on it (or a subdomain of it), or the site's main
 * label as a word of the query (labels under three letters are not read - too short to mean the site). */
export function searchedOwnSite(queries: string[], ownSites: string[]): boolean {
  const sites = ownSites.map((s) => s.toLowerCase().replace(/^www\./, "")).filter(Boolean);
  if (sites.length === 0) return false;
  const labels = [...new Set(sites.map(siteLabel).filter((l) => l.length >= 3))];
  for (const q of queries) {
    for (const m of q.toLowerCase().matchAll(/\bsite:\s*([^\s"')]+)/g)) {
      const d = m[1].replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
      if (sites.some((s) => d === s || d.endsWith(`.${s}`))) return true;
    }
    const t = tokens(q.replace(/\bsite:\s*\S+/gi, " "));
    if (labels.some((l) => t.includes(` ${l} `))) return true;
  }
  return false;
}

/** The reads for a run's answers; null when there is nothing to read (no pieces and no stored queries). */
export function computeOwnReads(
  answers: { id: string; text: string | null; queries: string[] | null }[],
  assets: OwnAsset[],
  ownSites: string[]
): OwnReads | null {
  const anyQueries = answers.some((a) => a.queries && a.queries.length > 0);
  if (assets.length === 0 && !anyQueries) return null;
  const pieces = assets.length > 0 ? new Map<string, string[]>() : null;
  const searched = new Map<string, boolean>();
  const searchSites = new Map<string, { filters: string[]; named: string[] }>();
  for (const a of answers) {
    if (pieces && a.text != null) pieces.set(a.id, piecesNamedIn(a.text, assets));
    if (a.queries && a.queries.length > 0) {
      searched.set(a.id, searchedOwnSite(a.queries, ownSites));
      searchSites.set(a.id, { filters: siteFiltersOf(a.queries), named: ownSites.filter((s) => searchedOwnSite(a.queries!, [s])) });
    }
  }
  return { pieces, searched, searchSites };
}
