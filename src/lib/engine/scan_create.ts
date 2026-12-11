import { store } from "../store";
import { cleanOwnAssets } from "../own_assets";
import { siteOf } from "./facts/sources";
import { matchKey } from "../brand_key";
import type { OwnAsset, Project } from "../types";
import type { ScanKind, ScanSetupGroup, ScanSetupRecord } from "./scan_results";
import { scanPairPrompts } from "./scan_pair_text";
export { scanPairPrompts, type ScanPairTextInput } from "./scan_pair_text";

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
/** Prompt families per Scan, paired families included (2026-12-11). */
export const SCAN_FAMILIES_MAX = 80;
/** Questions that may follow one situation (2026-12-11). */
export const SCAN_PAIR_QUESTIONS_MAX = 6;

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
  /** The level 1 group the family belongs to, by name (2026-12-11); null/absent = ungrouped. A name no group lists
   * makes a group with no larger group above it. */
  group?: string | null;
  /** A short label naming what the question asks about; families in different level 1 groups with the same label
   * line up side by side in the results. */
  label?: string | null;
  /** Set by expandScanPairs only - never taken from a client: the situation and question this family joins. */
  pair?: ScanPairRecord | null;
}

/** What a paired family's record keeps to rebuild the form (the setup record's own type). The question's wordings,
 * its closing line and the closing's wordings are written only when given (2026-12-11). */
export type ScanPairRecord = NonNullable<ScanSetupRecord["prompts"][number]["pair"]>;

/** One situation and the questions that follow it (2026-12-11). The situation is reworded (ten wordings, the
 * original included); each question is attached VERBATIM to every situation wording, so every question of one
 * situation is asked on the identical ten situations. Each (situation, question) is one prompt family.
 * Since the owner's ruling of 2026-12-11 a question may carry its own wordings, matched ONE TO ONE with the
 * situation's (prompt j = situation wording j + question wording j), and may end in a closing line kept word for word
 * (or, with closingWordings, matched one to one the same way). A question with neither is attached word for word as
 * before. */
export interface ScanPairInput {
  /** The level 1 group its families go into (required). */
  group: string;
  situation: string;
  /** The situation's other wordings (at most SCAN_WORDINGS - 1). */
  situationWordings?: { text: string; asker?: string | null; engineText?: string; edited?: boolean }[];
  questions: {
    label: string;
    text: string;
    kind: "scan_choice" | "scan_find";
    kindSuggested?: ScanKind | null;
    /** The question's other wordings (text only), as many as the situation's other wordings, in the same order. */
    wordings?: string[] | null;
    /** A short line after the question, kept word for word and never reworded by a writer. */
    closing?: string | null;
    /** The closing line's other wordings (entered by hand), as many as the situation's other wordings. */
    closingWordings?: string[] | null;
  }[];
  origin?: "engine" | "customer";
  /** The situation's own category (2026-12-11): stored on its group in the setup record when given; never changes the
   * prompts. */
  category?: string | null;
  /** The situation's own rivals (2026-12-11): stored on its group and added to the project's rivals. */
  rivals?: string[] | null;
}

/** A level 1 group as entered: its name and, optionally, the name of the level 2 group it is part of. */
export interface ScanGroupInput {
  name: string;
  parent?: string | null;
}

/** A refusal the create route returns as a 400. */
export class ScanInputError extends Error {}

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
  /** Situations with several questions (2026-12-11); absent = none. */
  pairs?: ScanPairInput[];
  /** Level 1 groups (2026-12-11); a group a family names but this list lacks is made with no parent. */
  groups?: ScanGroupInput[];
  /** Level 2 groups, by name. */
  level2?: { name: string }[];
  /** The rivals for every situation (2026-12-11). Used only when some situation carries its own category or rivals:
   * then the project's rivals are these followed by each situation's (scanCompetitorList) and the record keeps them.
   * Otherwise `competitors` is the rival list, exactly as before. */
  everyRivals?: string[] | null;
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

/** The setup record. Version 1 (byte-identical to before 2026-12-11) when no family carries a group, a label or a
 * pair; version 2 otherwise, with the group list and each family's group id, label and pair. `everyRivals` (the rivals
 * for every situation) is written only when given - planScan gives it only when a group carries its own category or
 * rivals. */
