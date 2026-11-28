import { cache } from "react";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { store } from "./store";
import { currentEngineId } from "./engine/providers";
import type { Plan, Project, Run } from "./types";

/**
 * Auth is active only when the Supabase env vars exist. Without them the app
 * runs open (single-tenant dev mode) — same behavior it had before auth.
 */
export function authEnabled(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

export async function createSupabaseServer() {
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (cookiesToSet) => {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Server Components can't set cookies; middleware refreshes them.
          }
        },
      },
    }
  );
}

export interface AuthContext {
  /** null means auth is disabled — unscoped single-tenant mode. */
  userId: string | null;
  email: string | null;
  /** Set when the caller holds a valid public share link: read-only access
   * scoped to exactly this project, nothing else. */
  shareProjectId?: string;
}

const SHARE_COOKIE = "ap_share_token";

/** A share link, if the token is real and unexpired. */
export async function shareLinkFor(
  token: string
): Promise<{ projectId: string; expiresAt: string } | null> {
  if (!/^[a-f0-9]{32,64}$/.test(token)) return null;
  const raw = await store.cacheGet(`share:${token}`, 32 * 24 * 3600 * 1000);
  if (!raw) return null;
  try {
    const link = JSON.parse(raw) as { projectId: string; expiresAt: string };
    if (new Date(link.expiresAt).getTime() < Date.now()) return null;
    return link;
  } catch {
    return null;
  }
}

/** llm_cache attribution string for this requester: who caused a
 * generation's spend. Metadata only - never part of a cache key. */
export function cacheSource(auth: { userId: string | null; email: string | null }): string {
  if (auth.userId) return `user:${auth.userId}`;
  return auth.email === "demo" ? "demo" : "anon";
}

/** Current auth context, or null when auth is on and nobody is signed in.
 * Wrapped in React cache(): the layout, the page and any helper in one
 * request share one sign-in read. The scope is a single request - nothing
 * carries between requests. Middleware does not call this. */
export const getAuth = cache(readAuth);

async function readAuth(): Promise<AuthContext | null> {
  if (!authEnabled()) return { userId: null, email: null };
  const supabase = await createSupabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) return { userId: user.id, email: user.email ?? null };
  // No session — a share cookie can still grant scoped read-only access.
  const cookieStore = await cookies();
  const token = cookieStore.get(SHARE_COOKIE)?.value;
  if (token) {
    const link = await shareLinkFor(token);
    if (link) {
      return { userId: "share", email: null, shareProjectId: link.projectId };
    }
  }
  return null;
}

/** Procerno staff — god tier. Backed by the staff_users table plus an
 * env escape hatch (STAFF_EMAILS, comma-separated). */
