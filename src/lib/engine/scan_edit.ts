import { store } from "../store";
import { cleanOwnAssets, parseOwnAssets } from "../own_assets";
import { parseSiteOwners, withSiteOwners, type SiteOwnersMap } from "../site_owners";
import { siteOf } from "./facts/sources";
import { matchKey } from "../brand_key";
import { parseScanSetup, type ScanKind, type ScanSetupRecord } from "./scan_results";
import { scanPairTail } from "./scan_pair_text";
import { planScanInput, scanCells, scanCompetitorList, scanSetupRecord, ScanInputError, SCAN_TERM_REPEATS, type ScanCreateInput } from "./scan_create";
import type { DictionaryEntry, Intent, OwnAsset, Project, Prompt } from "../types";

/**
 * Reopening a Scan in setup (2026-12-11). A Scan with no run can be opened on /scan/new?edit=<id>: the form is rebuilt
 * from what is stored (scanFormInput, pure), and a save replaces the Scan in place (updateScan) - same project id, the
 * prompts and the setup record rewritten, the dictionary kept. No model call anywhere here.
 */

type Wording = { text: string; asker?: string | null; engineText?: string; edited?: boolean };

/** The setup screen's input: exactly the create route's body (less setupId). */
export interface ScanFormInput {
  name: string;
  brand: string;
  category: string;
  competitors: string[];
  /** The rivals for every situation (2026-12-11): the record's list when it keeps one, else every project rival. The
   * server reads it only when a situation carries its own category or rivals. */
  everyRivals: string[];
  audience: string | null;
  engines: string[];
  searchCap: number | null;
  prompts: {
    seed: string;
    kind: ScanKind;
    kindSuggested: ScanKind | null;
    origin: "engine" | "customer";
    repeats: number | null;
    wordings: Wording[];
    group: string | null;
    label: string | null;
  }[];
  pairs: {
    group: string;
    situation: string;
    situationWordings: Wording[];
    origin: "engine" | "customer";
    /** The situation's own category and rivals (2026-12-11), only when its group keeps them. */
    category?: string;
    rivals?: string[];
    /** Each question; wordings, closing and closingWordings appear only when the stored question has them. */
    questions: {
      label: string;
      text: string;
      kind: "scan_choice" | "scan_find";
      kindSuggested: ScanKind | null;
      wordings?: string[];
      closing?: string;
      closingWordings?: string[];
    }[];
  }[];
  groups: { name: string; parent: string | null }[];
  level2: { name: string }[];
  assets: OwnAsset[];
  ownSites: string[];
}

const SCAN_STAGES = new Set<string>(["scan_choice", "scan_find", "scan_term"]);
const isQ = (k: ScanKind): k is "scan_choice" | "scan_find" => k === "scan_choice" || k === "scan_find";
const wordingOut = (w: Wording): Wording => ({
  text: w.text,
  asker: w.asker ?? null,
  ...(w.edited && w.engineText ? { engineText: w.engineText, edited: true } : {}),
});

/** The brand's dictionary entry: the one whose canonical matches the brand (as createScan finds it). */
export function brandEntry(dictionary: DictionaryEntry[], brand: string): DictionaryEntry | null {
  return dictionary.find((e) => matchKey(e.canonical) === matchKey(brand)) ?? null;
}

/** The sites a person entered as the brand's own, in stored order. */
export function ownSitesOf(map: SiteOwnersMap, brandId: string | null): string[] {
  if (!brandId) return [];
  return Object.entries(map)
    .filter(([, r]) => r.owners.includes(brandId))
    .map(([site]) => site);
}

/**
 * The form input for a stored Scan. The setup record is the source when its prompts are exactly the stored ones (same
 * first wordings, same count): every family's kind, suggestion, origin, wordings (with who asks and any engine
 * wording a person edited), group, label and - for a situation with several questions - the situation, its wordings
 * and each question. Otherwise (no record, or one that no longer matches) each stored prompt family is an ordinary
 * prompt with its stored wordings, the record lending only the origin and suggested kind where a first wording
 * matches.
 */
