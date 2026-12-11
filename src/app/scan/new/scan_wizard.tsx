"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { EngineOption } from "@/app/components/engine_picker";
import { InlineSpinner } from "@/app/components/spinner";
import {
  allRivals,
  cellOf,
  closingOf,
  counts,
  emptyCell,
  isQuestion,
  liveSits,
  onCols,
  promptParts,
  QUESTIONS_MAX,
  sitCategory,
  sitCount,
  sitRivals,
  stepProblem,
  toBody,
  uniq,
  WORDINGS,
  type Cell,
  type Col,
  type Kind,
  type Loose,
  type QKind,
  type RivalChip,
  type ScanState,
  type Sit,
  type Wording,
} from "./scan_state";

/**
 * The Scan setup (2026-12-11, the owner's pick: "Option E - like tracker setup", public/_scan_setup_options.html).
 * The tracker wizard's window - steps down the side, "<step> · <brand>" on top, the count and Continue at the foot -
 * with five steps: Your brand, Situations, Questions, Wordings, Assistants & search. Each situation card carries its
 * own category and rivals; the questions are a grid of situations by labelled questions; the wordings step is the
 * tracker's prompts card, one per situation, with the prompt as sent at the top. Progress saves to a draft at every
 * step (create only); an edit stores nothing until Save changes.
 */

const STEPS = ["Your brand", "Situations", "Questions", "Wordings", "Assistants & search"] as const;
export const SCAN_STEP_KEYS = ["brand", "situations", "questions", "wordings", "assistants"] as const;
const KIND_LABEL: Record<Kind, string> = { scan_find: "Asks where to find", scan_choice: "Asks what to get", scan_term: "Short term" };
const KIND_CLS: Record<Kind, string> = {
  scan_find: "bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-200",
  scan_choice: "bg-[#e6f2ea] text-[#2f5f3f] dark:bg-emerald-950/40 dark:text-emerald-200",
  scan_term: "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200",
};
/** The nine assistants a Scan asks, in the order the setup lists them: each with search where it has it. */
const SCAN_NINE = ["gpt-6-luna-search", "gpt-6-sol-search", "claude-sonnet-5-search", "claude-opus-5-5-search", "gemini-3.6-flash", "gemini-pro-latest", "grok-4.6", "sonar", "sonar-pro"];

const plural = (n: number, w: string, ws?: string) => `${n} ${n === 1 ? w : ws ?? `${w}s`}`;
const fmt = (n: number) => n.toLocaleString("en-US");
const ci = (s: string) => s.trim().toLowerCase();

const cls = {
  flabel: "grid gap-1.5 text-sm font-semibold uppercase tracking-wide text-primary",
  hint: "text-[13px] font-normal normal-case tracking-normal text-ink-3",
  sl: "text-sm font-semibold uppercase tracking-wide text-primary",
  chip: "inline-flex items-center gap-1.5 rounded-full bg-primary-soft px-3 py-1 text-[13px] font-medium text-primary normal-case tracking-normal",
  sug: "inline-flex items-center gap-1.5 rounded-full border border-dashed border-primary/45 bg-surface px-[11px] py-[3px] text-[13px] font-medium text-primary normal-case tracking-normal",
  cx: "leading-none text-[14px] text-primary/70 hover:text-danger",
  tlink: "text-[13px] font-medium text-primary hover:opacity-80 disabled:opacity-40",
  tlinkS: "text-[11px] font-medium text-primary hover:opacity-80 disabled:opacity-40",
  mini: "text-[10px] font-semibold uppercase tracking-wide text-ink-3 whitespace-nowrap",
  del: "ml-auto text-[15px] leading-none text-ink-3 hover:text-danger",
  inSm: "input py-0.5 text-[13px]",
  cl: "text-[11px] font-medium text-primary hover:opacity-80 disabled:opacity-40",
};

function C95({ children, tone = "ok", title }: { children: ReactNode; tone?: "ok" | "warn" | "neu"; title?: string }) {
  const t = tone === "ok" ? "bg-primary-soft text-primary" : tone === "warn" ? "bg-warning/10 text-warning" : "bg-ink-3/10 text-ink-2";
  return (
    <span className={`whitespace-nowrap rounded-full px-2 py-px text-[9.5px] font-medium ${t}`} title={title}>
      {children}
    </span>
  );
}

function Seg<V extends string>({ value, options, onChange }: { value: V | null; options: [V, string][]; onChange: (v: V) => void }) {
  return (
    <span className="inline-flex overflow-hidden rounded-full border border-line bg-surface">
      {options.map(([v, t], i) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          className={`px-2.5 py-0.5 text-[11px] font-medium ${i > 0 ? "border-l border-line" : ""} ${value === v ? "bg-primary-soft text-primary" : "text-ink-2"}`}
        >
          {t}
        </button>
      ))}
    </span>
  );
}

/** A kind chip: the kind and, when it is the suggested one, "suggested". Clicking switches between the two question
 * kinds. */
function KindChip({ kind, suggested, onPick, allowTerm = false }: { kind: Kind | null; suggested: boolean; onPick: (k: Kind) => void; allowTerm?: boolean }) {
  if (!kind)
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        <span className="text-[11px] text-warning">pick a kind:</span>
        {(["scan_find", "scan_choice"] as Kind[]).concat(allowTerm ? ["scan_term"] : []).map((k) => (
          <button key={k} type="button" onClick={() => onPick(k)} className={`rounded-md px-[7px] py-px text-[11px] font-semibold ${KIND_CLS[k]} opacity-70 hover:opacity-100`}>
            {KIND_LABEL[k]}
          </button>
        ))}
      </span>
    );
  const other: Kind = kind === "scan_find" ? "scan_choice" : kind === "scan_choice" ? "scan_find" : "scan_term";
  return (
    <button
      type="button"
      disabled={kind === "scan_term"}
      onClick={() => onPick(other)}
      title={kind === "scan_term" ? undefined : `Click to make it "${KIND_LABEL[other].toLowerCase()}"`}
      className={`inline-block rounded-md px-[7px] py-px text-[11px] font-semibold ${KIND_CLS[kind]}`}
    >
      {KIND_LABEL[kind]}
      {suggested ? <span className="font-normal opacity-75"> · suggested</span> : null}
    </button>
  );
}

function RivalChips({ list, onKeep, onRemove }: { list: RivalChip[]; onKeep: (k: number) => void; onRemove: (k: number) => void }) {
  return (
    <>
      {list.map((r, k) => (
        <span key={`${r.name}:${k}`} className={r.sug ? cls.sug : cls.chip}>
          {r.name}
          {r.sug && (
            <button
              type="button"
              onClick={() => onKeep(k)}
              title="Suggested for this situation - click to keep it"
              className="rounded-full border border-primary/30 px-1.5 text-[11px] font-medium leading-5 text-primary/85"
            >
              suggested
            </button>
          )}
          <button type="button" className={cls.cx} aria-label={`remove ${r.name}`} onClick={() => onRemove(k)}>
            ×
          </button>
        </span>
      ))}
    </>
  );
}

/** An input that adds a chip on Enter or comma. */
function AddInput({ placeholder, onAdd, className = "" }: { placeholder: string; onAdd: (v: string) => void; className?: string }) {
  const [v, setV] = useState("");
  return (
    <input
      className={className}
      value={v}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== ",") return;
        e.preventDefault();
        const t = v.trim();
        if (!t) return;
        onAdd(t);
        setV("");
      }}
      onBlur={() => {
        const t = v.trim();
        if (t) onAdd(t);
        setV("");
      }}
    />
  );
}

