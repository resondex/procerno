import { notFound, redirect } from "next/navigation";
import { getAuth, isStaff } from "@/lib/auth";
import { loadSampleDetail } from "../sample_data";
import SampleView from "./sample_view";

/**
 * One Sample (2026-12-07, SAMPLE spec section 7): its categories side by side, each with the headline numbers of
 * the question types it asked, each opening that category's own pages. Never one pooled or ranked number. Staff
 * only in phase 1.
 */
export default async function SamplePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await getAuth();
  if (!auth || auth.shareProjectId) redirect("/login");
  if (auth.userId !== null && !(await isStaff(auth))) redirect("/app");
  const detail = await loadSampleDetail(id, auth.userId);
  if (!detail) notFound();
  return <SampleView detail={JSON.parse(JSON.stringify(detail))} />;
}
