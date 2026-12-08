import { NextResponse } from "next/server";
import { z } from "zod";
import { isStaff, requireMember } from "@/lib/auth";
import { store } from "@/lib/store";

/**
 * Samples (2026-12-07, SAMPLE spec section 4): a one-off read of several categories under one name; each
 * category is an ordinary project carrying sample_id. Phase 1: staff only (with auth off, the dev owner).
 * GET lists the caller's samples (staff: every sample). POST { name, brand } creates one; categories are
 * created through POST /api/projects with { kind: "sample", sampleId }.
 */

async function staffOnly() {
  const auth = await requireMember();
  if (auth instanceof NextResponse) return auth;
  if (auth.userId !== null && !(await isStaff(auth))) {
    return NextResponse.json({ error: "Samples are staff-only for now" }, { status: 403 });
  }
  return auth;
}

export async function GET() {
  const auth = await staffOnly();
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json({ samples: await store.listSamples() });
}

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  brand: z.string().trim().min(1).max(80),
});

export async function POST(req: Request) {
  const auth = await staffOnly();
  if (auth instanceof NextResponse) return auth;
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid request" }, { status: 400 });
  const sample = await store.createSample({ ownerId: auth.userId, ...parsed.data });
  return NextResponse.json({ sample }, { status: 201 });
}
