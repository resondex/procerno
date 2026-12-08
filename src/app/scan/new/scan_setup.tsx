"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { EnginePicker, defaultEnginesFor, type EngineOption } from "@/app/components/engine_picker";
import { T } from "@/app/projects/[id]/type_scale";

/**
 * The Scan setup (2026-12-07, SCAN spec section 5). Five parts on one page, top to bottom:
 *  1. brand and category, with the rival list (rivals only keep themselves out of the prompts and seed the brand
 *     dictionary);
 *  2. prompts - engine-written "asks what to get" prompts (optional) and the customer's own, pasted; each with a kind
 *     the engine suggests and the person can change;
 *  3. wordings - ten per question, written under the Scan rule sets; a short term gets a repeat count instead;
 *  4. your material - the sites that count as yours and your named pieces;
 *  5. assistants and the search setting.
 * Creating makes a project of kind "scan" and opens it. No run is started.
 */

type Kind = "scan_choice" | "scan_find" | "scan_term";
const KIND_LABEL: Record<Kind, string> = { scan_choice: "Asks what to get", scan_find: "Asks where to find", scan_term: "Short term" };
const KIND_HINT: Record<Kind, string> = {
  scan_choice: "named, recommended, picked and sources",
  scan_find: "named, sources and searches",
  scan_term: "asked as typed, repeated - named, sources and searches",
};

interface Wording {
  text: string;
  asker: string | null;
  /** The engine's wording when a person edited it. */
  engineText?: string;
  edited?: boolean;
}
interface Row {
  id: number;
  seed: string;
  kind: Kind | null;
  kindSuggested: Kind | null;
  origin: "engine" | "customer";
  repeats: number;
  wordings: Wording[] | null;
}

const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);

