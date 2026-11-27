import { createHash } from "node:crypto";
import { store } from "../store";
import { cachedRunRevision } from "./run_revision";
import { encodeRunTies, tiesOf, type AnswerTies, type StoredRunTies } from "./facts/source_ties";
import type { Project, Run } from "../types";

/**
 * Which sources each answer's text points to, and where each coded rule and the deciding quote sit
 * (facts/source_ties.ts, and the sources that count for each under the attribution rule) - read ONCE per run and saved, never in the view path. The views load response META only
 * (the Supabase egress rule); reading the ties needs the answer BODIES, so this module reads them here, for the
 * coded answers that cite at least one URL, in pages, and writes one compact row per
 * (project, run, codes source, data revision):
 *
 *   source_ties_run:<TIES_VERSION>:<project id>:<run id>:<codes source>:<revision>  ->  StoredRunTies
 *
 * read forever (the saved-tracker rule). The revision moves on a recode, so a recoded run gets a fresh row (its rules
 * changed); older generations of the run's row are purged. A view reads it with ONE cache read (readRunTies), and its
 * hash rides the key of every view that reads ties (sourceTiesStamp - the workbench). No model, no ledger row.
 */

// st1 (2026-11-19): first reader. Bump when the reader's output changes meaning for identical text.
// st2 (2026-11-19): each line's sites (`l`) and the lines each brand form the coder wrote is found on (`b`, forms
// interned in the row's `forms`) - the brand and pick attribution (facts/answer_facts.ts).
// st3 (2026-11-26): the source location rules (Tyler, CODING_DECISIONS.md "Source location rules"): a source counts
// for its own sentence or table cell, for the whole paragraph only when its marks sit at the paragraph's end, for the
// whole row in a one-product-per-row table when only the last cell is marked. Rules and the quote carry their tie,
// each brand form its own sites and tie (`b`).
export const TIES_VERSION = "st3";
const CACHE_TTL_MS = 100 * 365 * 24 * 3600 * 1000;
/** Bodies per read. */
const PAGE = 300;

const sha12 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);
const prefixOf = (projectId: string, runId: string) => `source_ties_run:${TIES_VERSION}:${projectId}:${runId}:`;
export const runTiesKey = (projectId: string, runId: string, source: string, revision: string | null) =>
  `${prefixOf(projectId, runId)}${source}:${revision ?? "null"}`;

/** What computeRunTies reads before the bodies, for one run: the coded answers that cite, with their rules and quote. */
async function plan(run: Run, project: Project) {
  const source = await store.getCodesSource(project.id);
  if (!source) return null;
  // The brand forms are the code rows' as written (mentions and the pick); never the dictionary, so the row stays keyed
  // by the run's revision alone. A brand the fact layer adds for a two-brand name (rs3) is matched by none of them and
  // reads as "named, not found in the text".
  const [revision, codes, meta] = await Promise.all([cachedRunRevision(run.id), store.listAnswerCodes(run.id, source), store.listResponseMeta(run.id)]);
  const citations = new Map<string, string[]>();
  for (const r of meta) if (Array.isArray(r.citations) && r.citations.length > 0) citations.set(r.id, r.citations);
  const items = codes.filter((c) => citations.has(c.response_id)).map((c) => ({ id: c.response_id, citations: citations.get(c.response_id)!, rules: c.decision_rules, quote: c.quote, forms: codedForms(c), strong: strongForms(c) }));
  return { source, revision, items };
}

/** The brand names an answer's code row writes - every mention's brand and the top pick - as written, each once. */
export function codedForms(c: { mentions?: { brand: string }[] | null; top_pick?: string | null }): string[] {
  const out: string[] = [];
  for (const m of c.mentions ?? []) if (m?.brand && !out.includes(m.brand)) out.push(m.brand);
  if (c.top_pick && !out.includes(c.top_pick)) out.push(c.top_pick);
  return out;
}

/** The forms the code row frames recommended, and the pick (source_ties.ts brandLines `strong`). */
export function strongForms(c: { mentions?: { brand: string; framing?: string }[] | null; outcome?: string | null; top_pick?: string | null }): Set<string> {
  const out = new Set<string>();
  for (const m of c.mentions ?? []) if (m?.brand && m.framing === "recommended") out.add(m.brand);
  if (c.outcome === "pick" && c.top_pick) out.add(c.top_pick);
  return out;
}

