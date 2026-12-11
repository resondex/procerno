"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { EngineOption } from "@/app/components/engine_picker";
import type { ScanFormInput } from "@/lib/engine/scan_edit";
import { T } from "@/app/projects/[id]/type_scale";
import ScanWizard from "./scan_wizard";
import { fromForm, type ScanState } from "./scan_state";

/** Opening the Scan setup on something stored (2026-12-11): a saved Scan to change (GET /api/scan/<id> - refused once
 * it is collected) or a draft to continue (GET /api/drafts/<id>, a draft saved by this screen). A refused or failed
 * load shows its sentence and a way back. */
export default function ScanOpen({ kind, id, engines }: { kind: "edit" | "draft"; id: string; engines: EngineOption[] }) {
  const [state, setState] = useState<{ initial: ScanState } | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    const url = kind === "edit" ? `/api/scan/${encodeURIComponent(id)}` : `/api/drafts/${encodeURIComponent(id)}`;
    fetch(url)
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!live) return;
        if (kind === "edit") {
          if (r.ok && j?.form) setState({ initial: fromForm(j.form as ScanFormInput) });
          else if (r.status === 404) setState({ error: j?.error && j.error !== "not found" ? j.error : "This Scan was not found." });
          else if (r.status === 403) setState({ error: "You can read this Scan but not change it." });
          else if (r.status === 401) setState({ error: "Sign in to change this Scan." });
          else setState({ error: j?.error ?? "The Scan could not be opened - try again." });
          return;
        }
        const scan = j?.draft?.wizard?.mode === "scan" ? (j.draft.wizard.scan as ScanState | undefined) : undefined;
        if (r.ok && scan && scan.v === 1) setState({ initial: scan });
        else setState({ error: r.status === 404 ? "That setup no longer exists." : "That setup could not be opened - try again." });
      })
      .catch(() => live && setState({ error: kind === "edit" ? "The Scan could not be opened - try again." : "That setup could not be opened - try again." }));
    return () => {
      live = false;
    };
  }, [kind, id]);

  if (state && "initial" in state)
    return kind === "edit" ? <ScanWizard engines={engines} initial={state.initial} editId={id} /> : <ScanWizard engines={engines} initial={state.initial} draftId={id} />;
  const back = kind === "edit" ? { href: `/projects/${encodeURIComponent(id)}`, label: "← Back to the Scan" } : { href: "/app", label: "← All trackers" };
  return (
    <div className="grid max-w-3xl gap-3">
      <Link href={back.href} className="text-[13px] text-ink-3 hover:text-ink">
        {back.label}
      </Link>
      <h1 className={T.hero}>{kind === "edit" ? "Edit the Scan" : "New Scan"}</h1>
      {state ? <p className={`${T.sec} text-danger`}>{state.error}</p> : <p className={T.sec}>{kind === "edit" ? "Opening the Scan..." : "Opening your setup..."}</p>}
    </div>
  );
}
