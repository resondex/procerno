"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { SampleListRow } from "./sample_data";

/** The Samples list and the form that starts one (name and brand). Staff only - the page checks. */
export default function SamplesHome({ initialRows }: { initialRows: SampleListRow[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [brand, setBrand] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    if (!name.trim() || !brand.trim()) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/samples", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim(), brand: brand.trim() }),
      signal: AbortSignal.timeout(30_000),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok || !data.sample?.id) {
      setError(data.error ?? "Could not create the sample - try again");
      return;
    }
    router.push(`/samples/${data.sample.id}`);
  }

  return (
    <main className="mx-auto grid max-w-4xl gap-8 px-6 py-10">
      <div>
        <Link href="/app" className="text-[13px] font-medium text-ink-3 hover:text-ink">
          ← All trackers
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Samples</h1>
        <p className="mt-1 text-[13px] text-ink-3">
          A sample reads several categories once, with one buyer in each. Each category is set up and read on its own.
        </p>
      </div>

      <section className="card grid gap-3 px-5 py-4">
        <h2 className="text-[15px] font-semibold">Start a sample</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-[13px] font-medium">
            Name
            <input className="input w-72" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Brand - Scenario Sampling" />
          </label>
          <label className="grid gap-1 text-[13px] font-medium">
            Brand
            <input className="input w-56" maxLength={80} value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="the brand read in every category" />
          </label>
          <button type="button" onClick={() => void create()} disabled={busy || !name.trim() || !brand.trim()} className="btn-primary px-4 py-1.5 text-sm">
            {busy ? "Creating…" : "Create sample"}
          </button>
        </div>
        {error && <p className="text-[13px] text-danger">{error}</p>}
      </section>

      <section className="grid gap-2">
        <h2 className="text-[15px] font-semibold">Your samples</h2>
        {initialRows.length === 0 ? (
          <p className="text-[13px] text-ink-3">No samples yet.</p>
        ) : (
          <ul className="card divide-y divide-line">
            {initialRows.map(({ sample, categories }) => (
              <li key={sample.id}>
                <Link href={`/samples/${sample.id}`} className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-primary-soft/40">
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] font-semibold text-ink">{sample.name}</span>
                    <span className="text-[13px] text-ink-3">{sample.brand}</span>
                  </span>
                  <span className="shrink-0 text-[13px] text-ink-3">
                    {categories} categor{categories === 1 ? "y" : "ies"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
