import { NextResponse } from "next/server";
import { appMayCollect } from "@/lib/product_kind";
import { waitUntil } from "@vercel/functions";
import { z } from "zod";
import { store } from "@/lib/store";
import { getPlanFor, planAllowsEngine, requireAuth, requireProject } from "@/lib/auth";
import { apiKeyConfigured, currentEngineIds, engineAvailable, ENGINES } from "@/lib/engine/providers";
import { driveAndChain, runInBackground } from "@/lib/engine/runner";
import { batchableEngine, submitRunBatches } from "@/lib/engine/batch";
import { isOneShotProject, planRunSurfaces } from "@/lib/engine/surfaces";
import { noteMatchupRun } from "@/lib/engine/matchups";
import { claimWriteLease, editSetupLeaseKey, releaseWriteLease } from "../../instrument_write";

// Vercel: runs execute as a chain of budgeted chunks — each invocation
// processes what fits under maxDuration, then hands off via /continue.
export const maxDuration = 300;

const runSchema = z.object({
  model: z.string().trim().min(1).default("gpt-6-luna"),
  /** Engines to sample. One answer per prompt × repeat × engine. The cap
   * tracks the registry - a hardcoded 8 rejected full panels once the
   * registry grew past it. */
  models: z.array(z.string().trim().min(1)).min(1).max(ENGINES.length).optional(),
  repeats: z.number().int().min(1).max(20).default(5),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!apiKeyConfigured()) {
    return NextResponse.json(
      { error: "OPENAI_API_KEY is not configured — runs need a real key" },
      { status: 503 }
    );
  }
  const project = await requireProject(id, auth, { write: true });
  if (project instanceof NextResponse) return project;
  if (project.archived_at) {
    return NextResponse.json(
      { error: "This tracker is archived - unarchive it to run" },
      { status: 409 }
    );
  }
  // A Sample category or a Scan is never collected from the app (Tyler,
  // 2026-12-07): Procerno starts those by hand.
  if (!appMayCollect(project)) {
    return NextResponse.json(
      { error: "Collections for a sample or a scan are started by Procerno for now." },
      { status: 403 }
    );
  }
  const body = await req.json().catch(() => ({}));
  const parsed = runSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "invalid input" },
      { status: 400 }
    );
  }
  // Retired engine ids (a tracker configured before an engine refresh)
  // collect on their successors.
  const requested = currentEngineIds(parsed.data.models ?? [parsed.data.model]);
  const models = requested.filter((m) => engineAvailable(m));
  if (models.length === 0) {
    return NextResponse.json(
      {
        error: `No API key configured for the requested engine(s): ${requested.join(", ")}`,
      },
      { status: 503 }
    );
  }
  // The tier's engine allowance caps per-run vendor spend - tracker count
  // alone doesn't, since one panel choice swings a run's cost ~30x.
  const effectivePlan = await getPlanFor(auth);
  const blocked = models.filter((m) => !planAllowsEngine(effectivePlan, m));
  if (blocked.length > 0) {
    return NextResponse.json(
      {
        error: `Your ${effectivePlan} plan does not include: ${blocked.join(", ")}. Uncheck them, or upgrade to run them.`,
      },
      { status: 403 }
    );
  }
  // Enterprise customers take the batch pipeline (50% collection cost) on
  // user-triggered runs too, first run included; everyone else runs live.
  // Dev mode and staff read as enterprise elsewhere, so the check is the
  // stored plan, not getPlanFor's fallbacks.
  const paidPlan = auth.userId ? await store.getPlan(auth.userId) : "free";
  const pipeline =
    paidPlan === "enterprise" && models.some(batchableEngine) ? "batch" : "live";
  // The edit-setup lease spans the in-progress check and createRun: a
  // setup save holds it from its own run check through replaceInstrument,
  // so a run can never start against an instrument being replaced (and a
  // save that claims after us sees this run and refuses). A held lease is
  // a save in flight - refuse with retry wording.
  const leaseKey = editSetupLeaseKey(id);
  const lease = await claimWriteLease(leaseKey);
  if (!lease) {
    return NextResponse.json(
      { error: "this tracker's setup is being saved - try the run again in a moment" },
      { status: 409 }
    );
  }
  let run;
  try {
    // One run at a time per tracker: a double-click or second tab must not
    // start a second paid run while one is already in flight.
    const existing = await store.listRuns(id);
    if (existing.some((r) => r.status === "pending" || r.status === "running" || r.status === "collected")) {
      return NextResponse.json(
        { error: "A run is already in progress for this tracker" },
        { status: 409 }
      );
    }
    // A Sample's category is read once (SAMPLE spec section 3): a failed
    // run may be retried, anything else may not start a second one.
    if (isOneShotProject(project) && existing.some((r) => r.status !== "failed")) {
      return NextResponse.json(
        { error: "This sample category has already been collected - a sample is read once" },
        { status: 409 }
      );
    }
    run = await store.createRun({
      projectId: id,
      model: models[0],
      models,
      repeats: parsed.data.repeats,
      pipeline,
      // Manual runs obey the same monthly worries rule as scheduled ones.
      surfaces: await planRunSurfaces(id),
      // The project's search setting rides the run (NULL = the default cap).
      searchCap: project.search_cap,
    });
    // "Ask this matchup": stamp the run on the matchups planRunSurfaces
    // made live - inside the lease, like every queue write.
    const createdId: string = run.id;
    await noteMatchupRun(id, createdId).catch((err) => console.error(`matchup run stamp failed for run ${createdId}:`, err));
  } finally {
    await releaseWriteLease(leaseKey, lease);
  }
  if (pipeline === "batch") {
    try {
      await submitRunBatches(run.id);
    } catch (err) {
      // Submission failing must not strand the run: the live driver covers
      // everything the batches would have.
      console.error(`batch submission failed for run ${run.id}:`, err);
    }
  }
  if (process.env.VERCEL) {
    waitUntil(driveAndChain(run.id, new URL(req.url).origin));
  } else {
    void runInBackground(run.id);
  }
  return NextResponse.json({ run }, { status: 201 });
}