export function scanSetupRecord(prompts: ScanPromptInput[], groups: ScanSetupGroup[] = [], everyRivals?: string[] | null): ScanSetupRecord {
  const v2 = groups.length > 0 || prompts.some((p) => p.group?.trim() || p.label?.trim() || p.pair);
  const idOf = new Map(groups.filter((g) => g.level === 1).map((g) => [g.name.toLowerCase(), g.id]));
  return {
    kind: "scan",
    version: v2 ? 2 : 1,
    ...(v2 ? { groups } : {}),
    ...(v2 && everyRivals ? { rivals: everyRivals } : {}),
    prompts: prompts.map((p) => ({
      seed: p.seed,
      kind: p.kind,
      kindSuggested: p.kindSuggested ?? null,
      origin: p.origin,
      repeats: p.kind === "scan_term" ? p.repeats ?? SCAN_TERM_REPEATS : null,
      wordings: p.wordings ?? [],
      ...(v2
        ? {
            group: p.group ? idOf.get(p.group.trim().toLowerCase()) ?? null : null,
            label: p.label?.trim() || null,
            pair: p.pair ?? null,
          }
        : {}),
    })),
  };
}

const ci = (s: string) => s.trim().toLowerCase();

/** Names trimmed, empties dropped, the first spelling of each kept (case-blind). */
export function uniqueNames(names: (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of names) {
    const t = (n ?? "").trim();
    if (!t || seen.has(ci(t))) continue;
    seen.add(ci(t));
    out.push(t);
  }
  return out;
}

/** True when some situation carries its own category or rivals (2026-12-11). */
export function usesSituationExtras(pairs: ScanPairInput[] | undefined): boolean {
  return (pairs ?? []).some((p) => !!p.category?.trim() || uniqueNames(p.rivals ?? []).length > 0);
}

/** The project's rival list. With situations that carry their own category or rivals: the rivals for every situation
 * followed by each situation's, first appearance wins, no repeats (case-blind). Otherwise `competitors`, unchanged. */
export function scanCompetitorList(input: Pick<ScanCreateInput, "competitors" | "pairs" | "everyRivals">): string[] {
  if (!usesSituationExtras(input.pairs)) return input.competitors;
  return uniqueNames([...(input.everyRivals ?? []), ...(input.pairs ?? []).flatMap((p) => p.rivals ?? [])]);
}

/** A paired situation's families: the situation's wordings cleaned once (trimmed, deduped case-blind against the
 * original and each other), then every question attached verbatim to the same wordings in the same order. The joined
 * texts are built here, never taken from a client. Refuses a pair that breaks the rules. */
export function expandScanPairs(pairs: ScanPairInput[]): ScanPromptInput[] {
  const out: ScanPromptInput[] = [];
  pairs.forEach((pr, pi) => {
    const situation = pr.situation.trim();
    const group = pr.group?.trim() ?? "";
    if (!group) throw new ScanInputError("a situation with several questions needs a group name");
    if (!situation) throw new ScanInputError("a situation with several questions needs its situation");
    if (situation.includes("?")) throw new ScanInputError(`the situation for "${group}" is a statement - put the questions in the question list`);
    const given = pr.situationWordings ?? [];
    if (given.length > SCAN_WORDINGS - 1) throw new ScanInputError(`a situation has at most ${SCAN_WORDINGS - 1} other wordings`);
    const seen = new Set<string>([ci(situation)]);
    // The situation's wordings cleaned once; `keep` holds the index each kept one had as given, so a question's or a
    // closing line's own wordings (given in the same order) are matched to the same situation wording.
    const keep: number[] = [];
    const sw: typeof given = [];
    given.forEach((w, k) => {
      const text = w.text.trim();
      if (!text || seen.has(ci(text))) return;
      seen.add(ci(text));
      keep.push(k);
      sw.push({ ...w, text });
    });
    if (pr.questions.length === 0 || pr.questions.length > SCAN_PAIR_QUESTIONS_MAX)
      throw new ScanInputError(`a situation needs 1 to ${SCAN_PAIR_QUESTIONS_MAX} questions`);
    const labels = new Set<string>();
    const texts = new Set<string>();
    const id = `p${pi + 1}`;
    for (const q of pr.questions) {
      const label = q.label.trim();
      const text = q.text.trim();
      if (!label) throw new ScanInputError(`every question after the situation in "${group}" needs a label`);
      if (!text) throw new ScanInputError(`a question after the situation in "${group}" is empty`);
      if ((q.kind as string) === "scan_term") throw new ScanInputError("a short term cannot follow a situation");
      if (labels.has(ci(label))) throw new ScanInputError(`two questions in "${group}" share the label "${label}"`);
      if (texts.has(ci(text))) throw new ScanInputError(`a question repeats in "${group}"`);
      labels.add(ci(label));
      texts.add(ci(text));
      const closing = q.closing?.trim() || "";
      const own = (list: string[] | null | undefined, what: string): string[] | null => {
        if (!list || list.length === 0) return null;
        if (list.length !== given.length)
          throw new ScanInputError(
            `the question "${label}" in "${group}" has ${list.length} other ${what}; its situation has ${given.length} - give one for each situation wording`
          );
        const t = list.map((x) => x.trim());
        if (keep.some((k) => !t[k])) throw new ScanInputError(`one of the other ${what} of the question "${label}" in "${group}" is empty`);
        return keep.map((k) => t[k]);
      };
      const qw = own(q.wordings, "wordings");
      const cw = own(q.closingWordings, "wordings of its closing line");
      if (cw && !closing) throw new ScanInputError(`the question "${label}" in "${group}" has wordings of a closing line but no closing line`);
      const texts10 = scanPairPrompts({
        situation,
        situationWordings: sw.map((w) => w.text),
        question: text,
        questionWordings: qw,
        closing: closing || null,
        closingWordings: cw,
      });
      // An edited situation wording's engine text joined to the same tail as the wording it stands for.
      const tailAt = (j: number) => texts10[j].slice(sw[j - 1].text.length + 1);
      out.push({
        seed: texts10[0],
        kind: q.kind,
        kindSuggested: q.kindSuggested ?? null,
        origin: pr.origin ?? "customer",
        wordings: sw.map((w, k) => ({
          text: texts10[k + 1],
          asker: w.asker ?? null,
          ...(w.edited && w.engineText ? { engineText: `${w.engineText.trim()} ${tailAt(k + 1)}`, edited: true } : {}),
        })),
        repeats: null,
        group,
        label,
        pair: {
          id,
          situation,
          question: text,
          situationWordings: sw.map((w) => w.text),
          ...(qw ? { questionWordings: qw } : {}),
          ...(closing ? { closing } : {}),
          ...(cw ? { closingWordings: cw } : {}),
        },
      });
    }
  });
  return out;
}

