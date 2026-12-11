"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { BodiesProvider, ExamplesHost, useShowExamples } from "./analysis_panel";
import { T } from "./type_scale";
import type { ScanGroupFamily, ScanNodeNums, ScanNum, ScanResultsView } from "@/lib/engine/scan_results";
import type { ScanPageGroups, ScanPageItem, ScanPagePrompt } from "@/lib/engine/scan_page_props";

/**
 * The Scan results page (2026-12-07, SCAN spec section 8): one page - headline, named, picked (only with "asks what
 * to get" prompts), sources, searches, by assistant and short term against question. No Map, no By rival, no Brief.
 * Every number comes from the scan_results view (fact layer) and opens its answers in the examples modal. A number
 * resting on fewer than 20 answers reads "too few answers".
 */

export interface ScanPageProps {
  project: { id: string; name: string; brand: string; category: string; search_cap: number | null; codes_source: string | null; engine_set: string[] };
  run: { id: string; status: string; error: string | null; created_at: string } | null;
  prompts: ScanPagePrompt[];
  /** Present when the Scan has groups, labels or paired prompts: "The questions" then lists by group. */
  groups?: ScanPageGroups | null;
  staff: boolean;
  /** A member who may change the Scan, and the Scan has no run yet: the "Edit setup" link shows. */
  canEdit?: boolean;
}

const KIND_LABEL: Record<string, string> = { scan_choice: "Asks what to get", scan_find: "Asks where to find", scan_term: "Short term" };
const KIND_ORDER = ["scan_find", "scan_term", "scan_choice"];

function Num({ v, title, big }: { v: ScanNum | null | undefined; title: string; big?: boolean }) {
  const show = useShowExamples();
  if (!v) return <span className="text-ink-3">-</span>;
  if (v.text === null) return <span className={`${T.cap} text-ink-3`}>too few answers</span>;
  const cls = big ? T.num : "font-semibold tabular-nums";
  if (!show || v.refs.length === 0) return <span className={cls}>{v.text}</span>;
  return (
    <button type="button" className={`${cls} underline decoration-dotted underline-offset-4 hover:text-primary`} onClick={() => show({ title, refs: v.refs })}>
      {v.text}
    </button>
  );
}

function Card({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="card p-5 grid gap-3">
      <h2 className={T.label}>{label}</h2>
      {children}
    </section>
  );
}

const th = `${T.cap} pb-1.5 pr-4 text-left font-medium text-ink-3`;
const td = `${T.body} py-1.5 pr-4 align-top`;

function Status({ props }: { props: ScanPageProps }) {
  const { run, project, staff } = props;
  let text: string;
  if (!run) text = "Not collected yet. Each collection is started on request.";
  else if (run.status === "pending" || run.status === "running") text = "Collecting the answers.";
  else if (run.status === "failed") text = "The last collection failed.";
  else if (!project.codes_source) text = run.error ? `Answers collected - reading them (${run.error}).` : "Answers collected - reading them.";
  else text = run.status === "complete" ? "Read in full." : "Read - final checks pending.";
  return (
    <div className={`${T.sec} flex flex-wrap items-center gap-x-3 gap-y-1`}>
      <span>{text}</span>
      {props.canEdit && !run && (
        <Link href={`/scan/new?edit=${project.id}`} className="text-ink-2 underline underline-offset-2 hover:text-ink">
          Edit setup
        </Link>
      )}
      {staff && (
        <Link href={`/projects/${project.id}?view=dashboard`} className="text-primary underline underline-offset-2">
          Staff: open the run tools and the brand board
        </Link>
      )}
    </div>
  );
}

