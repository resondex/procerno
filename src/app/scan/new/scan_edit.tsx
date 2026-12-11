"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { EngineOption } from "@/app/components/engine_picker";
import type { ScanFormInput } from "@/lib/engine/scan_edit";
import { T } from "@/app/projects/[id]/type_scale";
import ScanSetup from "./scan_setup";

/** Reopening a Scan in setup (2026-12-11): loads the stored Scan's form, then shows the setup screen filled in. A load
 * that is refused (not found, no write access, already collected) shows its sentence and a link back to the Scan. */
export default function ScanEdit({ id, engines, termRepeats, wordingsPer }: { id: string; engines: EngineOption[]; termRepeats: number; wordingsPer: number }) {
  const [state, setState] = useState<{ form: ScanFormInput } | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/scan/${encodeURIComponent(id)}`)
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!live) return;
        if (r.ok && j?.form) setState({ form: j.form as ScanFormInput });
        else if (r.status === 404) setState({ error: j?.error && j.error !== "not found" ? j.error : "This Scan was not found." });
        else if (r.status === 403) setState({ error: "You can read this Scan but not change it." });
        else if (r.status === 401) setState({ error: "Sign in to change this Scan." });
        else setState({ error: j?.error ?? "The Scan could not be opened - try again." });
      })
      .catch(() => live && setState({ error: "The Scan could not be opened - try again." }));
    return () => {
      live = false;
    };
  }, [id]);

  if (state && "form" in state) return <ScanSetup initialBrand={state.form.brand} engines={engines} termRepeats={termRepeats} wordingsPer={wordingsPer} edit={{ id, form: state.form }} />;
  return (
    <div className="grid max-w-3xl gap-3">
      <Link href={`/projects/${encodeURIComponent(id)}`} className="text-[13px] text-ink-3 hover:text-ink">← Back to the Scan</Link>
      <h1 className={T.hero}>Edit the Scan</h1>
      {state ? <p className={`${T.sec} text-danger`}>{state.error}</p> : <p className={T.sec}>Opening the Scan...</p>}
    </div>
  );
}