/** The families and the group list for a Scan: loose prompts cleaned as before, paired families after them, every
 * group name resolved. Refuses a duplicate group name in one level, a parent that does not exist, a paired family that
 * would collide with another family, a label used twice in one level 1 group, and more than SCAN_FAMILIES_MAX
 * families. Groups that end up holding nothing are left out. */
export function planScan(input: Pick<ScanCreateInput, "prompts" | "pairs" | "groups" | "level2" | "everyRivals">): { prompts: ScanPromptInput[]; groups: ScanSetupGroup[]; everyRivals?: string[] } {
  const loose = cleanScanPrompts(input.prompts.map((p) => ({ ...p, pair: null })));
  const paired = expandScanPairs(input.pairs ?? []);
  const seeds = new Set(loose.map((p) => ci(p.seed)));
  for (const p of paired) {
    if (seeds.has(ci(p.seed))) throw new ScanInputError(`"${p.seed}" is asked twice`);
    seeds.add(ci(p.seed));
  }
  const prompts = [...loose, ...paired];
  if (prompts.length > SCAN_FAMILIES_MAX) throw new ScanInputError(`a Scan holds at most ${SCAN_FAMILIES_MAX} prompts`);

  const l2: { id: string; name: string }[] = [];
  for (const g of input.level2 ?? []) {
    const name = g.name.trim();
    if (!name) throw new ScanInputError("a group needs a name");
    if (l2.some((x) => ci(x.name) === ci(name))) throw new ScanInputError(`two larger groups are named "${name}"`);
    l2.push({ id: `l2_${l2.length + 1}`, name });
  }
  const l1: { id: string; name: string; parent: string | null }[] = [];
  for (const g of input.groups ?? []) {
    const name = g.name.trim();
    if (!name) throw new ScanInputError("a group needs a name");
    if (l1.some((x) => ci(x.name) === ci(name))) throw new ScanInputError(`two groups are named "${name}"`);
    const parentName = g.parent?.trim() || null;
    const parent = parentName ? l2.find((x) => ci(x.name) === ci(parentName)) : null;
    if (parentName && !parent) throw new ScanInputError(`"${name}" is part of "${parentName}", which is not in the list of larger groups`);
    l1.push({ id: `l1_${l1.length + 1}`, name, parent: parent?.id ?? null });
  }
  for (const p of prompts) {
    const name = p.group?.trim();
    if (!name) continue;
    if (!l1.some((x) => ci(x.name) === ci(name))) l1.push({ id: `l1_${l1.length + 1}`, name, parent: null });
  }
  // A label once per level 1 group.
  const byGroup = new Map<string, Set<string>>();
  for (const p of prompts) {
    const g = p.group?.trim();
    const label = p.label?.trim();
    if (!g || !label) continue;
    const set = byGroup.get(ci(g)) ?? new Set<string>();
    if (set.has(ci(label))) throw new ScanInputError(`two prompts in "${g}" share the label "${label}"`);
    set.add(ci(label));
    byGroup.set(ci(g), set);
  }
  const used1 = new Set(prompts.map((p) => p.group?.trim()).filter((g): g is string => !!g).map(ci));
  const kept1 = l1.filter((g) => used1.has(ci(g.name)));
  const used2 = new Set(kept1.map((g) => g.parent).filter((x): x is string => !!x));
  // A situation's own category and rivals (2026-12-11), on its group: the first category given, the rivals merged.
  const extras = new Map<string, { category: string; rivals: string[] }>();
  for (const pr of input.pairs ?? []) {
    const key = ci(pr.group ?? "");
    if (!key) continue;
    const cur = extras.get(key) ?? { category: "", rivals: [] };
    extras.set(key, { category: cur.category || pr.category?.trim() || "", rivals: uniqueNames([...cur.rivals, ...(pr.rivals ?? [])]) });
  }
  const withExtras = (name: string) => {
    const x = extras.get(ci(name));
    return { ...(x?.category ? { category: x.category } : {}), ...(x && x.rivals.length > 0 ? { rivals: x.rivals } : {}) };
  };
  const groups: ScanSetupGroup[] = [
    ...l2.filter((g) => used2.has(g.id)).map((g) => ({ id: g.id, name: g.name, level: 2 as const, parent: null })),
    ...kept1.map((g) => ({ id: g.id, name: g.name, level: 1 as const, parent: g.parent, ...withExtras(g.name) })),
  ];
  const extra = usesSituationExtras(input.pairs);
  // Families name their group as entered; the record stores its id (scanSetupRecord matches case-blind).
  return {
    prompts: prompts.map((p) => (p.group?.trim() ? { ...p, group: p.group.trim() } : { ...p, group: null })),
    groups,
    ...(extra ? { everyRivals: uniqueNames(input.everyRivals ?? []) } : {}),
  };
}

