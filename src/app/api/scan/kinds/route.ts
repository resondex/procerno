import { NextResponse } from "next/server";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { setupIdFromRequest, tagCosts } from "@/lib/cost_log";
import { apiKeyConfigured } from "@/lib/engine/providers";
import { kindByRule, suggestPromptKinds } from "@/lib/engine/prompt_kind";

const Body = z.object({ texts: z.array(z.string().trim().min(1).max(2000)).min(1).max(40) });

/** Each pasted prompt's suggested kind (2026-12-07): the rule's when it decides, else one cached model verdict.
 * Without a model key only the rule answers (the rest come back null - the person picks). */
export async function POST(req: Request) {
  const auth = await requireMember();
  if (auth instanceof NextResponse) return auth;
  tagCosts({ setupId: await setupIdFromRequest(req, auth) });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "texts required" }, { status: 400 });
  const { texts } = parsed.data;
  if (!apiKeyConfigured()) return NextResponse.json({ kinds: texts.map((t) => kindByRule(t)) });
  try {
    return NextResponse.json({ kinds: await suggestPromptKinds(texts) });
  } catch (err) {
    console.error("scan kinds failed:", err);
    return NextResponse.json({ kinds: texts.map((t) => kindByRule(t)) });
  }
}
