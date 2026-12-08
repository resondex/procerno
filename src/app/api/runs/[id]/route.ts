import { NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { store } from "@/lib/store";
import { authEnabled, isStaff, requireAuth, requireRun } from "@/lib/auth";
import { hasOpenBatches, pollRunBatches } from "@/lib/engine/batch";
import { continueRun } from "@/lib/engine/runner";
import { plannedAnswersPerEngine, promptsForRun } from "@/lib/engine/surfaces";
import { loadMatchupPromptsNotAsked } from "@/lib/engine/matchups";

/** Per-run throttle for the opportunistic batch poll below (Hobby-plan
 * crons are daily, so the dashboard's own progress polling stands in as
 * the fast path). In-memory per instance is fine: worst case a second
 * instance polls too, and ingest skips already-stored answers. */
const lastPoll = new Map<string, number>();
const POLL_EVERY_MS = 60_000;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const loaded = await requireRun(id, auth);
  if (loaded instanceof NextResponse) return loaded;
  const { run } = loaded;
  // A batch-pipeline run being watched from the dashboard: check its
  // vendor batches opportunistically so ingestion tracks completion time
  // rather than the daily cron.
  if (run.status === "running" && run.pipeline === "batch") {
    const last = lastPoll.get(run.id) ?? 0;
    if (Date.now() - last > POLL_EVERY_MS && (await hasOpenBatches(run.id))) {
      lastPoll.set(run.id, Date.now());
      const origin = new URL(_req.url).origin;
      waitUntil(pollRunBatches(run.id).then(() => continueRun(run.id, origin)));
    }
  }
  const [prompts, intents, notAsked, completed, byModel, batches] = await Promise.all([
    store.listPrompts(run.project_id),
    store.listIntents(run.project_id),
    loadMatchupPromptsNotAsked(run),
    store.countResponses(id),
    store.countResponsesByModel(id),
    run.pipeline === "batch" ? store.listRunBatches(id) : Promise.resolve([]),
  ]);
  // Engines whose answers ride a still-open vendor batch: they land all at
  // once when the vendor finishes (minutes to 24h), so the dashboard must
  // not extrapolate a finish time from the live engines' pace.
  const batched = [
    ...new Set(
      batches
        .filter((b) => b.status === "submitted")
        .flatMap((b) => b.manifest.map((m) => m.engine))
    ),
  ];
  // The run's own prompt set: a skip wave never asks the worries surface,
  // and a matchup that went live after this run was created is not its.
  const live = promptsForRun(run, prompts, intents, notAsked);
  const liveCount = live.length;
  const models = run.models.length > 0 ? run.models : [run.model];
  // Each engine answers every live prompt once per repeat, so they share one
  // per-engine target. Progress is honest only against that denominator.
  // A prompt's own repeat count (a Scan's short terms) when set, else the run's.
  const perEngineTotal = plannedAnswersPerEngine(live, run);
  return NextResponse.json({
    run,
    completed,
    total: perEngineTotal * Math.max(models.length, 1),
    promptCount: liveCount,
    perEngineTotal,
    perEngine: models.map((m) => ({
      model: m,
      completed: byModel[m] ?? 0,
    })),
    batched,
  });
}

/** Delete a run and its data. Prompts, dictionary, and other runs stay.
 * Procerno admins only (2026-11-12, Tyler); with auth off (local dev) the
 * caller is the owner. */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const loaded = await requireRun(id, auth, { write: true });
  if (loaded instanceof NextResponse) return loaded;
  if (authEnabled() && !(await isStaff(auth))) {
    return NextResponse.json({ error: "only a Procerno admin can delete a wave" }, { status: 403 });
  }
  if (loaded.run.status === "running" || loaded.run.status === "pending") {
    return NextResponse.json(
      { error: "stop is not supported — wait for the run to finish first" },
      { status: 409 }
    );
  }
  await store.deleteRun(id);
  return NextResponse.json({ ok: true });
}
