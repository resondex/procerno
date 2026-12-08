import { NextResponse } from "next/server";
import { z } from "zod";
import { isShareContext, requireAuth, requireProject } from "@/lib/auth";
import { store } from "@/lib/store";
import { cleanOwnAssets, MAX_ASSETS, MAX_FORMS, parseOwnAssets } from "@/lib/own_assets";

/**
 * The tracker's own named pieces (2026-12-07, Sample / Scan). GET (read access): the stored list.
 * POST (write access; a share-link reader gets 403): { assets: [{ name, forms }] } replaces the list;
 * an empty list clears it (stored as NULL, so a tracker with no pieces is byte-identical to before).
 * No model call either way.
 */

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const project = await requireProject(id, auth);
  if (project instanceof NextResponse) return project;
  return NextResponse.json({ assets: parseOwnAssets(await store.getOwnAssets(project.id)) });
}

const bodySchema = z.object({
  assets: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        forms: z.array(z.string().trim().min(1).max(200)).max(MAX_FORMS).default([]),
      })
    )
    .max(MAX_ASSETS),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  if (isShareContext(auth)) return NextResponse.json({ error: "a shared link is read only" }, { status: 403 });
  const { id } = await params;
  const project = await requireProject(id, auth, { write: true });
  if (project instanceof NextResponse) return project;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid request" }, { status: 400 });
  const assets = cleanOwnAssets(parsed.data.assets);
  await store.setOwnAssets(project.id, assets.length ? JSON.stringify(assets) : null);
  return NextResponse.json({ ok: true, assets });
}
