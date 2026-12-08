import { store } from "../store";
import { cleanOwnAssets } from "../own_assets";
import { siteOf } from "./facts/sources";
import { matchKey } from "../brand_key";
import type { OwnAsset, Project } from "../types";
import type { ScanKind, ScanSetupRecord } from "./scan_results";

/**
 * Creating a Scan (2026-12-07, SCAN spec sections 4-5): a project of kind "scan", one intent per prompt family (a
 * question and its wordings, or a short term), the prompts, the customer's named pieces (own_assets), the sites that
 * count as theirs (site_owners on the brand's dictionary entry), the search setting, and the setup record (who wrote
 * each prompt, the kind suggested and chosen, the engine's original wording where a person edited it). NO run is
 * created. Shared by the create route and scripts/load_ms_scan.mts. Writes only - no model call.
 */

/** A short term's default repeat count (spec section 5). */
export const SCAN_TERM_REPEATS = 5;
export const SCAN_TERM_REPEATS_MAX = 20;
/** Wordings per question including the original. */
export const SCAN_WORDINGS = 10;

export interface ScanPromptInput {
  /** The question as first written (or the term as typed). */
  seed: string;
  kind: ScanKind;
  kindSuggested?: ScanKind | null;
  origin: "engine" | "customer";
  /** The other wordings (never for a short term); the seed is always asked as written. */
  wordings?: { text: string; asker?: string | null; engineText?: string; edited?: boolean }[];
  /** A short term's repeat count (default SCAN_TERM_REPEATS); ignored for questions. */
  repeats?: number | null;
}

export interface ScanCreateInput {
  name: string;
  brand: string;
  category: string;
  competitors: string[];
  audience?: string | null;
  userId: string | null;
  engines: string[];
  /** null = product default, 0 = no cap. */
  searchCap: number | null;
  prompts: ScanPromptInput[];
  assets: OwnAsset[];
  /** Sites that count as the brand's own (entered on the Sites tab once the Scan exists). */
  ownSites: string[];
  /** The dictionary write: "seed" calls the alias model (the create route); "bare" writes the brand and rivals with
   * no aliases and no model call (the loader). */
  dictionary: (projectId: string, brands: string[]) => Promise<void>;
}

const THEME: Record<ScanKind, string> = { scan_choice: "recommendation", scan_find: "discovery", scan_term: "discovery" };
const LAYER: Record<ScanKind, string> = { scan_choice: "consideration", scan_find: "awareness", scan_term: "awareness" };
const QTYPE: Record<ScanKind, string> = { scan_choice: "open_choice", scan_find: "awareness", scan_term: "awareness" };

/** The validated prompt families: seeds trimmed and deduped (case-blind), wordings deduped against the seed and each
 * other, short terms with no wordings and a repeat count in range. */
export function cleanScanPrompts(prompts: ScanPromptInput[]): ScanPromptInput[] {
  const seen = new Set<string>();
  const out: ScanPromptInput[] = [];
  for (const p of prompts) {
    const seed = p.seed.trim();
    const key = seed.toLowerCase();
    if (!seed || seen.has(key)) continue;
    seen.add(key);
    if (p.kind === "scan_term") {
      const r = Math.round(p.repeats ?? SCAN_TERM_REPEATS);
      out.push({ ...p, seed, wordings: [], repeats: Math.min(SCAN_TERM_REPEATS_MAX, Math.max(1, r)) });
      continue;
    }
    const w = new Set<string>([key]);
    const wordings = (p.wordings ?? [])
      .map((x) => ({ ...x, text: x.text.trim() }))
      .filter((x) => x.text && !w.has(x.text.toLowerCase()) && (w.add(x.text.toLowerCase()), true))
      .slice(0, SCAN_WORDINGS - 1);
    out.push({ ...p, seed, wordings, repeats: null });
  }
  return out;
}

export function scanSetupRecord(prompts: ScanPromptInput[]): ScanSetupRecord {
  return {
    kind: "scan",
    version: 1,
    prompts: prompts.map((p) => ({
      seed: p.seed,
      kind: p.kind,
      kindSuggested: p.kindSuggested ?? null,
      origin: p.origin,
      repeats: p.kind === "scan_term" ? p.repeats ?? SCAN_TERM_REPEATS : null,
      wordings: p.wordings ?? [],
    })),
  };
}

export async function createScan(input: ScanCreateInput): Promise<Project> {
  const prompts = cleanScanPrompts(input.prompts);
  if (prompts.length === 0) throw new Error("a Scan needs at least one prompt");
  const project = await store.createProject({
    name: input.name,
    brand: input.brand,
    competitors: input.competitors,
    category: input.category,
    audience: input.audience ?? null,
    userId: input.userId,
    reasonTaxonomy: [],
    engineSet: input.engines,
    kind: "scan",
    searchCap: input.searchCap,
  });
  try {
    await store.replaceInstrument(project.id, {
      reset: null,
      cells: prompts.map((p) => ({
        intent: { stage: p.kind, layer: LAYER[p.kind], situation: null, angle: "generic", qtype: QTYPE[p.kind], text: p.seed },
        prompts: [
          { text: p.seed, theme: THEME[p.kind], asker: null, repeats: p.kind === "scan_term" ? p.repeats ?? SCAN_TERM_REPEATS : null },
          ...(p.wordings ?? []).map((w) => ({ text: w.text, theme: THEME[p.kind], asker: w.asker ?? null })),
        ],
      })),
    });
  } catch (err) {
    await store.deleteProject(project.id).catch(() => {});
    throw err;
  }
  const assets = cleanOwnAssets(input.assets);
  if (assets.length > 0) await store.setOwnAssets(project.id, JSON.stringify(assets));
  await store.setSetupDecision(project.id, JSON.stringify(scanSetupRecord(prompts)));
  await input.dictionary(project.id, [input.brand, ...input.competitors]);
  const sites = [...new Set(input.ownSites.map((s) => siteOf(s.trim())).filter((s): s is string => !!s))];
  if (sites.length > 0) {
    const target = (await store.getDictionary(project.id)).find((e) => matchKey(e.canonical) === matchKey(input.brand));
    if (target) {
      const at = new Date().toISOString();
      await store.setSiteOwners(project.id, JSON.stringify(Object.fromEntries(sites.map((s) => [s, { owners: [target.id], at }]))));
    }
  }
  return project;
}

/** The dictionary write with no model call: the brand and its rivals as active entries, no aliases. */
export async function bareDictionary(projectId: string, brands: string[]): Promise<void> {
  const seen = new Set<string>();
  const entries = brands
    .map((b) => b.trim())
    .filter((b) => b && !seen.has(matchKey(b)) && (seen.add(matchKey(b)), true))
    .map((canonical, i) => ({ canonical, aliases: [], role: i === 0 ? null : ("competitor" as const) }));
  await store.insertDictionaryEntries(projectId, entries);
}
