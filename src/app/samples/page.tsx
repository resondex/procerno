import { redirect } from "next/navigation";
import { getAuth, isStaff } from "@/lib/auth";
import { loadSamples } from "./sample_data";
import SamplesHome from "./samples_home";

/**
 * The Samples list (2026-12-07, SAMPLE spec section 4): staff only in phase 1. A Sample is a one-off read of
 * several categories, one buyer each; each category is an ordinary project carrying the Sample's id.
 */
export default async function SamplesPage() {
  const auth = await getAuth();
  if (!auth || auth.shareProjectId) redirect("/login");
  if (auth.userId !== null && !(await isStaff(auth))) redirect("/app");
  const rows = await loadSamples();
  return <SamplesHome initialRows={JSON.parse(JSON.stringify(rows))} />;
}
