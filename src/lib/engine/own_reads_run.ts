import { createHash } from "crypto";
import { store } from "../store";
import { parseOwnAssets } from "../own_assets";
import { parseSiteOwners } from "../site_owners";
import { buildResolver } from "./brand_resolve";
import { computeOwnReads, type OwnReads } from "./facts/own_reads";
import type { DictionaryEntry, Project } from "../types";

/**
 * Loading Scan's own reads for a view (2026-12-07). No view opts in yet (the Scan results page will). Reads: the
 * project's pieces, the run's stored search queries and - only when the project has pieces - the run's answer bodies.
 * The own sites are the sites a person entered for the tracker's own brand (the Sites tab); the saved model check and
 * the name match are not read here yet (a known gap, see the contract notes).
 */

export async function ownSitesOf(project: Project, dictionary: DictionaryEntry[]): Promise<string[]> {
  const target = buildResolver(dictionary)(project.brand).key;
  if (!target) return [];
  const entered = parseSiteOwners(await store.getSiteOwners(project.id));
  return Object.entries(entered).filter(([, r]) => r.owners.includes(target)).map(([site]) => site).sort();
}

export async function loadOwnReads(project: Project, runId: string, dictionary: DictionaryEntry[]): Promise<OwnReads | null> {
  const assets = parseOwnAssets(await store.getOwnAssets(project.id));
  const queries = await store.listSearchQueries(runId);
  if (assets.length === 0 && queries.length === 0) return null;
  const qOf = new Map(queries.map((q) => [q.responseId, q.queries]));
  const meta = await store.listResponseMeta(runId);
  const texts = assets.length > 0 ? new Map((await store.getResponseTexts(meta.map((r) => r.id))).map((t) => [t.id, t.text])) : new Map<string, string>();
  const ownSites = await ownSitesOf(project, dictionary);
  return computeOwnReads(
    meta.map((r) => ({ id: r.id, text: texts.get(r.id) ?? null, queries: qOf.get(r.id) ?? null })),
    assets,
    ownSites
  );
}

/** What the reads depend on beyond the run's answers (which move the run revision): the pieces and the entered
 * sites. */
export async function ownReadsStamp(projectId: string): Promise<string> {
  const [assets, sites] = await Promise.all([store.getOwnAssets(projectId), store.getSiteOwners(projectId)]);
  return "own:" + createHash("sha256").update(JSON.stringify([assets ?? null, sites ?? null])).digest("hex").slice(0, 12);
}
