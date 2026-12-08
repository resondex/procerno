import { NextResponse } from "next/server";
import { z } from "zod";
import { store } from "@/lib/store";
import { isOneShotProject, planNextRun } from "@/lib/engine/surfaces";
import { detailProjectRow } from "@/lib/project_list";
import { currentEngineId, currentEngineIds, getEngine } from "@/lib/engine/providers";
import {
  isStaff,
  getPlanFor,
  planAllowsEngine,
  requireAuth,
  requireProject,
  PLAN_TRACKER_LIMITS,
} from "@/lib/auth";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const project = await requireProject(id, auth);
  if (project instanceof NextResponse) return project;
  // Dictionary rides along: the page needs it on every load, and a
  // separate fetch pays a second function invocation and auth handshake
  // in series - the visible lag between layout and live buttons.
  const [prompts, runs, staff, dictionary, intents] = await Promise.all([
    store.listPrompts(id),
    store.listRuns(id),
    isStaff(auth),
    store.getDictionary(id),
    store.listIntents(id),
  ]);
  const codesSource = project.codes_source;
  // A run can be measured before it is "complete": answer_codes rows exist
  // on a collected run while finalize is held (the coding hold). The counts
  // let the dashboard tell that state from a run still waiting on coding,
  // and give the pipeline card an answer count before any progress poll.
  const activeRun = runs.find(
    (r) =>
      r.status === "pending" || r.status === "running" || r.status === "collected"
  );
  const [activeAnswers, activeCoded] = activeRun
    ? await Promise.all([
        store.countResponses(activeRun.id),
        codesSource
          ? store.countAnswerCodes(activeRun.id, codesSource)
          : Promise.resolve(0),
      ])
    : [0, 0];
  // Drives whether staff-only switches are rendered at all. The PATCH route
  // enforces the same check, so a hidden control is a courtesy, not the gate.
  return NextResponse.json({
    project: detailProjectRow(project),
    prompts,
    runs,
    staff,
    dictionary,
    intents,
    activeAnswers,
    activeCoded,
    nextRun: planNextRun({ prompts, intents, runs }),
  });
}

const patchSchema = z.object({
  schedule: z.enum(["none", "weekly", "monthly"]).optional(),
  /** Editing the core engine panel is an epoch change for the trend. */
  // max 32, not 8 (2026-10-09, Tyler): every tracker carries an 11-engine
  // panel, so any toggle in the core-panel modal sent 10-12 ids, failed the
  // old cap with a silent 400, and the optimistic tick vanished on the next
  // refresh - "the selections aren't saved".
  engines: z.array(z.string().trim().min(1)).min(1).max(32).optional(),
  /** Per-project availability of the evidence drawer. */
  evidenceDrawer: z.boolean().optional(),
  /** Staff-only: let human labels override the coder. */
  humanOverride: z.boolean().optional(),
  /** Archive (true) or unarchive (false). Trackers are never deleted from
   * the app - archiving hides them and stops runs, all data kept. */
  archived: z.boolean().optional(),
  /** Category-label rename (the reach advisory's accept, 2026-10-23).
   * Stored prompts, the confirmed board and cached verdicts are untouched;
   * every FUTURE judgment (emerged names, discovery, redraws) reads it. */
  category: z.string().trim().min(2).max(80).optional(),
  /** The search setting (2026-12-07): null = the product default cap,
   * 0 = no cap, N = cap N searches per answer. Rides the NEXT run. */
  searchCap: z.number().int().min(0).max(20).nullable().optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const project = await requireProject(id, auth, { write: true });
  if (project instanceof NextResponse) return project;
  const body = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }
  if (parsed.data.archived === false && project.archived_at && auth.userId !== null && project.kind !== "sample") {
    // Unarchiving brings the tracker back under the plan's tracker limit.
    // Sample categories (2026-12-07) neither count nor are limited.
    const plan = await getPlanFor(auth);
    const active = (await store.listProjects(auth.userId)).filter(
      (p) => !p.archived_at && p.id !== id && p.kind !== "sample"
    );
    if (active.length >= PLAN_TRACKER_LIMITS[plan]) {
      return NextResponse.json(
        {
          error: `The ${plan} plan includes ${PLAN_TRACKER_LIMITS[plan]} active tracker${PLAN_TRACKER_LIMITS[plan] === 1 ? "" : "s"} - archive another or upgrade to unarchive this one`,
        },
        { status: 403 }
      );
    }
  }
  if (parsed.data.schedule && parsed.data.schedule !== "none" && isOneShotProject(project)) {
    return NextResponse.json(
      { error: "A sample category is read once - it takes no schedule" },
      { status: 409 }
    );
  }
  if (parsed.data.schedule && parsed.data.schedule !== "none") {
    const plan = await getPlanFor(auth);
    if (plan === "free") {
      return NextResponse.json(
        { error: "Scheduled runs are a Pro feature — upgrade to automate" },
        { status: 403 }
      );
    }
  }
  // The engine list is checked before anything is written, so a refused
  // list leaves the whole request unapplied.
  if (parsed.data.engines) {
    // Every id must be a registered engine. Retired ids stay accepted (they
    // are still registered and collect on their successors, the same way the
    // create route resolves them); the list is stored as sent.
    const unknown = parsed.data.engines.filter((m) => !getEngine(m));
    if (unknown.length > 0) {
      return NextResponse.json(
        { error: `Unknown engine id(s): ${unknown.join(", ")}` },
        { status: 400 }
      );
    }
    // Only engines being ADDED are held to the plan's allowance (checked as
    // their successors, like the runs route): a panel set up earlier stays
    // editable even where it carries engines the plan no longer includes.
    const had = new Set(currentEngineIds(project.engine_set ?? []));
    const added = parsed.data.engines.filter((m) => !had.has(currentEngineId(m)));
    if (added.length > 0) {
      const plan = await getPlanFor(auth);
      const blocked = added.filter((m) => !planAllowsEngine(plan, m));
      if (blocked.length > 0) {
        return NextResponse.json(
          {
            error: `Your ${plan} plan does not include: ${blocked.join(", ")}. Uncheck them, or upgrade to add them.`,
          },
          { status: 403 }
        );
      }
    }
  }
  if (parsed.data.schedule) {
    await store.updateProjectSchedule(id, parsed.data.schedule);
  }
  if (parsed.data.category) {
    await store.updateProjectCategory(id, parsed.data.category);
  }
  if (parsed.data.searchCap !== undefined) {
    await store.setProjectSearchCap(id, parsed.data.searchCap);
  }
  if (parsed.data.engines) {
    await store.updateProjectEngineSet(id, parsed.data.engines);
  }
  if (parsed.data.evidenceDrawer !== undefined) {
    await store.updateProjectFlags(id, {
      evidenceDrawer: parsed.data.evidenceDrawer,
    });
  }
  // Human override changes what every reported figure means, so it is not a
  // customer-facing switch: staff only, regardless of project ownership.
  if (parsed.data.humanOverride !== undefined) {
    if (!(await isStaff(auth))) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    await store.updateProjectFlags(id, {
      humanOverride: parsed.data.humanOverride,
    });
  }
  if (parsed.data.archived !== undefined) {
    await store.setProjectArchived(id, parsed.data.archived);
  }
  return NextResponse.json({ ok: true });
}
