"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Project, Run, SetupDraft } from "@/lib/types";
import type { EngineOption } from "@/app/components/engine_picker";
import { SetupWizard, STEP_LABEL, type SetupMode } from "./setup_wizard";

type ProjectWithRun = Project & { latestRun: Run | null };

export default function AppHome({
  initialProjects,
  initialDrafts,
  initialIsAdmin,
  initialEngines,
  initialEditSetup,
}: {
  /** Server-loaded: the list arrives WITH the HTML - no flicker. */
  initialProjects: ProjectWithRun[];
  initialDrafts: SetupDraft[];
  initialIsAdmin: boolean;
  initialEngines: EngineOption[];
  /** Present when the navigation carried ?editSetup= - the wizard opens
   * on first paint with the tracker's instrument. */
  initialEditSetup?: { id: string; draft: SetupDraft } | null;
}) {
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectWithRun[]>(initialProjects);
  const loaded = true;
  // The server-rendered list can arrive STALE: Next's client router serves
  // a prefetched payload for minutes, and the browser's bfcache restores
  // the old page wholesale on back-navigation - a tracker confirmed through
  // its gates kept reading "confirm codebook" here. Revalidate on mount and
  // on every bfcache restore; the repaint is invisible when nothing changed.
  useEffect(() => {
    const revalidate = async () => {
      try {
        const res = await fetch("/api/projects");
        if (res.ok) setProjects((await res.json()).projects ?? []);
      } catch {}
    };
    void revalidate();
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) void revalidate();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  const [brand, setBrand] = useState("");
  const [drafts, setDrafts] = useState<SetupDraft[]>(initialDrafts);
  const [confirmDelete, setConfirmDelete] = useState<SetupDraft | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [unarchiveError, setUnarchiveError] = useState<string | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const activeProjects = projects.filter((p) => !p.archived_at);
  const archivedProjects = projects.filter((p) => p.archived_at);
  const isAdmin = initialIsAdmin;
  const engineOptions = initialEngines;
  // The open setup, if any: which question set, which brand, resuming what.
  // editProjectId marks the zero-run edit-setup flow: Save replaces the
  // tracker's instrument in place instead of creating a new one.
  // Create in flight: { tracker name, prompt count } while the tracker is
  // written; the page shows its "Setting up" card and the wizard hides.
  const [creating, setCreating] = useState<{ name: string; promptCount: number } | null>(null);
  const [wizard, setWizard] = useState<{ mode: SetupMode; brand: string; draft: SetupDraft | null; editProjectId?: string } | null>(
    initialEditSetup
      ? { mode: "grid", brand: initialEditSetup.draft.brand, draft: initialEditSetup.draft, editProjectId: initialEditSetup.id }
      : null
  );

  // A save in flight for a draft the user may reopen before it lands: the
  // wizard hands its close-time save here, resumeDraft waits on it.
  const pendingSaves = useRef<Map<string, Promise<void>>>(new Map());
  async function refreshDrafts(saved?: SetupDraft) {
    // The saved row merges in synchronously - the re-fetch confirms it.
    if (saved?.id) setDrafts((prev) => (prev.some((d) => d.id === saved.id) ? prev.map((d) => (d.id === saved.id ? saved : d)) : [saved, ...prev]));
    const res = await fetch("/api/drafts");
    if (res.ok) setDrafts((await res.json()).drafts ?? []);
  }

  function start(mode: SetupMode) {
    if (!brand.trim()) return;
    setWizard({ mode, brand: brand.trim(), draft: null });
  }

  async function resumeDraft(d: SetupDraft) {
    // Reopening a draft whose close-time save is still in flight used to
    // hydrate the wizard from the stale list row and then save THAT back
    // over the newer row. Wait for the save, then open the fresh row.
    const pending = pendingSaves.current.get(d.id);
    if (pending) await pending;
    // A Scan setup's draft (2026-12-11, tagged mode "scan") continues in the Scan setup, which reads it in full.
    if ((d.wizard as { mode?: string } | null)?.mode === "scan") {
      router.push(`/scan/new?draft=${encodeURIComponent(d.id)}`);
      return;
    }
    // The list carries only each draft's summary (2026-10-24 egress fix);
    // the wizard state comes from the full row. Never open on the summary:
    // the wizard would save it back over the real state.
    setResumeError(null);
    const res = await fetch(`/api/drafts/${d.id}`).catch(() => null);
    const full: SetupDraft | null = res?.ok ? ((await res.json().catch(() => ({}))).draft ?? null) : null;
    if (!full) {
      setResumeError(
        res?.status === 404
          ? "That setup no longer exists"
          : "Could not open that setup - try again in a moment"
      );
      if (res?.status === 404) setDrafts((prev) => prev.filter((x) => x.id !== d.id));
      return;
    }
    const mode = ((full.wizard as { mode?: SetupMode } | null)?.mode ?? "classic") as SetupMode;
    // The old Visibility scan is retired (2026-12-07): a saved classic setup
    // never creates one - it continues in the new Scan setup with its brand
    // and category. Existing classic trackers are untouched.
    if (mode !== "grid") {
      router.push(scanSetupHref(full.brand, full.category));
      return;
    }
    setWizard({ mode, brand: full.brand, draft: full });
  }

  async function unarchive(id: string) {
    setUnarchiveError(null);
    const res = await fetch(`/api/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: false }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => null);
      setUnarchiveError(j?.error ?? "Could not unarchive");
      return;
    }
    setProjects((prev) =>
      prev.map((p) => (p.id === id ? { ...p, archived_at: null } : p))
    );
  }

  async function deleteDraft(id: string) {
    await fetch(`/api/drafts/${id}`, { method: "DELETE" });
    setDrafts(drafts.filter((d) => d.id !== id));
  }

  /** A draft's display title: the study name the user typed in the wizard
 * (saved in the wizard state - the drafts table has no name column), else
 * the brand. Named studies must not silently display as their brand. */
function draftTitle(d: SetupDraft): string {
  const n = d.wizard && typeof d.wizard.studyName === "string" ? d.wizard.studyName.trim() : "";
  return n || d.brand;
}

function draftStatus(d: SetupDraft): string {
    const w = d.wizard as { mode?: SetupMode; step?: keyof typeof STEP_LABEL } | null;
    if ((w?.mode as string | undefined) === "scan") return `Scan · ${SCAN_STEP_LABEL[(w?.step as string) ?? ""] ?? "setup in progress"}`;
    if (w?.mode !== "grid") return "Visibility scan - retired; continues in the new Scan setup";
    const set = "Buyer Landscape";
    const at = w?.step ? STEP_LABEL[w.step] : d.prompts ? "prompts written" : "setup in progress";
    return `${set} · ${at}`;
  }

  // A Sample category's draft (2026-12-07) belongs to its Sample and resumes
  // from the Sample's page in the one-buyer setup; the list here names the
  // Samples instead of showing those drafts as tracker setups.
  const sampleIdOf = (d: SetupDraft) => {
    const v = (d.wizard as { sampleId?: unknown } | null)?.sampleId;
    return typeof v === "string" && v ? v : null;
  };
  const trackerDrafts = drafts.filter((d) => !sampleIdOf(d));
  const sampleDrafts = [...drafts.reduce((m, d) => {
    const id = sampleIdOf(d);
    if (!id) return m;
    const name = (d.wizard as { sampleName?: unknown } | null)?.sampleName;
    const g = m.get(id) ?? { id, name: typeof name === "string" && name ? name : "Sample", count: 0 };
    g.count += 1;
    m.set(id, g);
    return m;
  }, new Map<string, { id: string; name: string; count: number }>()).values()];

  return (
    <div className={creating ? "grid gap-8" : "grid gap-10 max-w-2xl"}>
      {creating ? (
        // Create clicked: the page already shows the tracker the way its
        // dashboard will open - title and "Setting up" card in the same
        // place - so the hand-off to /projects/<id> changes nothing visible.
        <>
          <h1 className="text-2xl font-semibold tracking-tight">
            {creating.name} — LLM visibility
          </h1>
          <section className="card p-5 grid gap-3">
            <div className="grid gap-0.5">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <span className="pulse-dot inline-block h-1.5 w-1.5 rounded-full bg-primary" />
                Setting up
              </h2>
              <p className="text-[13px] text-ink-3">
                {`Checking each AI assistant and sending out your ${creating.promptCount} question${creating.promptCount === 1 ? "" : "s"}.`}
              </p>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
              <div className="h-full w-full rounded-full bg-primary animate-pulse" />
            </div>
            <p className="text-[12px] text-ink-3">This takes a few seconds.</p>
          </section>
        </>
      ) : (
        <>
      <section>
        <div className="flex items-baseline justify-between">
          <h1 className="text-2xl font-semibold tracking-tight mb-2">Your trackers</h1>
          {isAdmin && (
            <Link href="/admin" className="text-sm font-medium text-primary hover:opacity-80">
              Admin →
            </Link>
          )}
        </div>
        <p className="text-[15px] text-ink-2 mb-8 leading-relaxed max-w-lg">
          One tracker per brand and category - every run samples the questions
          your buyers ask and scores who gets named.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            start("grid");
          }}
          className="card p-6 grid gap-4"
        >
          <div className="section-label">New tracker</div>
          <label className="grid gap-1.5 text-sm font-medium">
            Your brand
            <input
              className="input w-full"
              maxLength={80}
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              placeholder="e.g. Resondex"
              required
            />
            <span className="text-xs font-normal text-ink-3">
              We&apos;ll estimate your market - you review everything before it runs.
            </span>
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => start("grid")}
              disabled={!brand.trim()}
              className="btn-primary text-left px-4 py-3"
            >
              <span className="flex flex-col items-start gap-0.5">
                <span>Start Buyer Landscape</span>
                <span className="text-[11px] font-normal opacity-80">
                  every stage of your buyer&apos;s decision, composed for your category
                </span>
              </span>
            </button>
            <button
              type="button"
              // The Scan setup (2026-12-07) - its own short flow; the classic wizard path no longer starts new trackers here.
              onClick={() => router.push(`/scan/new?brand=${encodeURIComponent(brand.trim())}`)}
              disabled={!brand.trim()}
              className="rounded-lg border border-line px-4 py-3 text-left grid gap-0.5 text-sm font-medium text-ink hover:border-primary disabled:opacity-50"
            >
              <span>Start Visibility scan</span>
              <span className="text-[11px] font-normal text-ink-3">
                your questions or ours - who is named, picked and cited
              </span>
            </button>
          </div>
        </form>
      </section>

      {trackerDrafts.length > 0 && (
        <section>
          <h2 className="section-label mb-3">Saved setups</h2>
          {resumeError && <p className="text-sm text-danger mb-2">{resumeError}</p>}
          <ul className="grid gap-2">
            {trackerDrafts.map((d) => (
              <li key={d.id} className="card flex items-center justify-between gap-4 px-5 py-3.5">
                <div className="min-w-0">
                  <span className="font-semibold text-[15px]">{draftTitle(d)}</span>
                  <span className="text-[13px] text-ink-2"> · {draftStatus(d)}</span>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <button
                    type="button"
                    onClick={() => void resumeDraft(d)}
                    className="text-sm font-semibold text-primary hover:opacity-80"
                  >
                    {(d.wizard as { mode?: SetupMode } | null)?.mode === "grid" ? "Continue →" : "Open Scan setup →"}
                  </button>
                  <button
                    type="button"
                    aria-label={`delete ${draftTitle(d)} setup`}
                    onClick={() => setConfirmDelete(d)}
                    className="text-ink-3 hover:text-danger text-lg leading-none"
                  >
                    ×
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {sampleDrafts.length > 0 && (
        <p className="text-[13px] text-ink-3">
          Sample categories in setup are kept with their Sample:{" "}
          {sampleDrafts.map((g, i) => (
            <span key={g.id}>
              {i > 0 && ", "}
              <Link href={`/samples/${g.id}`} className="font-medium text-primary hover:opacity-80">
                {g.name}
              </Link>{" "}
              ({g.count})
            </span>
          ))}
          .
        </p>
      )}

      <section>
        <h2 className="section-label mb-3">Trackers</h2>
        {!loaded ? (
          <div className="grid gap-2">
            <div className="card h-[72px] animate-pulse" />
            <div className="card h-[72px] animate-pulse" />
          </div>
        ) : activeProjects.length === 0 ? (
          <div className="card px-5 py-8 text-center text-sm text-ink-3">
            Your first tracker will appear here.
          </div>
        ) : (
          <ul className="grid gap-2">
            {activeProjects.map((p) => (
              <li key={p.id}>
                {/* prefetch: the server-rendered payload loads while the row is on
                 * screen, so the click lands on ready data - without it the
                 * SSR render blocks the navigation for its ~300-500ms. */}
                <Link prefetch={true} href={`/projects/${p.id}`} className="card block px-5 py-4 transition-colors hover:border-primary">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-semibold text-[15px]">{p.name}</span>
                    <RunHint run={p.latestRun} taxonomyStatus={p.taxonomy_status} dictionaryStatus={p.dictionary_status} codesSource={p.codes_source} />
                  </div>
                  <div className="text-[13px] text-ink-2 mt-1">
                    {p.brand} · {p.category}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {archivedProjects.length > 0 && (
        <section>
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className="section-label mb-3 hover:text-ink"
            aria-expanded={showArchived}
          >
            {showArchived ? "▾" : "▸"} Archived ({archivedProjects.length})
          </button>
          {showArchived && (
            <>
              {unarchiveError && (
                <p className="text-sm text-danger mb-2">{unarchiveError}</p>
              )}
              <ul className="grid gap-2">
                {archivedProjects.map((p) => (
                  <li
                    key={p.id}
                    className="card flex items-center justify-between gap-4 px-5 py-3.5"
                  >
                    <Link href={`/projects/${p.id}`} className="min-w-0 hover:opacity-80">
                      <span className="font-semibold text-[15px] text-ink-2">{p.name}</span>
                      <span className="text-[13px] text-ink-3">
                        {" "}· {p.brand} · archived{" "}
                        {new Date(p.archived_at!).toLocaleDateString()}
                      </span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => void unarchive(p.id)}
                      className="shrink-0 text-sm font-semibold text-primary hover:opacity-80"
                    >
                      Unarchive
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {/* The setup sheet: a large dialog over the trackers. Clicking outside
          does nothing on purpose - closing saves, and only the × or Escape
          closes, so minutes of generation can't be lost to a stray click. */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
          onClick={() => setConfirmDelete(null)}
        >
          <div className="card w-full max-w-md bg-white p-6" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold tracking-tight">Delete this setup?</h2>
            <p className="mt-2 text-sm text-ink-2">
              &ldquo;{draftTitle(confirmDelete)}&rdquo; and all its saved progress - the market read,
              questions, prompts, and any edits - will be permanently deleted. This cannot be undone.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="rounded-md px-3 py-1.5 text-sm font-medium text-ink-2 hover:text-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  void deleteDraft(confirmDelete.id);
                  setConfirmDelete(null);
                }}
                className="rounded-md bg-danger px-3 py-1.5 text-sm font-semibold text-white hover:opacity-90"
              >
                Delete setup
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
      {wizard && (
        <div className={`fixed inset-0 z-50 bg-black/40 p-[3vh_3vw] ${creating ? "hidden" : ""}`}>
          <div
            role="dialog"
            aria-modal="true"
            className="card mx-auto h-full w-full max-w-[1200px] overflow-hidden bg-surface"
          >
            <SetupWizard
              key={wizard.editProjectId ?? wizard.draft?.id ?? `${wizard.mode}:${wizard.brand}`}
              mode={wizard.mode}
              brand={wizard.brand}
              draft={wizard.draft}
              editProjectId={wizard.editProjectId}
              engineOptions={engineOptions}
              onClose={() => setWizard(null)}
              onCreating={setCreating}
              onCreated={(id, opts) =>
                router.push(`/projects/${id}${opts?.starting ? "?starting=1" : ""}`)
              }
              onDraftsChanged={(saved) => void refreshDrafts(saved)}
              onCloseSave={(id, done) => {
                if (!id) return;
                pendingSaves.current.set(id, done);
                void done.finally(() => { if (pendingSaves.current.get(id) === done) pendingSaves.current.delete(id); });
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function RunHint({
  run,
  taxonomyStatus,
  dictionaryStatus,
  codesSource,
}: {
  run: Run | null;
  taxonomyStatus?: string;
  dictionaryStatus?: string;
  /** Set once the project's answers are coded into answer_codes - a
   * collected run past both gates then reads as measured, not queued. */
  codesSource?: string | null;
}) {
  if (!run) return <span className="text-xs text-ink-3">ready to run</span>;
  // Collect-then-code: a collected run's real state depends on the two
  // gates - name the stage, especially the ones that wait on a human.
  const collected =
    taxonomyStatus === "proposed"
      ? { label: "confirm codebook", cls: "text-warning" }
      : taxonomyStatus === "ratified" && dictionaryStatus !== "confirmed"
        ? { label: "confirm brands", cls: "text-warning" }
        : taxonomyStatus === "ratified"
          ? codesSource
            ? { label: "measured", cls: "text-success" }
            : { label: "coding queued", cls: "text-primary" }
          : { label: "measuring arguments", cls: "text-primary" };
  const map: Record<Run["status"], { label: string; cls: string }> = {
    pending: { label: "queued", cls: "text-ink-3" },
    running: { label: "running", cls: "text-primary" },
    collected,
    complete: { label: "measured", cls: "text-success" },
    failed: { label: "run failed", cls: "text-danger" },
  };
  const s = map[run.status];
  return <span className={`text-xs font-medium ${s.cls}`}>{s.label}</span>;
}

/** A Scan setup draft's step, in the words of the Scan setup's step list (src/app/scan/new/scan_wizard.tsx). */
const SCAN_STEP_LABEL: Record<string, string> = { brand: "Your brand", situations: "Situations", questions: "Questions", wordings: "Wordings", assistants: "Assistants & search" };

/** The new Scan setup, carrying a retired classic draft's brand and category. */
function scanSetupHref(brand: string, category: string | null | undefined): string {
  const q = new URLSearchParams({ brand: brand.slice(0, 80) });
  if (category && category.trim()) q.set("category", category.trim().slice(0, 120));
  return `/scan/new?${q.toString()}`;
}
