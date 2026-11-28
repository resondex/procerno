import { NextResponse } from "next/server";
import { store } from "@/lib/store";

/** Reports whether the app can reach its database (no secrets in output). */
export async function GET() {
  const driver = process.env.DATABASE_URL ? "postgres" : "sqlite";
  const env = {
    hasOpenAIKey: Boolean(process.env.OPENAI_API_KEY),
  };
  try {
    // One keyed row, not every project row: this route needs no sign-in, so
    // each hit must cost next to nothing.
    await store.cacheGet("health_check", 1000);
    return NextResponse.json({ ok: true, driver, ...env });
  } catch (err) {
    console.error("[health]", err);
    return NextResponse.json(
      { ok: false, driver, ...env, error: "database unreachable" },
      { status: 500 }
    );
  }
}
