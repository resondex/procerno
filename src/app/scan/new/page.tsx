import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth";
import { ENGINES } from "@/lib/engine/providers";
import ScanWizard from "./scan_wizard";
import ScanOpen from "./scan_edit";
import { blankState } from "./scan_state";

/** The nine a new Scan starts on (each with search where it has it), as the setup lists them. */
const SCAN_DEFAULT = ["gpt-6-luna-search", "gpt-6-sol-search", "claude-sonnet-5-search", "claude-opus-5-5-search", "gemini-3.6-flash", "gemini-pro-latest", "grok-4.6", "sonar", "sonar-pro"];

/** The Scan setup (2026-12-11, "Option E - like tracker setup"): the tracker wizard's window with the Scan's five steps.
 * ?edit=<id> reopens a Scan that has not been collected; ?draft=<id> continues a saved setup; otherwise a new Scan,
 * starting from ?brand= and ?category= when given. */
export default async function NewScanPage({ searchParams }: { searchParams: Promise<{ brand?: string; category?: string; edit?: string; draft?: string }> }) {
  const auth = await getAuth();
  if (!auth || auth.shareProjectId) redirect("/login");
  const sp = await searchParams;
  const engines = ENGINES.map((e) => ({
    id: e.id,
    label: e.label,
    vendor: e.vendor,
    available: Boolean(process.env[e.keyEnv]),
    keyEnv: e.keyEnv,
    mode: e.mode,
    retired: Boolean(e.successor),
    successor: e.successor,
  }));
  if (sp.edit) return <ScanOpen kind="edit" id={sp.edit.slice(0, 80)} engines={engines} />;
  if (sp.draft) return <ScanOpen kind="draft" id={sp.draft.slice(0, 80)} engines={engines} />;
  const usable = SCAN_DEFAULT.filter((id) => engines.some((e) => e.id === id && e.available));
  return <ScanWizard engines={engines} initial={blankState((sp.brand ?? "").slice(0, 80), (sp.category ?? "").slice(0, 120), usable)} />;
}
