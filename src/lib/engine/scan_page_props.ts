import { store } from "../store";
import { parseScanSetup } from "./scan_results";
import type { Project } from "../types";

/** What the Scan page's first paint needs (2026-12-07): the project, its newest run and the prompt families with
 * who wrote them. Never answer bodies. Shaped for ScanPage (src/app/projects/[id]/scan_page.tsx). */
export async function scanPageProps(project: Project, staff: boolean) {
  const [runs, intents, prompts, setup] = await Promise.all([
    store.listRuns(project.id),
    store.listIntents(project.id),
    store.listPrompts(project.id),
    store.getSetupDecision(project.id),
  ]);
  const record = parseScanSetup(setup);
  const originOf = new Map((record?.prompts ?? []).map((p) => [p.seed.trim(), p.origin] as const));
  const run = runs[0] ?? null;
  return JSON.parse(
    JSON.stringify({
      project: {
        id: project.id,
        name: project.name,
        brand: project.brand,
        category: project.category,
        search_cap: project.search_cap,
        codes_source: project.codes_source,
        engine_set: project.engine_set,
      },
      run: run ? { id: run.id, status: run.status, error: run.error, created_at: run.created_at } : null,
      prompts: intents
        .filter((i) => i.stage.startsWith("scan_"))
        .map((i) => {
          const ps = prompts.filter((p) => p.intent_id === i.id);
          return {
            intentId: i.id,
            text: i.text,
            kind: i.stage,
            wordings: ps.length,
            repeats: ps.find((p) => p.repeats != null)?.repeats ?? null,
            origin: originOf.get(i.text.trim()) ?? null,
          };
        }),
      staff,
    })
  );
}