/** A textarea that grows with its text, like the tracker's cards. */
function TA({ value, onChange, onFocus, readOnly, label, className = "" }: { value: string; onChange: (v: string) => void; onFocus?: () => void; readOnly?: boolean; label: string; className?: string }) {
  return (
    <textarea
      className={`input w-full resize-none field-sizing-content text-sm leading-snug ${className}`}
      rows={1}
      aria-label={label}
      value={value}
      readOnly={readOnly}
      onFocus={onFocus}
      onClick={onFocus}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** One part of a wordings card: its header, the first wording, the dashed control row and the folded list. */
function Part({
  meta,
  chips,
  first,
  onFirst,
  others,
  full,
  same,
  sameNote,
  pending,
  onWrite,
  writeLabel,
  open,
  onFold,
  onOther,
  onRemove,
  onAdd,
  onFocus,
  cur,
  extra,
  removeBtn,
}: {
  meta: string;
  chips?: ReactNode;
  first: string;
  onFirst: (v: string) => void;
  others: string[];
  full: number;
  same?: boolean;
  sameNote?: string;
  pending?: boolean;
  onWrite?: () => void;
  writeLabel?: string;
  open: boolean;
  onFold: () => void;
  onOther: (k: number, v: string) => void;
  onRemove: (k: number) => void;
  onAdd: () => void;
  onFocus?: (n: number) => void;
  cur?: number;
  extra?: ReactNode;
  removeBtn?: ReactNode;
}) {
  if (same)
    return (
      <div className="grid gap-1.5 border-t border-line pt-2 first:border-t-0 first:pt-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-ink-2">{meta}</span>
          {chips}
          <C95 tone="neu" title={sameNote}>asked the same every time</C95>
        </div>
        <TA value={first} onChange={onFirst} onFocus={() => onFocus?.(cur ?? 0)} label={meta} />
      </div>
    );
  const cnt = 1 + others.filter((t) => t.trim()).length;
  const num = (n: number) => (
    <span
      className={`w-5 shrink-0 cursor-pointer pt-2 text-[11px] tabular-nums ${cur === n ? "font-bold text-primary" : "text-ink-3"}`}
      onClick={() => onFocus?.(n)}
    >
      {n + 1}.
    </span>
  );
  return (
    <div className={`grid gap-1.5 border-t border-line pt-2 first:border-t-0 first:pt-0 ${pending ? "opacity-50" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium text-ink-2">{meta}</span>
        {chips}
        <C95 tone={cnt < full ? "warn" : "ok"}>
          {cnt}/{full} wordings
        </C95>
        {removeBtn}
      </div>
      <div className="flex items-start gap-2">
        {num(0)}
        <TA value={first} onChange={onFirst} onFocus={() => onFocus?.(0)} readOnly={pending} label={`${meta} - wording 1`} />
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-dashed border-line pt-1.5 text-[11px]">
        {pending ? (
          <span className="flex items-center gap-1.5 font-medium text-primary">
            <InlineSpinner />
            Writing the wordings…
          </span>
        ) : (
          onWrite && (
            <button type="button" className={cls.cl} onClick={onWrite} title={writeLabel?.startsWith("↻") ? "Replace wordings 2-10 with fresh ones - the first stays" : undefined}>
              {writeLabel}
            </button>
          )
        )}
        {extra}
        <button type="button" className={cls.cl} onClick={onFold}>
          {open ? "Hide wordings ▴" : "Show wordings ▾"}
        </button>
      </div>
      {open && (
        <div className="grid gap-1.5 pt-1">
          {others.map((t, k) => (
            <div key={k} className="flex items-start gap-2">
              {num(k + 1)}
              <TA value={t} onChange={(v) => onOther(k, v)} onFocus={() => onFocus?.(k + 1)} readOnly={pending} label={`${meta} - wording ${k + 2}`} />
              <button type="button" aria-label="remove wording" disabled={pending} onClick={() => onRemove(k)} className="px-1 pt-1.5 text-lg leading-none text-ink-3 hover:text-danger">
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={pending || 1 + others.length >= full}
            title={1 + others.length >= full ? `The set is full at ${full} - remove one to add your own` : undefined}
            onClick={onAdd}
            className="w-fit text-[13px] font-medium text-primary hover:opacity-80 disabled:opacity-40"
          >
            + Add wording
          </button>
        </div>
      )}
    </div>
  );
}

export interface ScanWizardProps {
  engines: EngineOption[];
  initial: ScanState;
  /** A saved Scan being changed: nothing is stored until Save changes. */
  editId?: string;
  /** The draft this setup continues (create only). */
  draftId?: string | null;
}

export default function ScanWizard({ engines, initial, editId, draftId: initialDraftId = null }: ScanWizardProps) {
  const router = useRouter();
  const [st, setSt] = useState<ScanState>(initial);
  const up = (fn: (s: ScanState) => ScanState) => setSt((s) => fn(s));
  const [reached, setReached] = useState(initial.step);
  const draftRef = useRef<string | null>(initialDraftId);
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  const created = useRef(false);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [writingAll, setWritingAll] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [advShut, setAdvShut] = useState(false);
  const [suggesting, setSuggesting] = useState<Record<string, boolean>>({});
  const [renaming, setRenaming] = useState<string | null>(null);
  const [fold, setFold] = useState<Record<string, boolean>>({});
  const [barOpen, setBarOpen] = useState<Record<string, boolean>>({});
  const [nn, setNn] = useState<Record<string, number>>({});
  const [qsel, setQsel] = useState<Record<string, string>>({});
  const [paste, setPaste] = useState<Record<string, string | undefined>>({});
  const step = st.step;
  const brandShown = st.brand.trim() || "New Scan";

  const headers = () => ({ "Content-Type": "application/json", ...(draftRef.current ? { "x-setup-id": draftRef.current } : {}) });
  const newUid = (p: string, s: ScanState) => [`${p}${s.nextId}`, s.nextId + 1] as const;

  /* ------------------------------ drafts ------------------------------ */
  // The tracker's draft store, tagged mode "scan": the trackers page lists it and resumes it here.
  const saveDraft = (s: ScanState) => {
    if (editId || created.current || !s.brand.trim()) return saveChain.current;
    const send = async () => {
      if (created.current) return;
      setSaving(true);
      const res = await fetch("/api/drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: draftRef.current ?? undefined,
          brand: s.brand.trim().slice(0, 80),
          category: s.category.trim().slice(0, 120),
          competitors: [],
          wizard: { mode: "scan", step: SCAN_STEP_KEYS[s.step], studyName: s.name.trim() || null, scan: s },
        }),
        signal: AbortSignal.timeout(30_000),
      }).catch(() => null);
      if (res?.ok) {
        const j = await res.json().catch(() => ({}));
        if (j?.draft?.id) draftRef.current = j.draft.id;
      }
      setSaving(false);
    };
    const done = saveChain.current.then(send, send);
    saveChain.current = done.catch(() => {});
    return done;
  };

  const go = (to: number) => {
    const target = Math.max(0, Math.min(STEPS.length - 1, to));
    if (target > step) {
      for (let k = step; k < target; k++) {
        const p = stepProblem(st, k);
        if (p) {
          setBlocked(p);
          if (k !== step) setSt((s) => ({ ...s, step: k }));
          return;
        }
      }
    }
    setBlocked(null);
    const next = { ...st, step: target };
    setSt(next);
    setReached((r) => Math.max(r, target));
    void saveDraft(next);
  };

  const close = async () => {
    if (editId) return router.push(`/projects/${encodeURIComponent(editId)}`);
    await saveDraft(st);
    router.push("/app");
  };


  /* --------------------------- edits on the state --------------------------- */
  const patchSit = (uid: string, p: Partial<Sit>) => up((s) => ({ ...s, sits: s.sits.map((x) => (x.uid === uid ? { ...x, ...p } : x)) }));
  const patchCell = (sit: string, col: string, p: Partial<Cell>) =>
    up((s) => ({ ...s, cells: { ...s.cells, [sit]: { ...s.cells[sit], [col]: { ...cellOf(s, sit, col), ...p } } } }));
  const patchCol = (uid: string, p: Partial<Col>) => up((s) => ({ ...s, cols: s.cols.map((c) => (c.uid === uid ? { ...c, ...p } : c)) }));
  /** The same change to every cell of a column. */
  const patchColumnCells = (col: string, f: (c: Cell) => Partial<Cell>) =>
    up((s) => {
      const cells = { ...s.cells };
      for (const sit of s.sits) cells[sit.uid] = { ...cells[sit.uid], [col]: { ...cellOf(s, sit.uid, col), ...f(cellOf(s, sit.uid, col)) } };
      return { ...s, cells };
    });
  const patchLoose = (uid: string, p: Partial<Loose>) => up((s) => ({ ...s, loose: s.loose.map((l) => (l.uid === uid ? { ...l, ...p } : l)) }));

  const addSituation = () =>
    up((s) => {
      const [uid, nextId] = newUid("s", s);
      const parent = s.sits.length > 0 ? s.sits[s.sits.length - 1].parent : null;
      const row: Record<string, Cell> = {};
      for (const c of s.cols) row[c.uid] = emptyCell();
      return { ...s, nextId, sits: [...s.sits, { uid, on: true, name: "", text: "", category: "", rivals: [], parent, wordings: null }], cells: { ...s.cells, [uid]: row } };
    });
  const addColumn = () =>
    up((s) => {
      const [uid, nextId] = newUid("c", s);
      const cells = { ...s.cells };
      for (const sit of s.sits) cells[sit.uid] = { ...cells[sit.uid], [uid]: emptyCell() };
      return { ...s, nextId, cols: [...s.cols, { uid, label: "", closing: "" }], cells };
    });
  const removeColumn = (uid: string) =>
    up((s) => {
      const cells: ScanState["cells"] = {};
      for (const [k, row] of Object.entries(s.cells)) {
        const r = { ...row };
        delete r[uid];
        cells[k] = r;
      }
      return { ...s, cols: s.cols.filter((c) => c.uid !== uid), cells };
    });
  const addLoose = (kind: "question" | "term") =>
    up((s) => {
      const [uid, nextId] = newUid("p", s);
      return {
        ...s,
        nextId,
        loose: [...s.loose, { uid, seed: "", kind: kind === "term" ? "scan_term" : null, kindSuggested: null, origin: "customer", repeats: 5, wordings: null, group: "", label: "" }],
      };
    });
  const addLarger = () => {
    // The first larger group takes every situation; later ones start empty.
    const [uid, nextId] = newUid("g", st);
    const first = st.larger.length === 0;
    setSt((s) => ({ ...s, nextId: Math.max(s.nextId, nextId), larger: [...s.larger, { uid, name: first ? "Situations" : "New group" }], sits: first ? s.sits.map((x) => ({ ...x, parent: uid })) : s.sits }));
    setRenaming(uid);
  };

  const addRival = (list: RivalChip[], name: string): RivalChip[] => (list.some((r) => ci(r.name) === ci(name)) ? list : [...list, { name, sug: false }]);

  /* ----------------------------- model calls ----------------------------- */
  /** Rivals suggested for a situation (or for every situation): the brand profile call for its category. */
  async function suggestRivals(target: string | "every") {
    const sit = st.sits.find((x) => x.uid === target);
    const category = sit ? sitCategory(st, sit) : st.category.trim();
    if (!st.brand.trim() || !category) return setNote("Name the brand and say what this Scan covers first.");
    setSuggesting((m) => ({ ...m, [target]: true }));
    setNote(null);
    const r = await fetch("/api/setup", { method: "POST", headers: headers(), body: JSON.stringify({ brand: st.brand.trim(), category, skipBattery: true }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    setSuggesting((m) => ({ ...m, [target]: false }));
    if (!r?.ok || !Array.isArray(j?.profile?.competitors)) return setNote(j?.error ? `${j.error} - type the rivals yourself.` : "No rivals came back - type them yourself.");
    const names = (j.profile.competitors as string[]).filter((n) => typeof n === "string" && n.trim());
    up((s) => {
      const audience = s.audience || (typeof j.profile.audience === "string" ? j.profile.audience : "");
      if (target === "every") {
        const have = new Set(s.every.map((x) => ci(x.name)));
        return { ...s, audience, every: [...s.every, ...names.filter((n) => !have.has(ci(n))).map((name) => ({ name, sug: true }))] };
      }
      return {
        ...s,
        audience,
        sits: s.sits.map((x) => {
          if (x.uid !== target) return x;
          const have = new Set([...x.rivals, ...s.every].map((r) => ci(r.name)));
          return { ...x, rivals: [...x.rivals, ...names.filter((n) => !have.has(ci(n))).map((name) => ({ name, sug: true }))] };
        }),
      };
    });
    setAdvShut(false);
  }

  /** A question's kind from its text alone: the rule, else the cached suggestion. */
  async function suggestKind(text: string): Promise<Kind | null> {
    if (!text.trim()) return null;
    const r = await fetch("/api/scan/kinds", { method: "POST", headers: headers(), body: JSON.stringify({ texts: [text.trim()] }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    const k = Array.isArray(j?.kinds) ? j.kinds[0] : null;
    return k === "scan_choice" || k === "scan_find" || k === "scan_term" ? k : null;
  }
  async function cellKind(sit: string, col: string) {
    const cell = cellOf(st, sit, col);
    if (!cell.text.trim() || (cell.kind && cell.kind !== cell.kindSuggested)) return;
    const k = await suggestKind(cell.text);
    if (k === "scan_choice" || k === "scan_find") patchCell(sit, col, { kind: k, kindSuggested: k });
  }
  async function looseKind(l: Loose) {
    if (l.kind === "scan_term" || !l.seed.trim() || (l.kind && l.kind !== l.kindSuggested)) return;
    const k = await suggestKind(l.seed);
    if (k === "scan_choice" || k === "scan_find") patchLoose(l.uid, { kind: k, kindSuggested: k });
  }

  type Task = { id: string; kind: "scan_context" | QKind; text: string; category: string; competitors: string[]; apply: (w: { text: string; asker: string | null }[]) => void };
  const sitTask = (s: ScanState, sit: Sit): Task => ({
    id: `s:${sit.uid}`,
    kind: "scan_context",
    text: sit.text.trim(),
    category: sitCategory(s, sit),
    competitors: sitRivals(s, sit),
    apply: (w) => patchSit(sit.uid, { wordings: w.map((x) => ({ text: x.text, asker: x.asker ?? null })), writtenFor: sit.text }),
  });
  const cellTask = (s: ScanState, sit: Sit, col: Col): Task => {
    const cell = cellOf(s, sit.uid, col.uid);
    return {
      id: `q:${sit.uid}:${col.uid}`,
      kind: cell.kind as QKind,
      text: cell.text.trim(),
      category: sitCategory(s, sit),
      competitors: sitRivals(s, sit),
      apply: (w) =>
        up((cur) => {
          const target = cur.sits.find((x) => x.uid === sit.uid);
          const n = target?.wordings?.length;
          const list = w.map((x) => x.text);
          const c = cellOf(cur, sit.uid, col.uid);
          return { ...cur, cells: { ...cur.cells, [sit.uid]: { ...cur.cells[sit.uid], [col.uid]: { ...c, wordings: n ? list.slice(0, n) : list, writtenFor: cell.text } } } };
        }),
    };
  };
  const looseTask = (s: ScanState, l: Loose): Task => ({
    id: `p:${l.uid}`,
    kind: l.kind as QKind,
    text: l.seed.trim(),
    category: s.category.trim(),
    competitors: allRivals(s),
    apply: (w) => patchLoose(l.uid, { wordings: w.map((x) => ({ text: x.text, asker: x.asker ?? null })), writtenFor: l.seed }),
  });

  /** Writes wordings for the given parts, in batches that share a category and rivals, one request at a time. */
  async function runTasks(tasks: Task[]): Promise<number> {
    let failed = 0;
    setPending((m) => ({ ...m, ...Object.fromEntries(tasks.map((t) => [t.id, true])) }));
    const batches = new Map<string, Task[]>();
    for (const t of tasks) {
      const key = `${t.category}|${t.competitors.join("|")}`;
      batches.set(key, [...(batches.get(key) ?? []), t]);
    }
    for (const list of batches.values())
      for (let i = 0; i < list.length; i += 5) {
        const batch = list.slice(i, i + 5);
        const r = await fetch("/api/scan/wordings", {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            brand: st.brand.trim(),
            category: batch[0].category,
            competitors: batch[0].competitors.slice(0, 60),
            audience: st.audience.trim() || undefined,
            questions: batch.map((b) => ({ kind: b.kind, text: b.text })),
          }),
        }).catch(() => null);
        const j = r ? await r.json().catch(() => null) : null;
        if (!r?.ok || !Array.isArray(j?.wordings)) {
          failed += batch.length;
          if (j?.error) setNote(j.error);
        } else batch.forEach((b, k) => b.apply(((j.wordings[k] ?? []) as { text: string; asker: string | null }[]).filter((x) => x?.text)));
        setPending((m) => {
          const n = { ...m };
          for (const b of batch) delete n[b.id];
          return n;
        });
      }
    return failed;
  }
  async function writeOne(t: Task) {
    if (!t.text) return;
    setNote(null);
    const failed = await runTasks([t]);
    if (failed) setNote((n) => n ?? "The wordings did not come back - try again, or write them yourself.");
  }
  const missingTasks = (s: ScanState): Task[] => {
    const out: Task[] = [];
    for (const sit of liveSits(s)) {
      if (onCols(s, sit).length === 0 || !sit.text.trim()) continue;
      if (!sit.wordings) out.push(sitTask(s, sit));
    }
    for (const sit of liveSits(s))
      for (const col of onCols(s, sit)) {
        const cell = cellOf(s, sit.uid, col.uid);
        if (cell.qPara && !cell.wordings && cell.text.trim() && cell.kind) out.push(cellTask(s, sit, col));
      }
    for (const l of s.loose) if (isQuestion(l) && l.kind && l.seed.trim() && !l.wordings) out.push(looseTask(s, l));
    return out;
  };
  async function writeAll() {
    const tasks = missingTasks(st);
    if (tasks.length === 0) return;
    setWritingAll(true);
    setNote(null);
    // Situations first, so the questions' wordings are cut to their situation's count.
    const sitFirst = tasks.filter((t) => t.kind === "scan_context");
    let failed = await runTasks(sitFirst);
    failed += await runTasks(tasks.filter((t) => t.kind !== "scan_context"));
    setWritingAll(false);
    if (failed) setNote((n) => n ?? `${plural(failed, "part")} got no wordings - try again, or write them yourself.`);
  }

  /* ---------------------------------- save ---------------------------------- */
  async function submit() {
    for (let k = 0; k < STEPS.length; k++) {
      const p = stepProblem(st, k);
      if (p) {
        setBlocked(p);
        setSt((s) => ({ ...s, step: k }));
        return;
      }
    }
    setSubmitting(true);
    setSubmitErr(null);
    if (!editId) await saveChain.current;
    const body = { ...toBody(st), ...(draftRef.current ? { setupId: draftRef.current } : {}) };
    const r = await fetch(editId ? `/api/scan/${encodeURIComponent(editId)}` : "/api/scan", { method: editId ? "PUT" : "POST", headers: headers(), body: JSON.stringify(body) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (!r?.ok || !j?.project?.id) {
      setSubmitting(false);
      setSubmitErr(j?.error ?? "The Scan could not be saved - try again.");
      return;
    }
    if (!editId && draftRef.current) {
      created.current = true;
      const id = draftRef.current;
      void saveChain.current.then(() => fetch(`/api/drafts/${id}`, { method: "DELETE" })).catch(() => {});
    }
    router.push(`/projects/${j.project.id}`);
  }

  /* --------------------------------- render --------------------------------- */
  const c = counts(st);
  const last = step === STEPS.length - 1;
  // What is missing on this step: shown once Continue was tried, and always on the wordings step; it updates as the
  // person fills it in and clears when the step is complete.
  const shown = blocked || step === 3 ? stepProblem(st, step) : null;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 p-[3vh_3vw]">
      <div role="dialog" aria-modal="true" aria-label={editId ? "Edit the Scan" : "New Scan"} className="card mx-auto h-full w-full max-w-[1200px] overflow-hidden bg-surface">
        <div className="flex h-full min-h-0">
          <nav className="flex w-56 shrink-0 flex-col gap-1 border-r border-line bg-surface-1 px-5 py-5">
            <span className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-3">Scan</span>
            {STEPS.map((label, i) => {
              const state = i < step ? "done" : i === step ? "current" : i <= reached ? "reached" : "ahead";
              return (
                <button
                  key={label}
                  type="button"
                  disabled={submitting}
                  onClick={() => go(i)}
                  className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] ${
                    state === "current" ? "bg-primary-soft font-semibold text-primary" : state === "ahead" ? "text-ink-3" : "text-ink hover:bg-primary-soft/60"
                  }`}
                >
                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full border ${state === "done" ? "border-primary bg-primary" : state === "current" ? "border-primary" : "border-line"}`} />
                  {label}
                </button>
              );
            })}
            <span className="flex-1" />
            <button type="button" onClick={() => void close()} disabled={submitting} className="px-2 text-left text-[13px] font-medium text-primary hover:opacity-80 disabled:opacity-50">
              {editId ? "Close" : saving ? "Saving…" : "Save & close"}
            </button>
            <span className="px-2 text-[11px] text-ink-3">
              {editId ? "Edits apply only when you Save changes on the last step - closing discards them." : "Progress saves at every step."}
            </span>
          </nav>

          <div className="flex min-w-0 flex-1 flex-col">
            <header className="flex items-center justify-between gap-4 border-b border-line px-6 py-4">
              <h2 className="truncate text-[17px] font-semibold tracking-tight">
                {STEPS[step]} <span className="font-normal text-ink-3">· {brandShown}</span>
              </h2>
              <button type="button" aria-label="close" onClick={() => void close()} disabled={submitting} className="text-xl leading-none text-ink-3 hover:text-ink disabled:opacity-40">
                ×
              </button>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
              {step === 0 && <StepBrand st={st} up={up} />}
              {step === 1 && (
                <StepSituations
                  st={st}
                  up={up}
                  patchSit={patchSit}
                  addRival={addRival}
                  addSituation={addSituation}
                  addLarger={addLarger}
                  suggestRivals={suggestRivals}
                  suggesting={suggesting}
                  advShut={advShut}
                  setAdvShut={setAdvShut}
                  renaming={renaming}
                  setRenaming={setRenaming}
                />
              )}
              {step === 2 && (
                <StepQuestions
                  st={st}
                  up={up}
                  patchCell={patchCell}
                  patchCol={patchCol}
                  patchColumnCells={patchColumnCells}
                  patchLoose={patchLoose}
                  addColumn={addColumn}
                  removeColumn={removeColumn}
                  addLoose={addLoose}
                  cellKind={cellKind}
                  looseKind={looseKind}
                />
              )}
              {step === 3 && (
                <StepWordings
                  st={st}
                  up={up}
                  patchSit={patchSit}
                  patchCell={patchCell}
                  patchLoose={patchLoose}
                  addSituation={addSituation}
                  addLoose={addLoose}
                  pending={pending}
                  writingAll={writingAll}
                  writeAll={writeAll}
                  missing={missingTasks(st).length}
                  writeSit={(sit) => void writeOne(sitTask(st, sit))}
                  writeCell={(sit, col) => void writeOne(cellTask(st, sit, col))}
                  writeLoose={(l) => void writeOne(looseTask(st, l))}
                  fold={fold}
                  setFold={setFold}
                  barOpen={barOpen}
                  setBarOpen={setBarOpen}
                  nn={nn}
                  setNn={setNn}
                  qsel={qsel}
                  setQsel={setQsel}
                  paste={paste}
                  setPaste={setPaste}
                />
              )}
              {step === 4 && <StepAssistants st={st} up={up} engines={engines} editing={!!editId} />}

              {note && <p className="mt-4 text-[13px] text-danger">{note}</p>}
              {shown && (
                <p className="mt-4 flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
                  <C95 tone="warn">needs your call</C95>
                  {shown}
                </p>
              )}
              {submitErr && <p className="mt-4 text-sm text-danger">{submitErr}</p>}
            </div>

            <footer className="flex items-center gap-4 border-t border-line bg-surface px-6 py-3">
              <span className="flex-1 truncate text-[13px] text-ink-3">
                {plural(c.sits, "situation")} · {plural(c.questions, "question")} · {fmt(c.prompts)} prompts · {plural(c.assistants, "assistant")} = {fmt(c.answers)} answers
              </span>
              <button type="button" onClick={() => go(step - 1)} disabled={step === 0 || submitting} className="text-[13px] font-medium text-ink-3 hover:text-ink disabled:opacity-40">
                Back
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => (last ? void submit() : go(step + 1))}
                disabled={submitting || writingAll}
                className="btn-primary inline-flex shrink-0 items-center gap-2"
              >
                {submitting && <InlineSpinner tone="on-primary" />}
                {last ? (editId ? "Save changes" : "Create Scan") : "Continue"}
              </button>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
}

type Up = (fn: (s: ScanState) => ScanState) => void;

/* ================================ 1. Your brand ================================ */
function StepBrand({ st, up }: { st: ScanState; up: Up }) {
  return (
    <div className="grid max-w-xl gap-4">
      <p className="text-[13px] text-ink-3">
        Who the Scan is about and what counts as yours. The category and the rivals change with who is asking, so each situation carries its own in the next step.
      </p>
      <label className={cls.flabel}>
        <span>
          Scan name <span className={cls.hint}>(optional)</span>
        </span>
        <input className="input w-full text-sm font-normal normal-case tracking-normal text-ink" maxLength={120} value={st.name} placeholder={st.brand.trim() ? `${st.brand.trim()} - Scan` : ""} onChange={(e) => up((s) => ({ ...s, name: e.target.value }))} />
      </label>
      <label className={cls.flabel}>
        Brand
        <input className="input w-full text-sm font-normal normal-case tracking-normal text-ink" maxLength={80} value={st.brand} onChange={(e) => up((s) => ({ ...s, brand: e.target.value }))} />
      </label>
      <label className={cls.flabel}>
        <span>
          What this Scan covers <span className={cls.hint}>· a short label - a situation with no category of its own uses it</span>
        </span>
        <input className="input w-full text-sm font-normal normal-case tracking-normal text-ink" maxLength={120} value={st.category} onChange={(e) => up((s) => ({ ...s, category: e.target.value }))} />
      </label>
      <div className={cls.flabel}>
        <span>
          Your sites <span className={cls.hint}>· answers that cite these count as citing you</span>
        </span>
        {st.sites.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {st.sites.map((site, k) => (
              <span key={site} className={cls.chip}>
                {site}
                <button type="button" className={cls.cx} aria-label={`remove ${site}`} onClick={() => up((s) => ({ ...s, sites: s.sites.filter((_, j) => j !== k) }))}>
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        <AddInput
          className="input w-full text-sm font-normal normal-case tracking-normal text-ink"
          placeholder="add another site - press Enter after each"
          onAdd={(v) => up((s) => (s.sites.some((x) => ci(x) === ci(v)) ? s : { ...s, sites: [...s.sites, v] }))}
        />
      </div>
      <div className={cls.flabel}>
        <span>
          Named pieces <span className={cls.hint}>· reports and studies to look for in answers</span>
        </span>
        {st.pieces.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {st.pieces.map((p, k) => (
              <span key={`${p.name}:${k}`} className={cls.chip} title={p.forms.length ? `Also: ${p.forms.join(", ")}` : undefined}>
                {p.name}
                <button type="button" className={cls.cx} aria-label={`remove ${p.name}`} onClick={() => up((s) => ({ ...s, pieces: s.pieces.filter((_, j) => j !== k) }))}>
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        <PieceInput onAdd={(name, forms) => up((s) => (s.pieces.some((x) => ci(x.name) === ci(name)) ? s : { ...s, pieces: [...s.pieces, { name, forms }] }))} />
      </div>
    </div>
  );
}

/** A named piece: Enter adds it; other names it goes by follow after a "|". */
function PieceInput({ onAdd }: { onAdd: (name: string, forms: string[]) => void }) {
  const [v, setV] = useState("");
  const commit = () => {
    const [name, ...forms] = v.split("|").map((x) => x.trim()).filter(Boolean);
    if (name) onAdd(name, forms);
    setV("");
  };
  return (
    <input
      className="input w-full text-sm font-normal normal-case tracking-normal text-ink"
      value={v}
      placeholder="add another - press Enter after each"
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        commit();
      }}
      onBlur={commit}
    />
  );
}

/* ================================ 2. Situations ================================ */
function StepSituations({
  st,
  up,
  patchSit,
  addRival,
  addSituation,
  addLarger,
  suggestRivals,
  suggesting,
  advShut,
  setAdvShut,
  renaming,
  setRenaming,
}: {
  st: ScanState;
  up: Up;
  patchSit: (uid: string, p: Partial<Sit>) => void;
  addRival: (list: RivalChip[], name: string) => RivalChip[];
  addSituation: () => void;
  addLarger: () => void;
  suggestRivals: (target: string) => Promise<void>;
  suggesting: Record<string, boolean>;
  advShut: boolean;
  setAdvShut: (v: boolean) => void;
  renaming: string | null;
  setRenaming: (v: string | null) => void;
}) {
  const all = allRivals(st);
  const nsug = st.every.filter((r) => r.sug).length + liveSits(st).reduce((n, x) => n + x.rivals.filter((r) => r.sug).length, 0);
  const card = (sit: Sit) => {
    const sug = sit.rivals.filter((r) => r.sug).length;
    const prompts = onCols(st, sit).length * sitCount(sit);
    return (
      <div key={sit.uid} className={`grid gap-2 rounded-lg border border-line bg-surface px-4 py-3 ${sit.on ? "" : "opacity-60"}`}>
        <div className="flex items-center gap-2.5">
          <input type="checkbox" className="h-[15px] w-[15px] accent-[var(--color-primary)]" checked={sit.on} aria-label="use this situation" onChange={(e) => patchSit(sit.uid, { on: e.target.checked })} />
          <input className="input w-56 font-medium" maxLength={80} value={sit.name} placeholder="Name - who is asking" aria-label="situation name" onChange={(e) => patchSit(sit.uid, { name: e.target.value })} />
          <span className="flex-1" />
          <span className="text-[12px] text-ink-3">{prompts} prompts</span>
        </div>
        <textarea
          className="input w-full resize-y text-sm"
          rows={2}
          maxLength={2000}
          aria-label="situation"
          placeholder="Who is asking and what is going on - a statement, no question"
          value={sit.text}
          onChange={(e) => patchSit(sit.uid, { text: e.target.value })}
        />
        <div className="flex items-center gap-2.5">
          <span className={`${cls.mini} w-16`}>Category</span>
          <input className={`${cls.inSm} w-full`} maxLength={120} aria-label="category" placeholder={st.category.trim() || "the Scan's"} value={sit.category} onChange={(e) => patchSit(sit.uid, { category: e.target.value })} />
        </div>
        <div className="flex items-start gap-2.5">
          <span className={`${cls.mini} w-16 shrink-0 pt-1.5`}>Rivals</span>
          <div className="flex flex-1 flex-wrap items-center gap-1.5">
            <RivalChips
              list={sit.rivals}
              onKeep={(k) => patchSit(sit.uid, { rivals: sit.rivals.map((r, j) => (j === k ? { ...r, sug: false } : r)) })}
              onRemove={(k) => patchSit(sit.uid, { rivals: sit.rivals.filter((_, j) => j !== k) })}
            />
            <AddInput className={`${cls.inSm} w-36`} placeholder="add another…" onAdd={(v) => patchSit(sit.uid, { rivals: addRival(sit.rivals, v) })} />
            <button type="button" className={cls.tlinkS} disabled={!!suggesting[sit.uid]} onClick={() => void suggestRivals(sit.uid)}>
              {suggesting[sit.uid] ? "Suggesting…" : "Suggest rivals"}
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4 border-t border-dashed border-line pt-1.5 text-[11px]">
          <span className="text-ink-3">
            {plural(sit.rivals.length, "rival")}
            {sug > 0 && <span className="text-warning"> · {sug} suggested</span>}
          </span>
          {st.larger.length > 0 && (
            <label className="flex items-center gap-1.5 text-ink-3">
              Larger group
              <select className="rounded border border-line bg-surface px-1 py-0.5 text-[11px]" value={sit.parent ?? ""} onChange={(e) => patchSit(sit.uid, { parent: e.target.value || null })}>
                <option value="">none</option>
                {st.larger.map((g) => (
                  <option key={g.uid} value={g.uid}>
                    {g.name || "unnamed"}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="button" className={cls.del} aria-label="delete situation" onClick={() => up((s) => ({ ...s, sits: s.sits.filter((x) => x.uid !== sit.uid) }))}>
            ×
          </button>
        </div>
      </div>
    );
  };
  const ungrouped = st.sits.filter((x) => !x.parent || !st.larger.some((g) => g.uid === x.parent));
  return (
    <div className="grid max-w-4xl gap-3">
      <span className={cls.sl}>
        Situations <span className={cls.hint}>· who is asking, and what is going on</span>
      </span>
      <p className="text-[12px] text-ink-2">
        One card per situation. Each is reworded ten ways in a later step. The category and the rivals sit on each card, because they change with who is asking.
      </p>
      {!advShut && nsug > 0 && (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-[12px] text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200">
          <span>
            <b>{plural(nsug, "rival is", "rivals are")} only suggested.</b> They are a first guess from each situation - click <i>suggested</i> to keep one, or × to remove it.
          </span>
          <button type="button" className="leading-none opacity-60" aria-label="dismiss" onClick={() => setAdvShut(true)}>
            ×
          </button>
        </div>
      )}
      <div className="grid gap-1.5 rounded-lg border border-line px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className={`${cls.mini} text-primary`}>Rivals for every situation</span>
          <span className="text-[12px] text-ink-3">read against every situation, in addition to each card&apos;s own</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <RivalChips
            list={st.every}
            onKeep={(k) => up((s) => ({ ...s, every: s.every.map((r, j) => (j === k ? { ...r, sug: false } : r)) }))}
            onRemove={(k) => up((s) => ({ ...s, every: s.every.filter((_, j) => j !== k) }))}
          />
          <AddInput className={`${cls.inSm} w-36`} placeholder="add another…" onAdd={(v) => up((s) => ({ ...s, every: addRival(s.every, v) }))} />
          <button type="button" className={cls.tlinkS} disabled={!!suggesting.every} onClick={() => void suggestRivals("every")}>
            {suggesting.every ? "Suggesting…" : "Suggest rivals"}
          </button>
        </div>
      </div>
      {st.larger.map((g) => {
        const inside = st.sits.filter((x) => x.parent === g.uid);
        return (
          <div key={g.uid} className="grid gap-2.5">
            <div className="mt-1 flex flex-wrap items-center gap-2.5">
              {renaming === g.uid ? (
                <input
                  autoFocus
                  className={`${cls.inSm} w-48`}
                  maxLength={80}
                  value={g.name}
                  onChange={(e) => up((s) => ({ ...s, larger: s.larger.map((x) => (x.uid === g.uid ? { ...x, name: e.target.value } : x)) }))}
                  onBlur={() => setRenaming(null)}
                  onKeyDown={(e) => e.key === "Enter" && setRenaming(null)}
                />
              ) : (
                <span className={`${cls.mini} text-primary`}>{g.name || "unnamed"}</span>
              )}
              <span className="rounded-full bg-primary-soft px-2 py-px text-[10px] font-medium text-primary">larger group</span>
              <span className="text-[12px] text-ink-3">optional - results add up the situations inside it and show them side by side</span>
              <span className="flex-1" />
              <button type="button" className={cls.tlinkS} onClick={() => setRenaming(g.uid)}>
                rename
              </button>
              <button
                type="button"
                className={cls.tlinkS}
                onClick={() => up((s) => ({ ...s, larger: s.larger.filter((x) => x.uid !== g.uid), sits: s.sits.map((x) => (x.parent === g.uid ? { ...x, parent: null } : x)) }))}
              >
                ungroup
              </button>
            </div>
            <div className="grid gap-2.5 border-l-2 border-line pl-3.5">
              {inside.length === 0 ? <p className="text-[12px] text-ink-3">No situation in it yet - choose it under Larger group on a card.</p> : inside.map(card)}
            </div>
          </div>
        );
      })}
      {ungrouped.length > 0 && <div className="grid gap-2.5">{ungrouped.map(card)}</div>}
      <div className="flex gap-4">
        <button type="button" className={cls.tlink} onClick={addSituation}>
          + Add a situation
        </button>
        <button type="button" className={cls.tlink} onClick={addLarger}>
          + Larger group
        </button>
      </div>
      <p className="border-t border-line pt-2.5 text-[12px] text-ink-3">
        Answers are read against every situation&apos;s rivals together - {plural(all.length, "rival")}
        {all.length > 0 ? `: ${all.join(", ")}` : ""}. Rivals are never put into the prompts.
      </p>
    </div>
  );
}

/* ================================ 3. Questions ================================ */
function StepQuestions({
  st,
  up,
  patchCell,
  patchCol,
  patchColumnCells,
  patchLoose,
  addColumn,
  removeColumn,
  addLoose,
  cellKind,
  looseKind,
}: {
  st: ScanState;
  up: Up;
  patchCell: (sit: string, col: string, p: Partial<Cell>) => void;
  patchCol: (uid: string, p: Partial<Col>) => void;
  patchColumnCells: (col: string, f: (c: Cell) => Partial<Cell>) => void;
  patchLoose: (uid: string, p: Partial<Loose>) => void;
  addColumn: () => void;
  removeColumn: (uid: string) => void;
  addLoose: (kind: "question" | "term") => void;
  cellKind: (sit: string, col: string) => Promise<void>;
  looseKind: (l: Loose) => Promise<void>;
}) {
  const [overriding, setOverriding] = useState<Record<string, boolean>>({});
  /** A column's shared value across the cells that ask it (null = not all the same). */
  const common = <T,>(col: Col, f: (c: Cell) => T): T | null => {
    const vals = st.sits.filter((x) => x.on).map((x) => cellOf(st, x.uid, col.uid)).filter((c) => c.on).map(f);
    if (vals.length === 0) return null;
    return vals.every((v) => v === vals[0]) ? vals[0] : null;
  };
  const hasClosing = (col: Col) => st.sits.some((x) => x.on && cellOf(st, x.uid, col.uid).on && closingOf(col, cellOf(st, x.uid, col.uid)));
  const groupNames = uniq([...st.sits.map((x) => x.name), ...st.loose.map((l) => l.group)]);
  const atMax = st.cols.length >= QUESTIONS_MAX;
  return (
    <div className="grid gap-3.5">
      <p className="text-[12px] text-ink-2">
        Questions follow their situation. Each one is asked after all ten wordings of its situation, so a situation with two questions makes 20 prompts. Click a dot to switch a question off for one situation. Questions with the
        same label line up across situations in the results.
      </p>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full table-fixed border-collapse text-[12px]">
          <colgroup>
            <col style={{ width: 190 }} />
            {st.cols.map((c) => (
              <col key={c.uid} style={{ minWidth: 240 }} />
            ))}
            <col style={{ width: 96 }} />
          </colgroup>
          <thead>
            <tr>
              <th className="border-b border-line bg-surface-1 px-2.5 py-2 text-left align-bottom font-medium text-ink-3">situation</th>
              {st.cols.map((col) => {
                const kind = common(col, (c) => c.kind);
                const sug = common(col, (c) => c.kindSuggested === c.kind);
                const qMode = common(col, (c) => (c.qPara ? "para" : "same"));
                const cMode = common(col, (c) => (c.cPara ? "para" : "same"));
                return (
                  <th key={col.uid} className="border-b border-line bg-surface-1 px-2.5 py-2 text-left align-bottom font-medium text-ink-3">
                    <div className="flex items-center gap-1">
                      <input className="input w-full py-0.5 text-[13px] font-semibold text-ink" maxLength={60} placeholder="Label" aria-label="question label" value={col.label} onChange={(e) => patchCol(col.uid, { label: e.target.value })} />
                      <button type="button" aria-label="remove question" className="px-1 text-[15px] leading-none text-ink-3 hover:text-danger" onClick={() => removeColumn(col.uid)}>
                        ×
                      </button>
                    </div>
                    <div className="mt-1">
                      <KindChip kind={kind} suggested={!!sug} onPick={(k) => isQK(k) && patchColumnCells(col.uid, () => ({ kind: k }))} />
                      {kind === null && common(col, (c) => c.kind) === null && st.sits.some((x) => x.on && cellOf(st, x.uid, col.uid).on && cellOf(st, x.uid, col.uid).kind) && (
                        <span className="ml-1 text-[11px] text-ink-3">differs by situation</span>
                      )}
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className={`${cls.mini} w-[84px]`}>Question</span>
                      <Seg value={qMode} options={[["same", "Same every time"], ["para", "Paraphrase"]]} onChange={(v) => patchColumnCells(col.uid, () => ({ qPara: v === "para" }))} />
                    </div>
                    <input
                      className={`${cls.inSm} mt-1.5 w-full font-normal`}
                      maxLength={500}
                      placeholder="Closing line - kept word for word (optional)"
                      aria-label="closing line"
                      value={col.closing}
                      onChange={(e) => patchCol(col.uid, { closing: e.target.value })}
                    />
                    {hasClosing(col) && (
                      <div className="mt-1 flex items-center gap-2">
                        <span className={`${cls.mini} w-[84px]`}>Closing line</span>
                        <Seg value={cMode} options={[["same", "Same every time"], ["para", "Paraphrase"]]} onChange={(v) => patchColumnCells(col.uid, () => ({ cPara: v === "para" }))} />
                      </div>
                    )}
                  </th>
                );
              })}
              <th className="border-b border-line bg-surface-1 px-2.5 py-2 text-left align-bottom">
                <button type="button" className={cls.tlinkS} disabled={atMax} onClick={addColumn}>
                  + question
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {st.sits.map((sit) => (
              <tr key={sit.uid} style={{ opacity: sit.on ? 1 : 0.45 }}>
                <td className="border-t border-line px-2.5 py-2 align-top">
                  <div className="text-[13px] font-semibold text-ink">{sit.name || "Unnamed"}</div>
                  <div className="mt-0.5 text-[11px] text-ink-3">{sitCategory(st, sit)}</div>
                </td>
                {st.cols.map((col) => {
                  const cell = cellOf(st, sit.uid, col.uid);
                  const key = `${sit.uid}:${col.uid}`;
                  const closing = closingOf(col, cell);
                  return (
                    <td key={col.uid} className="border-t border-line px-2.5 py-2 align-top">
                      <div className={`flex items-start gap-2 ${cell.on ? "" : "opacity-55"}`}>
                        <button
                          type="button"
                          onClick={() => patchCell(sit.uid, col.uid, { on: !cell.on })}
                          title={cell.on ? "Asked after this situation - click to switch it off" : "Not asked here - click to switch it on"}
                          aria-label={cell.on ? "switch off" : "switch on"}
                          className={`mt-2 h-2.5 w-2.5 shrink-0 rounded-full hover:ring-[3px] hover:ring-primary/25 ${cell.on ? "bg-primary" : "border border-dashed border-ink-3"}`}
                        />
                        <div className="grid min-w-0 flex-1 gap-1">
                          <textarea
                            className="input w-full resize-none field-sizing-content py-1 text-[12px] leading-snug text-ink-2"
                            rows={1}
                            maxLength={2000}
                            aria-label={`${col.label || "question"} for ${sit.name}`}
                            placeholder="The question, as asked after the situation"
                            value={cell.text}
                            onChange={(e) => patchCell(sit.uid, col.uid, { text: e.target.value })}
                            onBlur={() => void cellKind(sit.uid, col.uid)}
                          />
                          {(closing || cell.closing !== null || overriding[key]) &&
                            (overriding[key] || cell.closing !== null ? (
                              <span className="flex items-center gap-1 text-[11px] text-ink-3">
                                Closing line:
                                <input
                                  className="input flex-1 py-0 text-[11px]"
                                  maxLength={500}
                                  value={cell.closing ?? col.closing}
                                  placeholder="none here"
                                  onChange={(e) => patchCell(sit.uid, col.uid, { closing: e.target.value })}
                                />
                                <button
                                  type="button"
                                  className="text-primary hover:opacity-80"
                                  title="Use the question's closing line"
                                  onClick={() => {
                                    patchCell(sit.uid, col.uid, { closing: null });
                                    setOverriding((m) => ({ ...m, [key]: false }));
                                  }}
                                >
                                  reset
                                </button>
                              </span>
                            ) : (
                              <span className="text-[11px] text-ink-3">
                                Closing line: {closing}{" "}
                                <button type="button" className="text-primary hover:opacity-80" onClick={() => setOverriding((m) => ({ ...m, [key]: true }))}>
                                  change here
                                </button>
                              </span>
                            ))}
                        </div>
                      </div>
                    </td>
                  );
                })}
                <td className="border-t border-line" />
              </tr>
            ))}
            {st.sits.length === 0 && (
              <tr>
                <td colSpan={st.cols.length + 2} className="border-t border-line px-2.5 py-3 text-[12px] text-ink-3">
                  No situations - add one on the Situations step, or use prompts on their own below.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-ink-3">
        Same every time - the question (or closing line) is asked word for word after all ten situation wordings. Paraphrase - it gets ten wordings of its own, matched one to one with the situation&apos;s: wording 3 goes with
        situation wording 3. Either way a question makes ten prompts per situation, so the count below does not change.
      </p>
      <div className="flex flex-wrap gap-4">
        <button type="button" className={cls.tlink} disabled={atMax} onClick={addColumn}>
          + Add a question
        </button>
        <span className="text-[12px] text-ink-3">
          {atMax ? `A situation takes at most ${QUESTIONS_MAX} questions.` : "A new question is asked after every situation; switch it off where it does not fit."}
        </span>
      </div>

      <span className={`${cls.sl} mt-2`}>
        Prompts on their own <span className={cls.hint}>· no situation in front</span>
      </span>
      {st.loose.map((l) => (
        <div key={l.uid} className="grid gap-1.5 rounded-lg border border-dashed border-line px-3 py-2 text-[13px]">
          <div className="flex items-center gap-2.5">
            {l.kind === "scan_term" ? (
              <span className={`inline-block rounded-md px-[7px] py-px text-[11px] font-semibold ${KIND_CLS.scan_term}`}>Short term</span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block rounded-md bg-ink-3/10 px-[7px] py-px text-[11px] font-semibold text-ink-2">Plain question</span>
                <KindChip kind={l.kind} suggested={!!l.kind && l.kind === l.kindSuggested} onPick={(k) => isQK(k) && patchLoose(l.uid, { kind: k, wordings: k === l.kind ? l.wordings : null })} />
              </span>
            )}
            <input
              className="input flex-1 py-1 text-[13px] text-ink"
              maxLength={2000}
              aria-label="prompt"
              placeholder={l.kind === "scan_term" ? "Typed the way a person types into a search box" : "The question"}
              value={l.seed}
              onChange={(e) => patchLoose(l.uid, { seed: e.target.value })}
              onBlur={() => void looseKind(l)}
            />
            {l.kind === "scan_term" ? (
              <span className="flex items-center gap-1 text-[12px] text-ink-3">
                asked as typed,
                <input type="number" min={1} max={20} className="input w-14 py-0.5" value={l.repeats} onChange={(e) => patchLoose(l.uid, { repeats: Math.max(1, Math.min(20, Math.round(Number(e.target.value)) || 1)) })} />
                times
              </span>
            ) : (
              <span className="text-[12px] text-ink-3">{WORDINGS} wordings</span>
            )}
            <button type="button" aria-label="remove prompt" className="text-[15px] leading-none text-ink-3 hover:text-danger" onClick={() => up((s) => ({ ...s, loose: s.loose.filter((x) => x.uid !== l.uid) }))}>
              ×
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[12px] text-ink-3">
            <label className="flex items-center gap-1.5">
              Group
              <input className="input w-44 py-0.5 text-[12px]" list="scan-groups" maxLength={80} placeholder="none" value={l.group} onChange={(e) => patchLoose(l.uid, { group: e.target.value })} />
            </label>
            <label className="flex items-center gap-1.5">
              Label
              <input className="input w-40 py-0.5 text-[12px]" maxLength={60} placeholder="optional" value={l.label} onChange={(e) => patchLoose(l.uid, { label: e.target.value })} />
            </label>
          </div>
        </div>
      ))}
      <datalist id="scan-groups">
        {groupNames.map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>
      <div className="flex flex-wrap gap-4">
        {st.loose.length === 0 && <span className="text-[12px] text-ink-3">None in this Scan yet.</span>}
        <button type="button" className={cls.tlinkS} onClick={() => addLoose("question")}>
          + plain question
        </button>
        <button type="button" className={cls.tlinkS} onClick={() => addLoose("term")}>
          + short term
        </button>
      </div>
    </div>
  );
}

const isQK = (k: Kind): k is QKind => k === "scan_choice" || k === "scan_find";

/* ================================ 4. Wordings ================================ */
function StepWordings(props: {
  st: ScanState;
  up: Up;
  patchSit: (uid: string, p: Partial<Sit>) => void;
  patchCell: (sit: string, col: string, p: Partial<Cell>) => void;
  patchLoose: (uid: string, p: Partial<Loose>) => void;
  addSituation: () => void;
  addLoose: (kind: "question" | "term") => void;
  pending: Record<string, boolean>;
  writingAll: boolean;
  writeAll: () => Promise<void>;
  missing: number;
  writeSit: (sit: Sit) => void;
  writeCell: (sit: Sit, col: Col) => void;
  writeLoose: (l: Loose) => void;
  fold: Record<string, boolean>;
  setFold: (f: (m: Record<string, boolean>) => Record<string, boolean>) => void;
  barOpen: Record<string, boolean>;
  setBarOpen: (f: (m: Record<string, boolean>) => Record<string, boolean>) => void;
  nn: Record<string, number>;
  setNn: (f: (m: Record<string, number>) => Record<string, number>) => void;
  qsel: Record<string, string>;
  setQsel: (f: (m: Record<string, string>) => Record<string, string>) => void;
  paste: Record<string, string | undefined>;
  setPaste: (f: (m: Record<string, string | undefined>) => Record<string, string | undefined>) => void;
}) {
  const { st, up, patchSit, patchCell, patchLoose, pending, fold, setFold, barOpen, setBarOpen, nn, setNn, qsel, setQsel, paste, setPaste } = props;
  const toggle = (id: string) => setFold((m) => ({ ...m, [id]: !m[id] }));
  const isOpen = (id: string) => barOpen[id] ?? true;
  const live = liveSits(st);

  /** A situation wording edited by hand keeps the writer's wording beside it. */
  const editW = (w: Wording, text: string): Wording => {
    const engineText = w.engineText ?? (w.edited ? undefined : w.text);
    return { ...w, text, engineText, edited: engineText !== undefined && engineText !== text };
  };
  /** A situation wording removed takes the question and closing wordings at the same place with it. */
  const removeSitWording = (sit: Sit, k: number) =>
    up((s) => {
      const row = { ...s.cells[sit.uid] };
      for (const [cu, cell] of Object.entries(row))
        row[cu] = { ...cell, wordings: cell.wordings ? cell.wordings.filter((_, j) => j !== k) : null, closingWordings: cell.closingWordings.filter((_, j) => j !== k) };
      return { ...s, sits: s.sits.map((x) => (x.uid === sit.uid ? { ...x, wordings: (x.wordings ?? []).filter((_, j) => j !== k) } : x)), cells: { ...s.cells, [sit.uid]: row } };
    });

  const preview = (sit: Sit) => {
    const on = onCols(st, sit);
    if (on.length === 0) return <div className="text-[11px] text-ink-3">No question is asked after this situation - switch one on in the Questions step.</div>;
    const col = on.find((c) => c.uid === qsel[sit.uid]) ?? on[0];
    const cell = cellOf(st, sit.uid, col.uid);
    const total = Math.max(sit.wordings ? 1 + sit.wordings.length : WORDINGS, 1);
    const n = Math.min(nn[sit.uid] ?? 0, total - 1);
    const p = promptParts(st, sit, col, n);
    const miss = (what: string) => <span className="text-[12px] italic text-warning">no {what} wording {n + 1} - add one</span>;
    const tint = "rounded-[3px] px-[3px] py-px [box-decoration-break:clone]";
    return (
      <>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">Full prompt as sent</span>
          <Seg value={col.uid} options={on.map((c) => [c.uid, c.label.trim() || "question"] as [string, string])} onChange={(v) => setQsel((m) => ({ ...m, [sit.uid]: v }))} />
          <span className="flex-1" />
          <span className="flex items-center gap-2">
            <button type="button" aria-label="previous wording" className="h-[22px] w-[22px] rounded-md border border-line bg-surface text-[12px]" onClick={() => setNn((m) => ({ ...m, [sit.uid]: (n - 1 + total) % total }))}>
              ‹
            </button>
            <span className="text-[11px] text-ink-2">
              Wording {n + 1} of {total}
            </span>
            <button type="button" aria-label="next wording" className="h-[22px] w-[22px] rounded-md border border-line bg-surface text-[12px]" onClick={() => setNn((m) => ({ ...m, [sit.uid]: (n + 1) % total }))}>
              ›
            </button>
          </span>
          <span className="flex flex-wrap gap-1">
            {Array.from({ length: total }, (_, k) => (
              <button
                key={k}
                type="button"
                onClick={() => setNn((m) => ({ ...m, [sit.uid]: k }))}
                className={`h-5 w-[22px] rounded-full border p-0 text-[11px] ${k === n ? "border-primary bg-primary-soft font-semibold text-primary" : "border-line bg-surface text-ink-2"}`}
              >
                {k + 1}
              </button>
            ))}
          </span>
        </div>
        <div className="text-[13px] leading-[1.7]">
          {p.sit ? <span className={`${tint} bg-[#eef0f4] text-ink dark:bg-ink-3/20`}>{p.sit}</span> : miss("situation")} {p.q ? <span className={`${tint} bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-200`}>{p.q}</span> : miss("question")}
          {p.hasClosing && <> {p.c ? <span className={`${tint} bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200`}>{p.c}</span> : miss("closing line")}</>}
        </div>
        <div className="text-[11px] text-ink-3">
          <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#eef0f4] align-[-1px] dark:bg-ink-3/20" />
          Situation {n + 1} &nbsp; <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-blue-100 align-[-1px] dark:bg-blue-950/50" />
          Question {cell.qPara ? n + 1 : "(same every time)"}
          {p.hasClosing && (
            <>
              {" "}
              &nbsp; <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-amber-100 align-[-1px] dark:bg-amber-950/40" />
              Closing line {cell.cPara ? n + 1 : "(same every time)"}
            </>
          )}{" "}
          &nbsp;·&nbsp; click any wording below to see its prompt
        </div>
      </>
    );
  };

  const sitCard = (sit: Sit) => {
    const on = onCols(st, sit);
    const made = on.length * sitCount(sit);
    const target = on.length * WORDINGS;
    const cur = nn[sit.uid] ?? 0;
    const at = (n: number, col?: Col) => {
      setNn((m) => ({ ...m, [sit.uid]: n }));
      if (col) setQsel((m) => ({ ...m, [sit.uid]: col.uid }));
    };
    const sid = `s:${sit.uid}`;
    const stale = !!sit.wordings && sit.writtenFor !== undefined && sit.writtenFor.trim() !== sit.text.trim();
    return (
      <div key={sit.uid} className="grid gap-1.5 rounded-lg border border-line bg-surface px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-ink-2">
            {sit.name || "Unnamed"} · {sitCategory(st, sit)}
          </span>
          <C95 tone={made < target ? "warn" : "ok"}>
            {made}/{target} prompts
          </C95>
          <button type="button" className={cls.del} aria-label="remove situation" onClick={() => patchSit(sit.uid, { on: false })}>
            ×
          </button>
        </div>
        <div className="grid gap-1.5 rounded-lg border border-line bg-surface-1 px-2.5 py-2">{preview(sit)}</div>
        <Part
          meta="Situation"
          chips={stale ? <C95 tone="warn" title="The situation changed after these were written - write them again or read them through.">written for an earlier situation</C95> : undefined}
          first={sit.text}
          onFirst={(v) => patchSit(sit.uid, { text: v })}
          others={(sit.wordings ?? []).map((w) => w.text)}
          full={WORDINGS}
          pending={!!pending[sid]}
          onWrite={sit.text.trim() && !sit.text.includes("?") ? () => props.writeSit(sit) : undefined}
          writeLabel={sit.wordings ? "↻ Write wordings again" : "Write wordings"}
          open={!!fold[sid]}
          onFold={() => toggle(sid)}
          onOther={(k, v) => patchSit(sit.uid, { wordings: (sit.wordings ?? []).map((w, j) => (j === k ? editW(w, v) : w)) })}
          onRemove={(k) => removeSitWording(sit, k)}
          onAdd={() => {
            patchSit(sit.uid, { wordings: [...(sit.wordings ?? []), { text: "", asker: null }] });
            setFold((m) => ({ ...m, [sid]: true }));
          }}
          onFocus={(n) => at(n)}
          cur={cur}
        />
        {st.cols.map((col) => {
          const cell = cellOf(st, sit.uid, col.uid);
          if (!cell.on) return (
            <div key={col.uid} className="border-t border-line pt-2 text-[11px] text-ink-3">
              {col.label.trim() || "This question"} is switched off for this situation.
            </div>
          );
          const kind = cell.kind ? KIND_LABEL[cell.kind].toLowerCase() : "kind not picked";
          const qid = `q:${sit.uid}:${col.uid}`;
          const cid = `c:${sit.uid}:${col.uid}`;
          const closing = closingOf(col, cell);
          const n = sitCount(sit);
          const qStale = cell.qPara && !!cell.wordings && cell.writtenFor !== undefined && cell.writtenFor.trim() !== cell.text.trim();
          return (
            <div key={col.uid} className="contents">
              <Part
                meta={`${col.label.trim() || "Question"} - ${kind}`}
                chips={qStale ? <C95 tone="warn">written for an earlier question</C95> : undefined}
                same={!cell.qPara}
                sameNote="Set on the Questions step: asked word for word after every situation wording"
                first={cell.text}
                onFirst={(v) => patchCell(sit.uid, col.uid, { text: v })}
                others={cell.wordings ?? []}
                full={n}
                pending={!!pending[qid]}
                onWrite={cell.text.trim() && cell.kind ? () => props.writeCell(sit, col) : undefined}
                writeLabel={cell.wordings ? "↻ Write wordings again" : "Write wordings"}
                open={!!fold[qid]}
                onFold={() => toggle(qid)}
                onOther={(k, v) => patchCell(sit.uid, col.uid, { wordings: (cell.wordings ?? []).map((x, j) => (j === k ? v : x)) })}
                onRemove={(k) => patchCell(sit.uid, col.uid, { wordings: (cell.wordings ?? []).filter((_, j) => j !== k) })}
                onAdd={() => {
                  patchCell(sit.uid, col.uid, { wordings: [...(cell.wordings ?? []), ""] });
                  setFold((m) => ({ ...m, [qid]: true }));
                }}
                onFocus={(k) => at(k, col)}
                cur={qsel[sit.uid] === col.uid || (!qsel[sit.uid] && on[0]?.uid === col.uid) ? cur : -1}
              />
              {closing && (
                <Part
                  meta={`${col.label.trim() || "Question"} - closing line`}
                  same={!cell.cPara}
                  sameNote="Set on the Questions step: asked word for word after every situation wording"
                  first={closing}
                  onFirst={(v) => patchCell(sit.uid, col.uid, { closing: v })}
                  others={cell.closingWordings}
                  full={n}
                  open={!!fold[cid]}
                  onFold={() => toggle(cid)}
                  onOther={(k, v) => patchCell(sit.uid, col.uid, { closingWordings: cell.closingWordings.map((x, j) => (j === k ? v : x)) })}
                  onRemove={(k) => patchCell(sit.uid, col.uid, { closingWordings: cell.closingWordings.filter((_, j) => j !== k) })}
                  onAdd={() => {
                    patchCell(sit.uid, col.uid, { closingWordings: [...cell.closingWordings, ""] });
                    setFold((m) => ({ ...m, [cid]: true }));
                  }}
                  onFocus={(k) => at(k, col)}
                  cur={qsel[sit.uid] === col.uid ? cur : -1}
                  extra={
                    paste[cid] === undefined ? (
                      <button type="button" className={cls.cl} onClick={() => setPaste((m) => ({ ...m, [cid]: "" }))}>
                        Paste wordings, one per line
                      </button>
                    ) : null
                  }
                />
              )}
              {closing && paste[cid] !== undefined && (
                <div className="grid gap-1.5">
                  <textarea
                    className="input min-h-20 w-full text-[13px]"
                    placeholder={`The closing line's other wordings, one per line, in the order of the situation's wordings (${n - 1})`}
                    value={paste[cid]}
                    onChange={(e) => setPaste((m) => ({ ...m, [cid]: e.target.value }))}
                  />
                  <div className="flex gap-3 text-[11px]">
                    <button
                      type="button"
                      className={cls.cl}
                      onClick={() => {
                        const lines = (paste[cid] ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
                        patchCell(sit.uid, col.uid, { closingWordings: lines });
                        setPaste((m) => ({ ...m, [cid]: undefined }));
                        setFold((m) => ({ ...m, [cid]: true }));
                      }}
                    >
                      Use these
                    </button>
                    <button type="button" className="text-ink-3 hover:text-ink" onClick={() => setPaste((m) => ({ ...m, [cid]: undefined }))}>
                      cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const bar = (id: string, title: string, chip: ReactNode, stats: ReactNode, body: ReactNode) => (
    <div key={id}>
      <button
        type="button"
        onClick={() => setBarOpen((m) => ({ ...m, [id]: !isOpen(id) }))}
        className={`flex w-full items-center gap-2.5 rounded-lg border bg-surface px-3.5 py-2.5 text-left ${isOpen(id) ? "rounded-b-none border-primary" : "border-line"}`}
      >
        <span aria-hidden="true" className="text-[11px] text-ink-3">
          {isOpen(id) ? "▾" : "▸"}
        </span>
        <span className="text-[13px] font-medium">{title}</span>
        {chip}
        <span className="ml-auto flex gap-3 whitespace-nowrap text-[11px] text-ink-3">{stats}</span>
      </button>
      {isOpen(id) && <div className="grid gap-2.5 rounded-b-lg border border-t-0 border-primary bg-primary-soft/15 px-3.5 py-3">{body}</div>}
    </div>
  );
  const sitStats = (list: Sit[]) => {
    const made = list.reduce((n, x) => n + onCols(st, x).length * sitCount(x), 0);
    const target = list.reduce((n, x) => n + onCols(st, x).length * WORDINGS, 0);
    return (
      <>
        <span>
          {list.length}/{list.length} situations
        </span>
        <span className={made < target ? "text-warning" : ""}>
          {fmt(made)}/{fmt(target)} prompts
        </span>
      </>
    );
  };
  const groups: { id: string; name: string; larger: boolean; list: Sit[] }[] = [
    ...st.larger.map((g) => ({ id: g.uid, name: g.name || "unnamed", larger: true, list: live.filter((x) => x.parent === g.uid) })),
    { id: "_none", name: st.larger.length ? "Not in a larger group" : "Situations", larger: false, list: live.filter((x) => !x.parent || !st.larger.some((g) => g.uid === x.parent)) },
  ].filter((g) => g.list.length > 0);
  const looseGroups = uniq(st.loose.map((l) => l.group.trim() || ""));
  if (st.loose.some((l) => !l.group.trim()) && !looseGroups.includes("")) looseGroups.push("");

  return (
    <div className="grid max-w-4xl gap-4">
      <p className="text-[12px] text-ink-2">
        Each situation is asked ten ways, and so is each question and closing line set to Paraphrase; wording 3 of each goes together into prompt 3. Open a situation to spot-check or edit any wording - the preview at the top of
        the card shows the prompt exactly as it is sent.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        {props.writingAll ? (
          <span className="flex items-center gap-1.5 text-[13px] font-medium text-primary">
            <InlineSpinner />
            Writing the wordings…
          </span>
        ) : (
          <button type="button" className={cls.tlink} disabled={props.missing === 0} onClick={() => void props.writeAll()}>
            {props.missing === 0 ? "Every part has its wordings" : `Write the wordings not written yet (${plural(props.missing, "part")})`}
          </button>
        )}
      </div>
      <div className="grid gap-2">
        <span className={cls.sl}>Situations and their questions</span>
        {groups.length === 0 && <p className="text-[12px] text-ink-3">No situations in this Scan.</p>}
        {groups.map((g) =>
          bar(
            g.id,
            g.name,
            g.larger ? <span className="rounded-full bg-primary-soft px-2 py-px text-[9.5px] font-medium text-primary">larger group</span> : null,
            sitStats(g.list),
            <>
              {g.list.map(sitCard)}
              <div className="flex gap-4 text-[13px]">
                <button type="button" className={cls.tlink} onClick={props.addSituation}>
                  + Add a situation
                </button>
              </div>
            </>
          )
        )}
      </div>
      <div className="grid gap-2">
        <span className={cls.sl}>Prompts on their own</span>
        {st.loose.length === 0 && <p className="text-[12px] text-ink-2">None in this Scan.</p>}
        {looseGroups.map((gname) => {
          const list = st.loose.filter((l) => (l.group.trim() || "") === gname);
          const q = list.filter(isQuestion).length;
          const t = list.length - q;
          return bar(
            `loose:${gname}`,
            gname || "No group",
            null,
            <>
              {q > 0 && <span>{plural(q, "plain question")}</span>}
              {t > 0 && <span>{plural(t, "short term")}</span>}
            </>,
            <>
              {list.map((l) => {
                const pid = `p:${l.uid}`;
                const remove = (
                  <button type="button" className={cls.del} aria-label="remove prompt" onClick={() => up((s) => ({ ...s, loose: s.loose.filter((x) => x.uid !== l.uid) }))}>
                    ×
                  </button>
                );
                if (l.kind === "scan_term")
                  return (
                    <div key={l.uid} className="grid gap-1.5 rounded-lg border border-line bg-surface px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-medium text-ink-2">Short term</span>
                        <C95 tone="neu" title="Never reworded - typed the way a person types into a search box">
                          asked as typed, {l.repeats} times
                        </C95>
                        {remove}
                      </div>
                      <TA value={l.seed} onChange={(v) => patchLoose(l.uid, { seed: v })} label="short term" />
                    </div>
                  );
                return (
                  <div key={l.uid} className="grid gap-1.5 rounded-lg border border-line bg-surface px-3.5 py-2.5">
                    <Part
                      meta={`Plain question - ${l.kind ? KIND_LABEL[l.kind].toLowerCase() : "kind not picked"}`}
                      chips={l.wordings && l.writtenFor !== undefined && l.writtenFor.trim() !== l.seed.trim() ? <C95 tone="warn">written for an earlier question</C95> : undefined}
                      first={l.seed}
                      onFirst={(v) => patchLoose(l.uid, { seed: v })}
                      others={(l.wordings ?? []).map((w) => w.text)}
                      full={WORDINGS}
                      pending={!!pending[pid]}
                      onWrite={l.seed.trim() && l.kind ? () => props.writeLoose(l) : undefined}
                      writeLabel={l.wordings ? "↻ Write wordings again" : "Write wordings"}
                      open={!!fold[pid]}
                      onFold={() => toggle(pid)}
                      onOther={(k, v) => patchLoose(l.uid, { wordings: (l.wordings ?? []).map((w, j) => (j === k ? editW(w, v) : w)) })}
                      onRemove={(k) => patchLoose(l.uid, { wordings: (l.wordings ?? []).filter((_, j) => j !== k) })}
                      onAdd={() => {
                        patchLoose(l.uid, { wordings: [...(l.wordings ?? []), { text: "", asker: null }] });
                        setFold((m) => ({ ...m, [pid]: true }));
                      }}
                      removeBtn={remove}
                    />
                  </div>
                );
              })}
              <div className="flex gap-4 text-[13px]">
                <button type="button" className={cls.tlink} onClick={() => props.addLoose("question")}>
                  + Plain question
                </button>
                <button type="button" className={cls.tlink} onClick={() => props.addLoose("term")}>
                  + Short term
                </button>
              </div>
            </>
          );
        })}
        {st.loose.length === 0 && (
          <div className="flex gap-4 text-[13px]">
            <button type="button" className={cls.tlink} onClick={() => props.addLoose("question")}>
              + Plain question
            </button>
            <button type="button" className={cls.tlink} onClick={() => props.addLoose("term")}>
              + Short term
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================ 5. Assistants & search ============================ */
function StepAssistants({ st, up, engines, editing }: { st: ScanState; up: Up; engines: EngineOption[]; editing: boolean }) {
  // The nine, then any other assistant the Scan already asks.
  const list = useMemo(() => {
    const byId = new Map(engines.map((e) => [e.id, e] as const));
    const ids = [...SCAN_NINE, ...st.engines.filter((id) => !SCAN_NINE.includes(id))];
    return ids.map((id) => byId.get(id)).filter((e): e is EngineOption => !!e && !e.retired);
  }, [engines, st.engines]);
  const usable = list.filter((e) => e.available && !e.locked && SCAN_NINE.includes(e.id));
  const presets: [string, string, string[]][] = [
    ["all", "All nine", usable.map((e) => e.id)],
    ["free", "Free tiers", usable.filter((e) => !/paid tier\)/.test(e.label)).map((e) => e.id)],
    ["paid", "Paid tiers", usable.filter((e) => !/free tier\)/.test(e.label)).map((e) => e.id)],
    [
      "one",
      "One per company",
      (() => {
        const seen = new Set<string>();
        return usable.filter((e) => !seen.has(e.vendor) && (seen.add(e.vendor), true)).map((e) => e.id);
      })(),
    ],
  ];
  const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const cap = st.searchCap;
  return (
    <div className="grid max-w-2xl gap-3">
      <span className={cls.sl}>
        Assistants <span className={cls.hint}>(every prompt goes to each one you tick)</span>
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {presets.map(([k, label, ids]) => (
          <button
            key={k}
            type="button"
            onClick={() => up((s) => ({ ...s, engines: ids }))}
            className={`rounded-full border px-3 py-1 text-[13px] font-medium ${ids.length > 0 && sameSet(st.engines, ids) ? "border-primary bg-primary-soft text-primary" : "border-line text-ink-2"}`}
          >
            {label}
          </button>
        ))}
        <span className="text-[12px] text-ink-3">presets the panel - fine-tune below</span>
      </div>
      <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
        {list.map((e) => (
          <label
            key={e.id}
            className={`flex items-center gap-2 text-sm ${e.available && !e.locked ? "cursor-pointer" : "opacity-50"}`}
            title={!e.available ? `${e.keyEnv ?? "API key"} is not configured in this deployment` : e.locked ? "Not included in your plan" : undefined}
          >
            <input
              type="checkbox"
              className="h-4 w-4 accent-[var(--color-primary)]"
              disabled={!e.available || e.locked}
              checked={st.engines.includes(e.id)}
              onChange={(ev) => up((s) => ({ ...s, engines: ev.target.checked ? [...new Set([...s.engines, e.id])] : s.engines.filter((x) => x !== e.id) }))}
            />
            <span className="font-medium">{e.label.replace(/ \+ search$/, "")}</span>
            <span className="text-xs text-ink-3">{e.vendor}</span>
          </label>
        ))}
      </div>
      <div className="grid gap-2 border-t border-line pt-4">
        <span className={cls.sl}>Search</span>
        <p className="-mt-1 text-[13px] text-ink-3">How many web searches an assistant that searches may run for one answer.</p>
        <label className="flex items-center gap-2 text-[13px]">
          <input type="radio" name="scan-cap" checked={cap === 0} onChange={() => up((s) => ({ ...s, searchCap: 0 }))} /> No limit
        </label>
        <label className="flex items-center gap-2 text-[13px]">
          <input type="radio" name="scan-cap" checked={cap === null} onChange={() => up((s) => ({ ...s, searchCap: null }))} /> The usual limit - 3 searches per answer
        </label>
        <label className="flex items-center gap-2 text-[13px]">
          <input type="radio" name="scan-cap" checked={cap !== null && cap > 0} onChange={() => up((s) => ({ ...s, searchCap: s.searchCap && s.searchCap > 0 ? s.searchCap : 3 }))} /> At most
          <input
            type="number"
            min={1}
            max={20}
            className="input w-14 py-0.5"
            placeholder="3"
            value={cap !== null && cap > 0 ? cap : ""}
            onChange={(e) => {
              const n = Math.round(Number(e.target.value));
              if (Number.isFinite(n) && n >= 1) up((s) => ({ ...s, searchCap: Math.min(n, 20) }));
            }}
          />
          searches per answer
        </label>
      </div>
      <p className="text-[13px] text-ink-3">
        This is the last decision because it multiplies everything above.{" "}
        {editing ? "Saving replaces this Scan's prompts; nothing is collected until it is started." : "Creating the Scan writes its prompts; nothing is collected until it is started."}
      </p>
    </div>
  );
}
