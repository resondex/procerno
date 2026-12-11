import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { canWrite, getAuth, isShareContext, projectAccess } from "@/lib/auth";
import { store } from "@/lib/store";
import { detailProjectRow } from "@/lib/project_list";
import { planNextRun } from "@/lib/engine/surfaces";
import { firstWaveReview } from "@/lib/engine/wording_review";
import ProjectDashboard, { type Detail } from "./dashboard";
import ScanPage from "./scan_page";
import { scanPageProps } from "@/lib/engine/scan_page_props";

/**
 * Server-rendered entry: the tracker's data loads here, straight from
 * the store - no HTTP hop, no extra auth handshake - and arrives WITH
 * the HTML, so there is no skeleton and no flicker. The client
 * dashboard revalidates on mount in the background (its refresh()), so
 * what you see is never stale for more than one roundtrip.
 */
export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ run?: string; starting?: string; view?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const auth = await getAuth();
  if (!auth) redirect("/login");
  // One project load and one access check serve both the read gate and
  // the write gate below (requireProject twice read the row twice).
  const loaded = await store.getProject(id);
  const access = loaded ? await projectAccess(loaded, auth) : null;
  if (!loaded || !access) redirect("/app");
  const project = loaded;
  // projectAccess returns "staff" exactly when isStaff(auth) holds.
  const staff = access === "staff";
  // A Scan (2026-12-07) has its own one-page results; staff can still open the tracker dashboard for its brand board
  // and run tools (?view=dashboard).
  if (project.kind === "scan" && !(staff && sp.view === "dashboard")) {
    return <ScanPage {...await scanPageProps(project, staff, !isShareContext(auth) && canWrite(access))} />;
  }
  // The first-wave wording review (2026-11-11): only a member who can act
  // on it (write access, never a share link) is shown the warning.
  const reviewFor = async (): Promise<{ open: number } | null> => {
    if (isShareContext(auth)) return null;
    if (!canWrite(access)) return null;
    const r = await firstWaveReview(project).catch(() => null);
    return r ? { open: r.flags.length } : null;
  };
  const [prompts, runs, dictionary, intents, wordingReview] = await Promise.all([
    store.listPrompts(id),
    store.listRuns(id),
    store.getDictionary(id),
    store.listIntents(id),
    reviewFor(),
  ]);
  const codesSource = project.codes_source;
  // A Sample category (2026-12-07): its page links back to its Sample and, before collection, lists what it will
  // ask with its buyer (read from the stored setup record; the label alone when the record lacks it).
  const sample = project.kind === "sample" && project.sample_id ? await sampleContext(project.id, project.sample_id, intents) : null;
  const nextRun = planNextRun({ prompts, intents, runs });
  // Measured-but-held: a collected run whose answers already carry codes
  // (finalize held) - the first paint must read as measured, not "coding".
  const activeRun = runs.find(
    (r) =>
      r.status === "pending" || r.status === "running" || r.status === "collected"
  );
  const [activeAnswers, activeCoded] = activeRun
    ? await Promise.all([
        store.countResponses(activeRun.id),
        codesSource
          ? store.countAnswerCodes(activeRun.id, codesSource)
          : Promise.resolve(0),
      ])
    : [0, 0];
  // Mirror the API's wire format (dates serialize to strings) so the
  // client-side types hold across both load paths.
  const initialDetail = JSON.parse(
    JSON.stringify({
      project: detailProjectRow(project),
      prompts,
      runs,
      staff,
      dictionary,
      intents,
      nextRun,
      activeAnswers,
      activeCoded,
      wordingReview,
    })
  ) as Detail;
  // The dictionary gate's saved step rides in a cookie so THIS render can
  // open on it - a localStorage-only restore flashed step 1/3 until
  // hydration caught up.
  const gateStepRaw = Number(
    (await cookies()).get(`dict_gate_step_${id}`)?.value ?? ""
  );
  const initialGateStep =
    gateStepRaw === 2 || gateStepRaw === 3 ? (gateStepRaw as 2 | 3) : null;
  return (
    <ProjectDashboard
      id={id}
      initialDetail={initialDetail}
      initialRunId={sp.run ?? null}
      starting={sp.starting === "1"}
      initialGateStep={initialGateStep}
      sample={sample}
    />
  );
}

async function sampleContext(
  projectId: string,
  sampleId: string,
  intents: { situation: string | null }[]
): Promise<{ id: string; name: string; buyer: { label: string; description: string | null } | null }> {
  const [sample, decisionRaw] = await Promise.all([
    store.getSample(sampleId).catch(() => null),
    store.getSetupDecision(projectId).catch(() => null),
  ]);
  const label = intents.find((i) => i.situation)?.situation ?? null;
  let description: string | null = null;
  try {
    const d = decisionRaw ? (JSON.parse(decisionRaw) as { rooms?: { decided?: { label?: string; description?: string }[] } }) : null;
    const room = d?.rooms?.decided?.find((r) => r.label === label) ?? d?.rooms?.decided?.[0];
    description = room?.description ?? null;
  } catch {
    description = null;
  }
  return { id: sampleId, name: sample?.name ?? "Sample", buyer: label ? { label, description } : null };
}
