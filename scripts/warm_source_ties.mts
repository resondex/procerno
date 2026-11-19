/**
 * Where each answer's text points to its sources (source_ties_run.ts), on the run each tracker's dashboard shows:
 * read once from the cited answers' bodies and saved as one row per run, which the Data page reads. Hand-run from the
 * repo root:
 *
 *   npx tsx scripts/warm_source_ties.mts --dry            # every un-archived tracker with a codes source: counts only
 *   npx tsx scripts/warm_source_ties.mts --dry Jira       # trackers whose brand contains an argument
 *   npx tsx scripts/warm_source_ties.mts Jira Netflix     # writes the rows
 *
 * No model, no spend: the cost is one read of the cited answers' bodies per run. A live run writes the row only when
 * it is absent or changed, and that re-keys the Data page's workbench view once.
 *
 * --dry reads the bodies and builds the row in memory, writes nothing, and prints per tracker: cited answers, tie
 * styles, rules located, and the row's size.
 *
 * Env: .env.local fills only variables not already set, so a fixture run blanks DATABASE_URL and the keys on the
 * command line, e.g.
 *   DATABASE_URL= OPENAI_API_KEY= SQLITE_PATH=data/dashboard_fixture.db npx tsx scripts/warm_source_ties.mts --dry
 */
import fs from "node:fs";

if (fs.existsSync(process.cwd() + "/.env.local"))
  for (const line of fs.readFileSync(process.cwd() + "/.env.local", "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
process.env.RUN_COLLECT_ONLY = "1"; // belt and braces: this script codes nothing

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const filters = args.filter((a) => !a.startsWith("--")).map((s) => s.toLowerCase());

const { store } = await import(process.cwd() + "/src/lib/store/index.ts");
const { dashboardRun } = await import(process.cwd() + "/src/lib/engine/prompt_health.ts");
const ties = await import(process.cwd() + "/src/lib/engine/source_ties_run.ts");

console.log(`store: ${process.env.DATABASE_URL ? "POSTGRES (prod)" : `sqlite ${process.env.SQLITE_PATH ?? "(default)"}`} · ${dry ? "DRY - writes nothing" : "LIVE - writes the rows (no model, no spend)"}`);

const projects = (await store.listProjects()).filter(
  (p: { brand: string; archived_at?: string | null }) => !p.archived_at && (filters.length === 0 || filters.some((f) => p.brand.toLowerCase().includes(f)))
);
if (projects.length === 0) console.log("no un-archived tracker matches");

for (const project of projects) {
  if (!(await store.getCodesSource(project.id))) continue;
  const run = await dashboardRun(project.id);
  if (!run) {
    console.log(`${project.brand}: no coded run`);
    continue;
  }
  const t0 = Date.now();
  const r = dry ? await ties.computeRunTies(run, project, { dry: true }) : await ties.prewarmSourceTies(run, project);
  if (!r) continue;
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (!dry) {
    console.log(`${project.brand} (run ${String(run.id).slice(0, 8)}): ${r.wrote ? `${r.read} cited answers read, row written` : "already saved"} (${secs}s)`);
    continue;
  }
  const row = r.row!;
  const style = [0, 0, 0];
  let rules = 0;
  let located = 0;
  for (const a of Object.values(row.answers) as { s: number; r: unknown[] }[]) {
    style[a.s]++;
    if (a.s === 0) continue;
    rules += a.r.length;
    located += a.r.filter(Boolean).length;
  }
  console.log(
    `${project.brand} (run ${String(run.id).slice(0, 8)}): ${r.answers} cited answers, ${r.read} read; marks ${style[1]}, links ${style[2]}, none ${style[0]}; ` +
      `rules on readable answers ${rules}, located ${located}; row ${(JSON.stringify(row).length / 1024).toFixed(0)} KB (${secs}s)`
  );
}
process.exit(0);
