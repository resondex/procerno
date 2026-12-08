"use client";

import { useEffect, useState } from "react";
import RunResults from "@/app/projects/[id]/run_results";
import type { ProductView } from "@/app/projects/[id]/product_context";

/**
 * The public face of a shared dashboard: same results surface the owner
 * sees, read-only - running, deleting, scheduling, and dictionary editing
 * are absent here and their APIs reject share sessions anyway.
 */
export default function ShareView({
  token,
  brand,
  runId,
  codes = false,
  category,
  expiresAt,
  product,
}: {
  token: string;
  brand: string;
  runId: string | null;
  /** answer_codes era - the results render as the per-type views. */
  codes?: boolean;
  /** For "What the AI says about the <category>". */
  category?: string | null;
  expiresAt: string;
  /** What the product shows (2026-12-07): a Sample category has no reason-code blocks and no schedule wording.
   * Absent = a tracker. */
  product?: ProductView;
}) {
  // The claim sets the share cookie the results APIs need - the header
  // renders instantly from server props, the results wait one claim.
  const [claimed, setClaimed] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/share/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then(async (r) => {
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          throw new Error(d.error ?? "This link didn't work.");
        }
        setClaimed(true);
      })
      .catch((e) => setClaimError((e as Error).message));
  }, [token]);
  return (
    <main className="mx-auto max-w-6xl px-6 py-10 grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold">
          {brand}
        </h1>
        <p className="text-[13px] text-ink-3 mt-1">
          What AI assistants say about {brand}. Shared to read only - this link works until{" "}
          {new Date(expiresAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}.
        </p>
      </div>
      {claimError ? (
        <p className="text-sm text-ink-2">{claimError}</p>
      ) : !runId ? (
        <p className="text-sm text-ink-3">
          {product?.oneShot ? "This category has no measured results yet." : "This tracker has no measured results yet."}
        </p>
      ) : claimed ? (
        <RunResults runId={runId} codes={codes} category={category} product={product} />
      ) : null}
    </main>
  );
}
