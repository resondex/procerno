"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { EnginePicker, defaultEnginesFor, type EngineOption } from "@/app/components/engine_picker";
import { T } from "@/app/projects/[id]/type_scale";
import type { ScanFormInput } from "@/lib/engine/scan_edit";
import { scanPairPrompts } from "@/lib/engine/scan_pair_text";

/**
 * The Scan setup (2026-12-07, SCAN spec section 5). Five parts on one page, top to bottom:
 *  1. brand and category, with the rival list (rivals only keep themselves out of the prompts and seed the brand
 *     dictionary);
 *  2. prompts - engine-written "asks what to get" prompts (optional) and the customer's own, pasted; each with a kind
 *     the engine suggests and the person can change;
 *  3. wordings - ten per question, written under the Scan rule sets; a short term gets a repeat count instead;
 *  4. your material - the sites that count as yours and your named pieces;
 *  5. assistants and the search setting.
 * Since 2026-12-11 a prompt may sit in a group (and a group in a larger group) and carry a short label, and a
 * situation may be followed by several questions: the situation gets its ten wordings and each question is attached,
 * as written, to every one of them. Unused, the page works exactly as before.
 * Creating makes a project of kind "scan" and opens it. No run is started.
 * With `edit` (2026-12-11) the page opens on a stored Scan's form and saves it in place (PUT /api/scan/<id>). Saved
 * wordings arrive written, exactly as wordings written on this page: nothing is rewritten unless the person changes a
 * situation or asks for new wordings, and opening the page calls no model.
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
  /** The group's name ("" = no group) and a short label ("" = none). */
  group: string;
  label: string;
}
type QKind = "scan_choice" | "scan_find";
interface PairQuestion {
  id: number;
  label: string;
  text: string;
  kind: QKind | null;
  kindSuggested: QKind | null;
  /** The question's own wordings, matched one to one with the situation's (null = asked word for word after every
   * situation wording). */
  wordings: string[] | null;
  /** A line after the question, kept word for word; and its other wordings, one per line ("" = the one line on every
   * prompt). */
  closing: string;
  closingWordings: string;
}
/** A situation followed by several questions: the situation's wordings (null = not written yet) and its questions. */
interface Pair {
  id: number;
  /** Who wrote it, when the situation came from a saved Scan; absent on a new one (the server reads it as yours). */
  origin?: "engine" | "customer";
  group: string;
  situation: string;
  wordings: Wording[] | null;
  questions: PairQuestion[];
}
const PAIR_QUESTIONS_MAX = 6;

const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);

const toWording = (w: { text: string; asker?: string | null; engineText?: string; edited?: boolean }): Wording => ({
  text: w.text,
  asker: w.asker ?? null,
  ...(w.edited && w.engineText ? { engineText: w.engineText, edited: true } : {}),
});
const isQKind = (k: string | null | undefined): k is QKind => k === "scan_choice" || k === "scan_find";

/** The page's starting state for a saved Scan (rows, situations, larger groups) and the next free id. */
function fromForm(form: ScanFormInput | undefined, termRepeats: number) {
  let id = 1;
  if (!form) return { rows: [] as Row[], pairs: [] as Pair[], partOf: {} as Record<string, string>, nextId: id };
  const rows: Row[] = form.prompts.map((p) => ({
    id: id++,
    seed: p.seed,
    kind: p.kind,
    kindSuggested: p.kindSuggested,
    origin: p.origin,
    repeats: p.kind === "scan_term" ? p.repeats ?? termRepeats : termRepeats,
    wordings: p.kind !== "scan_term" && p.wordings.length > 0 ? p.wordings.map(toWording) : null,
    group: p.group ?? "",
    label: p.label ?? "",
  }));
  const pairs: Pair[] = form.pairs.map((p) => ({
    id: id++,
    origin: p.origin,
    group: p.group,
    situation: p.situation,
    wordings: p.situationWordings.length > 0 ? p.situationWordings.map(toWording) : null,
    questions: p.questions.map((q) => ({
      id: id++,
      label: q.label,
      text: q.text,
      kind: q.kind,
      kindSuggested: isQKind(q.kindSuggested) ? q.kindSuggested : null,
      wordings: q.wordings?.length ? [...q.wordings] : null,
      closing: q.closing ?? "",
      closingWordings: (q.closingWordings ?? []).join("\n"),
    })),
  }));
  const partOf: Record<string, string> = {};
  for (const g of form.groups) if (g.parent) partOf[g.name.toLowerCase()] = g.parent;
  return { rows, pairs, partOf, nextId: id };
}

