"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { SetupDraft } from "@/lib/types";
import { SetupWizard } from "@/app/app/setup_wizard";
import { T } from "@/app/projects/[id]/type_scale";
import type { CategoryRow, DraftRow, SampleDetail } from "../sample_data";

/**
 * One Sample's screen (2026-12-07, SAMPLE spec sections 4 and 7). The categories side by side - each with the
 * question types it asked, its setup state and the headline numbers its own pages show - every row opening that
 * category. Categories are different contests: nothing here pools or ranks them. Below, the categories still in
 * setup and the form that adds one (the setup wizard in one-buyer mode, optionally starting from another
 * category's question types).
 */
export default function SampleView({ detail }: { detail: SampleDetail }) {
  const router = useRouter();
  const { sample, categories, drafts } = detail;
  const [category, setCategory] = useState("");
  const [copyFrom, setCopyFrom] = useState("");
  const [wizard, setWizard] = useState<{ draft: SetupDraft | null; category?: string; copyStages?: string[] } | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const pendingSave = useRef<Map<string, Promise<void>>>(new Map());

  // Every category or draft that has question types chosen can be copied from.
  const sources: { key: string; label: string; stages: string[] }[] = [
    ...categories.filter((c) => c.stages.length > 0).map((c) => ({ key: `c:${c.id}`, label: c.category || c.name, stages: c.stages })),
    ...drafts.filter((d) => d.stages.length > 0).map((d) => ({ key: `d:${d.id}`, label: `${d.category} (in setup)`, stages: d.stages })),
  ];

  function addCategory() {
    const copy = sources.find((s) => s.key === copyFrom)?.stages;
    setWizard({ draft: null, category: category.trim() || undefined, copyStages: copy });
  }

  async function resume(d: DraftRow) {
    setResumeError(null);
    const pending = pendingSave.current.get(d.id);
    if (pending) await pending;
    const res = await fetch(`/api/drafts/${d.id}`).catch(() => null);
    const full: SetupDraft | null = res?.ok ? ((await res.json().catch(() => ({}))).draft ?? null) : null;
    if (!full) {
      setResumeError("Could not open that setup - try again in a moment");
      return;
    }
    setWizard({ draft: full });
  }

  async function discard(d: DraftRow) {
    if (!confirm(`Delete the setup of "${d.category}"? Its saved progress is lost.`)) return;
    await fetch(`/api/drafts/${d.id}`, { method: "DELETE" }).catch(() => null);
    router.refresh();
  }

  return (
    <main className="mx-auto grid max-w-6xl gap-8 px-6 py-10">
      <div>
        <Link href="/samples" className="text-[13px] font-medium text-ink-3 hover:text-ink">
          ← All samples
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">{sample.name}</h1>
        <p className={`mt-1 ${T.sec}`}>
          What AI assistants say about {sample.brand} in {categories.length} categor{categories.length === 1 ? "y" : "ies"}, one buyer
          in each. Each category is its own contest - its numbers are read on its own, never added up or ranked against the
          others.
        </p>
      </div>

      <section className="grid gap-3">
        <h2 className={T.h2}>Categories</h2>
        {categories.length === 0 ? (
          <p className={T.sec}>No category is set up yet - add one below.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {categories.map((c) => (
              <CategoryCard key={c.id} c={c} />
            ))}
          </div>
        )}
      </section>

      {drafts.length > 0 && (
        <section className="grid gap-2">
          <h2 className={T.h2}>In setup</h2>
          <ul className="card divide-y divide-line">
            {drafts.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <span className="min-w-0">
                  <span className="block text-[14px] font-semibold text-ink">{d.category}</span>
                  <span className={T.sec}>Saved while {d.step}</span>
                </span>
                <span className="flex items-center gap-4">
                  <button type="button" onClick={() => void resume(d)} className="text-[13px] font-medium text-primary hover:opacity-80">
                    Continue setup
                  </button>
                  <button type="button" onClick={() => void discard(d)} className="text-[13px] text-ink-3 hover:text-danger">
                    Delete
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {resumeError && <p className="text-[13px] text-danger">{resumeError}</p>}
        </section>
      )}

      <section className="card grid gap-3 px-5 py-4">
        <h2 className="text-[15px] font-semibold">Add a category</h2>
        <p className={`${T.sec} -mt-1`}>
          The setup reads {sample.brand} within the category, then asks for one buyer, the question types, the questions and
          their wordings, and the assistants. Nothing is collected until the category is started from its own page.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-[13px] font-medium">
            Category
            <input className="input w-72" maxLength={120} value={category} onChange={(e) => setCategory(e.target.value)} placeholder="the category to read the brand in" />
          </label>
          {sources.length > 0 && (
            <label className="grid gap-1 text-[13px] font-medium">
              Question types
              <select className="input w-72" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                <option value="">The setup&apos;s own recommendation</option>
                {sources.map((s) => (
                  <option key={s.key} value={s.key}>
                    Copy from {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="button" onClick={addCategory} disabled={!category.trim()} className="btn-primary px-4 py-1.5 text-sm">
            Set up this category
          </button>
        </div>
      </section>

      {wizard && (
        <div className="fixed inset-0 z-50 bg-black/40 p-[3vh_3vw]">
          <div role="dialog" aria-modal="true" className="card mx-auto h-full w-full max-w-[1200px] overflow-hidden bg-surface">
            <SetupWizard
              key={wizard.draft?.id ?? `new:${wizard.category ?? ""}`}
              mode="grid"
              brand={wizard.draft?.brand ?? sample.brand}
              draft={wizard.draft}
              engineOptions={detail.engines}
              sample={{ id: sample.id, name: sample.name, category: wizard.category, copyStages: wizard.copyStages }}
              onClose={() => {
                setWizard(null);
                router.refresh();
              }}
              onCreated={() => {
                setWizard(null);
                setCategory("");
                setCopyFrom("");
                router.refresh();
              }}
              onDraftsChanged={() => {}}
              onCloseSave={(id, done) => {
                if (!id) return;
                pendingSave.current.set(id, done);
                void done.finally(() => {
                  if (pendingSave.current.get(id) === done) pendingSave.current.delete(id);
                  router.refresh();
                });
              }}
            />
          </div>
        </div>
      )}
    </main>
  );
}

function CategoryCard({ c }: { c: CategoryRow }) {
  const h = c.headline;
  return (
    <Link
      href={`/projects/${c.id}`}
      className="flex min-w-0 flex-col gap-2 rounded-[12px] border border-line bg-surface p-4 transition-colors hover:border-[var(--color-primary)]"
    >
      <span className="flex flex-wrap items-start justify-between gap-2">
        <span className={`${T.title} text-ink`}>{c.category || c.name}</span>
        <span className={`${T.cap} text-ink-3`}>{c.state}</span>
      </span>
      <span className={`${T.sec} text-ink-2`}>
        {c.questionTypes.length > 0 ? c.questionTypes.join(" · ") : "No question types"}
      </span>
      <span className={`${T.cap} text-ink-3`}>
        {c.questions} question{c.questions === 1 ? "" : "s"} · {c.wordings} wordings ·{" "}
        {c.searchCap === null ? "usual search limit" : c.searchCap === 0 ? "no search limit" : `at most ${c.searchCap} searches per answer`}
      </span>
      {h ? (
        <>
          {(h.named || h.shareOfPicks || h.commit) && (
            <span className="mt-1 flex flex-wrap gap-x-8 gap-y-2">
              {h.named && <Num label="Named" value={h.named} />}
              {h.shareOfPicks && <Num label="Share of picks" value={h.shareOfPicks} />}
              {h.commit && <Num label="The AI commits to one" value={h.commit} />}
            </span>
          )}
          {h.rows.length > 0 && (
            <span className="grid gap-1 border-t border-line pt-2">
              {h.rows.map((r) => (
                <span key={r.type} className={`${T.sec} text-ink-2`}>
                  <b className="font-semibold text-ink">{r.type}</b> - {r.standing}
                  {r.note ? `. ${r.note}` : ""}
                </span>
              ))}
            </span>
          )}
        </>
      ) : (
        <span className={`${T.sec} text-ink-3`}>Nothing is measured yet.</span>
      )}
    </Link>
  );
}

function Num({ label, value }: { label: string; value: string }) {
  return (
    <span>
      <span className={`block ${T.cap} text-ink-3`}>{label}</span>
      <b className={`${T.numSm} text-ink`}>{value}</b>
    </span>
  );
}
