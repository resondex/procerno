import { store } from "@/lib/store";
import { ENGINES } from "@/lib/engine/providers";
import { computeAnalysisMapCached } from "@/lib/engine/analysis_map";
import { stageName } from "./stage_names";
import type { Project, Run, Sample, SetupDraft } from "@/lib/types";
import type { EngineOption } from "@/app/components/engine_picker";

/**
 * Server reads for the Sample screens (2026-12-07, SAMPLE spec sections 4 and 7). Staff only - the pages check
 * before calling. Every number a category row shows is read from that category's own analysis map (the Overview
 * and Map's cached view); categories are never pooled or ranked into one number.
 */

export { stageName };

export interface CategoryHeadline {
  /** The brand's own numbers on the category's open buying questions (absent when it asked none). */
  named?: string;
  shareOfPicks?: string;
  commit?: string;
  /** One line per question type asked, from the Map's row: the row name, the standing, the cell's note. */
  rows: { type: string; standing: string; note: string }[];
}

export interface CategoryRow {
  id: string;
  name: string;
  category: string;
  /** Stage keys asked, in the order the questions were written. */
  stages: string[];
  questionTypes: string[];
  questions: number;
  wordings: number;
  searchCap: number | null;
  /** Where the category stands, in plain words. */
  state: string;
  /** null = nothing measured yet. */
  headline: CategoryHeadline | null;
}

export interface DraftRow {
  id: string;
  category: string;
  /** The wizard step the draft was saved at, in plain words. */
  step: string;
  /** Question types ticked on the draft's coverage map, when it has one. */
  stages: string[];
}

const STEP_WORDS: Record<string, string> = {
  market: "setting up the category",
  scenarios: "choosing the buyer",
  stages: "choosing question types",
  worries: "choosing worries",
  prompts: "writing questions",
  engines: "choosing assistants",
};

const VERDICT_WORD: Record<string, string> = {
  yours: "You hold it",
  contested: "Contested",
  theirs: "A rival holds it",
  nocall: "No side taken",
};

const pctOf = (c: { k: number; n: number } | undefined): string | undefined =>
  c && c.n > 0 ? (c.k > 0 && c.k / c.n < 0.005 ? "<1%" : `${Math.round((c.k / c.n) * 100)}%`) : undefined;

/** The run a category's numbers read: the latest complete run, else a collected run whose answers are coded. */
async function measuredRun(p: Project): Promise<Run | null> {
  if (!p.codes_source) return null;
  const runs = await store.listRuns(p.id);
  const complete = runs.find((r) => r.status === "complete");
  if (complete) return complete;
  const held = runs.find((r) => r.status === "collected");
  if (!held) return null;
  const coded = await store.countAnswerCodes(held.id, p.codes_source);
  return coded > 0 ? held : null;
}

async function headlineOf(p: Project): Promise<CategoryHeadline | null> {
  const run = await measuredRun(p);
  if (!run) return null;
  try {
    const map = await computeAnalysisMapCached(run, p);
    if (!map) return null;
    const you = map.shareOfDecided.find((s) => s.you);
    const rows = map.bands.flatMap((b) =>
      b.rows
        .filter((r) => r.cells.length > 0)
        .map((r) => {
          const cell = r.cells.find((c) => c.all) ?? r.cells[0];
          return { type: r.stage, standing: VERDICT_WORD[cell.verdict] ?? cell.verdict, note: cell.note };
        })
    );
    return {
      ...(map.dots.named.n > 0 ? { named: pctOf(map.dots.named) } : {}),
      ...(you && you.share.n > 0 ? { shareOfPicks: pctOf(you.share) } : {}),
      ...(map.dots.commit && map.dots.commit.n > 0 ? { commit: pctOf(map.dots.commit) } : {}),
      rows,
    };
  } catch (e) {
    console.error(`sample headline for ${p.id} failed`, e);
    return null;
  }
}

function stateOf(p: Project, latest: Run | null, measured: boolean): string {
  if (p.archived_at) return "Archived";
  if (measured) return "Measured";
  if (!latest) return "Questions written - not collected yet";
  switch (latest.status) {
    case "pending":
    case "running":
      return "Collecting";
    case "collected":
      return "Collected - reading the answers";
    case "failed":
      return "Collection failed";
    default:
      return "Collected";
  }
}

async function categoryRow(p: Project, latest: Run | null): Promise<CategoryRow> {
  const [intents, prompts, headline] = await Promise.all([store.listIntents(p.id), store.listPrompts(p.id), headlineOf(p)]);
  const stages: string[] = [];
  for (const it of intents) if (!stages.includes(it.stage)) stages.push(it.stage);
  const live = prompts.filter((q) => q.retired === 0);
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    stages,
    questionTypes: [...new Set(stages.map(stageName))],
    questions: intents.length,
    wordings: live.length,
    searchCap: p.search_cap,
    state: stateOf(p, latest, headline !== null),
    headline,
  };
}

export interface SampleListRow {
  sample: Sample;
  categories: number;
}

export async function loadSamples(): Promise<SampleListRow[]> {
  const samples = await store.listSamples();
  return Promise.all(samples.map(async (s) => ({ sample: s, categories: (await store.listSampleProjects(s.id)).length })));
}

export interface SampleDetail {
  sample: Sample;
  categories: CategoryRow[];
  drafts: DraftRow[];
  engines: EngineOption[];
}

/** A draft belongs to a Sample when its wizard state names it (setup_wizard.tsx WizardDraft.sampleId). */
function draftSampleId(d: SetupDraft): string | null {
  const w = d.wizard as { sampleId?: unknown } | null;
  return w && typeof w.sampleId === "string" ? w.sampleId : null;
}

export async function loadSampleDetail(id: string, userId: string | null): Promise<SampleDetail | null> {
  const sample = await store.getSample(id);
  if (!sample) return null;
  const [projects, drafts] = await Promise.all([store.listSampleProjects(id), store.listSetupDrafts(userId)]);
  const latest = await store.latestRuns(projects.map((p) => p.id));
  const categories = await Promise.all(projects.map((p) => categoryRow(p, latest[p.id] ?? null)));
  const draftRows: DraftRow[] = drafts
    .filter((d) => draftSampleId(d) === id)
    .map((d) => {
      const w = d.wizard as { step?: string; grid?: { keptStages?: string[] } | null } | null;
      return {
        id: d.id,
        category: d.category || "(category not set)",
        step: STEP_WORDS[w?.step ?? "market"] ?? "in setup",
        stages: w?.grid?.keptStages ?? [],
      };
    });
  const engines: EngineOption[] = ENGINES.map((e) => ({
    id: e.id,
    label: e.label,
    vendor: e.vendor,
    available: Boolean(process.env[e.keyEnv]),
    keyEnv: e.keyEnv,
    mode: e.mode,
    retired: Boolean(e.successor),
    successor: e.successor,
  }));
  return { sample, categories, drafts: draftRows, engines };
}
