/**
 * Loads the Microsoft scenario-sampling prototype into a LOCAL sqlite file
 * as one Sample with seven category projects (SAMPLE spec, 2026-12-07).
 *
 *   npx tsx scripts/load_ms_sample.mts <sqlite path>
 *
 * Reads ~/Documents/procerno_eval/microsoft_setup_2026-12-07/sample/<cat>/walk/:
 *   cold_seeds_microsoft.json         the three questions, with hand edits
 *   cold_seeds_microsoft.engine.json  the engine's own seeds (kept as engine seed)
 *   para_microsoft.json               nine paraphrases per question (+ seed = ten wordings)
 *   para_microsoft.engine.json        the engine's paraphrases, where present
 *   cold_context_microsoft.json       category, buyer, rivals, base read
 *
 * Writes the Sample, the seven projects (kind "sample", one buyer each, nine
 * assistants, search_cap 0 = no cap), their intents and prompts exactly as
 * stored, and each project's setup decision. NO run, NO model call: the rows
 * are built here without the alias lookup instrumentRows makes. Refuses to
 * run when DATABASE_URL is set. If the file does not exist it is created as
 * a copy of data/dashboard_fixture.db (the fixture itself is never written).
 * Re-running adds nothing when a Sample of the same name already exists.
 */
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

const target = process.argv[2];
if (!target) {
  console.error("usage: npx tsx scripts/load_ms_sample.mts <sqlite path>");
  process.exit(1);
}
if (process.env.DATABASE_URL) {
  console.error("refusing: DATABASE_URL is set - this loader writes local sqlite only");
  process.exit(1);
}
const dbPath = resolve(target);
const fixture = resolve("data/dashboard_fixture.db");
if (dbPath === fixture) {
  console.error("refusing: never write to the test copy itself - pass a copy");
  process.exit(1);
}
if (!existsSync(dbPath)) {
  copyFileSync(fixture, dbPath);
  console.log(`created ${dbPath} as a copy of the test copy`);
}
// Blank every model key: nothing below may call a model.
for (const k of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "XAI_API_KEY", "PERPLEXITY_API_KEY", "FIREWORKS_API_KEY"])
  process.env[k] = "";
process.env.SQLITE_PATH = dbPath;

const { store } = await import("../src/lib/store");
const { questionTypeOf } = await import("../src/lib/engine/battery_checks");
const { humanize, namesAnyBrand } = await import("../src/lib/engine/instrument");

const ROOT = resolve(homedir(), "Documents/procerno_eval/microsoft_setup_2026-12-07/sample");
const CATEGORIES = ["cfo", "coo", "chro", "cmo", "supply", "ceo", "bu"];
const SAMPLE_NAME = "Microsoft - Scenario Sampling";
const BRAND = "Microsoft";
const ENGINES = [
  "gpt-6-luna-search",
  "gpt-6-sol-search",
  "claude-sonnet-5-search",
  "claude-opus-5-5-search",
  "gemini-pro-latest",
  "gemini-3.6-flash",
  "grok-4.6",
  "sonar-pro",
  "sonar",
];
const LAYER: Record<string, string> = {
  problem_recognition: "awareness",
  discovery: "awareness",
  use_case: "consideration",
};

type Seed = { stage: string; situation: string | null; angle: string; concern: string | null; text: string };
type Phr = { text: string; asker?: string };
const read = <T,>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;
const opt = <T,>(p: string): T | null => (existsSync(p) ? read<T>(p) : null);

const { ENGINES: REGISTRY } = await import("../src/lib/engine/providers");
const known = new Set(REGISTRY.map((e: { id: string }) => e.id));
const unknown = ENGINES.filter((e) => !known.has(e));
if (unknown.length) {
  console.error(`refusing: unknown assistant ids ${unknown.join(", ")}`);
  process.exit(1);
}

const existing = (await store.listSamples()).find((s) => s.name === SAMPLE_NAME);
if (existing) {
  console.log(`Sample "${SAMPLE_NAME}" already exists (${existing.id}) - nothing added`);
  process.exit(0);
}

