import { NextResponse } from "next/server";
import { z } from "zod";
import { store } from "@/lib/store";
import { getPlanFor, PLAN_TRACKER_LIMITS, requireMember } from "@/lib/auth";
import { ownsSetup, tagCosts } from "@/lib/cost_log";
import { currentEngineIds, ENGINES, getEngine } from "@/lib/engine/providers";
import { seedDictionary } from "@/lib/engine/suggest";
import { createScan, ScanInputError, SCAN_FAMILIES_MAX, SCAN_PAIR_QUESTIONS_MAX, SCAN_TERM_REPEATS_MAX, SCAN_WORDINGS } from "@/lib/engine/scan_create";
import { claimWriteLease, releaseWriteLease } from "../projects/instrument_write";

export const maxDuration = 120;

const Kind = z.enum(["scan_choice", "scan_find", "scan_term"]);
const Wording = z.object({
  text: z.string().trim().min(1).max(2000),
  asker: z.string().trim().max(120).nullable().optional(),
  engineText: z.string().trim().max(2000).optional(),
  edited: z.boolean().optional(),
});
const GroupName = z.string().trim().min(1).max(80);
const Body = z.object({
  setupId: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120).optional(),
  brand: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(120),
  competitors: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
  audience: z.string().trim().max(160).optional(),
  engines: z.array(z.string().trim().min(1).max(80)).min(1).max(ENGINES.length),
  /** null = the product default, 0 = no cap. */
  searchCap: z.number().int().min(0).max(20).nullable(),
  prompts: z
    .array(
      z.object({
        seed: z.string().trim().min(1).max(2000),
        kind: Kind,
        kindSuggested: Kind.nullable().optional(),
        origin: z.enum(["engine", "customer"]),
        repeats: z.number().int().min(1).max(SCAN_TERM_REPEATS_MAX).nullable().optional(),
        wordings: z.array(Wording).max(SCAN_WORDINGS - 1).optional(),
        group: GroupName.nullable().optional(),
        label: z.string().trim().max(60).nullable().optional(),
      })
    )
    .max(SCAN_FAMILIES_MAX)
    .default([]),
  /** Situations with several questions (2026-12-11). The server joins each question to every situation wording. */
  pairs: z
    .array(
      z.object({
        group: GroupName,
        situation: z.string().trim().min(1).max(2000),
        situationWordings: z.array(Wording).max(SCAN_WORDINGS - 1).default([]),
        origin: z.enum(["engine", "customer"]).optional(),
        questions: z
          .array(
            z.object({
              label: z.string().trim().min(1).max(60),
              text: z.string().trim().min(1).max(2000),
              kind: z.enum(["scan_choice", "scan_find"]),
              kindSuggested: Kind.nullable().optional(),
            })
          )
          .min(1)
          .max(SCAN_PAIR_QUESTIONS_MAX),
      })
    )
    .max(SCAN_FAMILIES_MAX)
    .default([]),
  /** Level 1 groups and the level 2 group each is part of, by name. */
  groups: z.array(z.object({ name: GroupName, parent: GroupName.nullable().optional() })).max(SCAN_FAMILIES_MAX).default([]),
  level2: z.array(z.object({ name: GroupName })).max(SCAN_FAMILIES_MAX).default([]),
  assets: z.array(z.object({ name: z.string().trim().min(1).max(160), forms: z.array(z.string().trim().min(1).max(160)).max(20).default([]) })).max(50).default([]),
  ownSites: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
});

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
  if (data.prompts.length === 0 && data.pairs.length === 0) return NextResponse.json({ error: "add at least one prompt" }, { status: 400 });
  if (data.prompts.some((p) => p.kind === "scan_term" && (p.wordings?.length ?? 0) > 0))
    return NextResponse.json({ error: "a short term is never reworded" }, { status: 400 });
  const engines = currentEngineIds(data.engines.filter((m) => getEngine(m)));
  if (engines.length === 0) return NextResponse.json({ error: "pick at least one assistant" }, { status: 400 });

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