export default function ScanPage(props: ScanPageProps) {
  const { project, run, prompts } = props;
  const [view, setView] = useState<ScanResultsView | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">(run && project.codes_source ? "loading" : "idle");
  useEffect(() => {
    if (!run || !project.codes_source) return;
    let live = true;
    fetch(`/api/runs/${run.id}/scan_results`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((j) => {
        if (!live) return;
        setView(j.view ?? null);
        setState("idle");
      })
      .catch(() => live && setState("error"));
    return () => {
      live = false;
    };
  }, [run, project.codes_source]);

  const origins = new Set(prompts.map((p) => p.origin).filter(Boolean));
  const writer =
    origins.size === 2
      ? "Some prompts are your own; the rest were written by Procerno to read like real buyer questions."
      : origins.has("engine")
        ? "The prompts were written by Procerno to read like real buyer questions."
        : origins.has("customer")
          ? "The prompts are your own, as you gave them."
          : null;
  const cap = project.search_cap === null ? "searches capped at the product default" : project.search_cap === 0 ? "no search cap" : `searches capped at ${project.search_cap} per answer`;

  const body = (
    <div className="grid gap-5">
      <div>
        <Link href="/app" className="text-[13px] text-ink-3 hover:text-ink">← All trackers</Link>
        <h1 className={`${T.hero} mt-2`}>{project.name}</h1>
        <p className={`${T.sec} mt-1`}>
          Visibility scan · {project.brand} · {project.category} · {project.engine_set.length} assistant{project.engine_set.length === 1 ? "" : "s"}, {cap}
        </p>
        {writer && <p className={`${T.sec} mt-1`}>{writer}</p>}
        <div className="mt-2">
          <Status props={props} />
        </div>
      </div>

      {state === "loading" && <p className={T.sec}>Loading the results...</p>}
      {state === "error" && <p className={`${T.sec} text-danger`}>The results could not be loaded - reload to try again.</p>}
      {view && <Results view={view} />}

      <Card label="The questions">
        {props.groups ? (
          <GroupedQuestions groups={props.groups} />
        ) : (
          KIND_ORDER.filter((k) => prompts.some((p) => p.kind === k)).map((k) => (
            <div key={k} className="grid gap-1">
              <div className={`${T.title}`}>{KIND_LABEL[k]}</div>
              <ul className="grid gap-1">
                {prompts.filter((p) => p.kind === k).map((p) => (
                  <li key={p.intentId} className={`${T.body} text-ink-2`}>
                    {p.text}
                    <span className={`${T.cap} text-ink-3`}>
                      {" "}
                      · {countText(p)}
                      {originText(p.origin)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </Card>
    </div>
  );

  if (!run) return body;
  return (
    <BodiesProvider runId={run.id}>
      <ExamplesHost>{body}</ExamplesHost>
    </BodiesProvider>
  );
}

const countText = (p: { kind: string; wordings: number; repeats: number | null }) =>
  p.kind === "scan_term" ? `asked ${p.repeats ?? 1} times on each assistant` : `${p.wordings} wording${p.wordings === 1 ? "" : "s"}`;
const originText = (o: "engine" | "customer" | null) => (o === "engine" ? " · written by Procerno" : o === "customer" ? " · yours" : "");

/** One row inside a group: an ordinary prompt, or a situation shown once with each of its questions under it. */
function QuestionItem({ item }: { item: ScanPageItem }) {
  if (item.type === "prompt") {
    const p = item.prompt;
    return (
      <li className={`${T.body} text-ink-2`}>
        {item.label && <span className="font-medium text-ink">{item.label}: </span>}
        {p.text}
        <span className={`${T.cap} text-ink-3`}>
          {" "}
          · {KIND_LABEL[p.kind] ?? p.kind} · {countText(p)}
          {originText(p.origin)}
        </span>
      </li>
    );
  }
  return (
    <li className="grid gap-0.5">
      <div className={`${T.body} text-ink-2`}>
        {item.situation}
        <span className={`${T.cap} text-ink-3`}>
          {" "}
          · {item.wordings} wording{item.wordings === 1 ? "" : "s"}
          {originText(item.origin)}
        </span>
      </div>
      <ul className="grid gap-0.5 pl-4 border-l border-line">
        {item.questions.map((q) => (
          <li key={q.intentId} className={`${T.body} text-ink-2`}>
            {q.label && <span className="font-medium text-ink">{q.label}: </span>}
            {q.question}
            {q.closing ? ` ${q.closing}` : ""}
            <span className={`${T.cap} text-ink-3`}>
              {" "}
              · {KIND_LABEL[q.kind] ?? q.kind}
              {q.ownWordings ? ` · ${q.ownWordings} wordings` : ""}
              {item.origin === null ? originText(q.origin) : ""}
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}

const itemKey = (it: ScanPageItem) => (it.type === "prompt" ? it.prompt.intentId : it.key);

function QuestionGroup({ name, items, sub }: { name: string; items: ScanPageItem[]; sub?: boolean }) {
  return (
    <div className={`grid gap-1 ${sub ? "pl-3" : ""}`}>
      <div className={sub ? `${T.body} font-semibold text-ink` : T.title}>{name}</div>
      <ul className="grid gap-1.5">
        {items.map((it) => (
          <QuestionItem key={itemKey(it)} item={it} />
        ))}
      </ul>
    </div>
  );
}

/** "The questions" by group (2026-12-11): larger groups as headings with their groups under them, then groups in no
 * larger group, then prompts in no group. A situation with several questions is shown once. */
function GroupedQuestions({ groups }: { groups: ScanPageGroups }) {
  const nested = groups.larger.length > 0;
  return (
    <>
      {groups.larger.map((g2) => (
        <div key={g2.id} className="grid gap-2">
          <div className={T.title}>{g2.name}</div>
          {g2.groups.map((g) => (
            <QuestionGroup key={g.id} name={g.name} items={g.items} sub />
          ))}
        </div>
      ))}
      {groups.loose.map((g) => (
        <QuestionGroup key={g.id} name={g.name} items={g.items} sub={nested} />
      ))}
      {groups.ungrouped.length > 0 &&
        (groups.anyGrouped ? (
          <QuestionGroup name="Not in a group" items={groups.ungrouped} sub={nested} />
        ) : (
          <ul className="grid gap-1.5">
            {groups.ungrouped.map((it) => (
              <QuestionItem key={itemKey(it)} item={it} />
            ))}
          </ul>
        ))}
    </>
  );
}

function Results({ view }: { view: ScanResultsView }) {
  const b = view.brand;
  return (
    <>
      {view.uncoded > 0 && <p className={`${T.cap} text-ink-3`}>{view.uncoded} answers are not read yet and are left out of every number.</p>}
      <section className="card p-5 grid gap-4 sm:grid-cols-3">
        <div className="grid gap-1">
          <Num v={view.headline.named} title={`Answers naming ${b}`} big />
          <span className={T.sec}>of answers name {b}</span>
        </div>
        <div className="grid gap-1">
          {view.headline.cited ? <Num v={view.headline.cited} title={`Answers citing ${b}'s own sites`} big /> : <span className={`${T.sec}`}>No citations</span>}
          <span className={T.sec}>of answers that cite anything cite your sites</span>
        </div>
        <div className="grid gap-1">
          {view.headline.pieces ? <Num v={view.headline.pieces} title="Answers naming one of your pieces" big /> : <span className={`${T.sec}`}>No pieces entered</span>}
          <span className={T.sec}>of answers name one of your pieces</span>
        </div>
      </section>

      {view.groups && <ByGroup view={view} />}

      <Card label="Who is named">
        <table className="w-full">
          <thead>
            <tr>
              <th className={th}>Brand</th>
              <th className={th}>Named, all questions</th>
            </tr>
          </thead>
          <tbody>
            {view.named.all.map((r) => (
              <tr key={r.key}>
                <td className={`${td} ${r.you ? "font-semibold text-primary" : ""}`}>{r.you ? `${r.name} (you)` : r.name}</td>
                <td className={td}>
                  <Num v={r.num} title={`Answers naming ${r.name}`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className={`${T.title} mt-2`}>By question</div>
        <p className={`${T.cap} text-ink-3`}>Each question across every assistant - never one assistant on one question.</p>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className={th}>Question</th>
                <th className={th}>Names {b}</th>
                <th className={th}>Cites your sites</th>
                <th className={th}>Others named most</th>
              </tr>
            </thead>
            <tbody>
              {view.named.prompts.map((p) => (
                <tr key={p.intentId} className="border-t border-line">
                  <td className={td}>
                    <div className="text-ink">{p.text}</div>
                    <div className={`${T.cap} text-ink-3`}>{KIND_LABEL[p.kind]}</div>
                  </td>
                  <td className={td}>
                    <Num v={p.you} title={`Answers naming ${b}: ${p.text}`} />
                  </td>
                  <td className={td}>{p.cited ? <Num v={p.cited} title={`Answers citing your sites: ${p.text}`} /> : <span className="text-ink-3">-</span>}</td>
                  <td className={td}>
                    {p.others.length === 0 ? (
                      <span className="text-ink-3">none</span>
                    ) : (
                      p.others.map((o) => (
                        <div key={o.key} className={T.cap}>
                          {o.name} <Num v={o.num} title={`Answers naming ${o.name}: ${p.text}`} />
                        </div>
                      ))
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {view.picked && (
        <Card label="Who is picked - asks what to get">
          <p className={T.body}>
            The AI commits to one brand in <Num v={view.picked.commit} title="Answers that commit to one brand" /> of these answers.
          </p>
          <table className="w-full">
            <thead>
              <tr>
                <th className={th}>Brand</th>
                <th className={th}>Share of picks</th>
              </tr>
            </thead>
            <tbody>
              {view.picked.brands.map((r) => (
                <tr key={r.key}>
                  <td className={`${td} ${r.you ? "font-semibold text-primary" : ""}`}>{r.you ? `${r.name} (you)` : r.name}</td>
                  <td className={td}>
                    <Num v={r.num} title={`Answers picking ${r.name}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Card label="Sources">
        {!view.sources ? (
          <p className={T.sec}>None of these assistants searches, so no answer returns links.</p>
        ) : (
          <>
            <p className={T.body}>
              <Num v={view.sources.citesAny} title="Answers that cite a source" /> of answers from assistants that search cite at least one site. Of those, <Num v={view.sources.brandSite} title="Answers citing your sites" /> cite one of yours.
            </p>
            <p className={`${T.cap} text-ink-3`}>Only assistants that search return links. Each share below is of the answers that cite anything.</p>
            <table className="w-full">
              <thead>
                <tr>
                  <th className={th}>Site cited most</th>
                  <th className={th}>Whose site</th>
                  <th className={th}>Cited in</th>
                </tr>
              </thead>
              <tbody>
                {view.sources.sites.map((s) => (
                  <tr key={s.site}>
                    <td className={`${td} ${s.yours ? "font-semibold text-primary" : ""}`}>{s.site}</td>
                    <td className={`${td} text-ink-2`}>{s.owners.length > 0 ? s.owners.join(", ") : "-"}</td>
                    <td className={td}>
                      <Num v={s.num} title={`Answers citing ${s.site}`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className={`${T.title} mt-2`}>Your sites</div>
            {view.sources.yourSites.length === 0 ? (
              <p className={T.sec}>No answer cites a site counted as yours. Sites count as yours when entered at setup or on the Sites tab.</p>
            ) : (
              <ul className="grid gap-1">
                {view.sources.yourSites.map((s) => (
                  <li key={s.site} className={T.body}>
                    {s.site} - <Num v={s.num} title={`Answers citing ${s.site}`} />
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Card>

      {view.pieces && (
        <Card label="Your pieces">
          <p className={T.body}>
            One of them is named in <Num v={view.pieces.named} title="Answers naming one of your pieces" /> of all answers. Each piece, as a share of all answers:
          </p>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={th}>Piece</th>
                  <th className={th}>All questions</th>
                  {view.pieces.rows[0]?.byAssistant.map((a) => (
                    <th key={a.id} className={th}>
                      {a.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {view.pieces.rows.map((r) => (
                  <tr key={r.name} className="border-t border-line">
                    <td className={`${td} font-medium`}>{r.name}</td>
                    <td className={td}>
                      <Num v={r.all} title={`Answers naming ${r.name}`} />
                    </td>
                    {r.byAssistant.map((a) => (
                      <td key={a.id} className={td}>
                        <Num v={a.num} title={`${a.label}: answers naming ${r.name}`} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className={`${T.title} mt-2`}>By question</div>
          <p className={`${T.cap} text-ink-3`}>Each question across every assistant.</p>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={th}>Question</th>
                  {view.pieces.rows.map((r) => (
                    <th key={r.name} className={th}>
                      {r.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(view.pieces.rows[0]?.byPrompt ?? []).map((p, i) => (
                  <tr key={p.intentId} className="border-t border-line">
                    <td className={`${td} text-ink`}>{p.text}</td>
                    {view.pieces!.rows.map((r) => (
                      <td key={r.name} className={td}>
                        <Num v={r.byPrompt[i].num} title={`Answers naming ${r.name}: ${p.text}`} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {view.searches && (
        <Card label="Searches">
          <p className={`${T.cap} text-ink-3`}>
            {view.searches.reporting.length > 0 ? `Report their searches: ${view.searches.reporting.join(", ")}.` : "No assistant reported its searches."}
            {view.searches.notReporting.length > 0 ? ` Search without reporting them: ${view.searches.notReporting.join(", ")}.` : ""} Each share is of the answers that report their searches.
          </p>
          {view.searches.stored && (
            <>
              {view.searches.searchedOwn && (
                <p className={T.body}>
                  They searched one of your sites directly in <Num v={view.searches.searchedOwn} title="Answers whose searches were aimed at your sites" /> of these answers.
                </p>
              )}
              {view.searches.ownNamed.length > 0 && (
                <ul className="grid gap-1">
                  {view.searches.ownNamed.map((o) => (
                    <li key={o.site} className={T.body}>
                      {o.site}, by a site filter or by name - <Num v={o.num} title={`Answers whose searches name ${o.site}`} />
                    </li>
                  ))}
                </ul>
              )}
              <p className={T.body}>
                Searches limited to one site (a site: filter) in <Num v={view.searches.anyFilter} title="Answers whose searches carry a site filter" /> of these answers. The sites they were limited to most:
              </p>
              {view.searches.filterSites.length > 0 && (
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className={th}>Site searched</th>
                      <th className={th}>Whose site</th>
                      <th className={th}>Searched in</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.searches.filterSites.map((f) => (
                      <tr key={f.site}>
                        <td className={`${td} ${f.yours ? "font-semibold text-primary" : ""}`}>{f.site}</td>
                        <td className={`${td} text-ink-2`}>{f.owners.length > 0 ? f.owners.join(", ") : "-"}</td>
                        <td className={td}>
                          <Num v={f.num} title={`Answers whose searches are limited to ${f.site}`} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <div className={`${T.title} mt-2`}>What they searched for most, most common first</div>
              <p className={`${T.cap} text-ink-3`}>Searches are typed fresh for each answer and rarely repeat word for word, so these carry no shares.</p>
              <ol className="grid list-decimal gap-0.5 pl-5">
                {view.searches.top.map((q) => (
                  <li key={q} className={`${T.body} text-ink-2`}>
                    {q}
                  </li>
                ))}
              </ol>
            </>
          )}
        </Card>
      )}

      <Card label="By assistant">
        <p className={`${T.cap} text-ink-3`}>Each assistant across every question.</p>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className={th}>Assistant</th>
                <th className={th}>Names {b}</th>
                <th className={th}>Cites your sites</th>
                {view.picked && <th className={th}>Share of picks</th>}
                <th className={th}>Searched your sites</th>
              </tr>
            </thead>
            <tbody>
              {view.byAssistant.map((a) => (
                <tr key={a.id} className="border-t border-line">
                  <td className={td}>
                    {a.label}
                    {!a.search && <div className={`${T.cap} text-ink-3`}>does not search</div>}
                  </td>
                  <td className={td}>
                    <Num v={a.named} title={`${a.label}: answers naming ${b}`} />
                  </td>
                  <td className={td}>{a.cited ? <Num v={a.cited} title={`${a.label}: answers citing your sites`} /> : <span className="text-ink-3">-</span>}</td>
                  {view.picked && <td className={td}>{a.share ? <Num v={a.share} title={`${a.label}: picks of ${b}`} /> : "-"}</td>}
                  <td className={td}>{a.searched ? <Num v={a.searched} title={`${a.label}: searches aimed at your sites`} /> : <span className="text-ink-3">-</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {view.byKind.length > 1 && (
        <Card label="Short term against question">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={th}>Kind</th>
                  <th className={th}>Names {b}</th>
                  <th className={th}>Cites anything</th>
                  <th className={th}>Cites your sites</th>
                  {view.byKind.some((k) => k.pieces) && <th className={th}>Names one of your pieces</th>}
                </tr>
              </thead>
              <tbody>
                {view.byKind.map((k) => (
                  <tr key={k.kind} className="border-t border-line">
                    <td className={td}>{k.label}</td>
                    <td className={td}>
                      <Num v={k.named} title={`${k.label}: answers naming ${b}`} />
                    </td>
                    <td className={td}>
                      <Num v={k.citesAny} title={`${k.label}: answers that cite a source`} />
                    </td>
                    <td className={td}>
                      <Num v={k.cited} title={`${k.label}: answers citing your sites`} />
                    </td>
                    {view.byKind.some((x) => x.pieces) && (
                      <td className={td}>
                        <Num v={k.pieces} title={`${k.label}: answers naming one of your pieces`} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}

/** The "By group" section (2026-12-11): the by-label grid first, then larger group > group > prompt, each row with the
 * numbers a prompt row carries. A group's numbers pool its prompts' answers. */
function ByGroup({ view }: { view: ScanResultsView }) {
  const b = view.brand;
  const anyPick = view.groups!.some((t) => t.groups.some((g) => g.families.some((f) => f.share)));
  const anyCite = view.groups!.some((t) => t.groups.some((g) => g.families.some((f) => f.cited)));
  const nodeCells = (v: ScanNodeNums, title: string) => (
    <>
      <td className={td}>
        <Num v={v.you} title={`Answers naming ${b}: ${title}`} />
      </td>
      {anyPick && <td className={td}>{v.share ? <Num v={v.share} title={`Picks of ${b}: ${title}`} /> : <span className="text-ink-3">-</span>}</td>}
      {anyCite && <td className={td}>{v.cited ? <Num v={v.cited} title={`Answers citing your sites: ${title}`} /> : <span className="text-ink-3">-</span>}</td>}
      <td className={td}>
        {v.others.length === 0 ? (
          <span className="text-ink-3">none</span>
        ) : (
          v.others.map((o) => (
            <div key={o.key} className={T.cap}>
              {o.name} <Num v={o.num} title={`Answers naming ${o.name}: ${title}`} />
            </div>
          ))
        )}
      </td>
    </>
  );
  const head = (
    <thead>
      <tr>
        <th className={th}>Group or prompt</th>
        <th className={th}>Names {b}</th>
        {anyPick && <th className={th}>Your share of picks</th>}
        {anyCite && <th className={th}>Cites your sites</th>}
        <th className={th}>Others named most</th>
      </tr>
    </thead>
  );
  const famRow = (f: ScanGroupFamily, indent: string) => (
    <tr key={f.intentId} className="border-t border-line">
      <td className={`${td} ${indent}`}>
        <div className="text-ink">{f.label ?? f.text}</div>
        <div className={`${T.cap} text-ink-3`}>
          {f.label ? `${f.pair ? f.pair.question : f.text} · ` : ""}
          {KIND_LABEL[f.kind]}
        </div>
      </td>
      {nodeCells(f, f.label ?? f.text)}
    </tr>
  );
  const grid = view.byLabel;
  return (
    <Card label="By group">
      {grid && (
        <>
          <p className={`${T.cap} text-ink-3`}>
            Questions with the same label, side by side. Each cell: how often {b} is named{grid.rows.some((r) => r.cells.some((c) => c?.share)) ? ", and your share of picks where the question asks what to get" : ""}. A larger group&apos;s row and the All row pool their groups&apos; answers.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={th}>Group</th>
                  {grid.labels.map((l) => (
                    <th key={l} className={th}>
                      {l}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((r, i) => (
                  <tr key={`${r.kind}:${r.id ?? i}`} className={`border-t border-line ${r.kind !== "group" ? "font-semibold" : ""}`}>
                    <td className={`${td} ${r.kind === "group" && r.parent ? "pl-4" : ""}`}>{r.kind === "pool" ? `${r.name}, all` : r.name}</td>
                    {r.cells.map((c, k) => (
                      <td key={k} className={td}>
                        {!c ? (
                          <span className="text-ink-3">-</span>
                        ) : (
                          <>
                            <Num v={c.you} title={`Answers naming ${b}: ${r.name}, ${grid.labels[k]}`} />
                            {c.share && (
                              <div className={`${T.cap} text-ink-3`}>
                                picks <Num v={c.share} title={`Picks of ${b}: ${r.name}, ${grid.labels[k]}`} />
                              </div>
                            )}
                          </>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className={`${T.cap} text-ink-3`}>Each row across every assistant. A group&apos;s numbers pool the answers of its prompts.</p>
      {view.groups!.map((t, ti) => (
        <details key={t.id ?? `none${ti}`} open>
          <summary className={`${T.title} cursor-pointer`}>{t.name ?? "Not part of a larger group"}</summary>
          <div className="overflow-x-auto">
            <table className="w-full">
              {head}
              <tbody>
                {t.nums && (
                  <tr className="border-t border-line font-semibold">
                    <td className={td}>{t.name}, all</td>
                    {nodeCells(t.nums, t.name ?? "")}
                  </tr>
                )}
                {t.groups.map((g, gi) => [
                  <tr key={`g${g.id ?? `none${gi}`}`} className="border-t border-line">
                    <td className={`${td} font-medium`} colSpan={g.nums ? 1 : 2 + (anyPick ? 1 : 0) + (anyCite ? 1 : 0) + 1}>
                      {g.name ?? "In no group"}
                    </td>
                    {g.nums && nodeCells(g.nums, g.name ?? "")}
                  </tr>,
                  ...g.families.map((f) => famRow(f, "pl-5")),
                ])}
              </tbody>
            </table>
          </div>
        </details>
      ))}
    </Card>
  );
}
