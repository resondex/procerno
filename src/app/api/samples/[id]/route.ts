import { NextResponse } from "next/server";
import { isStaff, requireMember } from "@/lib/auth";
import { store } from "@/lib/store";
import { listProjectRow } from "@/lib/project_list";

/** One sample and its categories (projects with this sample_id, oldest first). Staff only in phase 1. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireMember();
  if (auth instanceof NextResponse) return auth;
  if (auth.userId !== null && !(await isStaff(auth))) {
    return NextResponse.json({ error: "Samples are staff-only for now" }, { status: 403 });
  }
  const { id } = await params;
  const sample = await store.getSample(id);
  if (!sample) return NextResponse.json({ error: "not found" }, { status: 404 });
  const projects = await store.listSampleProjects(id);
  const latest = await store.latestRuns(projects.map((p) => p.id));
  return NextResponse.json({
    sample,
    categories: projects.map((p) => ({ ...listProjectRow(p), latestRun: latest[p.id] ?? null })),
  });
}
