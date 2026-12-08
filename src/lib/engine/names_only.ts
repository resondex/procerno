import type { AnswerCodes, Intent, Prompt, ResponseMetaRow } from "@/lib/types";
import { isNamesOnlyStage } from "./views";

/**
 * Names-only answers (2026-12-07, SCAN spec): Scan's "where to find" and short-term questions are never sent to
 * the coder. Their answer_codes row carries the brand names the discovery brands pass detected
 * (responses.discovery_brands) as mentions and nothing else - every other field is null, because the "names"
 * schema asks nothing else (views.ts SCHEMA_FIELDS.names). No model call: the brands pass already ran.
 *
 * The brands pass records names only, so every mention's framing is "mentioned": "recommended" never fires on a
 * names-only question.
 */

export const NAMES_ONLY_CONTRACT = "names_only:v1";

/** Brand names from a stored discovery_brands value; null when the brands pass has not run on the answer. */
export function brandsOf(discoveryBrands: string | null | undefined): string[] | null {
  if (discoveryBrands == null) return null;
  try {
    const v = JSON.parse(discoveryBrands);
    return Array.isArray(v) ? v.filter((b): b is string => typeof b === "string" && b.trim().length > 0) : null;
  } catch {
    return null;
  }
}

/** The answer_codes row for one names-only answer, or null when its brands pass has not run. Names are kept as
 * written, first appearance first (rank 1-based), duplicates dropped case-blind. */
export function namesOnlyRow(
  r: Pick<ResponseMetaRow, "id" | "discovery_brands">,
  base: { source: string; run_id: string; project_id: string }
): AnswerCodes | null {
  const brands = brandsOf(r.discovery_brands);
  if (!brands) return null;
  const seen = new Set<string>();
  const mentions: { brand: string; framing: string; rank: number }[] = [];
  for (const b of brands) {
    const name = b.trim();
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    mentions.push({ brand: name, framing: "mentioned", rank: mentions.length + 1 });
  }
  return {
    response_id: r.id,
    source: base.source,
    run_id: base.run_id,
    project_id: base.project_id,
    contract: NAMES_ONLY_CONTRACT,
    schema: "names",
    outcome: null,
    top_pick: null,
    tier_stance: null,
    worth_it: null,
    proceed_or_avoid: null,
    keep_or_leave: null,
    premise_verdict: null,
    category_routed: null,
    relationship_verdict: null,
    case_strength: null,
    growth_stance: null,
    clarification_requested: null,
    includes_prices: null,
    includes_specs: null,
    quote: null,
    premise_quote: null,
    reasons: null,
    topics: null,
    uncoded: null,
    destinations: null,
    redirect_to: null,
    pairings: null,
    mentions,
    decision_rules: null,
  };
}

/** Split a run's uncoded answers into names-only ones (by their prompt's intent stage) and the rest. */
export function splitNamesOnly(
  uncoded: ResponseMetaRow[],
  prompts: Pick<Prompt, "id" | "intent_id">[],
  intents: Pick<Intent, "id" | "stage">[]
): { namesOnly: ResponseMetaRow[]; rest: ResponseMetaRow[] } {
  const stageOfIntent = new Map(intents.map((i) => [i.id, i.stage]));
  const stageOfPrompt = new Map(prompts.map((p) => [p.id, p.intent_id ? stageOfIntent.get(p.intent_id) ?? null : null]));
  const namesOnly: ResponseMetaRow[] = [];
  const rest: ResponseMetaRow[] = [];
  for (const r of uncoded) {
    const stage = stageOfPrompt.get(r.prompt_id);
    if (stage && isNamesOnlyStage(stage)) namesOnly.push(r);
    else rest.push(r);
  }
  return { namesOnly, rest };
}
