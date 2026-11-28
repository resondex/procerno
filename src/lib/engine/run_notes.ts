import { store } from "../store";
import type { RunStatus } from "../types";

/**
 * The run note (runs.error) on non-terminal statuses. The first chunk's
 * preflight verdict ("engine(s) failed preflight and were skipped: a, b") is
 * READ BACK by every later chunk and by the staged-wording collector to keep
 * dead engines out of the panel, so a later note must never overwrite it: it
 * stays as the note's first segment and the newer note follows after "; ".
 * Before 2026-11-28 the store dropped every note on running / collected, so
 * the verdict was never stored and later chunks re-asked dead engines.
 */
export const PREFLIGHT_PREFIX = "engine(s) failed preflight";

/** The engines the run's preflight dropped, read from its note. */
export function preflightDead(note: string | null | undefined): string[] {
  if (!note?.startsWith(PREFLIGHT_PREFIX)) return [];
  const first = note.split(";")[0];
  return first
    .slice(first.indexOf(":") + 1)
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

/** The note to store: the preflight segment of `prev` (when it has one)
 * followed by `note`. undefined = no new note (the store keeps the old). */
export function noteKeepingPreflight(prev: string | null | undefined, note: string | undefined): string | undefined {
  if (note === undefined) return undefined;
  if (!prev?.startsWith(PREFLIGHT_PREFIX) || note.startsWith(PREFLIGHT_PREFIX)) return note;
  return `${prev.split(";")[0]}; ${note}`;
}

/** Non-terminal status write that keeps the preflight verdict in the note. */
export async function setRunNote(runId: string, status: RunStatus, note?: string): Promise<void> {
  const run = note === undefined ? null : await store.getRun(runId);
  await store.updateRunStatus(runId, status, noteKeepingPreflight(run?.error, note));
}
