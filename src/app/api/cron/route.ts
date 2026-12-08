import { NextResponse } from "next/server";
import { appMayCollect } from "@/lib/product_kind";
import { planAllowsEngine } from "@/lib/auth";
import { waitUntil } from "@vercel/functions";
import { store } from "@/lib/store";
import { apiKeyConfigured, currentEngineIds } from "@/lib/engine/providers";
import { continueRun, findStalledRuns, runInBackground } from "@/lib/engine/runner";
import { batchableEngine, hasOpenBatches, pollRunBatches, submitRunBatches } from "@/lib/engine/batch";
import { isOneShotProject, planRunSurfaces } from "@/lib/engine/surfaces";
import { noteMatchupRun } from "@/lib/engine/matchups";
import { claimWriteLease, editSetupLeaseKey, releaseWriteLease } from "../projects/instrument_write";

export const maxDuration = 300;

const INTERVAL_DAYS: Record<string, number> = {
  // A margin under the nominal interval so a cron that fires a little early
  // (or a run that completed a little late) still triggers on the right day.
  weekly: 6.5,
  monthly: 27,
};

const CRON_MODEL = "gpt-6-luna";
const CRON_REPEATS = 5;

/** Both store drivers emit UTC; sqlite omits the T and Z, postgres has them. */
function toUtcMs(ts: string): number {
  const iso = ts.includes("T") ? ts : ts.replace(" ", "T");
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z").getTime();
}

/**
 * Fired daily by Vercel cron (see vercel.json). Launches a run for every
 * project whose schedule says it's due. Requires CRON_SECRET to be set and
 * matched — Vercel sends it as a bearer token on cron invocations.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!apiKeyConfigured()) {
    return NextResponse.json(
      { error: "OPENAI_API_KEY is not configured" },
      { status: 503 }
    );
  }

  const origin = new URL(req.url).origin;
  const launched: string[] = [];
  const polled: string[] = [];
  const projects = await store.listProjects();

  for (const project of projects) {
    const runs = await store.listRuns(project.id);
    // Batch-pipeline runs waiting on vendor batches: poll, ingest what's
    // ready, and let the driver mop up / finalize.
    for (const r of runs) {
      if (r.status !== "running" || r.pipeline !== "batch") continue;
      if (!(await hasOpenBatches(r.id))) continue;
      polled.push(r.id);
      if (process.env.VERCEL) {
        waitUntil(pollRunBatches(r.id).then(() => continueRun(r.id, origin)));
      } else {
        void pollRunBatches(r.id).then(() => runInBackground(r.id));
      }
    }
    // Archived trackers keep finishing in-flight runs above but never
    // launch a scheduled one.
    if (project.archived_at) continue;
    // A Sample's categories are read once and never scheduled (SAMPLE spec
    // section 3), whatever their schedule field says.
    if (isOneShotProject(project)) continue;
    // Nor does the cron start a Scan's collection for now: a Sample category or
    // a Scan is collected only by Procerno, by hand (Tyler, 2026-12-07).
    if (!appMayCollect(project)) continue;
    const intervalDays = INTERVAL_DAYS[project.schedule];
    if (!intervalDays) continue;
    if (runs.some((r) => r.status === "pending" || r.status === "running" || r.status === "collected")) {
      continue;
    }
    const latest = runs[0];
    const dueSince = Date.now() - intervalDays * 24 * 3600 * 1000;
    if (latest && toUtcMs(latest.created_at) > dueSince) {
      continue;
    }
    // Scheduled runs always sample the tracker's core engine panel — that
    // consistency is what makes the trend line a trend.
    // Owner-less trackers are staff-run: no allowance. Otherwise the core
    // panel is trimmed to the owner's tier, same rule as manual runs.
    const ownerPlan = project.user_id ? await store.getPlan(project.user_id) : "enterprise";
    const allowedSet = currentEngineIds(project.engine_set).filter((m) => planAllowsEngine(ownerPlan, m));
    const engineSet = allowedSet.length > 0 ? allowedSet : [CRON_MODEL];
    // Scheduled runs take the batch pipeline whenever any engine supports
    // it - a scheduled job trades latency for the 50% collection discount.
    const pipeline = engineSet.some(batchableEngine) ? "batch" : "live";
    // Same edit-setup lease as the manual runs POST: a scheduled zero-run
    // tracker must not start collecting while its setup save is replacing
    // the instrument. A held lease skips the tracker until the next tick.
    const leaseKey = editSetupLeaseKey(project.id);
    const lease = await claimWriteLease(leaseKey);
    if (!lease) continue;
    let run;
    try {
      // Re-check inside the lease: the listRuns above predates it.
      const fresh = await store.listRuns(project.id);
      if (fresh.some((r) => r.status === "pending" || r.status === "running" || r.status === "collected")) {
        continue;
      }
      run = await store.createRun({
        projectId: project.id,
        model: engineSet[0],
        models: engineSet,
        repeats: CRON_REPEATS,
        pipeline,
        surfaces: await planRunSurfaces(project.id),
        // The project's search setting rides the run (NULL = the default cap).
        searchCap: project.search_cap,
      });
      // "Ask this matchup": stamp the run on the matchups planRunSurfaces
      // made live - inside the lease, like every queue write.
      const createdId: string = run.id;
      await noteMatchupRun(project.id, createdId).catch((err) => console.error(`matchup run stamp failed for run ${createdId}:`, err));
    } finally {
      await releaseWriteLease(leaseKey, lease);
    }
    if (pipeline === "batch") {
      try {
        await submitRunBatches(run.id);
      } catch (err) {
        console.error(`batch submission failed for run ${run.id}:`, err);
      }
    }
    if (process.env.VERCEL) {
      waitUntil(continueRun(run.id, origin));
    } else {
      void runInBackground(run.id);
    }
    launched.push(project.name);
  }

  const resumed = await findStalledRuns();
  for (const id of resumed) {
    if (process.env.VERCEL) waitUntil(continueRun(id, origin));
    else void runInBackground(id);
  }
  return NextResponse.json({ ok: true, launched, polled, resumed });
}
