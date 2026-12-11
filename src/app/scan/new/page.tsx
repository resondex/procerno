import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth";
import { ENGINES } from "@/lib/engine/providers";
import { SCAN_TERM_REPEATS, SCAN_WORDINGS } from "@/lib/engine/scan_create";
import ScanSetup from "./scan_setup";
import ScanEdit from "./scan_edit";

/** The Scan setup (2026-12-07, SCAN spec section 5): a short flow of its own, never the tracker wizard. With ?edit=<id>
 * (2026-12-11) it reopens a Scan that has not been collected. */
export default async function NewScanPage({ searchParams }: { searchParams: Promise<{ brand?: string; edit?: string }> }) {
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
  // Reopening a Scan (2026-12-11): the form loads from GET /api/scan/<id>, which checks access and refuses a collected Scan.
  if (sp.edit) return <ScanEdit id={sp.edit.slice(0, 80)} engines={engines} termRepeats={SCAN_TERM_REPEATS} wordingsPer={SCAN_WORDINGS} />;
  return <ScanSetup initialBrand={(sp.brand ?? "").slice(0, 80)} engines={engines} termRepeats={SCAN_TERM_REPEATS} wordingsPer={SCAN_WORDINGS} />;
}
