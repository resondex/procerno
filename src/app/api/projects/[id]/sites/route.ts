import { NextResponse } from "next/server";
import { z } from "zod";
import { isShareContext, requireAuth, requireProject } from "@/lib/auth";
import { store } from "@/lib/store";
import { loadViewData } from "@/lib/engine/view_data";
import { dashboardRun } from "@/lib/engine/prompt_health";
import { checkBoard, citedSitesOf, loadSiteOwnerInputs } from "@/lib/engine/site_owner";
import { siteBoard, siteOwnerResolver, type OwnerFrom } from "@/lib/engine/facts/sources";
import { buildResolver } from "@/lib/engine/brand_resolve";
import { addOwner, parseSiteOwners, removeOwner, siteFromInput, withSiteOwners } from "@/lib/site_owners";
import { loadSiteTypeRules } from "@/lib/engine/site_type";
import { SITE_TYPES, enteredTypes, parseSiteTypes, resolveSiteType, withSiteType, type SiteType, type TypeFrom } from "@/lib/site_types";
import type { DictionaryEntry, Project } from "@/lib/types";

export const maxDuration = 60;

/**
 * The Brand dictionary's Sites tab (2026-11-19): which sites count as each brand's own when the AI cites a source.
 * Whose a site is follows the three owner rules (engine/facts/sources.ts) - what a person entered here, else the saved
 * model check of the run the dashboard shows (site_owner.ts), else the name match - exactly as the Data page reads it.
 *
 * GET (read access): per brand in analysis, the tracker's own first, its sites with how many answers of the shown run
 * cite each and where the ownership comes from; plus the most cited sites that belong to nobody.
 * POST (write access; a share-link reader gets 403): { action: "add" | "remove", site, brand } writes the person's
 * record for that site = its current owners plus / minus the brand. No model call either way.
 *
 * Site types (2026-12-10, lib/site_types.ts): every listed site also carries `type` (or null) and `typeFrom`
 * ("entered" | "check" | null) - what a person entered here, else the saved type check of the shown run
 * (site_type.ts). POST { action: "set_type", site, type } sets the person's type for the site; type null clears it,
 * back to the check. Ownership and type are independent: neither write touches the other.
 */

/** Unclaimed sites listed for a person to assign. */
const UNCLAIMED = 30;

async function ownerContext(project: Project) {
  const run = await dashboardRun(project.id);
  const dictionary: DictionaryEntry[] = await store.getDictionary(project.id);
  const targetKey = buildResolver(dictionary)(project.brand).key;
  const board = checkBoard(project, dictionary);
  const inputs = run ? await loadSiteOwnerInputs(project, run.id, dictionary) : { entered: {}, checked: {} };
  // Owners resolve over every brand in analysis (the set the fact layer uses); the tab lists the board.
  const resolve = siteOwnerResolver(siteBoard(project.brand, dictionary, targetKey), targetKey, inputs);
  return { run, board, resolve };
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const project = await requireProject(id, auth);
  if (project instanceof NextResponse) return project;
  const { run, board, resolve } = await ownerContext(project);
  const data = run ? await loadViewData(run, project) : null;
  const cited = data ? await citedSitesOf(data) : [];
  const answersOf = new Map(cited.map((c) => [c.site, c.answers]));
  const entered = parseSiteOwners(await store.getSiteOwners(project.id));
  const typeRules = run ? await loadSiteTypeRules(project.id, run.id) : { entered: enteredTypes(parseSiteTypes(await store.getSiteTypes(project.id))), checked: {} };
  const typeOf = (site: string) => {
    const t = resolveSiteType(site, typeRules.entered, typeRules.checked);
    return { type: t.type, typeFrom: t.from };
  };

  type Row = { site: string; answers: number; type: SiteType | null; typeFrom: TypeFrom | null };
  const perBrand = new Map<string, (Row & { from: OwnerFrom })[]>(board.map((b) => [b.key, []]));
  const unclaimed: Row[] = [];
  // Every cited site, then the sites a person entered that no answer cites yet.
  const sites = [...cited.map((c) => c.site), ...Object.keys(entered).filter((s) => !answersOf.has(s)).sort()];
  for (const site of sites) {
    const { owners, from } = resolve(site);
    if (owners.length === 0) {
      if (answersOf.has(site) && unclaimed.length < UNCLAIMED) unclaimed.push({ site, answers: answersOf.get(site)!, ...typeOf(site) });
      continue;
    }
    for (const o of owners) perBrand.get(o)?.push({ site, answers: answersOf.get(site) ?? 0, from: from!, ...typeOf(site) });
  }
  return NextResponse.json({
    runId: run?.id ?? null,
    brands: board.map((b) => ({ id: b.key, name: b.name, you: b.client, sites: perBrand.get(b.key) ?? [] })),
    unclaimed,
  });
}

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.enum(["add", "remove"]),
    site: z.string().min(1).max(500),
    brand: z.string().min(1).max(200),
  }),
  z.object({
    action: z.literal("set_type"),
    site: z.string().min(1).max(500),
    type: z.enum(SITE_TYPES).nullable(),
  }),
]);

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  if (isShareContext(auth)) return NextResponse.json({ error: "a shared link is read only" }, { status: 403 });
  const { id } = await params;
  const project = await requireProject(id, auth, { write: true });
  if (project instanceof NextResponse) return project;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid request" }, { status: 400 });
  const got = siteFromInput(parsed.data.site);
  if ("error" in got) return NextResponse.json({ error: got.error }, { status: 400 });
  const { site } = got;
  if (parsed.data.action === "set_type") {
    // The person's type for the site, or (null) no entry - back to the check. No model call.
    const type = parsed.data.type;
    const map = withSiteType(parseSiteTypes(await store.getSiteTypes(project.id)), site, type, new Date().toISOString());
    await store.setSiteTypes(project.id, Object.keys(map).length ? JSON.stringify(map) : null);
    return NextResponse.json({ ok: true, site, type });
  }
  const { action, brand } = parsed.data;
  const { board, resolve } = await ownerContext(project);
  if (!board.some((b) => b.key === brand)) return NextResponse.json({ error: "That brand is not in your analysis." }, { status: 400 });

  const current = resolve(site).owners;
  const owners = action === "add" ? addOwner(current, brand) : removeOwner(current, brand);
  const map = withSiteOwners(parseSiteOwners(await store.getSiteOwners(project.id)), site, owners, new Date().toISOString());
  await store.setSiteOwners(project.id, JSON.stringify(map));
  return NextResponse.json({ ok: true, site, owners });
}
