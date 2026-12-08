import { store } from "../store";
import { isSampleProject } from "@/lib/product_kind";
import type { Intent, Project, Prompt, Run, RunSurface } from "../types";
import { activateQueuedMatchups, loadMatchupPromptsNotAsked, utcMs } from "./matchups";

/**
 * Per-surface collection cadence (Tyler 2026-10-01). A run collects the
 * "core" surface on the tracker's own cadence; the "worries" surface -
 * doubt cells carrying a ratified worry - rides only monthly-inclusion
 * waves, whatever the tracker's schedule.
 *
 * The decision is made once, at run creation, and stored on the run row
 * (runs.surfaces), so every later reader - drivers, metrics, progress -
 * reads what the run carried instead of re-deriving it from the clock.
 * runs.surfaces NULL = a run created before per-surface cadence, which
 * collected every prompt; it reads as carrying every surface.
 */

export type Surface = RunSurface;

/** Stages whose concern-bearing cells form the buyer-worries surface. */
export const WORRY_STAGES = new Set(["objections", "churn_triggers", "renewal"]);

/** Monthly inclusion lookback - the same margin the cron uses for its
 * monthly schedule, so a weekly tracker's 4th weekly wave (day 28) and a
 * monthly tracker's every wave both re-include the surface. */
export const WORRIES_LOOKBACK_DAYS = 27;

/** Zip-era doubt cells have concern NULL and stay on the core cadence. */
export function isWorryIntent(i: Pick<Intent, "stage" | "concern">): boolean {
  return WORRY_STAGES.has(i.stage) && i.concern != null;
}

/** Ids of the prompts on the worries surface (retired ones included). */
export function worryPromptIds(prompts: Prompt[], intents: Intent[]): Set<string> {
  const worryIntents = new Set(intents.filter(isWorryIntent).map((i) => i.id));
  if (worryIntents.size === 0) return new Set();
  return new Set(
    prompts
      .filter((p) => p.intent_id !== null && worryIntents.has(p.intent_id))
      .map((p) => p.id)
  );
}

export function runCarries(run: Pick<Run, "surfaces">, surface: Surface): boolean {
  return run.surfaces === null || run.surfaces.includes(surface);
}

/** Prompts whose surface this run carried - retired prompts kept, since a
 * past run may hold answers to a prompt retired after it. */
export function carriedPrompts(
  run: Pick<Run, "surfaces">,
  prompts: Prompt[],
  worryIds: Set<string>
): Prompt[] {
  if (worryIds.size === 0 || runCarries(run, "worries")) return prompts;
  return prompts.filter((p) => !worryIds.has(p.id));
}

/** THE collection choke point: the prompts a run asks. Every driver (live
 * runner, batch submission) and every progress denominator reads this.
 * `notAsked`: prompt ids the run never asked although they are live now -
 * an "Ask this matchup" set that went live after the run was created
 * (matchups.matchupPromptsNotAsked). Absent or empty = unchanged. */
export function promptsForRun(
  run: Pick<Run, "surfaces">,
  prompts: Prompt[],
  intents: Intent[],
  notAsked?: Set<string>
): Prompt[] {
  return carriedPrompts(run, prompts, worryPromptIds(prompts, intents)).filter(
    (p) => !p.retired && !(notAsked && notAsked.has(p.id))
  );
}

/** A project that is read once and never scheduled: one category of a
 * Sample (sample_id set, or kind "sample"). Trackers and Scans schedule as
 * before (a Scan may repeat on a schedule - SCAN spec section 13). */
export function isOneShotProject(p: Pick<Project, "kind" | "sample_id">): boolean {
  return isSampleProject(p);
}

/** How many times each assistant is asked a prompt in this run: the prompt's
 * own count when set (2026-12-07, a Scan's short terms), else the run's.
 * THE per-prompt repeat rule - every task list and every expected-answer
 * count reads this, so a prompt with no count of its own (every tracker
 * prompt) is asked exactly run.repeats times, as before. */
export function promptRepeats(p: Pick<Prompt, "repeats">, run: Pick<Run, "repeats">): number {
  const own = p.repeats;
  return own != null && Number.isFinite(own) && own >= 1 ? Math.floor(own) : run.repeats;
}

/** Planned answers per engine for a run's prompts: the sum of each prompt's
 * repeats (prompts x run.repeats when no prompt carries its own count). */
export function plannedAnswersPerEngine(prompts: Pick<Prompt, "repeats">[], run: Pick<Run, "repeats">): number {
  let n = 0;
  for (const p of prompts) n += promptRepeats(p, run);
  return n;
}

export async function loadRunPrompts(run: Run): Promise<Prompt[]> {
  const [prompts, intents, notAsked] = await Promise.all([
    store.listPrompts(run.project_id),
    store.listIntents(run.project_id),
    loadMatchupPromptsNotAsked(run),
  ]);
  return promptsForRun(run, prompts, intents, notAsked);
}

export interface NextRunPlan {
  surfaces: Surface[];
  /** Live prompts the next run would ask. */
  promptCount: number;
  /** Live worry-surface prompts; included in promptCount only when the
   * next run carries the surface. */
  worryPromptCount: number;
}

/**
 * The inclusion rule: the next run carries the worries surface iff the
 * tracker has live worry prompts AND no non-failed run created within the
 * last WORRIES_LOOKBACK_DAYS carried it. Failed runs don't count (their
 * wave is unusable, so the next run retries the surface). A tracker with no
 * worry prompts stores ["core"], so worries added later are collected on
 * the very next run rather than waiting out a lookback nothing filled.
 */
export function planNextRun(input: {
  prompts: Prompt[];
  intents: Intent[];
  runs: Run[];
  now?: number;
}): NextRunPlan {
  const live = input.prompts.filter((p) => !p.retired);
  const worryIds = worryPromptIds(live, input.intents);
  const worryPromptCount = worryIds.size;
  if (worryPromptCount === 0) {
    return { surfaces: ["core"], promptCount: live.length, worryPromptCount };
  }
  const cutoff = (input.now ?? Date.now()) - WORRIES_LOOKBACK_DAYS * 24 * 3600 * 1000;
  const recent = input.runs.some(
    (r) =>
      r.status !== "failed" &&
      runCarries(r, "worries") &&
      utcMs(r.created_at) > cutoff
  );
  return recent
    ? { surfaces: ["core"], promptCount: live.length - worryPromptCount, worryPromptCount }
    : { surfaces: ["core", "worries"], promptCount: live.length, worryPromptCount };
}

/** Run-creation entry point (manual runs route and cron alike). Queued
 * "Ask this matchup" questions go live here first (matchups.ts), so the run
 * about to be created - and every later one - asks them; both callers hold
 * the edit-setup lease around this and createRun. */
export async function planRunSurfaces(projectId: string): Promise<Surface[]> {
  await activateQueuedMatchups(projectId);
  const [prompts, intents, runs] = await Promise.all([
    store.listPrompts(projectId),
    store.listIntents(projectId),
    store.listRuns(projectId),
  ]);
  return planNextRun({ prompts, intents, runs }).surfaces;
}
