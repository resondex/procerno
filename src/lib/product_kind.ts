import type { Project } from "@/lib/types";

/**
 * Per-product rules (2026-12-07, SAMPLE / SCAN specs) that pages and the engine read in ONE place. Pure and
 * browser-safe. A tracker (kind "tracker", no sample) answers every predicate the way it always has.
 */

type KindOf = Pick<Project, "kind" | "sample_id">;

/** A category of a Sample: kind "sample", or any project that belongs to a sample. */
export function isSampleProject(p: KindOf): boolean {
  return p.kind === "sample" || p.sample_id != null;
}

/** A Scan project. */
export function isScanProject(p: KindOf): boolean {
  return p.kind === "scan";
}

/**
 * Whether the app itself may start a collection on this project (a button, the runs route, the cron). DECIDED
 * (Tyler, 2026-12-07): a Sample category or a Scan is collected only by Procerno staff, by hand, for now - the
 * app shows no Collect control for them and refuses to start one. Trackers are unchanged.
 */
export function appMayCollect(p: KindOf): boolean {
  return !isSampleProject(p) && !isScanProject(p);
}

/**
 * Whether a project's pages show anything read from the coder's reason codes ("What the answer weighs",
 * arguments by who is picked, argument findings on the Overview and in the Brief, topics covered, the Arguments
 * tables on the Data page). DECIDED (Tyler, 2026-12-07, SAMPLE spec section 3): a Sample shows none - its codes
 * are stored and never shown.
 */
export function showsReasonCodes(p: KindOf): boolean {
  return !isSampleProject(p);
}

/** Stages a Sample does not offer, each with the line the menu shows for it. */
export const SAMPLE_LEFT_OUT: Readonly<Record<string, string>> = {
  criteria: "Not offered on a Sample: its whole read is reason codes, which a Sample does not show.",
};

/** A stage menu for the project: a Sample's menu leaves out SAMPLE_LEFT_OUT stages and returns them with their
 * line; any other project's menu is returned unchanged. */
export function stageMenuFor<T extends { key: string }>(
  p: KindOf,
  stages: readonly T[]
): { offered: T[]; leftOut: { key: string; why: string }[] } {
  if (!isSampleProject(p)) return { offered: [...stages], leftOut: [] };
  const offered: T[] = [];
  const leftOut: { key: string; why: string }[] = [];
  for (const s of stages) {
    const why = SAMPLE_LEFT_OUT[s.key];
    if (why) leftOut.push({ key: s.key, why });
    else offered.push(s);
  }
  return { offered, leftOut };
}
