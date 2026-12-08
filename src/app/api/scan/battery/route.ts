import { NextResponse } from "next/server";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { setupIdFromRequest, tagCosts } from "@/lib/cost_log";
import { apiKeyConfigured } from "@/lib/engine/providers";
import { getBattery } from "@/lib/engine/suggest";
import { engineFailed } from "../../setup/engine_error";

export const maxDuration = 120;

const Body = z.object({
  brand: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(120),
  competitors: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
  audience: z.string().trim().max(160).optional(),
});

/** Engine-written "asks what to get" prompts for a Scan (2026-12-07): the existing battery writer, with its two
 * brand-named prompts dropped (SCAN spec section 2, DECIDED). */
export async function POST(req: Request) {
  const auth = await requireMember();
  if (auth instanceof NextResponse) return auth;
  tagCosts({ setupId: await setupIdFromRequest(req, auth) });
  if (!apiKeyConfigured()) return NextResponse.json({ error: "The prompt writer is not configured here" }, { status: 503 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "brand and category required" }, { status: 400 });
  try {
    const prompts = await getBattery({ ...parsed.data, audience: parsed.data.audience || null });
    return NextResponse.json({ prompts: prompts.filter((p) => p.theme !== "branded").map((p) => p.text) });
  } catch (err) {
    return engineFailed("scan battery", err, "the prompts could not be written - try again in a moment");
  }
}
