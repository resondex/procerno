import { store } from "../store";
import { parseScanSetup, type ScanSetupRecord } from "./scan_results";
import type { Project } from "../types";

/** One prompt row of "The questions" card. */
export interface ScanPagePrompt {
  intentId: string;
  text: string;
  kind: string;
  wordings: number;
  repeats: number | null;
  origin: "engine" | "customer" | null;
}

/** A row inside a group: an ordinary prompt (with its label), or one situation shown once with its questions. */
export type ScanPageItem =
  | { type: "prompt"; prompt: ScanPagePrompt; label: string | null }
  | {
      type: "situation";
      key: string;
      situation: string;
      wordings: number;
      origin: "engine" | "customer" | null;
      /** `closing` and `ownWordings` appear only when the question has a closing line, or its own wordings (or its
       * closing line's), 2026-12-11. ownWordings counts the original. */
      questions: { intentId: string; label: string | null; question: string; kind: string; origin: "engine" | "customer" | null; closing?: string; ownWordings?: number }[];
    };

/** "The questions" by group (2026-12-11): larger groups with their groups, then groups in no larger group, then items in
 * no group. Null when the setup record has no groups, labels or paired prompts - the card then lists by kind. */
export interface ScanPageGroups {
  larger: { id: string; name: string; groups: { id: string; name: string; items: ScanPageItem[] }[] }[];
  loose: { id: string; name: string; items: ScanPageItem[] }[];
  ungrouped: ScanPageItem[];
  /** Some prompt sits in a group - the ungrouped items then get a "Not in a group" heading. */
  anyGrouped: boolean;
}

/** Builds the grouped view of the questions. Record prompts are matched to intents by the seed's text, as origin is. */
function groupQuestions(record: ScanSetupRecord | null, rows: ScanPagePrompt[]): ScanPageGroups | null {
  if (!record) return null;
  const groups = record.groups ?? [];
  const has = groups.length > 0 || record.prompts.some((p) => p.group || p.label?.trim() || p.pair);
  if (!has) return null;
  const recOf = new Map(record.prompts.map((p) => [p.seed.trim(), p] as const));
  const l1 = groups.filter((g) => g.level === 1);
  const l2 = groups.filter((g) => g.level === 2);
  const groupOf = (r: ScanPagePrompt): string | null => {
    const g = recOf.get(r.text.trim())?.group ?? null;
    return g && l1.some((x) => x.id === g) ? g : null;
  };
  // Items per group key, in intent order; a situation appears where its first question does.
  const itemsOf = new Map<string | null, ScanPageItem[]>();
  const situationAt = new Map<string, Extract<ScanPageItem, { type: "situation" }>>();
  for (const r of rows) {
    const rec = recOf.get(r.text.trim());
    const g = groupOf(r);
    const list = itemsOf.get(g) ?? [];
    itemsOf.set(g, list);
    const label = rec?.label?.trim() || null;
    if (rec?.pair) {
      const key = `${g ?? ""}|${rec.pair.id}`;
      let item = situationAt.get(key);
      if (!item) {
        item = { type: "situation", key, situation: rec.pair.situation, wordings: r.wordings, origin: r.origin, questions: [] };
        situationAt.set(key, item);
        list.push(item);
      }
      item.wordings = Math.max(item.wordings, r.wordings);
      if (item.origin !== r.origin) item.origin = null;
      const own = Math.max(rec.pair.questionWordings?.length ?? 0, rec.pair.closingWordings?.length ?? 0);
      item.questions.push({
        intentId: r.intentId,
        label,
        question: rec.pair.question,
        kind: r.kind,
        origin: r.origin,
        ...(rec.pair.closing ? { closing: rec.pair.closing } : {}),
        ...(own > 0 ? { ownWordings: own + 1 } : {}),
      });
    } else list.push({ type: "prompt", prompt: r, label });
  }
  const node = (g: { id: string; name: string }) => ({ id: g.id, name: g.name, items: itemsOf.get(g.id) ?? [] });
  const larger = l2
    .map((g2) => ({ id: g2.id, name: g2.name, groups: l1.filter((g) => g.parent === g2.id).map(node).filter((g) => g.items.length > 0) }))
    .filter((g2) => g2.groups.length > 0);
  const loose = l1
    .filter((g) => !g.parent || !l2.some((x) => x.id === g.parent))
    .map(node)
    .filter((g) => g.items.length > 0);
  const ungrouped = itemsOf.get(null) ?? [];
  const anyGrouped = [...itemsOf.keys()].some((k) => k !== null && (itemsOf.get(k)?.length ?? 0) > 0);
  return { larger, loose, ungrouped, anyGrouped };
}

/** What the Scan page's first paint needs (2026-12-07): the project, its newest run and the prompt families with
 * who wrote them. Never answer bodies. Shaped for ScanPage (src/app/projects/[id]/scan_page.tsx). `canEdit` (a member
 * with write access, never a share link) shows the "Edit setup" link while the Scan has no run (2026-12-11). */
export async function scanPageProps(project: Project, staff: boolean, canEdit = false) {
  const [runs, intents, prompts, setup] = await Promise.all([
    store.listRuns(project.id),
    store.listIntents(project.id),
    store.listPrompts(project.id),
    store.getSetupDecision(project.id),
  ]);
  const record = parseScanSetup(setup);
  const originOf = new Map((record?.prompts ?? []).map((p) => [p.seed.trim(), p.origin] as const));
  const run = runs[0] ?? null;
  const rows: ScanPagePrompt[] = intents
    .filter((i) => i.stage.startsWith("scan_"))
    .map((i) => {
      const ps = prompts.filter((p) => p.intent_id === i.id);
      return {
        intentId: i.id,
        text: i.text,
        kind: i.stage,
        wordings: ps.length,
        repeats: ps.find((p) => p.repeats != null)?.repeats ?? null,
        origin: originOf.get(i.text.trim()) ?? null,
      };
    });
  return JSON.parse(
    JSON.stringify({
      project: {
        id: project.id,
        name: project.name,
        brand: project.brand,
        category: project.category,
        search_cap: project.search_cap,
        codes_source: project.codes_source,
        engine_set: project.engine_set,
      },
      run: run ? { id: run.id, status: run.status, error: run.error, created_at: run.created_at } : null,
      prompts: rows,
      groups: groupQuestions(record, rows),
      staff,
      canEdit: canEdit && !run,
    })
  );
}

