import { NextResponse } from "next/server";
import { DEV_COOKIE, devToken } from "@/lib/dev_gate";

// The dev site's fixed password. Does nothing unless DEV_PASSWORD is set on the deployment.
export async function POST(req: Request) {
  const expected = process.env.DEV_PASSWORD;
  if (!expected) return NextResponse.json({ error: "not available" }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { password?: unknown } | null;
  if (typeof body?.password !== "string" || body.password !== expected) {
    return NextResponse.json({ error: "Wrong password" }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(DEV_COOKIE, await devToken(expected), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
