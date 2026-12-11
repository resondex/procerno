import { NextResponse } from "next/server";
import { store } from "@/lib/store";
import { requireMember, requireProject } from "@/lib/auth";
import { ownsSetup, tagCosts } from "@/lib/cost_log";
import { ScanInputError } from "@/lib/engine/scan_create";
import { loadScanForm, updateScan } from "@/lib/engine/scan_edit";
import type { Project } from "@/lib/types";
import { Body, checkScanBody } from "../scan_body";
import { claimWriteLease, editSetupLeaseKey, releaseWriteLease } from "../../projects/instrument_write";

export const maxDuration = 120;

/**
 * Reopening a Scan in setup (2026-12-11). GET returns the setup form's input rebuilt from the stored Scan; PUT takes
 * the create route's body and replaces the Scan in place (same project id). Both are for members with write access
 * only, and both refuse once the Scan has any run - its prompts are then fixed. No model call either way: a brand or
 * rival new to the dictionary gets a bare entry.
 */

const COLLECTED = "This Scan has been collected, so its prompts can no longer be changed.";

async function scanOf(id: string, auth: Exclude<Awaited<ReturnType<typeof requireMember>>, NextResponse>): Promise<Project | NextResponse> {
  const project = await requireProject(id, auth, { write: true });
  if (project instanceof NextResponse) return project;
  if (project.kind !== "scan") return NextResponse.json({ error: "This is not a Scan." }, { status: 404 });
  return project;
}

const hasRun = async (id: string) => !!(await store.latestRuns([id]))[id];

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireMember();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const project = await scanOf(id, auth);
  if (project instanceof NextResponse) return project;
  if (await hasRun(id)) return NextResponse.json({ error: COLLECTED }, { status: 409 });
  return NextResponse.json({ form: await loadScanForm(project) });
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireMember();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const project = await scanOf(id, auth);
  if (project instanceof NextResponse) return project;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid input" }, { status: 400 });
  const data = parsed.data;
  const engines = checkScanBody(data);
  if (engines instanceof NextResponse) return engines;

  const leaseKey = editSetupLeaseKey(id);
  const lease = await claimWriteLease(leaseKey);
  if (!lease) return NextResponse.json({ error: "this Scan is still being saved - try again in a moment" }, { status: 409 });
  try {
    // Checked inside the lease: nothing can start a run mid-save without the next save seeing it.
    if (await hasRun(id)) return NextResponse.json({ error: COLLECTED }, { status: 409 });
    await updateScan(project, {
      name: data.name ?? `${data.brand} - Scan`,
      brand: data.brand,
      category: data.category,
      competitors: data.competitors,
      audience: data.audience || null,
      engines,
      searchCap: data.searchCap,
      prompts: data.prompts,
      pairs: data.pairs,
      groups: data.groups,
      level2: data.level2,
      everyRivals: data.everyRivals ?? null,
      assets: data.assets,
      ownSites: data.ownSites,
    });
    if (data.setupId && (await ownsSetup(data.setupId, auth.userId))) await store.attachSetupCosts(id, data.setupId).catch(() => 0);
    tagCosts({ projectId: id });
    return NextResponse.json({ project: { id } });
  } catch (err) {
    if (err instanceof ScanInputError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("scan edit failed:", err);
    return NextResponse.json({ error: "the Scan could not be saved - try again" }, { status: 500 });
  } finally {
    await releaseWriteLease(leaseKey, lease);
  }
}
