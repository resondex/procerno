import { NextResponse } from "next/server";
import { store } from "@/lib/store";
import { getPlanFor, PLAN_TRACKER_LIMITS, requireMember } from "@/lib/auth";
import { ownsSetup, tagCosts } from "@/lib/cost_log";
import { seedDictionary } from "@/lib/engine/suggest";
import { createScan, ScanInputError } from "@/lib/engine/scan_create";
import { Body, checkScanBody } from "./scan_body";
import { claimWriteLease, releaseWriteLease } from "../projects/instrument_write";

export const maxDuration = 120;

/**
 * Create a Scan (2026-12-07, SCAN spec section 5): a project of kind "scan" with one intent per prompt family, its
 * pieces, its own sites and the search setting. No run is created. A question must carry its wordings (the setup's
 * wording step); a short term never does.
 */
export async function POST(req: Request) {
  const auth = await requireMember();
  if (auth instanceof NextResponse) return auth;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid input" }, { status: 400 });
  const data = parsed.data;
  const engines = checkScanBody(data);
  if (engines instanceof NextResponse) return engines;

  const leaseKey = `create_project:${auth.userId ?? "dev"}`;
  const lease = await claimWriteLease(leaseKey);
  if (!lease) return NextResponse.json({ error: "a Scan is already being created - try again in a moment" }, { status: 409 });
  try {
    const createdKey = data.setupId ? `setup_created:${data.setupId}` : null;
    if (createdKey) {
      const prior = await store.cacheGet(createdKey, 7 * 24 * 3600 * 1000).catch(() => null);
      const existing = prior ? await store.getProject(prior).catch(() => null) : null;
      if (existing && existing.user_id === auth.userId && !existing.archived_at) return NextResponse.json({ project: existing });
    }
    if (auth.userId !== null) {
      const plan = await getPlanFor(auth);
      const live = (await store.listProjects(auth.userId)).filter((p) => !p.archived_at);
      if (live.length >= PLAN_TRACKER_LIMITS[plan])
        return NextResponse.json({ error: `The ${plan} plan includes ${PLAN_TRACKER_LIMITS[plan]} trackers and scans - upgrade for more` }, { status: 403 });
    }
    const project = await createScan({
      name: data.name ?? `${data.brand} - Scan`,
      brand: data.brand,
      category: data.category,
      competitors: data.competitors,
      audience: data.audience || null,
      userId: auth.userId,
      engines,
      searchCap: data.searchCap,
      prompts: data.prompts,
      pairs: data.pairs,
      groups: data.groups,
      level2: data.level2,
      everyRivals: data.everyRivals ?? null,
      assets: data.assets,
      ownSites: data.ownSites,
      // The alias call runs inside the create (the own sites need the brand's entry).
      dictionary: (projectId, brands) => seedDictionary(projectId, brands),
    });
    if (data.setupId && (await ownsSetup(data.setupId, auth.userId))) await store.attachSetupCosts(project.id, data.setupId).catch(() => 0);
    if (createdKey) await store.cacheSet(createdKey, project.id, { brand: data.brand, category: data.category, source: "create", projectId: project.id }).catch(() => {});
    tagCosts({ projectId: project.id });
    return NextResponse.json({ project }, { status: 201 });
  } catch (err) {
    if (err instanceof ScanInputError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("scan create failed:", err);
    return NextResponse.json({ error: "the Scan could not be saved - try again" }, { status: 500 });
  } finally {
    await releaseWriteLease(leaseKey, lease);
  }
}