export function scanFormInput(args: {
  project: Pick<Project, "name" | "brand" | "category" | "competitors" | "audience" | "engine_set" | "search_cap">;
  record: ScanSetupRecord | null;
  intents: Intent[];
  prompts: Prompt[];
  assets: OwnAsset[];
  ownSites: string[];
}): ScanFormInput {
  const { project, record } = args;
  const base = {
    name: project.name,
    brand: project.brand,
    category: project.category,
    competitors: [...project.competitors],
    everyRivals: [...(record?.rivals ?? project.competitors)],
    audience: project.audience ?? null,
    engines: [...project.engine_set],
    searchCap: project.search_cap ?? null,
    assets: args.assets.map((a) => ({ name: a.name, forms: [...a.forms] })),
    ownSites: [...args.ownSites],
  };
  const intents = [...args.intents].filter((i) => SCAN_STAGES.has(i.stage)).sort((a, b) => a.seq - b.seq);
  const storedSeeds = intents.map((i) => i.text.trim());
  const recSeeds = (record?.prompts ?? []).map((p) => p.seed.trim());
  const matches =
    !!record &&
    recSeeds.length === storedSeeds.length &&
    new Set(recSeeds).size === recSeeds.length &&
    recSeeds.every((s) => storedSeeds.includes(s));

  if (!matches) {
    const recOf = new Map((record?.prompts ?? []).map((p) => [p.seed.trim(), p] as const));
    return {
      ...base,
      prompts: intents.map((i) => {
        const kind = i.stage as ScanKind;
        const ps = args.prompts.filter((p) => p.intent_id === i.id);
        const first = ps.find((p) => p.text.trim() === i.text.trim()) ?? ps[0] ?? null;
        const rec = recOf.get(i.text.trim());
        return {
          seed: i.text,
          kind,
          kindSuggested: rec?.kindSuggested ?? null,
          origin: rec?.origin ?? "customer",
          repeats: kind === "scan_term" ? first?.repeats ?? SCAN_TERM_REPEATS : null,
          wordings: kind === "scan_term" ? [] : ps.filter((p) => p !== first).map((p) => ({ text: p.text, asker: p.asker ?? null })),
          group: null,
          label: null,
        };
      }),
      pairs: [],
      groups: [],
      level2: [],
    };
  }

  const groups = record!.groups ?? [];
  const nameOf = new Map(groups.map((g) => [g.id, g.name] as const));
  const groupOf = new Map(groups.map((g) => [g.id, g] as const));
  const prompts: ScanFormInput["prompts"] = [];
  const pairs: ScanFormInput["pairs"] = [];
  const pairAt = new Map<string, ScanFormInput["pairs"][number]>();
  for (const p of record!.prompts) {
    const group = p.group ? nameOf.get(p.group) ?? null : null;
    if (p.pair && isQ(p.kind)) {
      let pr = pairAt.get(p.pair.id);
      if (!pr) {
        const fam = p.wordings ?? [];
        const pair = p.pair;
        pr = {
          group: group ?? "",
          situation: p.pair.situation,
          situationWordings: p.pair.situationWordings.map((text, k) => {
            const w = fam[k];
            // The engine's wording of situation wording k was stored joined to the same tail as wording k.
            const suffix = ` ${scanPairTail(pair, k + 1)}`;
            const engine = w?.edited && w.engineText ? (w.engineText.endsWith(suffix) ? w.engineText.slice(0, -suffix.length) : w.engineText) : undefined;
            return { text, asker: w?.asker ?? null, ...(engine ? { engineText: engine, edited: true } : {}) };
          }),
          origin: p.origin,
          ...(p.group && groupOf.get(p.group)?.category ? { category: groupOf.get(p.group)!.category } : {}),
          ...(p.group && groupOf.get(p.group)?.rivals?.length ? { rivals: [...groupOf.get(p.group)!.rivals!] } : {}),
          questions: [],
        };
        pairAt.set(p.pair.id, pr);
        pairs.push(pr);
      }
      pr.questions.push({
        label: p.label?.trim() ?? "",
        text: p.pair.question,
        kind: p.kind,
        kindSuggested: p.kindSuggested ?? null,
        ...(p.pair.questionWordings?.length ? { wordings: [...p.pair.questionWordings] } : {}),
        ...(p.pair.closing ? { closing: p.pair.closing } : {}),
        ...(p.pair.closingWordings?.length ? { closingWordings: [...p.pair.closingWordings] } : {}),
      });
      continue;
    }
    prompts.push({
      seed: p.seed,
      kind: p.kind,
      kindSuggested: p.kindSuggested ?? null,
      origin: p.origin,
      repeats: p.kind === "scan_term" ? p.repeats ?? SCAN_TERM_REPEATS : null,
      wordings: p.kind === "scan_term" ? [] : (p.wordings ?? []).map(wordingOut),
      group,
      label: p.label?.trim() || null,
    });
  }
  const l2 = groups.filter((g) => g.level === 2);
  return {
    ...base,
    prompts,
    pairs,
    groups: groups.filter((g) => g.level === 1).map((g) => ({ name: g.name, parent: g.parent ? nameOf.get(g.parent) ?? null : null })),
    level2: l2.map((g) => ({ name: g.name })),
  };
}

