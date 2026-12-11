/**
 * Create a Scan with groups and paired prompts from a JSON spec (2026-12-11).
 *
 *   npx tsx scripts/load_scan_groups.mts <sqlite path> <spec.json>
 *
 * Local sqlite only: refuses to run when DATABASE_URL is set, and never writes to the test copy itself. No run is
 * created and no model is called (every model key is blanked, the dictionary is written bare). When the sqlite path
 * does not exist it is created as a copy of the test copy (data/dashboard_fixture.db). Refuses when a Scan of that name
 * already exists in the file.
 *
 * Spec shape:
 *   { name, brand, category, competitors: [..], engines: [..], searchCap: number | null, audience?,
 *     assets: [{ name, forms: [..] }], ownSites: [..],
 *     level2: [{ name }],
 *     groups: [{ name, parent? }],
 *     pairs: [{ group, situation, situationWordings: [text | { text, asker? }],
 *               questions: [{ label, text, kind?, wordings?: [text], closing?, closingWordings?: [text] }] }],
 *     prompts: [{ seed, kind, wordings?: [text | { text, asker? }], repeats?, group?, label? }] }
 * A question's kind defaults to the shape rule (kindByRule on the question alone); the loader stops when the rule
 * cannot decide and no kind is given. Wordings are the customer's own (origin "customer"). A question's `wordings` and
 * `closingWordings` are matched one to one with the situation's wordings (same count, same order); `closing` is a line
 * kept word for word after the question (2026-12-11, scan_pair_text.ts).
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const [target, specPath] = process.argv.slice(2);
if (!target || !specPath) {
  console.error("usage: npx tsx scripts/load_scan_groups.mts <sqlite path> <spec.json>");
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
type W = string | { text: string; asker?: string | null };
interface Spec {
  name: string;
  brand: string;
  category: string;
  competitors?: string[];
  audience?: string | null;
  engines: string[];
  searchCap?: number | null;
  assets?: { name: string; forms?: string[] }[];
  ownSites?: string[];
  level2?: { name: string }[];
  groups?: { name: string; parent?: string | null }[];
  pairs?: { group: string; situation: string; situationWordings?: W[]; questions: { label: string; text: string; kind?: string; wordings?: string[]; closing?: string | null; closingWordings?: string[] }[] }[];
  prompts?: { seed: string; kind: string; wordings?: W[]; repeats?: number | null; group?: string | null; label?: string | null }[];
}
const spec = JSON.parse(fs.readFileSync(path.resolve(specPath), "utf8")) as Spec;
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

if ((await store.listProjects()).some((p: { name: string; kind: string }) => p.name === spec.name && p.kind === "scan")) {
  console.error(`refused: a Scan named "${spec.name}" already exists in ${dbPath}`);
  process.exit(1);
}
for (const e of spec.engines) if (!getEngine(e) || getEngine(e)!.successor) throw new Error(`engine ${e} is not a current registry id`);

const KINDS = new Set(["scan_choice", "scan_find", "scan_term"]);
const wording = (w: W) => (typeof w === "string" ? { text: w, asker: null } : { text: w.text, asker: w.asker ?? null });
const kindOf = (text: string, given: string | undefined, where: string, allowTerm: boolean) => {
  const k = given ?? kindByRule(text);
  if (!k) throw new Error(`${where}: the shape rule cannot tell the kind of "${text}" - give a kind`);
  if (!KINDS.has(k) || (!allowTerm && k === "scan_term")) throw new Error(`${where}: kind "${k}" is not allowed here`);
  return k as "scan_choice" | "scan_find" | "scan_term";
};

const pairs = (spec.pairs ?? []).map((p, i) => ({
  group: p.group,
  situation: p.situation,
  situationWordings: (p.situationWordings ?? []).map(wording),
  origin: "customer" as const,
  questions: p.questions.map((q) => {
    const kind = kindOf(q.text, q.kind, `pair ${i + 1}`, false) as "scan_choice" | "scan_find";
    return {
      label: q.label,
      text: q.text,
      kind,
      kindSuggested: kindByRule(q.text),
      ...(q.wordings?.length ? { wordings: q.wordings } : {}),
      ...(q.closing ? { closing: q.closing } : {}),
      ...(q.closingWordings?.length ? { closingWordings: q.closingWordings } : {}),
    };
  }),
}));
const prompts = (spec.prompts ?? []).map((p, i) => {
  const kind = kindOf(p.seed, p.kind, `prompt ${i + 1}`, true);
  return {
    seed: p.seed,
    kind,
    kindSuggested: kindByRule(p.seed),
    origin: "customer" as const,
    wordings: kind === "scan_term" ? [] : (p.wordings ?? []).map(wording),
    repeats: kind === "scan_term" ? p.repeats ?? null : null,
    group: p.group ?? null,
    label: p.label ?? null,
  };
});

const project = await create.createScan({
  name: spec.name,
  brand: spec.brand,
  category: spec.category,
  competitors: spec.competitors ?? [],
  audience: spec.audience ?? null,
  userId: null,
  engines: spec.engines,
  searchCap: spec.searchCap ?? null,
  prompts,
  pairs,
  groups: spec.groups ?? [],
  level2: spec.level2 ?? [],
  assets: (spec.assets ?? []).map((a) => ({ name: a.name, forms: a.forms ?? [] })),
  ownSites: spec.ownSites ?? [],
  dictionary: create.bareDictionary,
});
const ps = await store.listPrompts(project.id);
const intents = await store.listIntents(project.id);
const perEngine = ps.reduce((s: number, p: { repeats?: number | null }) => s + (p.repeats ?? 1), 0);
const record = JSON.parse((await store.getSetupDecision(project.id)) ?? "{}");
console.log(`created Scan ${project.id} "${spec.name}" in ${dbPath}`);
console.log(`  ${intents.length} prompt families, ${ps.length} prompts, ${perEngine} answers per assistant x ${spec.engines.length} assistants = ${perEngine * spec.engines.length} answers planned`);
console.log(`  setup record version ${record.version}, ${(record.groups ?? []).length} groups, runs ${(await store.listRuns(project.id)).length}`);