/** The search setting a saved Scan opens on: no cap, or its cap (the product default, 3, when it had none). */
const DEFAULT_CAP = 3;

export default function ScanSetup({
  initialBrand,
  engines,
  termRepeats,
  wordingsPer,
  edit,
}: {
  initialBrand: string;
  engines: EngineOption[];
  termRepeats: number;
  wordingsPer: number;
  /** A saved Scan to change (2026-12-11). */
  edit?: { id: string; form: ScanFormInput };
}) {
  const router = useRouter();
  const form = edit?.form;
  const [start] = useState(() => fromForm(form, termRepeats));
  const [setupId] = useState<string>(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : ""));
  const headers = useMemo(() => ({ "Content-Type": "application/json", ...(setupId ? { "x-setup-id": setupId } : {}) }), [setupId]);
  const nextId = useRef(start.nextId);

  const [brand, setBrand] = useState(initialBrand);
  const [category, setCategory] = useState(form?.category ?? "");
  const [rivals, setRivals] = useState(form ? form.competitors.join("\n") : "");
  const [audience, setAudience] = useState(form?.audience ?? "");
  const [profileState, setProfileState] = useState<"idle" | "busy" | "error">("idle");
  const [profileNote, setProfileNote] = useState<string | null>(null);

  const [rows, setRows] = useState<Row[]>(start.rows);
  const [pairs, setPairs] = useState<Pair[]>(start.pairs);
  /** Level 1 group name (case-blind key) -> the larger group it is part of. */
  const [partOf, setPartOf] = useState<Record<string, string>>(start.partOf);
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const [sites, setSites] = useState(form ? form.ownSites.join("\n") : "");
  const [pieces, setPieces] = useState(form ? form.assets.map((a) => [a.name, ...a.forms].join(", ")).join("\n") : "");
  const [selected, setSelected] = useState<string[]>(() => (form ? [...form.engines] : defaultEnginesFor("search", engines)));
  const [capMode, setCapMode] = useState<"cap" | "none">(form?.searchCap === 0 ? "none" : "cap");
  const [cap, setCap] = useState(form?.searchCap ? form.searchCap : DEFAULT_CAP);
  /** A saved Scan with no search setting of its own keeps none unless the person changes it. */
  const [capTouched, setCapTouched] = useState(false);
  const [name, setName] = useState(form?.name ?? "");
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
        add.push({ id: nextId.current++, seed: t, kind: kinds[i] ?? null, kindSuggested: kinds[i] ?? null, origin, repeats: termRepeats, wordings: null, group: "", label: "" });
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

  const patchPair = (id: number, p: Partial<Pair>) => setPairs((prev) => prev.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const patchQuestion = (pid: number, qid: number, p: Partial<PairQuestion>) =>
    setPairs((prev) => prev.map((x) => (x.id === pid ? { ...x, questions: x.questions.map((q) => (q.id === qid ? { ...q, ...p } : q)) } : x)));
  const newQuestion = (): PairQuestion => ({ id: nextId.current++, label: "", text: "", kind: null, kindSuggested: null, wordings: null, closing: "", closingWordings: "" });
  const addPair = () => setPairs((prev) => [...prev, { id: nextId.current++, group: "", situation: "", wordings: null, questions: [newQuestion(), newQuestion()] }]);

  /** A question's kind, read from the question alone (the rule, else the cached suggestion). A short term is never a
   * question after a situation. */
  async function suggestQuestionKind(pid: number, q: PairQuestion) {
    if (q.kind || !q.text.trim()) return;
    const r = await fetch("/api/scan/kinds", { method: "POST", headers, body: JSON.stringify({ texts: [q.text.trim()] }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    const k = Array.isArray(j?.kinds) ? (j.kinds[0] as Kind | null) : null;
    if (k === "scan_choice" || k === "scan_find") patchQuestion(pid, q.id, { kind: k, kindSuggested: k });
  }

  async function writeSituationWordings(p: Pair) {
    if (!ready || !p.situation.trim()) return;
    setBusy(`pair${p.id}`);
    setNote(null);
    const r = await fetch("/api/scan/wordings", {
      method: "POST",
      headers,
      body: JSON.stringify({ brand: brand.trim(), category: category.trim(), competitors, audience: audience.trim() || undefined, questions: [{ kind: "scan_context", text: p.situation.trim() }] }),
    }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    setBusy(null);
    if (!r?.ok || !Array.isArray(j?.wordings)) {
      setNote(j?.error ?? "The situation's wordings did not come back - try again, or write them yourself.");
      return;
    }
    patchPair(p.id, { wordings: ((j.wordings[0] ?? []) as { text: string; asker: string }[]).map((w) => ({ text: w.text, asker: w.asker ?? null })) });
  }

  /** A question's own wordings, written from the question alone under its kind's rules - the closing line is never
   * sent and never reworded. */
  async function writeQuestionWordings(p: Pair, q: PairQuestion) {
    if (!ready || !q.text.trim() || !q.kind) return;
    setBusy(`q${q.id}`);
    setNote(null);
    const r = await fetch("/api/scan/wordings", {
      method: "POST",
      headers,
      body: JSON.stringify({ brand: brand.trim(), category: category.trim(), competitors, audience: audience.trim() || undefined, questions: [{ kind: q.kind, text: q.text.trim() }] }),
    }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    setBusy(null);
    if (!r?.ok || !Array.isArray(j?.wordings)) {
      setNote(j?.error ?? "The question's wordings did not come back - try again, or write them yourself.");
      return;
    }
    patchQuestion(p.id, q.id, { wordings: ((j.wordings[0] ?? []) as { text: string }[]).map((w) => w.text) });
  }

  /** The situation wordings that are sent (non-empty), by their place in the list. */
  const keptAt = (p: Pair) => (p.wordings ?? []).map((w, k) => (w.text.trim() ? k : -1)).filter((k) => k >= 0);
  /** What a question sends: its wordings at the situation's kept places, its closing and the closing's lines. */
  const questionOut = (p: Pair, q: PairQuestion) => {
    const keep = keptAt(p);
    const closing = q.closing.trim();
    const cw = lines(q.closingWordings);
    return {
      ...(q.wordings ? { wordings: keep.map((k) => (q.wordings?.[k] ?? "").trim()) } : {}),
      ...(closing ? { closing } : {}),
      ...(cw.length > 0 ? { closingWordings: cw } : {}),
    };
  };
  /** The first two prompts as sent, when the question or its closing has its own wordings; null otherwise. */
  const previewOf = (p: Pair, q: PairQuestion): string[] | null => {
    const out = questionOut(p, q);
    if (!out.wordings && !out.closingWordings) return null;
    try {
      const keep = keptAt(p);
      return scanPairPrompts({
        situation: p.situation.trim(),
        situationWordings: keep.map((k) => p.wordings![k].text.trim()),
        question: q.text.trim(),
        questionWordings: out.wordings ?? null,
        closing: out.closing ?? null,
        closingWordings: out.closingWordings ?? null,
      }).slice(0, 2);
    } catch {
      return null;
    }
  };

  function editSituationWording(pid: number, k: number, text: string) {
    setPairs((prev) =>
      prev.map((p) => {
        if (p.id !== pid || !p.wordings) return p;
        const ws = p.wordings.map((w, i) => {
          if (i !== k) return w;
          const engineText = w.engineText ?? (w.edited ? undefined : w.text);
          return { ...w, text, engineText, edited: engineText !== undefined && engineText !== text };
        });
        return { ...p, wordings: ws };
      })
    );
  }

  // Groups: every level 1 name in use (prompts and situations), first spelling kept, matched case-blind.
  const groupNames: string[] = [];
  for (const g of [...rows.map((r) => r.group), ...pairs.map((p) => p.group)]) {
    const t = g.trim();
    if (t && !groupNames.some((x) => x.toLowerCase() === t.toLowerCase())) groupNames.push(t);
  }
  const largerNames: string[] = [];
  for (const g of groupNames) {
    const t = (partOf[g.toLowerCase()] ?? "").trim();
    if (t && !largerNames.some((x) => x.toLowerCase() === t.toLowerCase())) largerNames.push(t);
  }
  const pairProblem = (p: Pair): string | null => {
    if (!p.group.trim()) return "name the group";
    if (!p.situation.trim()) return "write the situation";
    if (p.situation.includes("?")) return "the situation is a statement - put questions below";
    const qs = p.questions.filter((q) => q.text.trim() || q.label.trim());
    if (qs.length === 0) return "add a question";
    if (qs.some((q) => !q.text.trim() || !q.label.trim())) return "every question needs a label and its text";
    if (qs.some((q) => !q.kind)) return "pick a kind for every question";
    const labels = qs.map((q) => q.label.trim().toLowerCase());
    if (new Set(labels).size !== labels.length) return "two questions share a label";
    const n = keptAt(p).length;
    for (const q of qs) {
      const name = q.label.trim() || "a question";
      if (q.wordings) {
        if (q.wordings.length !== (p.wordings?.length ?? 0)) return `"${name}" has ${q.wordings.length} wordings; the situation has ${p.wordings?.length ?? 0} - give one for each`;
        if (keptAt(p).some((k) => !q.wordings![k]?.trim())) return `a wording of "${name}" is empty`;
      }
      const cw = lines(q.closingWordings);
      if (cw.length > 0 && !q.closing.trim()) return `"${name}" has wordings of a closing line but no closing line`;
      if (cw.length > 0 && cw.length !== n) return `the closing line of "${name}" has ${cw.length} wordings; the situation has ${n} - give one for each`;
    }
    return null;
  };

  const parsedPieces = lines(pieces).map((l) => {
    const [n, ...forms] = l.split(/[|,;]/).map((x) => x.trim()).filter(Boolean);
    return { name: n, forms };
  }).filter((p) => p.name);

  const missingKind = rows.some((r) => !r.kind);
  const pairsOk = pairs.every((p) => !pairProblem(p));
  const canCreate = ready && rows.length + pairs.length > 0 && !missingKind && pairsOk && selected.length > 0 && !creating;
  const pairQuestions = (p: Pair) => p.questions.filter((q) => q.text.trim());
  const pairPrompts = pairs.reduce((s, p) => s + pairQuestions(p).length, 0);
  const searchEngines = selected.filter((id) => engines.find((e) => e.id === id)?.mode === "search").length;
  const answersPerAssistant =
    rows.reduce((s, r) => s + (r.kind === "scan_term" ? r.repeats : 1 + (r.wordings?.filter((w) => w.text.trim()).length ?? 0)), 0) +
    pairs.reduce((s, p) => s + pairQuestions(p).length * (1 + (p.wordings?.filter((w) => w.text.trim()).length ?? 0)), 0);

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
      searchCap: form && form.searchCap === null && !capTouched ? null : capMode === "none" ? 0 : Math.max(1, Math.min(20, cap)),
      prompts: rows.map((r) => ({
        seed: r.seed,
        kind: r.kind,
        kindSuggested: r.kindSuggested,
        origin: r.origin,
        repeats: r.kind === "scan_term" ? r.repeats : null,
        wordings: r.kind === "scan_term" ? [] : (r.wordings ?? []).filter((w) => w.text.trim()).map((w) => ({ text: w.text.trim(), asker: w.asker, ...(w.edited && w.engineText ? { engineText: w.engineText, edited: true } : {}) })),
        ...(r.group.trim() ? { group: r.group.trim() } : {}),
        ...(r.label.trim() ? { label: r.label.trim() } : {}),
      })),
      ...(pairs.length > 0 && {
        pairs: pairs.map((p) => ({
          ...(p.origin ? { origin: p.origin } : {}),
          group: p.group.trim(),
          situation: p.situation.trim(),
          situationWordings: (p.wordings ?? []).filter((w) => w.text.trim()).map((w) => ({ text: w.text.trim(), asker: w.asker, ...(w.edited && w.engineText ? { engineText: w.engineText, edited: true } : {}) })),
          questions: pairQuestions(p).map((q) => ({ label: q.label.trim(), text: q.text.trim(), kind: q.kind, kindSuggested: q.kindSuggested, ...questionOut(p, q) })),
        })),
      }),
      ...(groupNames.length > 0 && {
        groups: groupNames.map((g) => ({ name: g, parent: (partOf[g.toLowerCase()] ?? "").trim() || null })),
        level2: largerNames.map((name) => ({ name })),
      }),
      assets: parsedPieces,
      ownSites: lines(sites.replace(/,/g, "\n")),
    };
    const r = await fetch(edit ? `/api/scan/${encodeURIComponent(edit.id)}` : "/api/scan", { method: edit ? "PUT" : "POST", headers, body: JSON.stringify(body) }).catch(() => null);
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
        {edit ? (
          <Link href={`/projects/${encodeURIComponent(edit.id)}`} className="text-[13px] text-ink-3 hover:text-ink">← Back to the Scan</Link>
        ) : (
          <Link href="/app" className="text-[13px] text-ink-3 hover:text-ink">← All trackers</Link>
        )}
        <h1 className={`${T.hero} mt-2`}>{edit ? "Edit the Scan" : "New Visibility scan"}</h1>
        <p className={`${T.sec} mt-1 max-w-xl`}>
          {edit
            ? "Change anything below, then save. Saved wordings stay as they are unless you change a situation or ask for new wordings."
            : "A flat list of questions, asked across the assistants and read for who is named, who is picked and which sites are cited. Nothing runs until you start a collection."}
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
                <div className="flex flex-wrap items-center gap-3">
                  <label className={`flex items-center gap-1.5 ${T.cap} text-ink-2`}>
                    Group
                    <input className="input w-44 py-0.5" list="scan-groups" maxLength={80} value={r.group} onChange={(e) => patch(r.id, { group: e.target.value })} placeholder="none" />
                  </label>
                  <label className={`flex items-center gap-1.5 ${T.cap} text-ink-2`}>
                    Label
                    <input className="input w-40 py-0.5" maxLength={60} value={r.label} onChange={(e) => patch(r.id, { label: e.target.value })} placeholder="optional" />
                  </label>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="grid gap-2 border-t border-line pt-4">
          <div className={T.title}>A situation with several questions</div>
          <p className={`${T.cap} text-ink-3`}>
            Write who is asking and what is going on once, then the questions that follow it. The situation gets {wordingsPer} wordings; each question is asked after every one of them, as you wrote it, so its answers compare like for like. Give each question a short label - questions with the same label in different groups line up side by side in the results.
          </p>
          <div>
            <button type="button" className={btn} disabled={busy !== null} onClick={addPair}>
              Add a situation with several questions
            </button>
          </div>
          {pairs.map((p) => {
            const problem = pairProblem(p);
            const qs = pairQuestions(p);
            return (
              <div key={p.id} className="rounded-lg border border-line p-3 grid gap-3">
                <div className="flex items-start justify-between gap-3">
                  <label className="grid gap-1 text-sm font-medium">
                    Group
                    <input className="input w-60" list="scan-groups" maxLength={80} value={p.group} onChange={(e) => patchPair(p.id, { group: e.target.value })} placeholder="Name the group" />
                  </label>
                  <button type="button" className="text-[12px] text-ink-3 hover:text-danger" onClick={() => setPairs((prev) => prev.filter((x) => x.id !== p.id))}>Remove</button>
                </div>
                <label className="grid gap-1 text-sm font-medium">
                  The situation
                  <textarea
                    className="input min-h-16 w-full"
                    maxLength={2000}
                    value={p.situation}
                    onChange={(e) => patchPair(p.id, { situation: e.target.value, wordings: null })}
                    placeholder="Who is asking and what is going on - a statement, no question"
                  />
                </label>
                <div className="grid gap-2">
                  <div className={`${T.cap} font-medium text-ink-2`}>The questions that follow it</div>
                  {p.questions.map((q) => (
                    <div key={q.id} className="grid gap-1.5 rounded-md border border-line p-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input className="input w-40 py-0.5 text-[13px]" maxLength={60} value={q.label} onChange={(e) => patchQuestion(p.id, q.id, { label: e.target.value })} placeholder="Label" />
                        {(["scan_find", "scan_choice"] as QKind[]).map((k) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => patchQuestion(p.id, q.id, { kind: k })}
                            className={`rounded-full border px-2.5 py-0.5 text-[12px] font-medium ${q.kind === k ? "border-[var(--color-primary)] bg-primary-soft text-primary" : "border-line text-ink-2 hover:border-ink-3"}`}
                          >
                            {KIND_LABEL[k]}
                            {q.kindSuggested === k ? " · suggested" : ""}
                          </button>
                        ))}
                        {p.questions.length > 1 && (
                          <button type="button" className="text-[12px] text-ink-3 hover:text-danger" onClick={() => patchPair(p.id, { questions: p.questions.filter((x) => x.id !== q.id) })}>Remove</button>
                        )}
                      </div>
                      <input
                        className="input w-full py-1 text-[13px]"
                        maxLength={2000}
                        value={q.text}
                        onChange={(e) => patchQuestion(p.id, q.id, { text: e.target.value, wordings: null, ...(q.kind === q.kindSuggested ? { kind: null, kindSuggested: null } : {}) })}
                        onBlur={() => void suggestQuestionKind(p.id, q)}
                        placeholder="The question, as it is asked after the situation"
                      />
                      <input
                        className="input w-full py-1 text-[13px]"
                        maxLength={500}
                        value={q.closing}
                        onChange={(e) => patchQuestion(p.id, q.id, { closing: e.target.value })}
                        placeholder="Closing line - kept word for word (optional)"
                      />
                      {q.closing.trim() && (
                        <textarea
                          className="input min-h-12 w-full py-1 text-[13px]"
                          value={q.closingWordings}
                          onChange={(e) => patchQuestion(p.id, q.id, { closingWordings: e.target.value })}
                          placeholder="Other wordings of the closing line, one per line, in the order of the situation's wordings (optional - leave empty to use the one line everywhere)"
                        />
                      )}
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          className="text-[12px] text-primary disabled:text-ink-3"
                          disabled={!ready || busy !== null || !q.text.trim() || !q.kind}
                          onClick={() => void writeQuestionWordings(p, q)}
                        >
                          {busy === `q${q.id}` ? "Writing..." : q.wordings ? "Write wordings for this question again" : "Write wordings for this question"}
                        </button>
                        {q.wordings && (
                          <button type="button" className="text-[12px] text-ink-3 hover:text-danger" onClick={() => patchQuestion(p.id, q.id, { wordings: null })}>
                            Ask it as written after every situation wording
                          </button>
                        )}
                      </div>
                      {q.wordings && (
                        <div className="grid gap-1 pl-3 border-l border-line">
                          <div className={`${T.cap} text-ink-3`}>Its wordings, matched one to one with the situation&apos;s wordings below:</div>
                          {q.wordings.map((w, k) => (
                            <input
                              key={k}
                              className="input w-full py-1 text-[13px]"
                              value={w}
                              onChange={(e) => patchQuestion(p.id, q.id, { wordings: q.wordings!.map((x, i) => (i === k ? e.target.value : x)) })}
                            />
                          ))}
                          {q.wordings.length < wordingsPer - 1 && (
                            <button type="button" className="justify-self-start text-[12px] text-primary" onClick={() => patchQuestion(p.id, q.id, { wordings: [...q.wordings!, ""] })}>
                              Add a wording ({q.wordings.length + 2} of {wordingsPer})
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                  {p.questions.length < PAIR_QUESTIONS_MAX && (
                    <button type="button" className="justify-self-start text-[12px] text-primary" onClick={() => patchPair(p.id, { questions: [...p.questions, newQuestion()] })}>
                      Add a question ({p.questions.length + 1} of {PAIR_QUESTIONS_MAX})
                    </button>
                  )}
                </div>
                <div className="grid gap-1.5">
                  <div className="flex flex-wrap items-center gap-3">
                    <button type="button" className={btn} disabled={!ready || busy !== null || !p.situation.trim() || p.situation.includes("?")} onClick={() => void writeSituationWordings(p)}>
                      {busy === `pair${p.id}` ? "Writing..." : p.wordings ? "Write the wordings again" : "Write the wordings"}
                    </button>
                    <span className={`${T.cap} text-ink-3`}>
                      {qs.length} prompt{qs.length === 1 ? "" : "s"}, each asked in {1 + (p.wordings?.filter((w) => w.text.trim()).length ?? 0)} wording{(p.wordings?.filter((w) => w.text.trim()).length ?? 0) === 0 ? "" : "s"}
                    </span>
                  </div>
                  {p.wordings && (
                    <>
                      <div className={`${T.cap} text-ink-3`}>The situation, as it is asked:</div>
                      <div className={`${T.body} text-ink`}>{p.situation.trim()}</div>
                      {p.wordings.map((w, k) => (
                        <div key={k} className="grid gap-0.5">
                          <input className="input w-full py-1 text-[13px]" value={w.text} onChange={(e) => editSituationWording(p.id, k, e.target.value)} />
                          {w.edited && <span className={`${T.cap} text-ink-3`}>Edited - the engine wrote: {w.engineText}</span>}
                        </div>
                      ))}
                      {p.wordings.length < wordingsPer - 1 && (
                        <button type="button" className="justify-self-start text-[12px] text-primary" onClick={() => patchPair(p.id, { wordings: [...(p.wordings ?? []), { text: "", asker: null }] })}>
                          Add a wording ({p.wordings.length + 2} of {wordingsPer})
                        </button>
                      )}
                      {qs.length > 0 && (
                        <>
                          <div className={`${T.cap} text-ink-3`}>Then each of these, after every situation above:</div>
                          <ul className="grid gap-0.5 pl-4">
                            {qs.map((q) => {
                              const preview = previewOf(p, q);
                              return (
                                <li key={q.id} className={`${T.body} list-disc text-ink-2`}>
                                  {q.label.trim() ? <span className="font-medium">{q.label.trim()}: </span> : null}
                                  {preview ? (
                                    <>
                                      its own wordings, matched one to one. The first two prompts as sent:
                                      <span className="block text-ink">1. {preview[0]}</span>
                                      {preview[1] && <span className="block text-ink">2. {preview[1]}</span>}
                                    </>
                                  ) : (
                                    <>
                                      {q.text.trim()}
                                      {q.closing.trim() ? ` ${q.closing.trim()}` : ""}
                                    </>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        </>
                      )}
                    </>
                  )}
                </div>
                {problem && <span className={`${T.cap} text-danger`}>To finish: {problem}.</span>}
              </div>
            );
          })}
        </div>

        {groupNames.length > 0 && (
          <div className="grid gap-2 border-t border-line pt-4">
            <div className={T.title}>Groups</div>
            <p className={`${T.cap} text-ink-3`}>A group can be part of a larger group. Leave it empty for none.</p>
            <ul className="grid gap-1.5">
              {groupNames.map((g) => (
                <li key={g.toLowerCase()} className="flex flex-wrap items-center gap-2">
                  <span className={`${T.body} min-w-40 text-ink`}>{g}</span>
                  <label className={`flex items-center gap-1.5 ${T.cap} text-ink-2`}>
                    Part of
                    <input
                      className="input w-48 py-0.5"
                      list="scan-larger"
                      maxLength={80}
                      value={partOf[g.toLowerCase()] ?? ""}
                      onChange={(e) => setPartOf((prev) => ({ ...prev, [g.toLowerCase()]: e.target.value }))}
                      placeholder="none"
                    />
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}
        <datalist id="scan-groups">
          {groupNames.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
        <datalist id="scan-larger">
          {largerNames.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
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
            <input type="radio" checked={capMode === "cap"} onChange={() => { setCapMode("cap"); setCapTouched(true); }} /> Cap each answer at
            <input type="number" min={1} max={20} className="input w-14 py-0.5" value={cap} onChange={(e) => { setCap(Number(e.target.value) || 1); setCapTouched(true); }} disabled={capMode !== "cap"} /> searches
          </label>
          <label className="flex items-center gap-1.5">
            <input type="radio" checked={capMode === "none"} onChange={() => { setCapMode("none"); setCapTouched(true); }} /> No cap
          </label>
        </div>
      </section>

      <section className={section}>
        <div className="section-label">{edit ? "Save" : "Create"}</div>
        <label className="grid gap-1.5 text-sm font-medium">
          Name
          <input className="input w-full" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder={brand.trim() ? `${brand.trim()} - Scan` : ""} />
        </label>
        <p className={`${T.sec}`}>
          {rows.length + pairPrompts} prompt{rows.length + pairPrompts === 1 ? "" : "s"}, {answersPerAssistant} answers per assistant, {selected.length} assistant{selected.length === 1 ? "" : "s"}
          {questions.some((q) => !q.wordings || q.wordings.filter((w) => w.text.trim()).length < wordingsPer - 1) ||
          pairs.some((p) => !p.wordings || p.wordings.filter((w) => w.text.trim()).length < wordingsPer - 1)
            ? " - some questions have fewer than ten wordings"
            : ""}
          .
        </p>
        {createErr && <p className={`${T.cap} text-danger`}>{createErr}</p>}
        <div>
          <button type="button" className="btn-primary px-4 py-2" disabled={!canCreate} onClick={() => void create()}>
            {creating ? (edit ? "Saving..." : "Creating...") : edit ? "Save changes" : "Create the Scan"}
          </button>
        </div>
      </section>
    </div>
  );
}