/** Reads a stored Scan and rebuilds its form. */
export async function loadScanForm(project: Project): Promise<ScanFormInput> {
  const [record, intents, prompts, assetsRaw, sitesRaw, dictionary] = await Promise.all([
    store.getSetupDecision(project.id),
    store.listIntents(project.id),
    store.listPrompts(project.id),
    store.getOwnAssets(project.id),
    store.getSiteOwners(project.id),
    store.getDictionary(project.id),
  ]);
  return scanFormInput({
    project,
    record: parseScanSetup(record),
    intents,
    prompts,
    assets: parseOwnAssets(assetsRaw),
    ownSites: ownSitesOf(parseSiteOwners(sitesRaw), brandEntry(dictionary, project.brand)?.id ?? null),
  });
}

/** A Scan's own sites after an edit: the previous brand entry's and the new one's ownership dropped from the sites no
 * longer listed (a site left with no owner loses its record, so it falls back to the site check), the listed sites
 * owned by the brand entry. Records the edit does not touch keep their time. */
export function editedSiteOwners(map: SiteOwnersMap, oldId: string | null, newId: string | null, sites: string[], at: string): SiteOwnersMap {
  const ids = new Set([oldId, newId].filter((x): x is string => !!x));
  let out: SiteOwnersMap = { ...map };
  const want = new Set(newId ? sites : []);
  for (const [site, rec] of Object.entries(map)) {
    if (!rec.owners.some((o) => ids.has(o))) continue;
    if (want.has(site) && rec.owners.includes(newId!) && !(oldId && oldId !== newId && rec.owners.includes(oldId))) continue;
    const kept = rec.owners.filter((o) => !ids.has(o));
    const owners = want.has(site) ? [...kept, newId!] : kept;
    if (owners.length === 0) {
      const next = { ...out };
      delete next[site];
      out = next;
    } else out = withSiteOwners(out, site, owners, at);
  }
  for (const site of want) {
    const rec = out[site];
    if (rec?.owners.includes(newId!)) continue;
    out = withSiteOwners(out, site, [...(rec?.owners ?? []), newId!], at);
  }
  return out;
}

export type ScanUpdateInput = Omit<ScanCreateInput, "userId" | "dictionary">;

/**
 * Replaces a Scan in place: name, brand, category, rivals, audience, assistants, search setting, the prompts (old
 * intents and prompts removed in the same transaction), the setup record, the named pieces and the brand's own sites.
 * The dictionary is kept; a brand or rival with no entry gets a bare one (no model call). The caller holds the edit
 * lease and has checked that the Scan has no run.
 */
export async function updateScan(project: Project, input: ScanUpdateInput): Promise<void> {
  const planned = planScanInput(input);
  const prompts = planned.prompts;
  if (prompts.length === 0) throw new ScanInputError("a Scan needs at least one prompt");
  const competitors = scanCompetitorList(input);
  await store.replaceInstrument(project.id, {
    reset: {
      name: input.name,
      category: input.category,
      audience: input.audience ?? null,
      competitors,
      moderators: project.moderators,
      scenarioJourneys: project.scenario_journeys,
      engineSet: input.engines,
      reasonTaxonomy: project.reason_taxonomy,
      brand: input.brand,
      keepDictionary: true,
    },
    cells: scanCells(prompts),
  });
  await store.setProjectSearchCap(project.id, input.searchCap);
  const assets = cleanOwnAssets(input.assets);
  const hadAssets = parseOwnAssets(await store.getOwnAssets(project.id)).length > 0;
  if (assets.length > 0 || hadAssets) await store.setOwnAssets(project.id, assets.length > 0 ? JSON.stringify(assets) : null);
  await store.setSetupDecision(project.id, JSON.stringify(scanSetupRecord(prompts, planned.groups, planned.everyRivals)));

  // Dictionary: keep every entry; add a bare one for a brand or rival none matches (canonical or alias).
  const before = await store.getDictionary(project.id);
  const known = new Set(before.flatMap((e) => [matchKey(e.canonical), ...e.aliases.map(matchKey)]));
  const add: { canonical: string; aliases: string[]; role: "competitor" | null }[] = [];
  [input.brand, ...competitors].forEach((b, i) => {
    const t = b.trim();
    if (!t || known.has(matchKey(t))) return;
    known.add(matchKey(t));
    add.push({ canonical: t, aliases: [], role: i === 0 ? null : "competitor" });
  });
  if (add.length > 0) await store.insertDictionaryEntries(project.id, add);
  const dictionary = add.length > 0 ? await store.getDictionary(project.id) : before;

  const sites = [...new Set(input.ownSites.map((s) => siteOf(s.trim())).filter((s): s is string => !!s))];
  const raw = await store.getSiteOwners(project.id);
  const map = parseSiteOwners(raw);
  const oldId = brandEntry(dictionary, project.brand)?.id ?? null;
  const newId = brandEntry(dictionary, input.brand)?.id ?? null;
  const next = editedSiteOwners(map, oldId, newId, sites, new Date().toISOString());
  if (JSON.stringify(next) !== JSON.stringify(map)) await store.setSiteOwners(project.id, Object.keys(next).length > 0 ? JSON.stringify(next) : null);
}
