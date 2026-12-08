/**
 * Load Microsoft's Part B as ONE Scan (2026-12-07, SCAN spec section 1): "Microsoft - Source Attribution".
 *
 *   npx tsx scripts/load_ms_scan.mts <sqlite path>          e.g. data/sample_scan_demo.db
 *
 * Local sqlite only: refuses to run when DATABASE_URL is set. No run is created and no model is called (every model
 * key is blanked, the dictionary is written bare). When the path does not exist it is created as a copy of the test
 * copy (data/dashboard_fixture.db); when it exists it is opened as is (the Sample loader writes into the same file).
 * Refuses when a Scan of that name already exists in the file.
 *
 * Source: ~/Documents/procerno_eval/microsoft_setup_2026-12-07/sample_b/walk/ - the seven "where can I find"
 * questions (para_microsoft.json: each seed and its nine wordings, the five hand edits included, the engine's
 * original kept as engineText where the file carries it), plus the seven short terms, asked five times each. All
 * fourteen are the customer's own prompts.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const target = process.argv[2];
if (!target) {
  console.error("usage: npx tsx scripts/load_ms_scan.mts <sqlite path>");
  process.exit(2);
}
if (process.env.DATABASE_URL) {
  console.error("refused: DATABASE_URL is set - this loader writes to a local sqlite file only");
  process.exit(2);
}
const dbPath = path.resolve(target);
const fixture = path.join(ROOT, "data/dashboard_fixture.db");
if (dbPath === fixture) {
  console.error("refused: never write to the test copy itself - give a copy's path");
  process.exit(2);
}
if (!fs.existsSync(dbPath)) {
  fs.copyFileSync(fixture, dbPath);
  console.log(`created ${dbPath} as a copy of the test copy`);
}
process.env.DATABASE_URL = "";
process.env.SQLITE_PATH = dbPath;
for (const k of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "XAI_API_KEY", "PERPLEXITY_API_KEY", "FIREWORKS_API_KEY"]) process.env[k] = "";

const { store } = await import(ROOT + "/src/lib/store/index.ts");
const create = await import(ROOT + "/src/lib/engine/scan_create.ts");
const { kindByRule } = await import(ROOT + "/src/lib/engine/prompt_kind.ts");
const { getEngine } = await import(ROOT + "/src/lib/engine/providers.ts");

const NAME = "Microsoft - Source Attribution";
if ((await store.listProjects()).some((p: { name: string; kind: string }) => p.name === NAME && p.kind === "scan")) {
  console.error(`refused: a Scan named "${NAME}" already exists in ${dbPath}`);
  process.exit(1);
}

const WALK = path.join(os.homedir(), "Documents/procerno_eval/microsoft_setup_2026-12-07/sample_b/walk");
const para = JSON.parse(fs.readFileSync(path.join(WALK, "para_microsoft.json"), "utf8")) as {
  cells: { text: string }[];
  phrasings: { text: string; asker?: string; engineText?: string; edited?: boolean }[][];
};
const context = JSON.parse(fs.readFileSync(path.join(WALK, "cold_context_microsoft.json"), "utf8")) as {
  profile: { category: string; audience: string; competitors: string[] };
};

const TERMS = [
  "AI ROI measurement",
  "AI agents for operations",
  "AI workforce reskilling",
  "AI for B2B marketing",
  "AI supply chain resilience",
  "Enterprise AI strategy",
  "AI growth opportunities",
];
const ENGINES = ["gpt-6-luna-search", "gpt-6-sol-search", "claude-sonnet-5-search", "claude-opus-5-5-search", "gemini-pro-latest", "gemini-3.6-flash", "grok-4.6", "sonar-pro", "sonar"];
for (const e of ENGINES) if (!getEngine(e) || getEngine(e)!.successor) throw new Error(`engine ${e} is not a current registry id`);
if (para.cells.length !== 7 || para.phrasings.length !== 7) throw new Error("expected seven questions in the walk file");

const prompts = [
  ...para.cells.map((c, i) => ({
    seed: c.text,
    kind: "scan_find" as const,
    kindSuggested: kindByRule(c.text),
    origin: "customer" as const,
    wordings: para.phrasings[i].map((w) => ({
      text: w.text,
      asker: w.asker ?? null,
      ...(w.engineText !== undefined ? { engineText: w.engineText } : {}),
      ...(w.edited ? { edited: true } : {}),
    })),
  })),
  ...TERMS.map((t) => ({ seed: t, kind: "scan_term" as const, kindSuggested: kindByRule(t), origin: "customer" as const, repeats: 5 })),
];

const project = await create.createScan({
  name: NAME,
  brand: "Microsoft",
  category: context.profile.category,
  competitors: context.profile.competitors,
  audience: context.profile.audience,
  userId: null,
  engines: ENGINES,
  searchCap: 0,
  prompts,
  assets: [
    { name: "Work Trend Index", forms: [] },
    { name: "IDC study", forms: [] },
  ],
  ownSites: [],
  dictionary: create.bareDictionary,
});
const ps = await store.listPrompts(project.id);
const intents = await store.listIntents(project.id);
const perEngine = ps.reduce((s: number, p: { repeats?: number | null }) => s + (p.repeats ?? 1), 0);
console.log(`created Scan ${project.id} "${NAME}" in ${dbPath}`);
console.log(`  ${intents.length} prompt families, ${ps.length} prompts, ${perEngine} answers per assistant x ${ENGINES.length} assistants = ${perEngine * ENGINES.length} answers planned`);
console.log(`  kind ${project.kind}, search cap ${project.search_cap} (no cap), runs ${(await store.listRuns(project.id)).length}`);
const edited = prompts.flatMap((p) => ("wordings" in p ? p.wordings : [])).filter((w) => w.edited).length;
console.log(`  ${edited} hand-edited wordings kept with the engine's original; pieces: ${(await store.getOwnAssets(project.id)) ?? "none"}`);
