import { NextResponse } from "next/server";
import { requireAuth, requireRun } from "@/lib/auth";
import { store } from "@/lib/store";
import { computeWorkbenchCached } from "@/lib/engine/workbench";
import { viewRequestParams } from "@/lib/engine/view_data";

/** How many older runs to look through for the previous coded wave. */
const PREV_LOOKBACK = 6;

/** The Workbench fact table read from answer_codes under the project's
 * codes_source: one load per open, every filter slices in the browser.
 * { view: null } = no codes source yet.
 *
 * `prev` (2026-11-11, the Data page's Wave over wave): the id of the
 * previous run of the same project with coded answers under the project's
 * codes_source - the wave a table is compared against - or null. It rides
 * BESIDE the cached view, never inside it, so it is no part of the view's
 * key. The client fetches that run's payload through this same route, so
 * the same access guards apply to it. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const loaded = await requireRun(id, auth);
  if (loaded instanceof NextResponse) return loaded;
  const source = loaded.project.codes_source;
  // The run list loads beside the view (independent reads), and the older
  // runs' code counts load together; the first one with codes still wins.
  const [view, runs] = await Promise.all([
    computeWorkbenchCached(loaded.run, loaded.project, viewRequestParams(req)),
    source ? store.listRuns(loaded.project.id) : Promise.resolve([]),
  ]);
  let prev: string | null = null;
  if (view && source) {
    // listRuns is newest first: the runs after this one are older.
    const at = runs.findIndex((r) => r.id === loaded.run.id);
    if (at >= 0) {
      const candidates = runs
        .slice(at + 1, at + 1 + PREV_LOOKBACK)
        .filter((r) => r.status !== "failed");
      const counts = await Promise.all(
        candidates.map((r) => store.countAnswerCodes(r.id, source))
      );
      const hit = counts.findIndex((n) => n > 0);
      if (hit >= 0) prev = candidates[hit].id;
    }
  }
  return NextResponse.json({ view, prev });
}