// Read and check every file before writing anything.
const plans = CATEGORIES.map((cat) => {
  const dir = resolve(ROOT, cat, "walk");
  const seeds = read<Seed[]>(resolve(dir, "cold_seeds_microsoft.json"));
  const engineSeeds = opt<Seed[]>(resolve(dir, "cold_seeds_microsoft.engine.json"));
  const para = read<{ phrasings: Phr[][] }>(resolve(dir, "para_microsoft.json"));
  const paraEngine = opt<{ phrasings: Phr[][] }>(resolve(dir, "para_microsoft.engine.json"));
  const ctx = read<{
    profile: { category: string; audience: string | null; competitors: string[] };
    base: Record<string, unknown>;
    scenarios: { label: string; description: string; journey: unknown }[];
  }>(resolve(dir, "cold_context_microsoft.json"));
  if (seeds.length !== 3) throw new Error(`${cat}: expected 3 questions, found ${seeds.length}`);
  if (para.phrasings.length !== 3 || para.phrasings.some((p) => p.length !== 9))
    throw new Error(`${cat}: expected 3 x 9 paraphrases`);
  if (ctx.scenarios.length !== 1) throw new Error(`${cat}: expected one buyer, found ${ctx.scenarios.length}`);
  return { cat, seeds, engineSeeds, para, paraEngine, ctx };
});

const sample = await store.createSample({ ownerId: null, name: SAMPLE_NAME, brand: BRAND });
console.log(`Sample ${sample.id}: ${SAMPLE_NAME}`);

for (const { cat, seeds, engineSeeds, para, paraEngine, ctx } of plans) {
  const { category, audience, competitors } = ctx.profile;
  const buyer = ctx.scenarios[0];
  const project = await store.createProject({
    name: `${BRAND} - ${category}`,
    brand: BRAND,
    competitors,
    category,
    audience: audience ?? null,
    userId: null,
    reasonTaxonomy: [],
    engineSet: ENGINES,
    moderators: JSON.stringify(ctx.base),
    scenarioJourneys: JSON.stringify({ [buyer.label]: buyer.journey ?? null }),
    kind: "sample",
    sampleId: sample.id,
    searchCap: 0,
  });
  const cells = seeds.map((s, i) => {
    const phr = para.phrasings[i];
    return {
      intent: {
        stage: s.stage,
        layer: LAYER[s.stage] ?? "consideration",
        situation: s.situation,
        angle: s.angle,
        mode: null,
        // instrumentRows derives the type with dictionary alias forms; for
        // these three stages the alias forms never change it (pricing only).
        qtype: questionTypeOf({ stage: s.stage, angle: s.angle, text: s.text }, BRAND, category, {}),
        concern: s.concern ?? null,
        text: humanize(s.text),
      },
      prompts: [{ text: s.text, asker: null as string | null }, ...phr.map((p) => ({ text: p.text, asker: p.asker || null }))].map(
        ({ text, asker }) => ({
          text: humanize(text),
          theme: (namesAnyBrand(text, BRAND, competitors) ? "branded" : s.stage) as never,
          asker,
        })
      ),
    };
  });
  await store.replaceInstrument(project.id, { reset: null, cells });
  const decision = {
    version: 1,
    product: "sample",
    base: { offered: ctx.base, decided: ctx.base },
    rooms: {
      offered: [{ label: buyer.label, description: buyer.description }],
      reserve: [],
      decided: [{ label: buyer.label, description: buyer.description, journey: buyer.journey ?? null, how: "offered" }],
      off: [],
    },
    stages: { recommended: seeds.map((s) => s.stage), kept: seeds.map((s) => s.stage), stageRooms: null },
    valueLines: { recommended: null, decided: {} },
    worries: null,
    cells: seeds.map((s, i) => {
      const engineSeed = engineSeeds?.[i]?.text ?? null;
      const decidedP = para.phrasings[i];
      const offeredP = (paraEngine?.phrasings[i] ?? decidedP).map((p) => p.text);
      return {
        stage: s.stage,
        situation: s.situation,
        angle: s.angle,
        concern: s.concern ?? null,
        seed: {
          offered: engineSeed,
          decided: s.text,
          how: engineSeed == null || engineSeed.trim() === s.text.trim() ? "offered" : "edited",
        },
        paraphrases: {
          offered: offeredP,
          decided: decidedP.map((p, j) => ({ text: p.text, asker: p.asker || null, offered: offeredP[j] ?? null })),
          dropped: [],
          edited: decidedP.filter((p, j) => offeredP[j] != null && offeredP[j].trim() !== p.text.trim()).length,
        },
      };
    }),
  };
  await store.setSetupDecision(project.id, JSON.stringify(decision));
  const edited = decision.cells.filter((c) => c.seed.how === "edited").length;
  console.log(`  ${cat}: ${project.id}  ${category}  buyer "${buyer.label}"  3 questions, 30 wordings, ${edited} seed(s) hand-edited`);
}
console.log("done - no run created, no model called");
process.exit(0);