export async function isStaff(auth: AuthContext): Promise<boolean> {
  if (!auth.email) return false;
  const email = auth.email.toLowerCase();
  const envList = (process.env.STAFF_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (envList.includes(email)) return true;
  return store.isStaffEmail(email);
}

export type ProjectAccess =
  | "staff"
  | "owner"
  | "admin"
  | "editor"
  | "viewer"
  | null;

/**
 * The caller's relationship to a project. Staff see everything; org
 * projects resolve through org_members by email; personal/legacy projects
 * keep the original owner-or-ownerless rule.
 */
export async function projectAccess(
  project: Project,
  auth: AuthContext
): Promise<ProjectAccess> {
  if (auth.shareProjectId) {
    return auth.shareProjectId === project.id ? "viewer" : null;
  }
  // A null userId is the dev-mode owner ONLY when auth is genuinely off.
  // With auth on, a null userId is a demo session - it owns nothing (and
  // must not fall through to the unowned-legacy rule below either).
  if (auth.userId === null) return authEnabled() ? null : "owner";
  if (await isStaff(auth)) return "staff";
  if (project.org_id) {
    if (!auth.email) return null;
    const memberships = await store.listMembershipsForEmail(auth.email);
    const m = memberships.find((x) => x.org_id === project.org_id);
    return m ? m.role : null;
  }
  // Unowned (legacy) projects belong to whoever is at the keyboard only when
  // auth is off. With auth on they are staff-only (staff returned above):
  // otherwise every signed-in account would own them.
  if (project.user_id === null) return authEnabled() ? null : "owner";
  return project.user_id === auth.userId ? "owner" : null;
}

const WRITE_ROLES: ProjectAccess[] = ["staff", "owner", "admin", "editor"];

export function canWrite(access: ProjectAccess): boolean {
  return WRITE_ROLES.includes(access);
}

export function canAccessProject(
  project: Project,
  auth: AuthContext
): boolean {
  // Legacy sync check used by non-org paths; org projects use projectAccess.
  // A share link reaches exactly its own project; a null userId is the
  // dev-mode owner only when auth is off (with auth on it is a demo session).
  if (auth.shareProjectId) return auth.shareProjectId === project.id;
  if (auth.userId === null) return !authEnabled();
  if (project.user_id === null) return !authEnabled();
  return project.user_id === auth.userId;
}

export async function getPlanFor(auth: AuthContext): Promise<Plan> {
  // Read-only shared view. Never reaches tracker creation or any spend
  // route: those require a member (requireMember / requireMemberOrDemo).
  if (auth.shareProjectId) return "enterprise";
  if (auth.userId === null) return "enterprise"; // dev mode: no limits
  if (await isStaff(auth)) return "enterprise"; // staff: no limits
  return store.getPlan(auth.userId);
}

export const PLAN_TRACKER_LIMITS: Record<Plan, number> = {
  free: 1,
  starter: 1,
  growth: 3,
  pro: 5,
  enterprise: Number.POSITIVE_INFINITY,
};

/** Custom questions a tracker may ADD on top of its composed grid,
 * net of deletions - deleting a question frees a slot. PROVISIONAL
 * numbers; the per-tier allotment is still to be decided. */
export const PLAN_CUSTOM_CELL_ALLOWANCE: Record<Plan, number> = {
  free: 3,
  starter: 3,
  growth: 3,
  pro: 6,
  enterprise: 12,
};

/** Buying scenarios included per tier (price sheet: Starter and Growth run
 * 3; the 4th arrives at Pro). Free mirrors Starter. */
export const PLAN_SCENARIO_CAPS: Record<Plan, number> = {
  free: 3,
  starter: 3,
  growth: 3,
  pro: 4,
  enterprise: 4,
};

/** Worry picks included per tier (the worries module's gate): each pick
 * is one worry at one stance - a worry measured at two stances costs
 * two. UNCAPPED on every tier (Tyler 2026-10-01): the worries surface
 * collects at monthly cadence, so volume is cheap (~$3/worry/month at
 * the full panel) and the gate's recommendation layer, not a hard cap,
 * steers the pick count. null = no cap; a number re-caps a tier. */
export const PLAN_WORRY_ALLOWANCE: Record<Plan, number | null> = {
  free: null,
  starter: null,
  growth: null,
  pro: null,
  enterprise: null,
};

/** Model-written briefs (the Brief pill's option B) per tier: the written
 * memo replaces the composed one for the tracker's readers. Each memo is a
 * model call (~6 cents a frame, cached per run), so the split follows
 * spend. PROVISIONAL, like the custom-cell allowance. */
/** "Ask this matchup" (2026-11-13): an extra direct matchup beyond the
 * tracker's included ANGLE_SLOTS (battery_checks.ts) costs this per wave;
 * swapping one in for an existing matchup is free. PLACEHOLDER (Tyler
 * 2026-11-13) - a fixed $100 per wave for every plan; the plan pricing
 * model must replace this when pricing is next revisited. No billing system
 * exists: the fee is shown, confirmed by the user in the dialog and recorded
 * on the queue entry; nothing is charged. */
export const ADDED_MATCHUP_FEE_USD = 100;

export const PLAN_WRITTEN_BRIEFS: Record<Plan, boolean> = {
  free: false,
  starter: false,
  growth: false,
  pro: true,
  enterprise: true,
};

/** Which Brief the caller gets: "admin" sees the composed/written toggle,
 * "written" is served the written memo, "composed" never reaches the writer. */
export type BriefMode = "admin" | "written" | "composed";

/** The Brief policy as a pure decision, in order: auth off (dev/fixture) ->
 * admin; a share-link viewer -> composed (an anonymous reader never
 * triggers generation spend); staff -> admin; else the plan's allowance. */
export function briefModeFor(c: { authOn: boolean; share: boolean; staff: boolean; plan: Plan }): BriefMode {
  if (!c.authOn) return "admin";
  if (c.share) return "composed";
  if (c.staff) return "admin";
  return PLAN_WRITTEN_BRIEFS[c.plan] ? "written" : "composed";
}

export async function briefModeOf(auth: AuthContext): Promise<BriefMode> {
  const authOn = authEnabled();
  const share = Boolean(auth.shareProjectId);
  if (!authOn || share) return briefModeFor({ authOn, share, staff: false, plan: "free" });
  const staff = await isStaff(auth);
  return briefModeFor({ authOn, share, staff, plan: staff ? "enterprise" : await getPlanFor(auth) });
}

/** Engine panel each tier may run, chosen so per-run vendor cost scales
 * with the tier (measured on the jira battery, 520 prompts): the cheap
 * instinct trio ~ $6/run, Growth's mid panel ~ $39, Pro's 8 ~ $56, the
 * full 11 ~ $195 - the premium search engines (ChatGPT premium + search,
 * claude-sonnet-5-search) are ~60% of full-panel cost and stay
 * enterprise-only. Null = every engine. PROVISIONAL numbers, like the
 * custom-cell allowance. */
export const PLAN_ENGINE_ALLOWANCE: Record<Plan, string[] | null> = {
  free: ["gpt-5.6-luna", "claude-haiku-4-5-20251001", "gemini-flash-latest"],
  starter: ["gpt-5.6-luna", "claude-haiku-4-5-20251001", "gemini-flash-latest"],
  growth: [
    "gpt-5.6-luna",
    "claude-haiku-4-5-20251001",
    "gemini-flash-latest",
    "claude-sonnet-5",
    "gpt-5.6-luna-search",
  ],
  pro: [
    "gpt-5.6-luna",
    "claude-haiku-4-5-20251001",
    "gemini-flash-latest",
    "claude-sonnet-5",
    "gpt-5.6-luna-search",
    "gemini-pro-latest",
    "grok-4",
    "sonar",
  ],
  enterprise: null,
};

/** True when the plan's panel includes the engine. */
export function planAllowsEngine(plan: Plan, engineId: string): boolean {
  const allowance = PLAN_ENGINE_ALLOWANCE[plan];
  // Retired ids check as their successors (the engine a run would use) -
  // on BOTH sides: the allowance lists name engines as they were when the
  // tier was priced, so an entry whose engine was since retired permits
  // its successor. Resolving only the requested id blocked Gemini Flash,
  // Claude and Grok on every non-enterprise plan.
  return (
    allowance === null ||
    allowance.map(currentEngineId).includes(currentEngineId(engineId))
  );
}

/** Auth context, or a ready-to-return 401 when auth is on and nobody's in. */
export async function requireAuth(): Promise<AuthContext | NextResponse> {
  const auth = await getAuth();
  if (!auth) {
    return NextResponse.json({ error: "sign in required" }, { status: 401 });
  }
  return auth;
}

/** A share-link context (public read-only link, no session). */
export function isShareContext(auth: AuthContext): boolean {
  return Boolean(auth.shareProjectId);
}

/** Auth for routes that WRITE or SPEND outside a single project's scope
 * (setup generation, tracker create/list, drafts): a signed-in member, or
 * dev mode. A share link is read-only access to exactly one project's
 * dashboard - it gets a 401 here. requireAuth stays share-tolerant
 * because the shared dashboard's own routes (project, runs, metrics,
 * engines) go through it and scope via requireProject. */
export async function requireMember(): Promise<AuthContext | NextResponse> {
  const auth = await getAuth();
  if (!auth || isShareContext(auth)) {
    return NextResponse.json({ error: "sign in required" }, { status: 401 });
  }
  return auth;
}

const DEMO_COOKIE = "ap_demo";

/** Auth, or a demo session: the unlisted /demo page sets this cookie
 * (checked against DEMO_ACCESS_KEY) so a friend can walk the setup wizard
 * without an account. Only setup-time routes accept it - nothing that
 * creates a tracker, stores a draft, or runs. */
export async function requireAuthOrDemo(): Promise<AuthContext | NextResponse> {
  const auth = await getAuth();
  if (auth) return auth;
  const key = process.env.DEMO_ACCESS_KEY;
  if (key) {
    const cookieStore = await cookies();
    if (cookieStore.get(DEMO_COOKIE)?.value === key) {
      return { userId: null, email: "demo" };
    }
  }
  return NextResponse.json({ error: "sign in required" }, { status: 401 });
}

/** requireAuthOrDemo for the setup-time generation routes: a member, dev
 * mode, or a demo session - never a share link. A share-link holder who
 * also carries the demo cookie walks the wizard as the demo, like anyone
 * else with that cookie. */
export async function requireMemberOrDemo(): Promise<AuthContext | NextResponse> {
  const auth = await getAuth();
  if (auth && !isShareContext(auth)) return auth;
  const key = process.env.DEMO_ACCESS_KEY;
  if (key) {
    const cookieStore = await cookies();
    if (cookieStore.get(DEMO_COOKIE)?.value === key) {
      return { userId: null, email: "demo" };
    }
  }
  return NextResponse.json({ error: "sign in required" }, { status: 401 });
}

/** Load a project the caller may access, or a 404 (no existence leaks).
 * Pass {write:true} for mutating routes — read-only members get a 403. */
export async function requireProject(
  id: string,
  auth: AuthContext,
  opts: { write?: boolean } = {}
): Promise<Project | NextResponse> {
  const project = await store.getProject(id);
  if (!project) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const access = await projectAccess(project, auth);
  if (!access) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  if (opts.write && !canWrite(access)) {
    return NextResponse.json(
      { error: "read-only access — ask an org admin for editor rights" },
      { status: 403 }
    );
  }
  return project;
}

/** Load a run whose project the caller may access, or a 404. */
export async function requireRun(
  id: string,
  auth: AuthContext,
  opts: { write?: boolean } = {}
): Promise<{ run: Run; project: Project } | NextResponse> {
  const run = await store.getRun(id);
  if (!run) return NextResponse.json({ error: "not found" }, { status: 404 });
  const project = await requireProject(run.project_id, auth, opts);
  if (project instanceof NextResponse) return project;
  return { run, project };
}
