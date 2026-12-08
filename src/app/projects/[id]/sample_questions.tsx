"use client";

import { T } from "./type_scale";
import { stageName } from "@/app/samples/stage_names";
import type { Intent, Prompt } from "@/lib/types";

/**
 * What a Sample category will ask (2026-12-07): shown on its page before collection, the way a Scan page lists
 * its questions - the buyer, each question with its question type, and its wordings behind a fold.
 */
export default function SampleQuestions({
  buyer,
  intents,
  prompts,
  engines,
}: {
  buyer: { label: string; description: string | null } | null;
  intents: Intent[];
  prompts: Prompt[];
  engines: number;
}) {
  const live = prompts.filter((p) => !p.retired);
  const byIntent = new Map<string, Prompt[]>();
  for (const p of live) {
    if (!p.intent_id) continue;
    const list = byIntent.get(p.intent_id) ?? [];
    list.push(p);
    byIntent.set(p.intent_id, list);
  }
  const cells = [...intents].sort((a, b) => a.seq - b.seq).filter((i) => byIntent.has(i.id));
  const wordings = cells.reduce((n, i) => n + (byIntent.get(i.id)?.length ?? 0), 0);
  return (
    <section className="card grid gap-4 p-5">
      <div>
        <div className={T.label}>What this category will ask</div>
        <p className={`${T.sec} mt-1`}>
          {cells.length} question{cells.length === 1 ? "" : "s"}, {wordings} wording{wordings === 1 ? "" : "s"}, each asked once of{" "}
          {engines} assistant{engines === 1 ? "" : "s"} when the category is collected.
        </p>
      </div>
      {buyer && (
        <div className="grid gap-1">
          <div className={T.title}>The buyer: {buyer.label}</div>
          {buyer.description && <p className={`${T.body} text-ink-2`}>{buyer.description}</p>}
        </div>
      )}
      <ol className="grid gap-3">
        {cells.map((c, n) => {
          const ws = byIntent.get(c.id) ?? [];
          return (
            <li key={c.id} className="grid gap-1 border-t border-line pt-3 first:border-t-0 first:pt-0">
              <div className={`${T.cap} text-ink-3`}>
                Question {n + 1} · {stageName(c.stage)}
              </div>
              <p className={`${T.body} text-ink`}>{c.text}</p>
              <details>
                <summary className={`${T.ctl} cursor-pointer text-primary`}>
                  {ws.length} wording{ws.length === 1 ? "" : "s"}
                </summary>
                <ol className="mt-2 grid list-decimal gap-1 pl-5">
                  {ws.map((w) => (
                    <li key={w.id} className={`${T.body} text-ink-2`}>
                      {w.text}
                      {w.asker && <span className={`${T.cap} text-ink-3`}> · {w.asker}</span>}
                    </li>
                  ))}
                </ol>
              </details>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
