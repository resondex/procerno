import { NextResponse } from "next/server";
import { z } from "zod";
import { cacheSource, requireMember } from "@/lib/auth";
import { setupIdFromRequest, tagCosts } from "@/lib/cost_log";
import { apiKeyConfigured } from "@/lib/engine/providers";
import { generatePhrasings, SCAN_BASE } from "@/lib/engine/instrument";
import { SCAN_WORDINGS } from "@/lib/engine/scan_create";
import { engineFailed } from "../../setup/engine_error";

// The wording writer's own budget (generatePhrasings: GEN_DEADLINE_MS) sits under this.
export const maxDuration = 300;

const Body = z.object({
  brand: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(120),
  // Up to 60 (2026-12-11): a situation's own rivals plus the rivals for every situation.
  competitors: z.array(z.string().trim().min(1).max(80)).max(60).default([]),
  audience: z.string().trim().max(160).optional(),
  /** One small batch of questions (the page calls this repeatedly). A "scan_context" item is a situation that several
   * questions follow (2026-12-11): it is reworded on its own; the questions are attached to its wordings later. */
  questions: z.array(z.object({ kind: z.enum(["scan_choice", "scan_find", "scan_context"]), text: z.string().trim().min(1).max(2000) })).min(1).max(10),
  force: z.boolean().optional(),
});

/** Wordings for Scan questions (2026-12-07, SCAN spec section 6): the tracker's wording writer and checks under the
 * Scan rule sets (stage_structure.ts), with the fixed SCAN_BASE read and no buyer. Short terms never come here; a
 * situation (scan_context) does, and gets its own rule set. */
export async function POST(req: Request) {
  const auth = await requireMember();
  if (auth instanceof NextResponse) return auth;
  tagCosts({ setupId: await setupIdFromRequest(req, auth) });
  if (!apiKeyConfigured()) return NextResponse.json({ error: "The wording writer is not configured here" }, { status: 503 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const d = parsed.data;
  try {
    const phrasings = await generatePhrasings({
      brand: d.brand,
      category: d.category,
      competitors: d.competitors,
      audience: d.audience || null,
      base: SCAN_BASE,
      scenarios: [],
      cells: d.questions.map((q) => ({ stage: q.kind, situation: null, angle: "generic", text: q.text })),
      count: SCAN_WORDINGS,
      force: d.force,
      meta: { source: cacheSource(auth) },
    });
    return NextResponse.json({ wordings: phrasings });
  } catch (err) {
    return engineFailed("scan wordings", err, "the wordings could not be written - try again in a moment");
  }
}
