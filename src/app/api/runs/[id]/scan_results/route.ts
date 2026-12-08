import { NextResponse } from "next/server";
import { requireAuth, requireRun } from "@/lib/auth";
import { viewRequestParams } from "@/lib/engine/view_data";
import { computeScanResultsCached } from "@/lib/engine/scan_results";

/** The Scan results view (2026-12-07): named, picked, sources and searches over a Scan run's coded answers, every
 * number from the fact layer. { view: null } = no codes source yet, or not a Scan. ?engines= narrows the panel. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const loaded = await requireRun(id, auth);
  if (loaded instanceof NextResponse) return loaded;
  if (loaded.project.kind !== "scan") return NextResponse.json({ view: null });
  const request = viewRequestParams(req);
  const view = await computeScanResultsCached(loaded.run, loaded.project, request.engines ? { engines: request.engines } : {});
  return NextResponse.json({ view });
}
