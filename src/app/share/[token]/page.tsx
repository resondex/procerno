import { shareLinkFor } from "@/lib/auth";
import { store } from "@/lib/store";
import ShareView from "./share_view";
import { isSampleProject, showsReasonCodes } from "@/lib/product_kind";

/** Server-rendered: the link validates and the header data loads here,
 * so a client opening a share link sees the branded page immediately -
 * no "Opening the shared dashboard" beat. The client half claims the
 * share cookie before the results fetch. */
export default async function SharePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const link = await shareLinkFor(token);
  if (!link) {
    return (
      <main className="mx-auto max-w-6xl px-6 py-16">
        <h1 className="text-xl font-semibold mb-2">Link unavailable</h1>
        <p className="text-sm text-ink-2">
          This share link is invalid or has expired.
        </p>
      </main>
    );
  }
  // The project row and its runs are independent reads - one wait.
  const [project, runs] = await Promise.all([
    store.getProject(link.projectId),
    store.listRuns(link.projectId),
  ]);
  if (!project) {
    return (
      <main className="mx-auto max-w-6xl px-6 py-16">
        <h1 className="text-xl font-semibold mb-2">Link unavailable</h1>
        <p className="text-sm text-ink-2">This tracker no longer exists.</p>
      </main>
    );
  }
  // answer_codes era: a collected run whose answers carry codes is a
  // shareable result even while finalize is held - same rule as the
  // owner's dashboard.
  let shown = runs.find((r) => r.status === "complete");
  if (!shown && project.codes_source) {
    const held = runs.find((r) => r.status === "collected");
    if (
      held &&
      (await store.countAnswerCodes(held.id, project.codes_source)) > 0
    ) {
      shown = held;
    }
  }
  return (
    <ShareView
      token={token}
      brand={project.brand}
      runId={shown?.id ?? null}
      codes={Boolean(project.codes_source)}
      category={project.category}
      expiresAt={link.expiresAt}
      // A Sample category reads without reason codes and as a one-off (2026-12-07); a tracker passes nothing.
      product={isSampleProject(project) ? { reasons: showsReasonCodes(project), oneShot: true } : undefined}
    />
  );
}