/** The planned families and groups for create and edit alike. No groups and no pairs: exactly the prompts and record
 * as before 2026-12-11 (cleanScanPrompts); otherwise planScan. */
export function planScanInput(input: Pick<ScanCreateInput, "prompts" | "pairs" | "groups" | "level2" | "everyRivals">): { prompts: ScanPromptInput[]; groups: ScanSetupGroup[]; everyRivals?: string[] } {
  const plain = !(input.pairs?.length || input.groups?.length || input.level2?.length || input.prompts.some((p) => p.group?.trim() || p.label?.trim()));
  return plain ? { prompts: cleanScanPrompts(input.prompts), groups: [] as ScanSetupGroup[] } : planScan(input);
}

/** The instrument rows replaceInstrument writes for planned families: one intent per family, its first wording then
 * the others. */
export function scanCells(prompts: ScanPromptInput[]) {
  return prompts.map((p) => ({
    intent: { stage: p.kind, layer: LAYER[p.kind], situation: null, angle: "generic", qtype: QTYPE[p.kind], text: p.seed },
    prompts: [
      { text: p.seed, theme: THEME[p.kind], asker: null, repeats: p.kind === "scan_term" ? p.repeats ?? SCAN_TERM_REPEATS : null },
      ...(p.wordings ?? []).map((w) => ({ text: w.text, theme: THEME[p.kind], asker: w.asker ?? null })),
    ],
  }));
}

export async function createScan(input: ScanCreateInput): Promise<Project> {
  const planned = planScanInput(input);
  const prompts = planned.prompts;
  if (prompts.length === 0) throw new ScanInputError("a Scan needs at least one prompt");
  const competitors = scanCompetitorList(input);
  const project = await store.createProject({
    name: input.name,
    brand: input.brand,
    competitors,
    category: input.category,
    audience: input.audience ?? null,
    userId: input.userId,
    reasonTaxonomy: [],
    engineSet: input.engines,
    kind: "scan",
    searchCap: input.searchCap,
  });
  try {
    await store.replaceInstrument(project.id, { reset: null, cells: scanCells(prompts) });
  } catch (err) {
    await store.deleteProject(project.id).catch(() => {});
    throw err;
  }
  const assets = cleanOwnAssets(input.assets);
  if (assets.length > 0) await store.setOwnAssets(project.id, JSON.stringify(assets));
  await store.setSetupDecision(project.id, JSON.stringify(scanSetupRecord(prompts, planned.groups, planned.everyRivals)));
  await input.dictionary(project.id, [input.brand, ...competitors]);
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