/** The pure step (exported for the checks): bodies in, the saved row out. */
export function buildRunTies(
  items: readonly { id: string; text: string; citations: readonly string[]; rules: { condition: string; choice: string; product?: string }[] | null; quote: string | null; forms?: readonly string[]; strong?: ReadonlySet<string> }[]
): StoredRunTies {
  const read: { id: string; ties: AnswerTies }[] = items.map((it) => ({ id: it.id, ties: tiesOf(it.text, it.citations, it.rules, it.quote, it.forms ?? [], it.strong ?? new Set()) }));
  return encodeRunTies(read);
}

export interface RunTiesCounts {
  /** Coded answers that cite at least one URL (each one read). */
  answers: number;
  /** Bodies read (equals answers unless a body was missing). */
  read: number;
  /** The row was written by this call (false = it already existed, or a dry run). */
  wrote: boolean;
  key: string;
  /** The row as built (absent when prewarm found it saved). */
  row?: StoredRunTies;
}

/** Read the bodies, build the row, write it (unless `dry`), and purge the run's older generations. */
export async function computeRunTies(run: Run, project: Project, opts: { dry?: boolean } = {}): Promise<RunTiesCounts | null> {
  const p = await plan(run, project);
  if (!p) return null;
  const key = runTiesKey(project.id, run.id, p.source, p.revision);
  const bodies = new Map<string, string>();
  for (let i = 0; i < p.items.length; i += PAGE) {
    for (const t of await store.getResponseTexts(p.items.slice(i, i + PAGE).map((x) => x.id))) bodies.set(t.id, t.text);
  }
  const row = buildRunTies(p.items.filter((x) => bodies.has(x.id)).map((x) => ({ ...x, text: bodies.get(x.id)! })));
  if (opts.dry) return { answers: p.items.length, read: bodies.size, wrote: false, key, row };
  const json = JSON.stringify(row);
  const prior = await store.cacheGet(key, CACHE_TTL_MS);
  if (prior !== json) await store.cacheSet(key, json, { brand: project.brand, category: project.category, projectId: project.id });
  // Older generations (another source or revision) of this run's row are no longer addressed.
  await store.cachePurge(prefixOf(project.id, run.id), key);
  return { answers: p.items.length, read: bodies.size, wrote: prior !== json, key, row };
}

/** The run's saved row for the codes source and revision the views read: its raw text (null = none) and parsed. */
export async function readRunTiesRaw(projectId: string, runId: string, source: string, revision: string | null): Promise<{ raw: string | null; row: StoredRunTies | null }> {
  const raw = await store.cacheGet(runTiesKey(projectId, runId, source, revision), CACHE_TTL_MS);
  if (!raw) return { raw: null, row: null };
  try {
    const row = JSON.parse(raw) as StoredRunTies;
    return row && typeof row === "object" && row.answers && Array.isArray(row.sites) ? { raw, row } : { raw: null, row: null };
  } catch {
    return { raw: null, row: null };
  }
}

/** One cache read: the run's saved row, or null when absent. */
export async function readRunTies(run: Run, project: Project): Promise<StoredRunTies | null> {
  const source = await store.getCodesSource(project.id);
  if (!source) return null;
  return (await readRunTiesRaw(project.id, run.id, source, await cachedRunRevision(run.id))).row;
}

/** The part of a view's cache key the ties ride: the reader's version and a short hash of the saved row ("none" when
 * absent). One cache read; never the run's answers. */
export async function sourceTiesStamp(projectId: string, runId: string, source: string, revision: string | null): Promise<string> {
  const { raw } = await readRunTiesRaw(projectId, runId, source, revision);
  return `ties:${TIES_VERSION}:${raw ? sha12(raw) : "none"}`;
}

/** Compute the run's row when it is absent (finalizeRun, warm_views). No model, no spend; the cost is one read of the
 * cited answers' bodies. */
export async function prewarmSourceTies(run: Run, project: Project): Promise<RunTiesCounts | null> {
  const source = await store.getCodesSource(project.id);
  if (!source) return null;
  const key = runTiesKey(project.id, run.id, source, await cachedRunRevision(run.id));
  if (await store.cacheGet(key, CACHE_TTL_MS)) return { answers: 0, read: 0, wrote: false, key };
  return computeRunTies(run, project);
}
