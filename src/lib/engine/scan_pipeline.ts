import { store } from "../store";
import { withCostContext } from "../cost_log";
import { runBrandDiscovery } from "./discovery";
import { consolidateTaxonomy, type TaxonomyProposal } from "./consolidate";
import { isNamesOnlyStage } from "./views";
import type { Intent, Project, Prompt, ResponseMetaRow } from "../types";

/**
 * The Scan's reading pipeline (2026-12-07, SCAN spec section 7), the parts that differ from a tracker. Called from
 * the shared first-run bootstrap (bootstrap.ts) and the coding chunk (runner.ts), only on kind "scan".
 *
 *  - The open census (discovery codes) runs ONLY on "asks what to get" answers - the coder reads only those, and the
 *    census exists only because the coder's prompt needs a code list (the Sample decision: unseen census, no gate,
 *    no reason codes shown). The brands pass runs on every answer.
 *  - The codebook is ratified from the census's own recommendation with no gate (scanCodebook); a Scan with no
 *    "asks what to get" prompt ratifies an empty list and the coder never runs.
 *  - The brand dictionary waits for a staff read (the existing dictionary confirm), as for Samples.
 *  - A scheduled run (codebook already ratified, no bootstrap) runs the brands pass on its names-only answers before
 *    their rows are written (scanBrandsPass) - the gap the foundation left.
 */

const DISCOVERY_BODIES = 2000;
const BRANDS_MAX_FAILS = 3;
const FAIL_MEMORY_MS = 24 * 3600_000;
const failKey = (responseId: string) => `disc_fail:brands:${responseId}`;

/** Stage of each answer's prompt. */
function stageMap(prompts: Pick<Prompt, "id" | "intent_id">[], intents: Pick<Intent, "id" | "stage">[]) {
  const stageOfIntent = new Map(intents.map((i) => [i.id, i.stage]));
  return new Map(prompts.map((p) => [p.id, p.intent_id ? stageOfIntent.get(p.intent_id) ?? null : null]));
}

/** The answers the open census and the coder read on a Scan: "asks what to get" only. */
export async function scanCodedAnswers(responses: ResponseMetaRow[], projectId: string): Promise<ResponseMetaRow[]> {
  const [prompts, intents] = await Promise.all([store.listPrompts(projectId), store.listIntents(projectId)]);
  const stage = stageMap(prompts, intents);
  return responses.filter((r) => stage.get(r.prompt_id) === "scan_choice");
}

/** Names-only answers with no brands pass yet (pure). */
export function namesOnlyWaiting(
  responses: Pick<ResponseMetaRow, "id" | "prompt_id" | "discovery_brands">[],
  prompts: Pick<Prompt, "id" | "intent_id">[],
  intents: Pick<Intent, "id" | "stage">[]
) {
  const stage = stageMap(prompts, intents);
  return responses.filter((r) => {
    const s = stage.get(r.prompt_id);
    return !!s && isNamesOnlyStage(s) && r.discovery_brands == null;
  });
}

/**
 * The Scan codebook, with no gate: the census's proposal is consolidated (when there are "asks what to get" answers
 * with open codes) and ratified at once from the proposal's own recommendation. Its reason codes are stored and never
 * shown. With no such answers, an empty list is ratified. Writes only while the codebook is still unratified.
 */
export async function scanCodebook(project: Project, census: ResponseMetaRow[]): Promise<void> {
  if ((project.taxonomy_status ?? "pending") === "ratified") return;
  const rows = census.filter((r) => r.discovery_codes !== null).map((r) => ({ responseId: r.id, phrases: JSON.parse(r.discovery_codes!) as string[] }));
  let codes: string[] = [];
  if (rows.length > 0) {
    let proposal: TaxonomyProposal | null = null;
    if (project.taxonomy_proposal && project.taxonomy_status === "proposed") proposal = JSON.parse(project.taxonomy_proposal) as TaxonomyProposal;
    else {
      proposal = await consolidateTaxonomy(project.brand, rows, { category: project.category });
      const now = await store.getProject(project.id);
      if ((now?.taxonomy_status ?? "pending") !== "pending") return;
      await store.setTaxonomyProposal(project.id, JSON.stringify(proposal));
    }
    const recommended = proposal.codes.filter((c) => c.recommendation === "include").map((c) => c.code);
    codes = recommended.length > 0 ? recommended : proposal.codes.map((c) => c.code);
  }
  const now = await store.getProject(project.id);
  if ((now?.taxonomy_status ?? "pending") === "ratified") return;
  await store.ratifyTaxonomy(
    project.id,
    codes,
    JSON.stringify({ auto: "scan_unseen_census", at: new Date().toISOString(), census: rows.length, codes })
  );
}

/**
 * The brands pass on names-only answers that do not have it yet (a scheduled Scan run - the first run's bootstrap
 * runs it on every answer). Mutates each row's discovery_brands in place as results land, so the caller's names-only
 * rows can be written in the same chunk. An answer that fails BRANDS_MAX_FAILS drives in a day is left waiting (the
 * run holds with a note). SPENDS (the brands pass model).
 */
export async function scanBrandsPass(rows: ResponseMetaRow[], project: Project, deadline: number): Promise<void> {
  const waiting = rows.filter((r) => r.discovery_brands == null);
  if (waiting.length === 0) return;
  const fails = await store.cacheGetMany(waiting.map((r) => failKey(r.id)), FAIL_MEMORY_MS);
  const todo = waiting.filter((r) => Number(fails.get(failKey(r.id)) ?? 0) < BRANDS_MAX_FAILS).slice(0, DISCOVERY_BODIES);
  if (todo.length === 0) return;
  const promptText = new Map((await store.listPrompts(project.id)).map((p) => [p.id, p.text]));
  const text = new Map((await store.getResponseTexts(todo.map((r) => r.id))).map((t) => [t.id, t.text]));
  const byId = new Map(todo.map((r) => [r.id, r]));
  await withCostContext({ purpose: "discovery:brands" }, () =>
    runBrandDiscovery(
      todo.map((r) => ({ id: r.id, engine: r.model, prompt: promptText.get(r.prompt_id) ?? "", text: text.get(r.id) ?? "" })),
      {
        concurrency: 16,
        deadlineMs: deadline,
        onResult: async (row) => {
          await store.writeResponseDiscovery(row.responseId, { brands: row.brands });
          const r = byId.get(row.responseId);
          if (r) r.discovery_brands = JSON.stringify(row.brands);
        },
        onFailure: async (id) => {
          const n = Number((await store.cacheGet(failKey(id), FAIL_MEMORY_MS)) ?? 0) + 1;
          await store.cacheSet(failKey(id), String(n));
        },
      }
    )
  );
}

/** A Scan reads its results under the coder's source once every answer has a row: set it then, never overwrite one
 * a person chose. */
export async function markScanCoded(project: Project, source: string): Promise<void> {
  if (project.kind !== "scan" || project.codes_source) return;
  const now = await store.getProject(project.id);
  if (now && !now.codes_source) await store.setCodesSource(project.id, source);
}

/** The run note while a Scan's brand board waits for its staff read. */
export const SCAN_DICTIONARY_NOTE = "brand board awaiting the staff read";
