import { NextResponse } from "next/server";
import { store } from "@/lib/store";
import { requireAuth, requireRun } from "@/lib/auth";

/** Answer texts for one run, optionally filtered to a prompt — powers the
 * "show example answers" reveal in the prompt-health view. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const loaded = await requireRun(id, auth);
  if (loaded instanceof NextResponse) return loaded;
  // Same switch as answer_bodies / answer_texts / evidence: a tracker with
  // the answers switched off serves no answer text here either.
  if (!loaded.project.evidence_drawer) {
    return NextResponse.json(
      { error: "The evidence drawer is switched off for this tracker" },
      { status: 403 }
    );
  }
  const promptId = new URL(req.url).searchParams.get("promptId");
  if (promptId) {
    // The one caller shows three examples of one prompt: find them without
    // answer bodies, then read only those bodies (the whole-run read was
    // 14-29 MB of database egress per click).
    const ids = (await store.listResponseMeta(id))
      .filter((r) => r.prompt_id === promptId)
      .slice(0, 3)
      .map((r) => r.id);
    const rows = await Promise.all(ids.map((rid) => store.getResponse(rid)));
    return NextResponse.json({
      responses: rows
        .filter((r): r is NonNullable<typeof r> => r !== null)
        .map((r) => ({
          prompt_id: r.prompt_id,
          repeat_idx: r.repeat_idx,
          text: r.text,
        })),
    });
  }
  const responses = (await store.listResponses(id))
    .filter((r) => !promptId || r.prompt_id === promptId)
    .map((r) => ({
      prompt_id: r.prompt_id,
      repeat_idx: r.repeat_idx,
      text: r.text,
    }));
  return NextResponse.json({ responses });
}