export default function ScanSetup({
  initialBrand,
  engines,
  termRepeats,
  wordingsPer,
}: {
  initialBrand: string;
  engines: EngineOption[];
  termRepeats: number;
  wordingsPer: number;
}) {
  const router = useRouter();
  const [setupId] = useState<string>(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : ""));
  const headers = useMemo(() => ({ "Content-Type": "application/json", ...(setupId ? { "x-setup-id": setupId } : {}) }), [setupId]);
  const nextId = useRef(1);

  const [brand, setBrand] = useState(initialBrand);
  const [category, setCategory] = useState("");
  const [rivals, setRivals] = useState("");
  const [audience, setAudience] = useState("");
  const [profileState, setProfileState] = useState<"idle" | "busy" | "error">("idle");
  const [profileNote, setProfileNote] = useState<string | null>(null);

  const [rows, setRows] = useState<Row[]>([]);
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const [sites, setSites] = useState("");
  const [pieces, setPieces] = useState("");
  const [selected, setSelected] = useState<string[]>(() => defaultEnginesFor("search", engines));
  const [capMode, setCapMode] = useState<"cap" | "none">("cap");
  const [cap, setCap] = useState(3);
  const [name, setName] = useState("");
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const competitors = lines(rivals.replace(/,/g, "\n"));
  const ready = brand.trim() && category.trim();

  async function readMarket() {
    if (!ready) return;
    setProfileState("busy");
    setProfileNote(null);
    const r = await fetch("/api/setup", { method: "POST", headers, body: JSON.stringify({ brand: brand.trim(), category: category.trim(), skipBattery: true }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (!r?.ok || !j?.profile) {
      setProfileState("error");
      setProfileNote(j?.error ? `${j.error} - type the rivals yourself.` : "The market read did not come back - type the rivals yourself.");
      return;
    }
    setProfileState("idle");
    if (Array.isArray(j.profile.competitors)) setRivals(j.profile.competitors.join("\n"));
    if (typeof j.profile.audience === "string" && !audience) setAudience(j.profile.audience);
  }

  const addRows = (texts: string[], origin: Row["origin"], kinds: (Kind | null)[]) =>
    setRows((prev) => {
      const seen = new Set(prev.map((p) => p.seed.toLowerCase()));
      const add: Row[] = [];
      texts.forEach((t, i) => {
        if (seen.has(t.toLowerCase())) return;
        seen.add(t.toLowerCase());
        add.push({ id: nextId.current++, seed: t, kind: kinds[i] ?? null, kindSuggested: kinds[i] ?? null, origin, repeats: termRepeats, wordings: null });
      });
      return [...prev, ...add];
    });

  async function writeChoicePrompts() {
    if (!ready) return;
    setBusy("battery");
    setNote(null);
    const r = await fetch("/api/scan/battery", { method: "POST", headers, body: JSON.stringify({ brand: brand.trim(), category: category.trim(), competitors, audience: audience.trim() || undefined }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    setBusy(null);
    if (!r?.ok || !Array.isArray(j?.prompts)) {
      setNote(j?.error ?? "The prompts did not come back - try again, or paste your own.");
      return;
    }
    addRows(j.prompts as string[], "engine", (j.prompts as string[]).map(() => "scan_choice"));
  }

  async function addPasted() {
    const texts = lines(paste);
    if (texts.length === 0) return;
    setBusy("kinds");
    setNote(null);
    const r = await fetch("/api/scan/kinds", { method: "POST", headers, body: JSON.stringify({ texts: texts.slice(0, 40) }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    setBusy(null);
    const kinds: (Kind | null)[] = Array.isArray(j?.kinds) ? j.kinds : texts.map(() => null);
    addRows(texts.slice(0, 40), "customer", kinds);
    setPaste("");
    if (kinds.some((k) => k === null)) setNote("Pick a kind for the prompts marked - the engine could not tell.");
  }

  const patch = (id: number, p: Partial<Row>) => setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...p } : r)));

  const questions = rows.filter((r) => r.kind === "scan_choice" || r.kind === "scan_find");
  const unworded = questions.filter((r) => !r.wordings);

  async function writeWordings() {
    if (!ready) return;
    setBusy("wordings");
    setNote(null);
    let failed = 0;
    for (let i = 0; i < unworded.length; i += 5) {
      const batch = unworded.slice(i, i + 5);
      const r = await fetch("/api/scan/wordings", {
        method: "POST",
        headers,
        body: JSON.stringify({ brand: brand.trim(), category: category.trim(), competitors, audience: audience.trim() || undefined, questions: batch.map((b) => ({ kind: b.kind, text: b.seed })) }),
      }).catch(() => null);
      const j = r ? await r.json().catch(() => null) : null;
      if (!r?.ok || !Array.isArray(j?.wordings)) {
        failed += batch.length;
        if (j?.error) setNote(j.error);
        continue;
      }
      batch.forEach((b, k) => patch(b.id, { wordings: ((j.wordings[k] ?? []) as { text: string; asker: string }[]).map((w) => ({ text: w.text, asker: w.asker ?? null })) }));
    }
    setBusy(null);
    if (failed > 0) setNote((n) => n ?? `${failed} question${failed === 1 ? "" : "s"} got no wordings - try again, or write them yourself.`);
  }

  function editWording(id: number, k: number, text: string) {
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== id || !r.wordings) return r;
        const ws = r.wordings.map((w, i) => {
          if (i !== k) return w;
          const engineText = w.engineText ?? (w.edited ? undefined : w.text);
          return { ...w, text, engineText, edited: engineText !== undefined && engineText !== text };
        });
        return { ...r, wordings: ws };
      })
    );
  }

  const parsedPieces = lines(pieces).map((l) => {
    const [n, ...forms] = l.split(/[|,;]/).map((x) => x.trim()).filter(Boolean);
    return { name: n, forms };
  }).filter((p) => p.name);

  const missingKind = rows.some((r) => !r.kind);
  const canCreate = ready && rows.length > 0 && !missingKind && selected.length > 0 && !creating;
  const searchEngines = selected.filter((id) => engines.find((e) => e.id === id)?.mode === "search").length;
  const answersPerAssistant = rows.reduce((s, r) => s + (r.kind === "scan_term" ? r.repeats : 1 + (r.wordings?.filter((w) => w.text.trim()).length ?? 0)), 0);

  async function create() {
    if (!canCreate) return;
    setCreating(true);
    setCreateErr(null);
    const body = {
      setupId: setupId || undefined,
      name: name.trim() || undefined,
      brand: brand.trim(),
      category: category.trim(),
      competitors,
      audience: audience.trim() || undefined,
      engines: selected,
      searchCap: capMode === "none" ? 0 : Math.max(1, Math.min(20, cap)),
      prompts: rows.map((r) => ({
        seed: r.seed,
        kind: r.kind,
        kindSuggested: r.kindSuggested,
        origin: r.origin,
        repeats: r.kind === "scan_term" ? r.repeats : null,
        wordings: r.kind === "scan_term" ? [] : (r.wordings ?? []).filter((w) => w.text.trim()).map((w) => ({ text: w.text.trim(), asker: w.asker, ...(w.edited && w.engineText ? { engineText: w.engineText, edited: true } : {}) })),
      })),
      assets: parsedPieces,
      ownSites: lines(sites.replace(/,/g, "\n")),
    };
    const r = await fetch("/api/scan", { method: "POST", headers, body: JSON.stringify(body) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (!r?.ok || !j?.project?.id) {
      setCreating(false);
      setCreateErr(j?.error ?? "The Scan could not be saved - try again.");
      return;
    }
    router.push(`/projects/${j.project.id}`);
  }

  const section = "card p-6 grid gap-4";
  const btn = "rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-ink hover:border-primary disabled:opacity-50";

  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Link href="/app" className="text-[13px] text-ink-3 hover:text-ink">← All trackers</Link>
        <h1 className={`${T.hero} mt-2`}>New Visibility scan</h1>
        <p className={`${T.sec} mt-1 max-w-xl`}>
          A flat list of questions, asked across the assistants and read for who is named, who is picked and which sites are cited. Nothing runs until you start a collection.
        </p>
      </div>

      <section className={section}>
        <div className="section-label">1 · Brand and category</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1.5 text-sm font-medium">
            Your brand
            <input className="input w-full" maxLength={80} value={brand} onChange={(e) => setBrand(e.target.value)} />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Category
            <input className="input w-full" maxLength={120} value={category} onChange={(e) => setCategory(e.target.value)} />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={btn} disabled={!ready || profileState === "busy"} onClick={() => void readMarket()}>
            {profileState === "busy" ? "Reading the market..." : "Suggest rivals"}
          </button>
          {profileNote && <span className={`${T.cap} text-ink-3`}>{profileNote}</span>}
        </div>
        <label className="grid gap-1.5 text-sm font-medium">
          Rivals
          <textarea className="input min-h-20 w-full" value={rivals} onChange={(e) => setRivals(e.target.value)} placeholder="One per line" />
          <span className={`${T.cap} font-normal text-ink-3`}>Used only to keep rivals out of the prompts and to build the brand list the answers are read against.</span>
        </label>
      </section>

      <section className={section}>
        <div className="section-label">2 · Prompts</div>
        <p className={`${T.sec}`}>
          Use your own prompts, ours, or both. Ours are &quot;asks what to get&quot; prompts written to read like real buyer questions; none is required. No prompt names your brand or a rival.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={btn} disabled={!ready || busy !== null} onClick={() => void writeChoicePrompts()}>
            {busy === "battery" ? "Writing..." : "Write \"asks what to get\" prompts for me"}
          </button>
        </div>
        <label className="grid gap-1.5 text-sm font-medium">
          Your own prompts
          <textarea className="input min-h-24 w-full" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste one prompt per line - questions or short terms" />
        </label>
        <div>
          <button type="button" className={btn} disabled={!paste.trim() || busy !== null} onClick={() => void addPasted()}>
            {busy === "kinds" ? "Reading..." : "Add these"}
          </button>
        </div>
        {note && <p className={`${T.cap} text-danger`}>{note}</p>}
        {rows.length > 0 && (
          <ul className="grid gap-3">
            {rows.map((r) => (
              <li key={r.id} className="rounded-lg border border-line p-3 grid gap-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className={`${T.body} text-ink`}>{r.seed}</div>
                    <div className={`${T.cap} text-ink-3`}>{r.origin === "engine" ? "Written by Procerno" : "Your prompt"}</div>
                  </div>
                  <button type="button" className="text-[12px] text-ink-3 hover:text-danger" onClick={() => setRows((prev) => prev.filter((x) => x.id !== r.id))}>Remove</button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => patch(r.id, { kind: k, wordings: k === r.kind ? r.wordings : null })}
                      className={`rounded-full border px-2.5 py-0.5 text-[12px] font-medium ${r.kind === k ? "border-[var(--color-primary)] bg-primary-soft text-primary" : "border-line text-ink-2 hover:border-ink-3"}`}
                    >
                      {KIND_LABEL[k]}
                      {r.kindSuggested === k ? " · suggested" : ""}
                    </button>
                  ))}
                  {!r.kind && <span className={`${T.cap} text-danger`}>pick a kind</span>}
                </div>
                {r.kind && <div className={`${T.cap} text-ink-3`}>Reads {KIND_HINT[r.kind]}.</div>}
                {r.kind === "scan_term" && (
                  <label className={`flex items-center gap-2 ${T.cap} text-ink-2`}>
                    Asked
                    <input type="number" min={1} max={20} className="input w-16 py-0.5" value={r.repeats} onChange={(e) => patch(r.id, { repeats: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })} />
                    times on each assistant, as typed - never reworded
                  </label>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={section}>
        <div className="section-label">3 · Wordings</div>
        <p className={`${T.sec}`}>
          Each question is asked in {wordingsPer} wordings - the original and {wordingsPer - 1} rewordings that keep what it asks. Short terms are asked as typed.
        </p>
        {questions.length === 0 ? (
          <p className={`${T.cap} text-ink-3`}>No questions yet.</p>
        ) : (
          <>
            <div>
              <button type="button" className={btn} disabled={!ready || busy !== null || unworded.length === 0} onClick={() => void writeWordings()}>
                {busy === "wordings" ? "Writing..." : unworded.length === 0 ? "Every question has its wordings" : `Write the wordings (${unworded.length} question${unworded.length === 1 ? "" : "s"})`}
              </button>
            </div>
            <ul className="grid gap-3">
              {questions.map((r) => (
                <li key={r.id} className="rounded-lg border border-line p-3 grid gap-1.5">
                  <div className={`${T.body} font-medium text-ink`}>{r.seed}</div>
                  {!r.wordings ? (
                    <span className={`${T.cap} text-ink-3`}>Not written yet.</span>
                  ) : (
                    <>
                      {r.wordings.map((w, k) => (
                        <div key={k} className="grid gap-0.5">
                          <input className="input w-full py-1 text-[13px]" value={w.text} onChange={(e) => editWording(r.id, k, e.target.value)} />
                          {w.edited && <span className={`${T.cap} text-ink-3`}>Edited - the engine wrote: {w.engineText}</span>}
                        </div>
                      ))}
                      {r.wordings.length < wordingsPer - 1 && (
                        <button type="button" className="justify-self-start text-[12px] text-primary" onClick={() => patch(r.id, { wordings: [...(r.wordings ?? []), { text: "", asker: null }] })}>
                          Add a wording ({r.wordings.length + 1} of {wordingsPer})
                        </button>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className={section}>
        <div className="section-label">4 · Your material</div>
        <label className="grid gap-1.5 text-sm font-medium">
          Sites that count as yours
          <textarea className="input min-h-16 w-full" value={sites} onChange={(e) => setSites(e.target.value)} placeholder="One per line, like the Sites tab" />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Your named pieces
          <textarea className="input min-h-16 w-full" value={pieces} onChange={(e) => setPieces(e.target.value)} placeholder="One per line: the name, then any other names it goes by after a comma" />
          <span className={`${T.cap} font-normal text-ink-3`}>A report, a study or a tool you publish under its own name. Found in the answers by name, with no model.</span>
        </label>
      </section>

      <section className={section}>
        <div className="section-label">5 · Assistants and search</div>
        <EnginePicker
          options={engines}
          selected={selected}
          onToggle={(id, on) => setSelected((prev) => (on ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)))}
          onPreset={(ids) => setSelected(ids)}
        />
        <p className={`${T.cap} text-ink-3`}>Only assistants that search return links: sources and searches are read on those alone{searchEngines === 0 ? " - none is picked" : ""}.</p>
        <div className="flex flex-wrap items-center gap-3 text-[13px]">
          <label className="flex items-center gap-1.5">
            <input type="radio" checked={capMode === "cap"} onChange={() => setCapMode("cap")} /> Cap each answer at
            <input type="number" min={1} max={20} className="input w-14 py-0.5" value={cap} onChange={(e) => setCap(Number(e.target.value) || 1)} disabled={capMode !== "cap"} /> searches
          </label>
          <label className="flex items-center gap-1.5">
            <input type="radio" checked={capMode === "none"} onChange={() => setCapMode("none")} /> No cap
          </label>
        </div>
      </section>

      <section className={section}>
        <div className="section-label">Create</div>
        <label className="grid gap-1.5 text-sm font-medium">
          Name
          <input className="input w-full" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder={brand.trim() ? `${brand.trim()} - Scan` : ""} />
        </label>
        <p className={`${T.sec}`}>
          {rows.length} prompt{rows.length === 1 ? "" : "s"}, {answersPerAssistant} answers per assistant, {selected.length} assistant{selected.length === 1 ? "" : "s"}
          {questions.some((q) => !q.wordings || q.wordings.filter((w) => w.text.trim()).length < wordingsPer - 1) ? " - some questions have fewer than ten wordings" : ""}.
        </p>
        {createErr && <p className={`${T.cap} text-danger`}>{createErr}</p>}
        <div>
          <button type="button" className="btn-primary px-4 py-2" disabled={!canCreate} onClick={() => void create()}>
            {creating ? "Creating..." : "Create the Scan"}
          </button>
        </div>
      </section>
    </div>
  );
}
