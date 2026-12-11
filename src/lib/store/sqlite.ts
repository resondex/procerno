import type Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import type {
  AnswerLabel,
  CodingAssignment,
  DictionaryEntry,
  Framing,
  HumanCode,
  Intent,
  Org,
  OrgMember,
  Project,
  Prompt,
  PromptFlagRow,
  Run,
  ResponseRow,
  ResponseMetaRow,
  ResponseStatsRow,
  MentionRow,
  Sample,
  SetupDraft,
  Store,
  SearchPage,
  CitedPassage,
} from "../types";
import { codingColumns } from "../coding_columns";
import {
  CITED_PASSAGE_COLUMNS,
  SEARCH_PAGE_COLUMNS,
  citedPassageRows,
  groupCitedPassages,
  groupSearchPages,
  searchPageRows,
  type CitedPassageRow,
  type SearchPageRow,
} from "../search_capture";
import { ANSWER_CODE_COLUMNS, ANSWER_CODE_DDL, answerCodesFromRow, answerCodesToRow } from "../answer_codes";
import { matchKey } from "../brand_key";

// SQLITE_PATH points the local store at another file (the dashboard
// fixture, 2026-10-27); default is data/answerpoll.db under the cwd.
const DB_PATH = process.env.SQLITE_PATH || path.join(process.cwd(), "data", "answerpoll.db");
const DB_DIR = path.dirname(DB_PATH);

declare global {
  // eslint-disable-next-line no-var
  var __procerno_db: Database.Database | undefined;
}

function createDb(): Database.Database {
  fs.mkdirSync(DB_DIR, { recursive: true });
  // Loaded lazily: prod runs on Postgres, and next.config.ts keeps the native
  // add-on out of the deployed functions, so a top-level import would crash.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const BetterSqlite = require("better-sqlite3") as typeof Database;
  const db = new BetterSqlite(DB_PATH);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      brand TEXT NOT NULL,
      competitors TEXT NOT NULL,
      category TEXT NOT NULL,
      audience TEXT,
      schedule TEXT NOT NULL DEFAULT 'none',
      user_id TEXT,
      reason_taxonomy TEXT NOT NULL DEFAULT '[]',
      taxonomy_proposal TEXT,
      taxonomy_status TEXT NOT NULL DEFAULT 'pending',
      taxonomy_original TEXT,
      taxonomy_decision TEXT,
      dictionary_status TEXT NOT NULL DEFAULT 'pending',
      brand_observations TEXT,
      engine_set TEXT NOT NULL DEFAULT '[]',
      org_id TEXT,
      dictionary_version INTEGER NOT NULL DEFAULT 1,
      analysis_decision TEXT,
      matchup_queue TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS dictionary_entries (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      canonical TEXT NOT NULL,
      aliases TEXT NOT NULL DEFAULT '[]',
      display_name TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      confirmed_aliases TEXT NOT NULL DEFAULT '[]',
      parent TEXT,
      role TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS user_plans (
      user_id TEXT PRIMARY KEY,
      plan TEXT NOT NULL DEFAULT 'free'
    );
    CREATE TABLE IF NOT EXISTS llm_cache (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      brand TEXT,
      category TEXT,
      source TEXT,
      project_id TEXT
    );
    CREATE TABLE IF NOT EXISTS setup_drafts (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      brand TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      competitors TEXT NOT NULL DEFAULT '[]',
      audience TEXT,
      prompts TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS prompts (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      text TEXT NOT NULL,
      theme TEXT NOT NULL,
      flagged INTEGER NOT NULL DEFAULT 0,
      flag_reason TEXT,
      suggested_alternatives TEXT NOT NULL DEFAULT '[]',
      retired INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      model TEXT NOT NULL,
      models TEXT NOT NULL DEFAULT '[]',
      repeats INTEGER NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS responses (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES runs(id),
      prompt_id TEXT NOT NULL REFERENCES prompts(id),
      repeat_idx INTEGER NOT NULL,
      model TEXT,
      finish_reason TEXT,
      citations TEXT,
      coder_model TEXT,
      search_count INTEGER,
      text TEXT NOT NULL,
      top_pick_brand TEXT,
      outcome TEXT,
      reason_codes TEXT,
      clarification_requested INTEGER,
      gives_recommendation INTEGER,
      includes_prices INTEGER,
      includes_specs INTEGER,
      total_recommendations INTEGER,
      focus_quote TEXT,
      focus_interpretation TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS orgs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS org_members (
      org_id TEXT NOT NULL REFERENCES orgs(id),
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (org_id, email)
    );
    CREATE TABLE IF NOT EXISTS staff_users (
      email TEXT PRIMARY KEY
    );
    CREATE TABLE IF NOT EXISTS mentions (
      id TEXT PRIMARY KEY,
      response_id TEXT NOT NULL REFERENCES responses(id),
      brand TEXT NOT NULL,
      brand_norm TEXT NOT NULL,
      rank INTEGER NOT NULL,
      framing TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_prompts_project ON prompts(project_id);
    CREATE INDEX IF NOT EXISTS idx_runs_project ON runs(project_id);
    CREATE INDEX IF NOT EXISTS idx_responses_run ON responses(run_id);
    CREATE INDEX IF NOT EXISTS idx_mentions_response ON mentions(response_id);
    CREATE TABLE IF NOT EXISTS answer_codes (
      ${ANSWER_CODE_DDL},
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (response_id, source)
    );
    CREATE INDEX IF NOT EXISTS idx_answer_codes_run ON answer_codes(run_id, source);
  `);
  // Databases created before these columns existed need the ALTERs.
  const intentCols = db.prepare("PRAGMA table_info(intents)").all() as { name: string }[];
  if (intentCols.length > 0 && !intentCols.some((c) => c.name === "mode")) {
    db.exec("ALTER TABLE intents ADD COLUMN mode TEXT");
  }
  if (intentCols.length > 0 && !intentCols.some((c) => c.name === "qtype")) {
    db.exec("ALTER TABLE intents ADD COLUMN qtype TEXT");
  }
  if (intentCols.length > 0 && !intentCols.some((c) => c.name === "concern")) {
    db.exec("ALTER TABLE intents ADD COLUMN concern TEXT");
  }
  const promptColsForAsker = db.prepare("PRAGMA table_info(prompts)").all() as { name: string }[];
  if (!promptColsForAsker.some((c) => c.name === "asker")) {
    db.exec("ALTER TABLE prompts ADD COLUMN asker TEXT");
  }
  const respTokenCols = db.prepare("PRAGMA table_info(responses)").all() as { name: string }[];
  for (const col of ["input_tokens", "output_tokens"]) {
    if (!respTokenCols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE responses ADD COLUMN ${col} INTEGER`);
    }
  }
  if (!respTokenCols.some((c) => c.name === "coder_usage")) {
    db.exec("ALTER TABLE responses ADD COLUMN coder_usage TEXT");
  }
  db.exec(`CREATE TABLE IF NOT EXISTS cost_log (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    run_id TEXT,
    purpose TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    searches INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
      rnd INTEGER NOT NULL DEFAULT 0
    )`);
  db.exec("CREATE INDEX IF NOT EXISTS cost_log_project ON cost_log(project_id)");
  const cacheCols = db.prepare("PRAGMA table_info(llm_cache)").all() as { name: string }[];
  for (const col of ["brand", "category", "source", "project_id"]) {
    if (!cacheCols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE llm_cache ADD COLUMN ${col} TEXT`);
    }
  }
  const draftCols = db.prepare("PRAGMA table_info(setup_drafts)").all() as { name: string }[];
  if (!draftCols.some((c) => c.name === "wizard")) {
    db.exec("ALTER TABLE setup_drafts ADD COLUMN wizard TEXT");
  }
  const cols = db.prepare("PRAGMA table_info(projects)").all() as {
    name: string;
  }[];
  if (!cols.some((c) => c.name === "schedule")) {
    db.exec(
      "ALTER TABLE projects ADD COLUMN schedule TEXT NOT NULL DEFAULT 'none'"
    );
  }
  if (!cols.some((c) => c.name === "user_id")) {
    db.exec("ALTER TABLE projects ADD COLUMN user_id TEXT");
  }
  if (!cols.some((c) => c.name === "org_id")) {
    db.exec("ALTER TABLE projects ADD COLUMN org_id TEXT");
  }
  if (!cols.some((c) => c.name === "evidence_drawer")) {
    db.exec(
      "ALTER TABLE projects ADD COLUMN evidence_drawer INTEGER NOT NULL DEFAULT 1"
    );
  }
  if (!cols.some((c) => c.name === "human_override")) {
    db.exec(
      "ALTER TABLE projects ADD COLUMN human_override INTEGER NOT NULL DEFAULT 0"
    );
  }
  if (!cols.some((c) => c.name === "moderators")) {
    db.exec("ALTER TABLE projects ADD COLUMN moderators TEXT");
  }
  if (!cols.some((c) => c.name === "scenario_journeys")) {
    db.exec("ALTER TABLE projects ADD COLUMN scenario_journeys TEXT");
  }
  if (!cols.some((c) => c.name === "instrument_version")) {
    db.exec(
      "ALTER TABLE projects ADD COLUMN instrument_version INTEGER NOT NULL DEFAULT 0"
    );
  }
  if (!cols.some((c) => c.name === "archived_at")) {
    db.exec("ALTER TABLE projects ADD COLUMN archived_at TEXT");
  }
  const promptColsForIntent = db.prepare("PRAGMA table_info(prompts)").all() as { name: string }[];
  if (!promptColsForIntent.some((c) => c.name === "intent_id")) {
    db.exec("ALTER TABLE prompts ADD COLUMN intent_id TEXT");
  }
  db.exec(`CREATE TABLE IF NOT EXISTS intents (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    stage TEXT NOT NULL,
    layer TEXT NOT NULL,
    situation TEXT,
    angle TEXT NOT NULL,
    mode TEXT,
    qtype TEXT,
    concern TEXT,
    text TEXT NOT NULL
  )`);
  db.exec("CREATE INDEX IF NOT EXISTS idx_intents_project ON intents (project_id)");
  try {
    db.exec("ALTER TABLE runs ADD COLUMN pipeline TEXT NOT NULL DEFAULT 'live'");
  } catch {
    /* exists */
  }
  db.exec(`CREATE TABLE IF NOT EXISTS run_batches (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    vendor TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    provider_batch_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'submitted',
    manifest TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS setup_feedback (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    email TEXT,
    category TEXT NOT NULL,
    audience TEXT,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS answer_labels (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    response_id TEXT NOT NULL,
    metric TEXT NOT NULL,
    brand_norm TEXT NOT NULL,
    brand TEXT NOT NULL,
    verdict INTEGER NOT NULL,
    labeled_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (response_id, metric, brand_norm)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS coding_assignments (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    name TEXT NOT NULL,
    metric TEXT NOT NULL,
    items TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_codings_project ON coding_assignments (project_id)"
  );
  db.exec(`CREATE TABLE IF NOT EXISTS human_codes (
    id TEXT PRIMARY KEY,
    assignment_id TEXT NOT NULL,
    response_id TEXT NOT NULL,
    metric TEXT NOT NULL,
    brand_norm TEXT NOT NULL,
    brand TEXT NOT NULL,
    verdict INTEGER NOT NULL,
    coder TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (assignment_id, response_id, metric, brand_norm, coder)
  )`);
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_human_codes_assignment ON human_codes (assignment_id)"
  );
  if (!cols.some((c) => c.name === "engine_set")) {
    db.exec(
      "ALTER TABLE projects ADD COLUMN engine_set TEXT NOT NULL DEFAULT '[]'"
    );
  }
  if (!cols.some((c) => c.name === "taxonomy_status")) {
    db.exec("ALTER TABLE projects ADD COLUMN taxonomy_proposal TEXT");
    db.exec(
      "ALTER TABLE projects ADD COLUMN taxonomy_status TEXT NOT NULL DEFAULT 'pending'"
    );
  }
  if (!cols.some((c) => c.name === "taxonomy_decision")) {
    db.exec("ALTER TABLE projects ADD COLUMN taxonomy_original TEXT");
    db.exec("ALTER TABLE projects ADD COLUMN taxonomy_decision TEXT");
  }
  if (!cols.some((c) => c.name === "worry_decision")) {
    db.exec("ALTER TABLE projects ADD COLUMN worry_decision TEXT");
  }
  if (!cols.some((c) => c.name === "setup_decision")) {
    db.exec("ALTER TABLE projects ADD COLUMN setup_decision TEXT");
  }
  if (!cols.some((c) => c.name === "dictionary_decision")) {
    db.exec("ALTER TABLE projects ADD COLUMN dictionary_decision TEXT");
  }
  if (!cols.some((c) => c.name === "codes_source")) {
    db.exec("ALTER TABLE projects ADD COLUMN codes_source TEXT");
  }
  if (!cols.some((c) => c.name === "code_groups")) {
    db.exec("ALTER TABLE projects ADD COLUMN code_groups TEXT");
  }
  if (!cols.some((c) => c.name === "site_owners")) {
    db.exec("ALTER TABLE projects ADD COLUMN site_owners TEXT");
  }
  // projects.site_types (2026-12-10): the site types a person entered in the Sites tab (lib/site_types.ts).
  if (!cols.some((c) => c.name === "site_types")) {
    db.exec("ALTER TABLE projects ADD COLUMN site_types TEXT");
  }
  if (!cols.some((c) => c.name === "reasons_adapter")) {
    db.exec("ALTER TABLE projects ADD COLUMN reasons_adapter TEXT");
  }
  if (!cols.some((c) => c.name === "coder_inputs")) {
    db.exec("ALTER TABLE projects ADD COLUMN coder_inputs TEXT");
  }
  // projects.analysis_decision (2026-11-03): the analysis tier's portfolio
  // record (suggested vs decided triage per position). The CREATE above
  // carries it for fresh databases; this adds it to existing ones.
  if (!cols.some((c) => c.name === "analysis_decision")) {
    db.exec("ALTER TABLE projects ADD COLUMN analysis_decision TEXT");
  }
  // projects.matchup_queue (2026-11-13): the "Ask this matchup" queue.
  if (!cols.some((c) => c.name === "matchup_queue")) {
    db.exec("ALTER TABLE projects ADD COLUMN matchup_queue TEXT");
  }
  if (!cols.some((c) => c.name === "dictionary_status")) {
    db.exec(
      "ALTER TABLE projects ADD COLUMN dictionary_status TEXT NOT NULL DEFAULT 'pending'"
    );
  }
  if (!cols.some((c) => c.name === "brand_observations")) {
    db.exec("ALTER TABLE projects ADD COLUMN brand_observations TEXT");
  }
  if (!cols.some((c) => c.name === "reason_taxonomy")) {
    db.exec(
      "ALTER TABLE projects ADD COLUMN reason_taxonomy TEXT NOT NULL DEFAULT '[]'"
    );
    db.exec(
      "ALTER TABLE projects ADD COLUMN dictionary_version INTEGER NOT NULL DEFAULT 1"
    );
  }
  const costCols = db.prepare("PRAGMA table_info(cost_log)").all() as {
    name: string;
  }[];
  if (costCols.length > 0 && !costCols.some((c) => c.name === "rnd")) {
    db.exec("ALTER TABLE cost_log ADD COLUMN rnd INTEGER NOT NULL DEFAULT 0");
  }
  if (!costCols.some((c) => c.name === "setup_id")) {
    db.exec("ALTER TABLE cost_log ADD COLUMN setup_id TEXT");
  }
  for (const [col, ddl] of [
    ["engine", "TEXT"],
    ["batch", "INTEGER NOT NULL DEFAULT 0"],
    ["cached_input_tokens", "INTEGER NOT NULL DEFAULT 0"],
    ["cache_write_tokens", "INTEGER NOT NULL DEFAULT 0"],
    ["vendor_cost_usd", "REAL"],
    ["cost_usd", "REAL"],
    ["usage_raw", "TEXT"],
  ] as const) {
    if (!costCols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE cost_log ADD COLUMN ${col} ${ddl}`);
    }
  }
  const dictCols = db.prepare("PRAGMA table_info(dictionary_entries)").all() as {
    name: string;
  }[];
  if (dictCols.length > 0 && !dictCols.some((c) => c.name === "display_name")) {
    db.exec("ALTER TABLE dictionary_entries ADD COLUMN display_name TEXT");
  }
  if (
    dictCols.length > 0 &&
    !dictCols.some((c) => c.name === "confirmed_aliases")
  ) {
    db.exec(
      "ALTER TABLE dictionary_entries ADD COLUMN confirmed_aliases TEXT NOT NULL DEFAULT '[]'"
    );
  }
  if (dictCols.length > 0 && !dictCols.some((c) => c.name === "parent")) {
    db.exec("ALTER TABLE dictionary_entries ADD COLUMN parent TEXT");
  }
  if (dictCols.length > 0 && !dictCols.some((c) => c.name === "role")) {
    db.exec("ALTER TABLE dictionary_entries ADD COLUMN role TEXT");
  }
  if (dictCols.length > 0 && !dictCols.some((c) => c.name === "analyzed")) {
    db.exec("ALTER TABLE dictionary_entries ADD COLUMN analyzed INTEGER");
  }
  const promptCols = db.prepare("PRAGMA table_info(prompts)").all() as {
    name: string;
  }[];
  if (!promptCols.some((c) => c.name === "flagged")) {
    for (const ddl of [
      "ALTER TABLE prompts ADD COLUMN flagged INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE prompts ADD COLUMN flag_reason TEXT",
      "ALTER TABLE prompts ADD COLUMN suggested_alternatives TEXT NOT NULL DEFAULT '[]'",
      "ALTER TABLE prompts ADD COLUMN retired INTEGER NOT NULL DEFAULT 0",
    ]) {
      db.exec(ddl);
    }
  }
  // Staged replacement wordings (2026-11-11, the question check's first-wave
  // review): staged prompts and replaced prompts are hidden from every
  // response / code listing (HIDDEN_PROMPTS below).
  for (const [col, ddl] of [
    ["staged", "INTEGER NOT NULL DEFAULT 0"],
    ["replaces", "TEXT"],
    ["replaced_by", "TEXT"],
  ] as const) {
    if (!promptCols.some((c) => c.name === col)) db.exec(`ALTER TABLE prompts ADD COLUMN ${col} ${ddl}`);
  }
  // The question check's flag log (2026-11-11): one row per (run, prompt).
  db.exec(`CREATE TABLE IF NOT EXISTS prompt_flags (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    prompt_id TEXT NOT NULL,
    intent_id TEXT,
    stage TEXT,
    kind TEXT NOT NULL,
    prompt_text TEXT NOT NULL,
    rate REAL,
    siblings_rate REAL,
    answers INTEGER,
    reason TEXT,
    examples TEXT,
    suggested_text TEXT,
    suggestion_meta TEXT,
    staged_prompt_id TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    resolved_at TEXT,
    resolved_text TEXT,
    UNIQUE (run_id, prompt_id)
  )`);
  db.exec("CREATE INDEX IF NOT EXISTS idx_prompt_flags_project ON prompt_flags(project_id)");
  const respCols = db.prepare("PRAGMA table_info(responses)").all() as {
    name: string;
  }[];
  if (!respCols.some((c) => c.name === "top_pick_brand")) {
    for (const ddl of [
      "ALTER TABLE responses ADD COLUMN top_pick_brand TEXT",
      "ALTER TABLE responses ADD COLUMN outcome TEXT",
      "ALTER TABLE responses ADD COLUMN reason_codes TEXT",
      "ALTER TABLE responses ADD COLUMN clarification_requested INTEGER",
      "ALTER TABLE responses ADD COLUMN gives_recommendation INTEGER",
      "ALTER TABLE responses ADD COLUMN includes_prices INTEGER",
      "ALTER TABLE responses ADD COLUMN includes_specs INTEGER",
      "ALTER TABLE responses ADD COLUMN total_recommendations INTEGER",
      "ALTER TABLE responses ADD COLUMN focus_quote TEXT",
      "ALTER TABLE responses ADD COLUMN focus_interpretation TEXT",
    ]) {
      db.exec(ddl);
    }
  }
  // Multi-engine: a task is prompt × repeat × ENGINE. Backfill the model on
  // pre-multi-engine rows from their run, then key the index on it.
  if (!respCols.some((c) => c.name === "finish_reason")) {
    db.exec("ALTER TABLE responses ADD COLUMN finish_reason TEXT");
  }
  if (!respCols.some((c) => c.name === "citations")) {
    db.exec("ALTER TABLE responses ADD COLUMN citations TEXT");
  }
  if (!respCols.some((c) => c.name === "coder_model")) {
    db.exec("ALTER TABLE responses ADD COLUMN coder_model TEXT");
  }
  if (!respCols.some((c) => c.name === "search_count")) {
    db.exec("ALTER TABLE responses ADD COLUMN search_count INTEGER");
  }
  if (!respCols.some((c) => c.name === "discovery_codes")) {
    db.exec("ALTER TABLE responses ADD COLUMN discovery_codes TEXT");
    db.exec("ALTER TABLE responses ADD COLUMN discovery_brands TEXT");
  }
  if (!respCols.some((c) => c.name === "model")) {
    db.exec("ALTER TABLE responses ADD COLUMN model TEXT");
    db.exec(
      "UPDATE responses SET model = (SELECT model FROM runs WHERE runs.id = responses.run_id) WHERE model IS NULL"
    );
  }
  const runCols = db.prepare("PRAGMA table_info(runs)").all() as {
    name: string;
  }[];
  if (!runCols.some((c) => c.name === "models")) {
    db.exec("ALTER TABLE runs ADD COLUMN models TEXT NOT NULL DEFAULT '[]'");
  }
  // Per-surface cadence (2026-10-01): JSON array of the surfaces a run
  // carried; NULL on earlier runs = every surface.
  if (!runCols.some((c) => c.name === "surfaces")) {
    db.exec("ALTER TABLE runs ADD COLUMN surfaces TEXT");
  }
  // Sample / Scan foundation (2026-12-07): every column defaults to the
  // tracker behaviour (kind 'tracker', NULL = product default / none).
  if (!runCols.some((c) => c.name === "search_cap")) {
    db.exec("ALTER TABLE runs ADD COLUMN search_cap INTEGER");
  }
  const projColsSS = db.prepare("PRAGMA table_info(projects)").all() as { name: string }[];
  for (const [col, ddl] of [
    ["kind", "TEXT NOT NULL DEFAULT 'tracker'"],
    ["sample_id", "TEXT"],
    ["search_cap", "INTEGER"],
    ["own_assets", "TEXT"],
  ] as const) {
    if (!projColsSS.some((c) => c.name === col)) db.exec(`ALTER TABLE projects ADD COLUMN ${col} ${ddl}`);
  }
  const promptColsSS = db.prepare("PRAGMA table_info(prompts)").all() as { name: string }[];
  if (!promptColsSS.some((c) => c.name === "repeats")) {
    db.exec("ALTER TABLE prompts ADD COLUMN repeats INTEGER");
  }
  db.exec(`CREATE TABLE IF NOT EXISTS samples (
    id TEXT PRIMARY KEY,
    owner_id TEXT,
    name TEXT NOT NULL,
    brand TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  // What a search answer searched for (2026-12-07): its own table, not a
  // responses column, so no existing answer row changes.
  db.exec(`CREATE TABLE IF NOT EXISTS response_search_queries (
    response_id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    queries TEXT NOT NULL
  )`);
  db.exec("CREATE INDEX IF NOT EXISTS idx_response_search_queries_run ON response_search_queries(run_id)");
  // The pages each search returned or opened, and Claude's cited passages (2026-12-10, capture only): their own
  // tables for the same reason - no responses row changes, so the run revision does not move.
  db.exec(`CREATE TABLE IF NOT EXISTS response_search_pages (
    response_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    search INTEGER NOT NULL,
    pos INTEGER NOT NULL,
    kind TEXT NOT NULL,
    url TEXT NOT NULL,
    title TEXT,
    date TEXT,
    snippet TEXT,
    PRIMARY KEY (response_id, seq)
  )`);
  db.exec("CREATE INDEX IF NOT EXISTS idx_response_search_pages_run ON response_search_pages(run_id)");
  db.exec(`CREATE TABLE IF NOT EXISTS response_cited_passages (
    response_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    url TEXT NOT NULL,
    title TEXT,
    passage TEXT NOT NULL,
    start_pos INTEGER NOT NULL,
    end_pos INTEGER NOT NULL,
    PRIMARY KEY (response_id, seq)
  )`);
  db.exec("CREATE INDEX IF NOT EXISTS idx_response_cited_passages_run ON response_cited_passages(run_id)");
  db.exec(
    "INSERT OR IGNORE INTO staff_users (email) VALUES ('tyler@resondex.com')"
  );
  db.exec("DROP INDEX IF EXISTS idx_responses_task");
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_responses_task_engine ON responses(run_id, prompt_id, repeat_idx, model)"
  );
  return db;
}

/** Runs predating multi-engine have no models array — fall back to their
 * single model so every consumer can treat runs uniformly. */
function parseRun(row: Record<string, unknown>): Run {
  let models: string[] = [];
  try {
    const v = JSON.parse((row.models as string) ?? "[]");
    if (Array.isArray(v)) models = v;
  } catch {
    models = [];
  }
  return {
    ...(row as unknown as Run),
    models: models.length > 0 ? models : [row.model as string],
    pipeline: (row.pipeline as Run["pipeline"]) ?? "live",
    surfaces: parseSurfaces(row.surfaces),
    search_cap: (row.search_cap as number | null | undefined) ?? null,
  };
}

/** NULL or unreadable = every surface (the pre-cadence run). */
function parseSurfaces(v: unknown): Run["surfaces"] {
  if (typeof v !== "string") return null;
  try {
    const a = JSON.parse(v);
    return Array.isArray(a) ? (a as NonNullable<Run["surfaces"]>) : null;
  } catch {
    return null;
  }
}

/** Prompts whose answers no reader sees (2026-11-11): staged replacement
 * wordings until accepted, and wordings replaced on their first wave. */
const HIDDEN_PROMPTS = "(SELECT id FROM prompts WHERE staged = 1 OR replaced_by IS NOT NULL)";

function parseFlagRow(r: Record<string, unknown>): PromptFlagRow {
  return { ...(r as unknown as PromptFlagRow) };
}

function getDb(): Database.Database {
  if (!globalThis.__procerno_db) {
    globalThis.__procerno_db = createDb();
  }
  return globalThis.__procerno_db;
}

interface ProjectRaw extends Omit<Project, "competitors"> {
  competitors: string;
}

function parseProject(row: ProjectRaw): Project {
  return {
    ...row,
    competitors: JSON.parse(row.competitors),
    engine_set: JSON.parse((row as unknown as { engine_set?: string }).engine_set ?? "[]"),
    schedule: row.schedule ?? "none",
    reason_taxonomy: JSON.parse(
      (row as unknown as { reason_taxonomy?: string }).reason_taxonomy ?? "[]"
    ),
    taxonomy_proposal:
      (row as unknown as { taxonomy_proposal?: string | null }).taxonomy_proposal ?? null,
    taxonomy_status:
      (row as unknown as { taxonomy_status?: string }).taxonomy_status ?? "pending",
    taxonomy_original:
      (row as unknown as { taxonomy_original?: string | null }).taxonomy_original ?? null,
    taxonomy_decision:
      (row as unknown as { taxonomy_decision?: string | null }).taxonomy_decision ?? null,
    dictionary_status:
      (row as unknown as { dictionary_status?: string }).dictionary_status ?? "pending",
    brand_observations:
      (row as unknown as { brand_observations?: string | null }).brand_observations ?? null,
    dictionary_version:
      (row as unknown as { dictionary_version?: number }).dictionary_version ?? 1,
    evidence_drawer:
      (row as unknown as { evidence_drawer?: number }).evidence_drawer ?? 1,
    human_override:
      (row as unknown as { human_override?: number }).human_override ?? 0,
    moderators:
      (row as unknown as { moderators?: string | null }).moderators ?? null,
    scenario_journeys:
      (row as unknown as { scenario_journeys?: string | null }).scenario_journeys ?? null,
    instrument_version:
      (row as unknown as { instrument_version?: number }).instrument_version ?? 0,
    codes_source:
      (row as unknown as { codes_source?: string | null }).codes_source ?? null,
    archived_at:
      (row as unknown as { archived_at?: string | null }).archived_at ?? null,
    kind: ((row as unknown as { kind?: Project["kind"] | null }).kind ?? "tracker") as Project["kind"],
    sample_id: (row as unknown as { sample_id?: string | null }).sample_id ?? null,
    search_cap: (row as unknown as { search_cap?: number | null }).search_cap ?? null,
  };
}

function parseDictEntry(row: Record<string, unknown>): DictionaryEntry {
  return {
    id: row.id as string,
    project_id: row.project_id as string,
    canonical: row.canonical as string,
    aliases: JSON.parse((row.aliases as string) ?? "[]"),
    display_name: (row.display_name as string | null) ?? null,
    status: row.status as DictionaryEntry["status"],
    confirmed: JSON.parse((row.confirmed_aliases as string) ?? "[]"),
    parent: (row.parent as string | null) ?? null,
    role: (row.role as DictionaryEntry["role"]) ?? null,
    analyzed: (row.analyzed as number | null) == null ? true : !!row.analyzed,
    version: (row.version as number) ?? 1,
    created_at: row.created_at as string,
  };
}

function parseDraft(row: Record<string, string | null>): SetupDraft {
  return {
    id: row.id!,
    user_id: row.user_id ?? null,
    brand: row.brand!,
    category: row.category ?? "",
    competitors: JSON.parse(row.competitors ?? "[]"),
    audience: row.audience ?? null,
    prompts: row.prompts ? JSON.parse(row.prompts) : null,
    wizard: row.wizard ? JSON.parse(row.wizard) : null,
    updated_at: row.updated_at!,
  };
}

function writeMentions(
  db: ReturnType<typeof getDb>,
  responseId: string,
  mentions: { brand: string; framing: Framing }[]
): void {
  const stmt = db.prepare(
    `INSERT INTO mentions (id, response_id, brand, brand_norm, rank, framing)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  mentions.forEach((m, i) => {
    stmt.run(crypto.randomUUID(), responseId, m.brand, matchKey(m.brand), i + 1, m.framing);
  });
}

/** Replace one answer's stored search pages and/or cited passages (null / empty = none). Caller holds the transaction. */
function writeSearchCapture(
  db: ReturnType<typeof getDb>,
  responseId: string,
  runId: string,
  pages: SearchPage[] | null | undefined,
  passages: CitedPassage[] | null | undefined,
  which: { pages: boolean; passages: boolean }
): void {
  if (which.pages) {
    db.prepare("DELETE FROM response_search_pages WHERE response_id = ?").run(responseId);
    const rows = searchPageRows(responseId, runId, pages);
    if (rows.length > 0) {
      const stmt = db.prepare(
        `INSERT INTO response_search_pages (${SEARCH_PAGE_COLUMNS.join(", ")})
         VALUES (${SEARCH_PAGE_COLUMNS.map(() => "?").join(", ")})`
      );
      for (const r of rows) stmt.run(...SEARCH_PAGE_COLUMNS.map((k) => r[k]));
    }
  }
  if (which.passages) {
    db.prepare("DELETE FROM response_cited_passages WHERE response_id = ?").run(responseId);
    const rows = citedPassageRows(responseId, runId, passages);
    if (rows.length > 0) {
      const stmt = db.prepare(
        `INSERT INTO response_cited_passages (${CITED_PASSAGE_COLUMNS.join(", ")})
         VALUES (${CITED_PASSAGE_COLUMNS.map(() => "?").join(", ")})`
      );
      for (const r of rows) stmt.run(...CITED_PASSAGE_COLUMNS.map((k) => r[k]));
    }
  }
}

/** prompts.repeats (2026-12-07) rides a prompt only when set, so a prompt with no own count is byte-identical to
 * before in every payload that carries it (SELECT * returns the column as null). */
function withOwnRepeats<T extends { repeats?: number | null }>(p: T): T {
  if (p.repeats != null) return p;
  const { repeats: _drop, ...rest } = p;
  void _drop;
  return rest as T;
}

export const sqliteStore: Store = {
  async createProject(input) {
    const id = crypto.randomUUID();
    getDb()
      .prepare(
        `INSERT INTO projects (id, name, brand, competitors, category, audience, user_id, reason_taxonomy, engine_set, moderators, scenario_journeys, instrument_version, kind, sample_id, search_cap)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name,
        input.brand,
        JSON.stringify(input.competitors),
        input.category,
        input.audience,
        input.userId,
        JSON.stringify(input.reasonTaxonomy),
        JSON.stringify(input.engineSet),
        input.moderators ?? null,
        input.scenarioJourneys ?? null,
        input.instrumentVersion ?? 0,
        input.kind ?? "tracker",
        input.sampleId ?? null,
        input.searchCap ?? null
      );
    return (await this.getProject(id))!;
  },

  async createSample(input) {
    const id = crypto.randomUUID();
    getDb()
      .prepare("INSERT INTO samples (id, owner_id, name, brand) VALUES (?, ?, ?, ?)")
      .run(id, input.ownerId, input.name, input.brand);
    return (await this.getSample(id))!;
  },

  async getSample(id) {
    const row = getDb().prepare("SELECT * FROM samples WHERE id = ?").get(id) as Sample | undefined;
    return row ?? null;
  },

  async listSamples(ownerId) {
    const db = getDb();
    return (ownerId === undefined
      ? db.prepare("SELECT * FROM samples ORDER BY created_at DESC, rowid DESC").all()
      : db.prepare("SELECT * FROM samples WHERE owner_id = ? ORDER BY created_at DESC, rowid DESC").all(ownerId)) as Sample[];
  },

  async listSampleProjects(sampleId) {
    return (
      getDb()
        .prepare("SELECT * FROM projects WHERE sample_id = ? ORDER BY created_at, rowid")
        .all(sampleId) as ProjectRaw[]
    ).map(parseProject);
  },

  async setProjectSearchCap(projectId, cap) {
    getDb().prepare("UPDATE projects SET search_cap = ? WHERE id = ?").run(cap, projectId);
  },

  async setPromptRepeats(promptId, repeats) {
    getDb().prepare("UPDATE prompts SET repeats = ? WHERE id = ?").run(repeats, promptId);
  },

  async getOwnAssets(projectId) {
    const row = getDb().prepare("SELECT own_assets FROM projects WHERE id = ?").get(projectId) as
      | { own_assets: string | null }
      | undefined;
    return row?.own_assets ?? null;
  },

  async setOwnAssets(projectId, json) {
    getDb().prepare("UPDATE projects SET own_assets = ? WHERE id = ?").run(json, projectId);
  },

  async listSearchQueries(runId) {
    const rows = getDb()
      .prepare("SELECT response_id, queries FROM response_search_queries WHERE run_id = ?")
      .all(runId) as { response_id: string; queries: string }[];
    const out: { responseId: string; queries: string[] }[] = [];
    for (const r of rows) {
      try {
        const q = JSON.parse(r.queries);
        if (Array.isArray(q)) out.push({ responseId: r.response_id, queries: q.filter((x): x is string => typeof x === "string") });
      } catch {
        // An unreadable row carries no queries.
      }
    }
    return out;
  },

  async listSearchPages(runId) {
    const rows = getDb()
      .prepare(`SELECT ${SEARCH_PAGE_COLUMNS.join(", ")} FROM response_search_pages WHERE run_id = ? ORDER BY response_id, seq`)
      .all(runId) as SearchPageRow[];
    return groupSearchPages(rows);
  },

  async listCitedPassages(runId) {
    const rows = getDb()
      .prepare(`SELECT ${CITED_PASSAGE_COLUMNS.join(", ")} FROM response_cited_passages WHERE run_id = ? ORDER BY response_id, seq`)
      .all(runId) as CitedPassageRow[];
    return groupCitedPassages(rows);
  },

  async getDictionary(projectId) {
    return (
      getDb()
        .prepare(
          "SELECT * FROM dictionary_entries WHERE project_id = ? ORDER BY canonical"
        )
        .all(projectId) as Record<string, unknown>[]
    ).map(parseDictEntry);
  },

  async setDictionaryParent(entryId, parent) {
    getDb()
      .prepare("UPDATE dictionary_entries SET parent = ? WHERE id = ?")
      .run(parent, entryId);
  },

  async renameDictionaryParent(projectId, from, to) {
    getDb()
      .prepare(
        "UPDATE dictionary_entries SET parent = ? WHERE project_id = ? AND parent = ?"
      )
      .run(to, projectId, from);
  },

  async createOrg(name) {
    const id = crypto.randomUUID();
    getDb().prepare("INSERT INTO orgs (id, name) VALUES (?, ?)").run(id, name);
    return getDb().prepare("SELECT * FROM orgs WHERE id = ?").get(id) as Org;
  },

  async listOrgs() {
    return getDb().prepare("SELECT * FROM orgs ORDER BY name").all() as Org[];
  },

  async listOrgMembers(orgId) {
    return getDb()
      .prepare("SELECT * FROM org_members WHERE org_id = ? ORDER BY email")
      .all(orgId) as OrgMember[];
  },

  async upsertOrgMember(orgId, email, role) {
    getDb()
      .prepare(
        `INSERT INTO org_members (org_id, email, role) VALUES (?, ?, ?)
         ON CONFLICT(org_id, email) DO UPDATE SET role = excluded.role`
      )
      .run(orgId, email.toLowerCase(), role);
  },

  async removeOrgMember(orgId, email) {
    getDb()
      .prepare("DELETE FROM org_members WHERE org_id = ? AND email = ?")
      .run(orgId, email.toLowerCase());
  },

  async listMembershipsForEmail(email) {
    return getDb()
      .prepare("SELECT * FROM org_members WHERE email = ?")
      .all(email.toLowerCase()) as OrgMember[];
  },

  async setProjectOrg(projectId, orgId) {
    getDb()
      .prepare("UPDATE projects SET org_id = ? WHERE id = ?")
      .run(orgId, projectId);
  },

  async listProjectsByOrgIds(orgIds) {
    if (orgIds.length === 0) return [];
    const marks = orgIds.map(() => "?").join(",");
    return (
      getDb()
        .prepare(
          `SELECT * FROM projects WHERE org_id IN (${marks}) ORDER BY created_at DESC`
        )
        .all(...orgIds) as ProjectRaw[]
    ).map(parseProject);
  },

  async isStaffUserId() {
    // No auth schema in the sqlite store (dev/fixture); nobody maps to staff.
    return false;
  },

  async isStaffEmail(email) {
    return Boolean(
      getDb()
        .prepare("SELECT 1 FROM staff_users WHERE email = ?")
        .get(email.toLowerCase())
    );
  },

  async listStaff() {
    return (
      getDb().prepare("SELECT email FROM staff_users ORDER BY email").all() as {
        email: string;
      }[]
    ).map((r) => r.email);
  },

  async addStaff(email) {
    getDb()
      .prepare("INSERT OR IGNORE INTO staff_users (email) VALUES (?)")
      .run(email.toLowerCase());
  },

  async removeStaff(email) {
    getDb()
      .prepare("DELETE FROM staff_users WHERE email = ?")
      .run(email.toLowerCase());
  },

  async confirmDictionaryNames(projectId, names) {
    const db = getDb();
    const norms = new Set(names.map((n) => n.trim().toLowerCase()));
    const rows = db
      .prepare("SELECT * FROM dictionary_entries WHERE project_id = ?")
      .all(projectId) as Record<string, unknown>[];
    const update = db.prepare(
      "UPDATE dictionary_entries SET confirmed_aliases = ? WHERE id = ?"
    );
    const apply = db.transaction(() => {
      for (const row of rows) {
        const e = parseDictEntry(row);
        const owned = [e.canonical.trim().toLowerCase(), ...e.aliases];
        const add = owned.filter((n) => norms.has(n));
        if (add.length === 0) continue;
        const next = [...new Set([...e.confirmed, ...add])];
        if (next.length !== e.confirmed.length) {
          update.run(JSON.stringify(next), e.id);
        }
      }
    });
    apply();
  },

  async insertDictionaryEntries(projectId, entries) {
    const db = getDb();
    const stmt = db.prepare(
      "INSERT INTO dictionary_entries (id, project_id, canonical, aliases, status, role) VALUES (?, ?, ?, ?, 'active', ?)"
    );
    const insertAll = db.transaction(() => {
      for (const e of entries) {
        stmt.run(
          crypto.randomUUID(),
          projectId,
          e.canonical,
          JSON.stringify(e.aliases),
          e.role ?? null
        );
      }
    });
    insertAll();
  },

  async setDictionaryRole(entryId, role) {
    getDb()
      .prepare("UPDATE dictionary_entries SET role = ? WHERE id = ?")
      .run(role, entryId);
  },

  async setDictionaryAnalyzed(entryId, analyzed) {
    getDb()
      .prepare("UPDATE dictionary_entries SET analyzed = ? WHERE id = ?")
      .run(analyzed ? 1 : 0, entryId);
  },

  async upsertDictionaryEntry(input) {
    const id = input.id ?? crypto.randomUUID();
    getDb()
      .prepare(
        `INSERT INTO dictionary_entries (id, project_id, canonical, aliases, status, display_name)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           canonical = excluded.canonical, aliases = excluded.aliases,
           status = excluded.status,
           display_name = COALESCE(excluded.display_name, dictionary_entries.display_name),
           version = dictionary_entries.version + 1`
      )
      .run(
        id,
        input.projectId,
        input.canonical,
        JSON.stringify(input.aliases),
        input.status,
        input.displayName ?? null
      );
    const row = getDb()
      .prepare("SELECT * FROM dictionary_entries WHERE id = ?")
      .get(id) as Record<string, unknown>;
    return parseDictEntry(row);
  },

  async queueDictionaryCandidates(projectId, names) {
    const db = getDb();
    const existing = new Set<string>();
    for (const e of await this.getDictionary(projectId)) {
      existing.add(e.canonical.trim().toLowerCase());
      for (const a of e.aliases) existing.add(a);
    }
    const stmt = db.prepare(
      `INSERT INTO dictionary_entries (id, project_id, canonical, aliases, status)
       VALUES (?, ?, ?, '[]', 'pending')`
    );
    for (const raw of names) {
      const norm = raw.trim().toLowerCase();
      if (!norm || existing.has(norm)) continue;
      existing.add(norm);
      stmt.run(crypto.randomUUID(), projectId, raw.trim());
    }
  },

  async bumpDictionaryVersion(projectId) {
    getDb()
      .prepare(
        "UPDATE projects SET dictionary_version = dictionary_version + 1 WHERE id = ?"
      )
      .run(projectId);
    const row = getDb()
      .prepare("SELECT dictionary_version FROM projects WHERE id = ?")
      .get(projectId) as { dictionary_version: number };
    return row.dictionary_version;
  },

  async getProject(id) {
    const row = getDb()
      .prepare("SELECT * FROM projects WHERE id = ?")
      .get(id) as ProjectRaw | undefined;
    return row ? parseProject(row) : null;
  },

  async listProjects(userId) {
    const rows = (
      userId === undefined
        ? getDb()
            .prepare("SELECT * FROM projects ORDER BY created_at DESC")
            .all()
        : getDb()
            .prepare(
              "SELECT * FROM projects WHERE user_id = ? ORDER BY created_at DESC"
            )
            .all(userId)
    ) as ProjectRaw[];
    return rows.map(parseProject);
  },

  async getPlan(userId) {
    const row = getDb()
      .prepare("SELECT plan FROM user_plans WHERE user_id = ?")
      .get(userId) as { plan: string } | undefined;
    return (row?.plan as "free" | "pro" | "enterprise") ?? "free";
  },

  async cacheGet(key, maxAgeMs) {
    const cutoff = new Date(Date.now() - maxAgeMs)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ");
    const row = getDb()
      .prepare("SELECT value FROM llm_cache WHERE key = ? AND created_at > ?")
      .get(key, cutoff) as { value: string } | undefined;
    return row?.value ?? null;
  },

  async cacheGetMany(keys, maxAgeMs) {
    if (keys.length === 0) return new Map<string, string>();
    const cutoff = new Date(Date.now() - maxAgeMs)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ");
    const rows = getDb()
      .prepare(
        `SELECT key, value FROM llm_cache WHERE key IN (${keys.map(() => "?").join(",")}) AND created_at > ?`
      )
      .all(...keys, cutoff) as { key: string; value: string }[];
    return new Map(rows.map((r) => [r.key, r.value]));
  },

  async cacheClaim(key, expectedRaw, marker, maxAgeMs, meta) {
    const brand = meta?.brand?.trim().toLowerCase() || null;
    const category = meta?.category?.trim().toLowerCase() || null;
    const res = getDb()
      .prepare(
        `INSERT INTO llm_cache (key, value, created_at, brand, category, source, project_id)
         VALUES (?, ?, datetime('now'), ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, created_at = excluded.created_at,
           brand = COALESCE(excluded.brand, brand),
           category = COALESCE(excluded.category, category),
           source = COALESCE(excluded.source, source),
           project_id = COALESCE(excluded.project_id, project_id)
         WHERE (? IS NOT NULL AND llm_cache.value = ?)
            OR llm_cache.created_at <= datetime('now', ?)`
      )
      .run(key, marker, brand, category, meta?.source ?? null, meta?.projectId ?? null,
        expectedRaw, expectedRaw, `-${Math.max(1, Math.floor(maxAgeMs / 1000))} seconds`);
    return res.changes > 0;
  },

  async cacheSet(key, value, meta) {
    const brand = meta?.brand?.trim().toLowerCase() || null;
    const category = meta?.category?.trim().toLowerCase() || null;
    // COALESCE keeps an existing stamp when a later write omits meta (e.g.
    // a value overwriting its own pending marker, or a legacy call site).
    getDb()
      .prepare(
        `INSERT INTO llm_cache (key, value, created_at, brand, category, source, project_id)
         VALUES (?, ?, datetime('now'), ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, created_at = datetime('now'),
           brand = COALESCE(excluded.brand, brand),
           category = COALESCE(excluded.category, category),
           source = COALESCE(excluded.source, source),
           project_id = COALESCE(excluded.project_id, project_id)`
      )
      .run(key, value, brand, category, meta?.source ?? null, meta?.projectId ?? null);
  },

  async insertRunBatch(input) {
    const id = crypto.randomUUID();
    getDb()
      .prepare(
        `INSERT INTO run_batches (id, run_id, vendor, endpoint, provider_batch_id, manifest)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.runId, input.vendor, input.endpoint, input.providerBatchId, JSON.stringify(input.manifest));
    return (await this.listRunBatches(input.runId)).find((b) => b.id === id)!;
  },

  async listRunBatches(runId) {
    return (
      getDb()
        .prepare("SELECT * FROM run_batches WHERE run_id = ? ORDER BY created_at")
        .all(runId) as Record<string, unknown>[]
    ).map((r) => ({
      ...(r as unknown as import("../types").RunBatch),
      manifest: JSON.parse((r.manifest as string) ?? "[]"),
    }));
  },

  async updateRunBatchStatus(id, status) {
    getDb().prepare("UPDATE run_batches SET status = ? WHERE id = ?").run(status, id);
  },

  async feedbackAdd(e) {
    getDb()
      .prepare(
        `INSERT INTO setup_feedback (id, email, category, audience, kind, payload)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(crypto.randomUUID(), e.email, e.category, e.audience, e.kind, JSON.stringify(e.payload));
  },

  async cachePurge(prefix, keep) {
    getDb()
      .prepare("DELETE FROM llm_cache WHERE key LIKE ? AND key NOT LIKE ?")
      .run(prefix + "%", keep + "%");
  },

  async cacheDelete(key) {
    getDb().prepare("DELETE FROM llm_cache WHERE key = ?").run(key);
  },

  async labelsRevisionForRun(runId) {
    const row = getDb()
      .prepare(
        `SELECT count(*) AS n, coalesce(max(l.created_at), '0') AS m
         FROM answer_labels l
         JOIN responses r ON r.id = l.response_id
         WHERE r.run_id = ?`
      )
      .get(runId) as { n: number; m: string } | undefined;
    return `${row?.n ?? 0}:${row?.m ?? "0"}`;
  },

  async runDataRevision(runId) {
    // No cheap in-database hash here; the local store just doesn't cache. The one exception is a snapshot of live
    // (scripts/build_live_snapshot.mts), which pins each run's live revision so the saved condition groupings -
    // keyed by run + revision - are found exactly as live finds them.
    const row = getDb().prepare("SELECT value FROM llm_cache WHERE key = ?").get(`snapshot_revision:${runId}`) as { value: string } | undefined;
    return row?.value ?? null;
  },

  async runDataSignature() {
    return null;
  },

  async createCodingAssignment(a) {
    getDb()
      .prepare(
        `INSERT INTO coding_assignments
           (id, project_id, run_id, name, metric, items, token, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      )
      .run(a.id, a.project_id, a.run_id, a.name, a.metric, a.items, a.token, a.created_by);
  },

  async getCodingAssignmentByToken(token) {
    const row = getDb()
      .prepare("SELECT * FROM coding_assignments WHERE token = ?")
      .get(token) as CodingAssignment | undefined;
    return row ?? null;
  },

  async listCodingAssignments(projectId) {
    return getDb()
      .prepare(
        "SELECT * FROM coding_assignments WHERE project_id = ? ORDER BY created_at DESC"
      )
      .all(projectId) as CodingAssignment[];
  },

  async upsertHumanCode(c) {
    getDb()
      .prepare(
        `INSERT INTO human_codes
           (id, assignment_id, response_id, metric, brand_norm, brand, verdict, coder)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (assignment_id, response_id, metric, brand_norm, coder)
           DO UPDATE SET verdict = excluded.verdict, created_at = datetime('now')`
      )
      .run(
        crypto.randomUUID(), c.assignmentId, c.responseId, c.metric,
        c.brandNorm, c.brand, c.verdict ? 1 : 0, c.coder
      );
  },

  async listHumanCodes(assignmentId) {
    return getDb()
      .prepare(
        "SELECT * FROM human_codes WHERE assignment_id = ? ORDER BY created_at"
      )
      .all(assignmentId) as HumanCode[];
  },

  async saveSetupDraft(input) {
    const id = input.id ?? crypto.randomUUID();
    getDb()
      .prepare(
        `INSERT INTO setup_drafts (id, user_id, brand, category, competitors, audience, prompts, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET
           brand = excluded.brand, category = excluded.category,
           competitors = excluded.competitors, audience = excluded.audience,
           prompts = excluded.prompts, updated_at = datetime('now')`
      )
      .run(
        id,
        input.userId,
        input.brand,
        input.category,
        JSON.stringify(input.competitors),
        input.audience,
        input.prompts ? JSON.stringify(input.prompts) : null
      );
    getDb()
      .prepare("UPDATE setup_drafts SET wizard = ? WHERE id = ?")
      .run(input.wizard ? JSON.stringify(input.wizard) : null, id);
    return (await this.getSetupDraft(id))!;
  },

  async getSetupDraft(id) {
    const row = getDb()
      .prepare("SELECT * FROM setup_drafts WHERE id = ?")
      .get(id) as Record<string, string | null> | undefined;
    return row ? parseDraft(row) : null;
  },

  async listSetupDrafts(userId) {
    const rows = (
      userId === null
        ? getDb()
            .prepare(
              "SELECT * FROM setup_drafts WHERE user_id IS NULL ORDER BY updated_at DESC"
            )
            .all()
        : getDb()
            .prepare(
              "SELECT * FROM setup_drafts WHERE user_id = ? ORDER BY updated_at DESC"
            )
            .all(userId)
    ) as Record<string, string | null>[];
    return rows.map(parseDraft);
  },

  async listSetupDraftMeta(userId) {
    // Same projection as Postgres: the wizard blob reduced in the database
    // to the summary the list renders (plus its Sample, for a Sample
    // category's draft only - 2026-12-07).
    const cols = `id, user_id, brand, category, competitors, audience, prompts, updated_at,
      CASE WHEN wizard IS NULL THEN NULL
        WHEN json_extract(wizard, '$.sampleId') IS NULL THEN json_object(
        'mode', json_extract(wizard, '$.mode'), 'step', json_extract(wizard, '$.step'),
        'studyName', json_extract(wizard, '$.studyName'))
        ELSE json_object(
        'mode', json_extract(wizard, '$.mode'), 'step', json_extract(wizard, '$.step'),
        'studyName', json_extract(wizard, '$.studyName'),
        'sampleId', json_extract(wizard, '$.sampleId'), 'sampleName', json_extract(wizard, '$.sampleName')) END AS wizard`;
    const rows = (
      userId === null
        ? getDb()
            .prepare(`SELECT ${cols} FROM setup_drafts WHERE user_id IS NULL ORDER BY updated_at DESC`)
            .all()
        : getDb()
            .prepare(`SELECT ${cols} FROM setup_drafts WHERE user_id = ? ORDER BY updated_at DESC`)
            .all(userId)
    ) as Record<string, string | null>[];
    return rows.map(parseDraft);
  },

  async getSetupDraftOwner(id) {
    const row = getDb()
      .prepare("SELECT user_id FROM setup_drafts WHERE id = ?")
      .get(id) as { user_id: string | null } | undefined;
    return row ? { user_id: row.user_id ?? null } : null;
  },

  async deleteSetupDraft(id) {
    getDb().prepare("DELETE FROM setup_drafts WHERE id = ?").run(id);
  },

  async updateProjectSchedule(id, schedule) {
    getDb()
      .prepare("UPDATE projects SET schedule = ? WHERE id = ?")
      .run(schedule, id);
  },

  async updateProjectCategory(id, category) {
    getDb()
      .prepare("UPDATE projects SET category = ? WHERE id = ?")
      .run(category, id);
  },

  async updateProjectFlags(id, flags) {
    const db = getDb();
    if (flags.evidenceDrawer !== undefined) {
      db.prepare("UPDATE projects SET evidence_drawer = ? WHERE id = ?")
        .run(flags.evidenceDrawer ? 1 : 0, id);
    }
    if (flags.humanOverride !== undefined) {
      db.prepare("UPDATE projects SET human_override = ? WHERE id = ?")
        .run(flags.humanOverride ? 1 : 0, id);
    }
  },

  async setProjectArchived(id, archived) {
    const db = getDb();
    if (archived) {
      db.prepare(
        "UPDATE projects SET archived_at = COALESCE(archived_at, ?) WHERE id = ?"
      ).run(new Date().toISOString(), id);
    } else {
      db.prepare("UPDATE projects SET archived_at = NULL WHERE id = ?").run(id);
    }
  },

  async upsertAnswerLabel(input) {
    getDb()
      .prepare(
        `INSERT INTO answer_labels
           (id, project_id, response_id, metric, brand_norm, brand, verdict, labeled_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (response_id, metric, brand_norm) DO UPDATE SET
           verdict = excluded.verdict,
           brand = excluded.brand,
           labeled_by = excluded.labeled_by`
      )
      .run(
        crypto.randomUUID(),
        input.projectId,
        input.responseId,
        input.metric,
        input.brandNorm,
        input.brand,
        input.verdict ? 1 : 0,
        input.labeledBy
      );
  },

  async listLabelsForRun(runId) {
    return getDb()
      .prepare(
        `SELECT l.* FROM answer_labels l
           JOIN responses r ON r.id = l.response_id
          WHERE r.run_id = ?`
      )
      .all(runId) as AnswerLabel[];
  },

  async updateProjectEngineSet(id, engineSet) {
    getDb()
      .prepare("UPDATE projects SET engine_set = ? WHERE id = ?")
      .run(JSON.stringify(engineSet), id);
  },

  async insertPrompts(projectId, prompts) {
    const db = getDb();
    const stmt = db.prepare(
      "INSERT INTO prompts (id, project_id, text, theme, intent_id, asker, repeats) VALUES (?, ?, ?, ?, ?, ?, ?)"
    );
    const insertAll = db.transaction(() => {
      for (const p of prompts) {
        stmt.run(crypto.randomUUID(), projectId, p.text, p.theme, p.intentId ?? null, p.asker ?? null, p.repeats ?? null);
      }
    });
    insertAll();
    return this.listPrompts(projectId);
  },

  async insertIntents(projectId, intents) {
    const db = getDb();
    const stmt = db.prepare(
      "INSERT INTO intents (id, project_id, stage, layer, situation, angle, mode, qtype, concern, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    const insertAll = db.transaction(() => {
      for (const i of intents) {
        stmt.run(crypto.randomUUID(), projectId, i.stage, i.layer, i.situation, i.angle, i.mode ?? null, i.qtype ?? null, i.concern ?? null, i.text);
      }
    });
    insertAll();
    return this.listIntents(projectId);
  },

  async listIntents(projectId) {
    return getDb()
      .prepare("SELECT *, rowid AS seq FROM intents WHERE project_id = ? ORDER BY rowid")
      .all(projectId) as Intent[];
  },

  async listPrompts(projectId) {
    const rows = getDb()
      .prepare("SELECT * FROM prompts WHERE project_id = ? AND COALESCE(staged, 0) = 0 ORDER BY rowid")
      .all(projectId) as (Omit<Prompt, "suggested_alternatives"> & {
      suggested_alternatives: string;
    })[];
    return rows.map((r) => withOwnRepeats({
      ...r,
      suggested_alternatives: JSON.parse(r.suggested_alternatives ?? "[]"),
    }));
  },

  async listStagedPrompts(projectId) {
    const rows = getDb()
      .prepare("SELECT * FROM prompts WHERE project_id = ? AND staged = 1 AND replaces IS NOT NULL ORDER BY rowid")
      .all(projectId) as (Omit<Prompt, "suggested_alternatives"> & { suggested_alternatives: string })[];
    return rows.map((r) => withOwnRepeats({ ...r, suggested_alternatives: JSON.parse(r.suggested_alternatives ?? "[]") }));
  },

  async insertStagedPrompt(projectId, p) {
    const id = crypto.randomUUID();
    getDb()
      .prepare(
        "INSERT INTO prompts (id, project_id, text, theme, intent_id, asker, staged, replaces) VALUES (?, ?, ?, ?, ?, ?, 1, ?)"
      )
      .run(id, projectId, p.text, p.theme, p.intentId, p.asker, p.replaces);
    return (await this.listStagedPrompts(projectId)).find((x) => x.id === id)!;
  },

  async acceptStagedPrompt({ stagedId, oldId, flagId, resolvedText }) {
    const db = getDb();
    db.transaction(() => {
      db.prepare(
        "UPDATE prompts SET staged = 0, flagged = 0, flag_reason = NULL, suggested_alternatives = '[]' WHERE id = ?"
      ).run(stagedId);
      db.prepare(
        "UPDATE prompts SET retired = 1, replaced_by = ?, flagged = 0, flag_reason = NULL, suggested_alternatives = '[]' WHERE id = ?"
      ).run(stagedId, oldId);
      if (flagId)
        db.prepare(
          "UPDATE prompt_flags SET status = 'replaced', staged_prompt_id = ?, resolved_text = ?, resolved_at = datetime('now') WHERE id = ?"
        ).run(stagedId, resolvedText, flagId);
    })();
  },

  async listResponseMetaForPrompts(runId, promptIds) {
    if (promptIds.length === 0) return [];
    const ph = promptIds.map(() => "?").join(",");
    const rows = getDb()
      .prepare(`SELECT * FROM responses WHERE run_id = ? AND prompt_id IN (${ph}) ORDER BY rowid`)
      .all(runId, ...promptIds) as Record<string, unknown>[];
    return rows.map(({ text: _text, ...r }) => {
      void _text;
      return {
        ...r,
        model: (r.model as string) ?? "",
        finish_reason: (r.finish_reason as string | null) ?? null,
        citations: r.citations ? JSON.parse(r.citations as string) : null,
        coder_model: (r.coder_model as string | null) ?? null,
        search_count: (r.search_count as number | null) ?? null,
      } as ResponseMetaRow;
    });
  },

  async upsertPromptFlag(row) {
    const db = getDb();
    const existing = db
      .prepare("SELECT * FROM prompt_flags WHERE run_id = ? AND prompt_id = ?")
      .get(row.run_id, row.prompt_id) as Record<string, unknown> | undefined;
    if (!existing) {
      const id = crypto.randomUUID();
      db.prepare(
        `INSERT INTO prompt_flags (id, project_id, run_id, prompt_id, intent_id, stage, kind, prompt_text, rate,
           siblings_rate, answers, reason, examples, suggested_text, suggestion_meta, staged_prompt_id, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id, row.project_id, row.run_id, row.prompt_id, row.intent_id, row.stage, row.kind, row.prompt_text,
        row.rate, row.siblings_rate, row.answers, row.reason, row.examples,
        row.suggested_text ?? null, row.suggestion_meta ?? null, row.staged_prompt_id ?? null, row.status
      );
    } else {
      const resolved = existing.status === "replaced" || existing.status === "kept";
      const status = resolved ? (existing.status as string) : row.status;
      db.prepare(
        `UPDATE prompt_flags SET intent_id = ?, stage = ?, kind = ?, prompt_text = ?, rate = ?, siblings_rate = ?,
           answers = ?, reason = ?, examples = ?, status = ?,
           resolved_at = CASE WHEN ? = 'cleared' AND status <> 'cleared' THEN datetime('now')
                              WHEN ? = 'open' THEN NULL ELSE resolved_at END
         WHERE id = ?`
      ).run(
        row.intent_id, row.stage, row.kind, row.prompt_text, row.rate, row.siblings_rate, row.answers,
        row.reason, row.examples, status, status, status, existing.id as string
      );
    }
    return parseFlagRow(
      db.prepare("SELECT * FROM prompt_flags WHERE run_id = ? AND prompt_id = ?").get(row.run_id, row.prompt_id) as Record<string, unknown>
    );
  },

  async listPromptFlags(filter = {}) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter.projectId) { where.push("project_id = ?"); args.push(filter.projectId); }
    if (filter.runId) { where.push("run_id = ?"); args.push(filter.runId); }
    if (filter.status) { where.push("status = ?"); args.push(filter.status); }
    const rows = getDb()
      .prepare(`SELECT * FROM prompt_flags ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at, rowid`)
      .all(...args) as Record<string, unknown>[];
    return rows.map(parseFlagRow);
  },

  async getPromptFlag(id) {
    const r = getDb().prepare("SELECT * FROM prompt_flags WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return r ? parseFlagRow(r) : null;
  },

  async updatePromptFlag(id, patch) {
    const cols = Object.keys(patch).filter((k) =>
      ["suggested_text", "suggestion_meta", "staged_prompt_id", "status", "resolved_text"].includes(k)
    ) as (keyof typeof patch)[];
    if (cols.length === 0) return;
    const sets = cols.map((c) => `${c} = ?`);
    if (patch.status && patch.status !== "open") sets.push("resolved_at = datetime('now')");
    if (patch.status === "open") sets.push("resolved_at = NULL");
    getDb()
      .prepare(`UPDATE prompt_flags SET ${sets.join(", ")} WHERE id = ?`)
      .run(...cols.map((c) => patch[c] ?? null), id);
  },

  async setPromptFlag(promptId, flag) {
    getDb()
      .prepare(
        "UPDATE prompts SET flagged = ?, flag_reason = ?, suggested_alternatives = ? WHERE id = ?"
      )
      .run(
        flag ? 1 : 0,
        flag?.reason ?? null,
        JSON.stringify(flag?.alternatives ?? []),
        promptId
      );
  },

  async retirePrompt(promptId) {
    getDb().prepare("UPDATE prompts SET retired = 1 WHERE id = ?").run(promptId);
  },

  async createRun(input) {
    const id = crypto.randomUUID();
    getDb()
      .prepare(
        `INSERT INTO runs (id, project_id, model, models, repeats, status, pipeline, surfaces, search_cap)
         VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
      )
      .run(
        id,
        input.projectId,
        (input.models && input.models[0]) || input.model,
        JSON.stringify(
          input.models && input.models.length > 0 ? input.models : [input.model]
        ),
        input.repeats,
        input.pipeline ?? "live",
        input.surfaces ? JSON.stringify(input.surfaces) : null,
        input.searchCap ?? null
      );
    return (await this.getRun(id))!;
  },

  async getRun(id) {
    const row = getDb().prepare("SELECT * FROM runs WHERE id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? parseRun(row) : null;
  },

  async listRuns(projectId) {
    return (
      getDb()
        .prepare(
          "SELECT * FROM runs WHERE project_id = ? ORDER BY created_at DESC, rowid DESC"
        )
        .all(projectId) as Record<string, unknown>[]
    ).map(parseRun);
  },

  async latestRuns(projectIds) {
    // Same rows as listRuns(id)[0]; local SQLite has no egress to save, so
    // one indexed point query per project keeps the ordering identical.
    const stmt = getDb().prepare(
      "SELECT * FROM runs WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1"
    );
    const out: Record<string, Run> = {};
    for (const id of projectIds) {
      const row = stmt.get(id) as Record<string, unknown> | undefined;
      if (row) out[id] = parseRun(row);
    }
    return out;
  },

  async updateRunStatus(id, status, error) {
    const db = getDb();
    if (status === "complete" || status === "failed") {
      db.prepare(
        "UPDATE runs SET status = ?, error = ?, completed_at = datetime('now') WHERE id = ?"
      ).run(status, error ?? null, id);
      return;
    }
    // Non-terminal: a passed note is stored (the preflight verdict, a hold or
    // gate reason); no note keeps the existing one. started_at is set by the
    // first "running" write only.
    const started = status === "running"
      ? ", started_at = COALESCE(started_at, datetime('now'))"
      : "";
    if (error !== undefined) {
      db.prepare(`UPDATE runs SET status = ?, error = ?${started} WHERE id = ?`).run(status, error, id);
    } else {
      db.prepare(`UPDATE runs SET status = ?${started} WHERE id = ?`).run(status, id);
    }
  },

  async insertResponse(input) {
    const db = getDb();
    const responseId = crypto.randomUUID();
    // Columns are derived from the shared coding shape, never hand-written,
    // so insert and recode cannot drift. See lib/coding_columns.ts.
    const row: Record<string, unknown> = {
      id: responseId,
      run_id: input.runId,
      prompt_id: input.promptId,
      repeat_idx: input.repeatIdx,
      model: input.model,
      finish_reason: input.finishReason ?? null,
      citations: input.citations ? JSON.stringify(input.citations) : null,
      search_count: input.searchCount ?? null,
      input_tokens: input.inputTokens ?? null,
      output_tokens: input.outputTokens ?? null,
      coder_usage: input.coderUsage ? JSON.stringify(input.coderUsage) : null,
      text: input.text,
      ...codingColumns(input.coding, input.coderModel ?? null),
    };
    const cols = Object.keys(row);
    const insertAll = db.transaction(() => {
      // OR IGNORE + unique(run, prompt, repeat): overlapping chunk workers
      // can race on the same task; only the first insert lands.
      const info = db
        .prepare(
          `INSERT OR IGNORE INTO responses (${cols.join(", ")})
           VALUES (${cols.map(() => "?").join(", ")})`
        )
        .run(...cols.map((k) => row[k]));
      if (info.changes === 0) return;
      writeMentions(db, responseId, input.mentions);
      if (input.searchQueries && input.searchQueries.length > 0) {
        db.prepare("INSERT OR REPLACE INTO response_search_queries (response_id, run_id, queries) VALUES (?, ?, ?)")
          .run(responseId, input.runId, JSON.stringify(input.searchQueries));
      }
      writeSearchCapture(db, responseId, input.runId, input.searchPages, input.citedPassages, { pages: true, passages: true });
    });
    insertAll();
  },

  async latestResponseAt(runId) {
    const row = getDb()
      .prepare("SELECT MAX(created_at) AS t FROM responses WHERE run_id = ?")
      .get(runId) as { t: string | null } | undefined;
    return row?.t ?? null;
  },

  async replaceResponseAnswer(responseId, input) {
    getDb()
      .prepare(
        `UPDATE responses SET text = ?, finish_reason = ?, citations = ?,
         search_count = ?, input_tokens = ?, output_tokens = ? WHERE id = ?`
      )
      .run(
        input.text,
        input.finishReason,
        input.citations ? JSON.stringify(input.citations) : null,
        input.searchCount,
        input.inputTokens,
        input.outputTokens,
        responseId
      );
    if (input.searchQueries !== undefined) {
      const db = getDb();
      db.prepare("DELETE FROM response_search_queries WHERE response_id = ?").run(responseId);
      if (input.searchQueries && input.searchQueries.length > 0) {
        const run = db.prepare("SELECT run_id FROM responses WHERE id = ?").get(responseId) as { run_id: string } | undefined;
        if (run) db.prepare("INSERT INTO response_search_queries (response_id, run_id, queries) VALUES (?, ?, ?)").run(responseId, run.run_id, JSON.stringify(input.searchQueries));
      }
    }
    if (input.searchPages !== undefined || input.citedPassages !== undefined) {
      const db = getDb();
      const run = db.prepare("SELECT run_id FROM responses WHERE id = ?").get(responseId) as { run_id: string } | undefined;
      if (run) {
        db.transaction(() =>
          writeSearchCapture(db, responseId, run.run_id, input.searchPages, input.citedPassages, {
            pages: input.searchPages !== undefined,
            passages: input.citedPassages !== undefined,
          })
        )();
      }
    }
  },

  async listProjectBrandRows(projectId) {
    const db = getDb();
    const disc = db
      .prepare(
        `SELECT r.id, r.discovery_brands FROM responses r
         JOIN runs ru ON ru.id = r.run_id
         WHERE ru.project_id = ? AND r.discovery_brands IS NOT NULL`
      )
      .all(projectId) as { id: string; discovery_brands: string }[];
    const out = disc.map((r) => {
      try {
        return { responseId: r.id, brands: JSON.parse(r.discovery_brands) as string[] };
      } catch {
        return { responseId: r.id, brands: [] as string[] };
      }
    });
    const covered = new Set(out.map((r) => r.responseId));
    const men = db
      .prepare(
        `SELECT m.response_id, m.brand FROM mentions m
         JOIN responses r ON r.id = m.response_id
         JOIN runs ru ON ru.id = r.run_id
         WHERE ru.project_id = ?`
      )
      .all(projectId) as { response_id: string; brand: string }[];
    const byResp = new Map<string, string[]>();
    for (const m of men) {
      if (covered.has(m.response_id)) continue;
      (byResp.get(m.response_id) ?? byResp.set(m.response_id, []).get(m.response_id)!).push(m.brand);
    }
    for (const [responseId, brands] of byResp) out.push({ responseId, brands });
    return out;
  },

  async getResponseTexts(ids) {
    if (ids.length === 0) return [];
    const db = getDb();
    const ph = ids.map(() => "?").join(",");
    return (
      db.prepare(`SELECT id, text FROM responses WHERE id IN (${ph})`).all(...ids) as {
        id: string;
        text: string;
      }[]
    ).map((r) => ({ id: r.id, text: r.text }));
  },

  async writeResponseDiscovery(responseId, d) {
    const db = getDb();
    if (d.codes !== undefined) {
      db.prepare("UPDATE responses SET discovery_codes = ? WHERE id = ?").run(
        JSON.stringify(d.codes),
        responseId
      );
    }
    if (d.brands !== undefined) {
      db.prepare("UPDATE responses SET discovery_brands = ? WHERE id = ?").run(
        JSON.stringify(d.brands),
        responseId
      );
    }
  },

  async setTaxonomyProposal(projectId, proposalJson) {
    getDb()
      .prepare(
        "UPDATE projects SET taxonomy_proposal = ?, taxonomy_status = 'proposed', " +
          "taxonomy_original = COALESCE(taxonomy_original, reason_taxonomy) WHERE id = ?"
      )
      .run(proposalJson, projectId);
  },

  async ratifyTaxonomy(projectId, codes, decisionJson) {
    getDb()
      .prepare(
        "UPDATE projects SET reason_taxonomy = ?, taxonomy_decision = ?, taxonomy_status = 'ratified' WHERE id = ?"
      )
      .run(JSON.stringify(codes), decisionJson, projectId);
  },

  async setWorryDecision(projectId, decisionJson) {
    getDb()
      .prepare("UPDATE projects SET worry_decision = ? WHERE id = ?")
      .run(decisionJson, projectId);
  },

  async getWorryDecision(projectId) {
    const row = getDb()
      .prepare("SELECT worry_decision FROM projects WHERE id = ?")
      .get(projectId) as { worry_decision: string | null } | undefined;
    return row?.worry_decision ?? null;
  },

  async setSetupDecision(projectId, decisionJson) {
    getDb()
      .prepare("UPDATE projects SET setup_decision = ? WHERE id = ?")
      .run(decisionJson, projectId);
  },

  async getSetupDecision(projectId) {
    const row = getDb()
      .prepare("SELECT setup_decision FROM projects WHERE id = ?")
      .get(projectId) as { setup_decision: string | null } | undefined;
    return row?.setup_decision ?? null;
  },

  async setupIdForProject(projectId, brand) {
    const row = getDb()
      .prepare(
        "SELECT key FROM llm_cache WHERE brand = ? AND key LIKE 'setup_created:%' AND value = ? ORDER BY created_at DESC LIMIT 1"
      )
      .get(brand.trim().toLowerCase(), projectId) as { key: string } | undefined;
    return row ? row.key.slice("setup_created:".length) : null;
  },

  async getDictionaryDecision(projectId) {
    const row = getDb()
      .prepare("SELECT dictionary_decision FROM projects WHERE id = ?")
      .get(projectId) as { dictionary_decision: string | null } | undefined;
    return row?.dictionary_decision ?? null;
  },

  async setDictionaryDecision(projectId, decisionJson) {
    getDb()
      .prepare("UPDATE projects SET dictionary_decision = ? WHERE id = ?")
      .run(decisionJson, projectId);
  },

  async reopenTaxonomy(projectId) {
    getDb()
      .prepare(
        "UPDATE projects SET taxonomy_status = 'proposed' WHERE id = ? AND taxonomy_status = 'ratified'"
      )
      .run(projectId);
  },

  async confirmDictionary(projectId) {
    getDb()
      .prepare("UPDATE projects SET dictionary_status = 'confirmed' WHERE id = ?")
      .run(projectId);
  },

  async setBrandObservations(projectId, json) {
    getDb()
      .prepare("UPDATE projects SET brand_observations = ? WHERE id = ?")
      .run(json, projectId);
  },

  async insertCostEntry(input) {
    getDb()
      .prepare(
        `INSERT INTO cost_log (id, project_id, run_id, purpose, model, input_tokens, output_tokens, searches, setup_id, rnd,
           engine, batch, cached_input_tokens, cache_write_tokens, vendor_cost_usd, cost_usd, usage_raw)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        input.projectId ?? null,
        input.runId ?? null,
        input.purpose,
        input.model,
        input.inputTokens,
        input.outputTokens,
        input.searches ?? 0,
        input.setupId ?? null,
        input.rnd ? 1 : 0,
        input.engine ?? null,
        input.batch ? 1 : 0,
        input.cachedInputTokens ?? 0,
        input.cacheWriteTokens ?? 0,
        input.vendorCostUsd ?? null,
        input.costUsd ?? null,
        input.usageRaw ?? null
      );
  },

  async attachSetupCosts(projectId, setupId) {
    const res = getDb()
      .prepare("UPDATE cost_log SET project_id = ? WHERE setup_id = ? AND project_id IS NULL")
      .run(projectId, setupId);
    return res.changes;
  },

  async summarizeCostLog() {
    return getDb()
      .prepare(
        `SELECT project_id, purpose, model, engine,
           COUNT(*) AS calls,
           COALESCE(SUM(input_tokens), 0) AS input_tokens,
           COALESCE(SUM(cached_input_tokens), 0) AS cached_input_tokens,
           COALESCE(SUM(output_tokens), 0) AS output_tokens,
           COALESCE(SUM(searches), 0) AS searches,
           COALESCE(SUM(cost_usd), 0) AS cost_usd,
           SUM(CASE WHEN cost_usd IS NULL THEN 1 ELSE 0 END) AS unpriced_calls
         FROM cost_log
         GROUP BY project_id, purpose, model, engine
         ORDER BY purpose, model, engine`
      )
      .all() as import("../types").CostSummaryRow[];
  },

  async writeResponseCoding(responseId, coding, coderModel, mentions, coderUsage) {
    const db = getDb();
    const cols = { ...(codingColumns(coding, coderModel) as unknown as Record<string, unknown>) };
    if (coderUsage !== undefined) cols.coder_usage = JSON.stringify(coderUsage);
    const keys = Object.keys(cols);
    db.transaction(() => {
      db.prepare(
        `UPDATE responses SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`
      ).run(...keys.map((k) => cols[k]), responseId);
      db.prepare("DELETE FROM mentions WHERE response_id = ?").run(responseId);
      writeMentions(db, responseId, mentions);
    })();
  },

  async deleteRun(runId) {
    const db = getDb();
    const del = db.transaction(() => {
      db.prepare(
        "DELETE FROM mentions WHERE response_id IN (SELECT id FROM responses WHERE run_id = ?)"
      ).run(runId);
      db.prepare("DELETE FROM answer_codes WHERE run_id = ?").run(runId);
      db.prepare("DELETE FROM response_search_queries WHERE run_id = ?").run(runId);
      db.prepare("DELETE FROM response_search_pages WHERE run_id = ?").run(runId);
      db.prepare("DELETE FROM response_cited_passages WHERE run_id = ?").run(runId);
      db.prepare("DELETE FROM responses WHERE run_id = ?").run(runId);
      db.prepare("DELETE FROM runs WHERE id = ?").run(runId);
    });
    del();
  },

  async resetInstrument(projectId, input) {
    const db = getDb();
    const reset = db.transaction(() => {
      db.prepare(
        `UPDATE projects SET name = ?, category = ?, audience = ?,
         competitors = ?, moderators = ?, scenario_journeys = ?, engine_set = ?, reason_taxonomy = ?
         WHERE id = ?`
      ).run(
        input.name, input.category, input.audience,
        JSON.stringify(input.competitors), input.moderators, input.scenarioJourneys,
        JSON.stringify(input.engineSet), JSON.stringify(input.reasonTaxonomy),
        projectId
      );
      db.prepare("DELETE FROM prompts WHERE project_id = ?").run(projectId);
      db.prepare("DELETE FROM intents WHERE project_id = ?").run(projectId);
      db.prepare("DELETE FROM dictionary_entries WHERE project_id = ?").run(projectId);
    });
    reset();
  },

  async replaceInstrument(projectId, input) {
    const db = getDb();
    const insIntent = db.prepare(
      "INSERT INTO intents (id, project_id, stage, layer, situation, angle, mode, qtype, concern, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    const insPrompt = db.prepare(
      "INSERT INTO prompts (id, project_id, text, theme, intent_id, asker, repeats) VALUES (?, ?, ?, ?, ?, ?, ?)"
    );
    const reset = input.reset;
    const write = db.transaction(() => {
      if (reset) {
        db.prepare(
          `UPDATE projects SET name = ?, category = ?, audience = ?,
           competitors = ?, moderators = ?, scenario_journeys = ?, engine_set = ?, reason_taxonomy = ?
           WHERE id = ?`
        ).run(
          reset.name, reset.category, reset.audience,
          JSON.stringify(reset.competitors), reset.moderators, reset.scenarioJourneys,
          JSON.stringify(reset.engineSet), JSON.stringify(reset.reasonTaxonomy),
          projectId
        );
        if (reset.brand !== undefined) db.prepare("UPDATE projects SET brand = ? WHERE id = ?").run(reset.brand, projectId);
        db.prepare("DELETE FROM prompts WHERE project_id = ?").run(projectId);
        db.prepare("DELETE FROM intents WHERE project_id = ?").run(projectId);
        if (!reset.keepDictionary) db.prepare("DELETE FROM dictionary_entries WHERE project_id = ?").run(projectId);
      }
      for (const c of input.cells) {
        const intentId = crypto.randomUUID();
        const i = c.intent;
        insIntent.run(intentId, projectId, i.stage, i.layer, i.situation, i.angle, i.mode ?? null, i.qtype ?? null, i.concern ?? null, i.text);
        for (const p of c.prompts) {
          insPrompt.run(crypto.randomUUID(), projectId, p.text, p.theme, intentId, p.asker ?? null, p.repeats ?? null);
        }
      }
    });
    write();
  },

  async deleteProject(projectId) {
    const db = getDb();
    const del = db.transaction(() => {
      db.prepare(
        `DELETE FROM mentions WHERE response_id IN (
           SELECT r.id FROM responses r JOIN runs ru ON ru.id = r.run_id
           WHERE ru.project_id = ?)`
      ).run(projectId);
      db.prepare("DELETE FROM answer_codes WHERE project_id = ?").run(projectId);
      db.prepare(
        "DELETE FROM response_search_queries WHERE run_id IN (SELECT id FROM runs WHERE project_id = ?)"
      ).run(projectId);
      db.prepare(
        "DELETE FROM response_search_pages WHERE run_id IN (SELECT id FROM runs WHERE project_id = ?)"
      ).run(projectId);
      db.prepare(
        "DELETE FROM response_cited_passages WHERE run_id IN (SELECT id FROM runs WHERE project_id = ?)"
      ).run(projectId);
      db.prepare(
        "DELETE FROM responses WHERE run_id IN (SELECT id FROM runs WHERE project_id = ?)"
      ).run(projectId);
      db.prepare("DELETE FROM runs WHERE project_id = ?").run(projectId);
      db.prepare("DELETE FROM prompts WHERE project_id = ?").run(projectId);
      db.prepare("DELETE FROM intents WHERE project_id = ?").run(projectId);
      db.prepare("DELETE FROM dictionary_entries WHERE project_id = ?").run(
        projectId
      );
      db.prepare("DELETE FROM projects WHERE id = ?").run(projectId);
    });
    del();
  },

  async countResponses(runId) {
    const row = getDb()
      .prepare(`SELECT COUNT(*) AS n FROM responses WHERE run_id = ? AND prompt_id NOT IN ${HIDDEN_PROMPTS}`)
      .get(runId) as { n: number };
    return row.n;
  },

  async countResponsesByModel(runId) {
    const rows = getDb()
      .prepare(
        `SELECT model, COUNT(*) AS n FROM responses WHERE run_id = ? AND prompt_id NOT IN ${HIDDEN_PROMPTS} GROUP BY model`
      )
      .all(runId) as { model: string; n: number }[];
    return Object.fromEntries(rows.map((r) => [r.model, r.n]));
  },

  async listResponses(runId) {
    return (
      getDb()
        .prepare(`SELECT * FROM responses WHERE run_id = ? AND prompt_id NOT IN ${HIDDEN_PROMPTS} ORDER BY rowid`)
        .all(runId) as Record<string, unknown>[]
    ).map(
      (r) =>
        ({
          ...r,
          model: (r.model as string) ?? "",
          finish_reason: (r.finish_reason as string | null) ?? null,
          citations: r.citations ? JSON.parse(r.citations as string) : null,
          coder_model: (r.coder_model as string | null) ?? null,
          search_count: (r.search_count as number | null) ?? null,
        }) as ResponseRow
    );
  },

  async getResponse(id) {
    const r = getDb().prepare("SELECT * FROM responses WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      ...r,
      model: (r.model as string) ?? "",
      finish_reason: (r.finish_reason as string | null) ?? null,
      citations: r.citations ? JSON.parse(r.citations as string) : null,
      coder_model: (r.coder_model as string | null) ?? null,
      search_count: (r.search_count as number | null) ?? null,
    } as ResponseRow;
  },

  async listResponseMeta(runId: string, opts?: { textStats: true }) {
    // Local file: no egress to save, so derive from the full rows.
    const rows = await this.listResponses(runId);
    return rows.map(({ text, ...meta }) =>
      opts?.textStats
        ? { ...meta, text_head: text.slice(0, 700), word_count: text.split(/\s+/).length }
        : meta
    ) as ResponseStatsRow[];
  },

  async listResponseMetaByIds(runId: string, ids: string[]) {
    if (ids.length === 0) return [];
    // Local file: the run's meta rows (hidden prompts already left out),
    // narrowed to the ids - same rows the postgres query returns.
    const want = new Set(ids);
    return (await this.listResponseMeta(runId)).filter((r) => want.has(r.id));
  },

  async listMentionsForRun(runId) {
    return getDb()
      .prepare(
        `SELECT m.* FROM mentions m
         JOIN responses r ON r.id = m.response_id
         WHERE r.run_id = ?`
      )
      .all(runId) as MentionRow[];
  },

  async upsertAnswerCodes(codes) {
    if (!codes.length) return;
    const db = getDb();
    const cols = ANSWER_CODE_COLUMNS;
    const stmt = db.prepare(
      `INSERT OR REPLACE INTO answer_codes (${cols.join(", ")}) VALUES (${cols.map((c) => "@" + c).join(", ")})`
    );
    db.transaction((rows: typeof codes) => {
      for (const c of rows) stmt.run(answerCodesToRow(c));
    })(codes);
  },

  async listAnswerCodes(runId, source) {
    const rows = getDb()
      .prepare(
        `SELECT ${ANSWER_CODE_COLUMNS.join(", ")} FROM answer_codes WHERE run_id = ? AND source = ?
         AND response_id NOT IN (SELECT r.id FROM responses r WHERE r.run_id = answer_codes.run_id AND r.prompt_id IN ${HIDDEN_PROMPTS})
         ORDER BY response_id`
      )
      .all(runId, source) as Record<string, unknown>[];
    return rows.map(answerCodesFromRow);
  },

  async listAnswerPicks(runId, source) {
    const rows = getDb()
      .prepare(
        `SELECT top_pick, destinations, redirect_to FROM answer_codes WHERE run_id = ? AND source = ?
         AND (top_pick IS NOT NULL OR destinations IS NOT NULL OR redirect_to IS NOT NULL)
         AND response_id NOT IN (SELECT r.id FROM responses r WHERE r.run_id = answer_codes.run_id AND r.prompt_id IN ${HIDDEN_PROMPTS})`
      )
      .all(runId, source) as Record<string, unknown>[];
    return rows.map((r) => ({
      top_pick: (r.top_pick as string | null) ?? null,
      destinations: r.destinations == null ? null : JSON.parse(r.destinations as string),
      redirect_to: r.redirect_to == null ? null : JSON.parse(r.redirect_to as string),
    }));
  },

  async getCodesSource(projectId) {
    const row = getDb()
      .prepare("SELECT codes_source FROM projects WHERE id = ?")
      .get(projectId) as { codes_source: string | null } | undefined;
    return row?.codes_source ?? null;
  },

  async setCodesSource(projectId, source) {
    getDb().prepare("UPDATE projects SET codes_source = ? WHERE id = ?").run(source, projectId);
  },

  async getCodeGroups(projectId) {
    const row = getDb()
      .prepare("SELECT code_groups FROM projects WHERE id = ?")
      .get(projectId) as { code_groups: string | null } | undefined;
    return row?.code_groups ?? null;
  },

  async getSiteOwners(projectId) {
    const row = getDb()
      .prepare("SELECT site_owners FROM projects WHERE id = ?")
      .get(projectId) as { site_owners: string | null } | undefined;
    return row?.site_owners ?? null;
  },

  async setSiteOwners(projectId, json) {
    getDb().prepare("UPDATE projects SET site_owners = ? WHERE id = ?").run(json, projectId);
  },

  async getSiteTypes(projectId) {
    const row = getDb()
      .prepare("SELECT site_types FROM projects WHERE id = ?")
      .get(projectId) as { site_types: string | null } | undefined;
    return row?.site_types ?? null;
  },

  async setSiteTypes(projectId, json) {
    getDb().prepare("UPDATE projects SET site_types = ? WHERE id = ?").run(json, projectId);
  },

  async setCodeGroups(projectId, groupsJson) {
    getDb().prepare("UPDATE projects SET code_groups = ? WHERE id = ?").run(groupsJson, projectId);
  },

  async getAnalysisDecision(projectId) {
    const row = getDb()
      .prepare("SELECT analysis_decision FROM projects WHERE id = ?")
      .get(projectId) as { analysis_decision: string | null } | undefined;
    return row?.analysis_decision ?? null;
  },

  async setAnalysisDecision(projectId, decisionJson) {
    getDb()
      .prepare("UPDATE projects SET analysis_decision = ? WHERE id = ?")
      .run(decisionJson, projectId);
  },

  async getMatchupQueue(projectId) {
    const row = getDb().prepare("SELECT matchup_queue FROM projects WHERE id = ?").get(projectId) as
      | { matchup_queue: string | null }
      | undefined;
    return row?.matchup_queue ?? null;
  },

  async setMatchupQueue(projectId, queueJson) {
    getDb().prepare("UPDATE projects SET matchup_queue = ? WHERE id = ?").run(queueJson, projectId);
  },

  async insertHiddenPrompts(projectId, prompts) {
    const db = getDb();
    const stmt = db.prepare(
      "INSERT INTO prompts (id, project_id, text, theme, intent_id, asker, staged, replaces) VALUES (?, ?, ?, ?, ?, ?, 1, NULL)"
    );
    const ids: string[] = [];
    db.transaction(() => {
      for (const p of prompts) {
        const id = crypto.randomUUID();
        stmt.run(id, projectId, p.text, p.theme, p.intentId, p.asker);
        ids.push(id);
      }
    })();
    return ids;
  },

  async deleteHiddenPrompts(projectId, ids) {
    if (ids.length === 0) return 0;
    const db = getDb();
    const stmt = db.prepare("DELETE FROM prompts WHERE id = ? AND project_id = ? AND staged = 1 AND replaces IS NULL");
    let n = 0;
    db.transaction(() => {
      for (const id of ids) n += stmt.run(id, projectId).changes;
    })();
    return n;
  },

  async activateMatchups(projectId, input) {
    const db = getDb();
    return db.transaction(() => {
      const row = db.prepare("SELECT matchup_queue FROM projects WHERE id = ?").get(projectId) as
        | { matchup_queue: string | null }
        | undefined;
      if ((row?.matchup_queue ?? null) !== input.expectQueue) return false;
      const ins = db.prepare(
        "INSERT OR IGNORE INTO intents (id, project_id, stage, layer, situation, angle, mode, qtype, concern, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const i of input.intents)
        ins.run(i.id, projectId, i.stage, i.layer, i.situation, i.angle, i.mode, i.qtype, i.concern, i.text);
      const live = db.prepare("UPDATE prompts SET staged = 0 WHERE id = ? AND project_id = ? AND staged = 1 AND replaces IS NULL");
      for (const id of input.livePromptIds) live.run(id, projectId);
      const retire = db.prepare("UPDATE prompts SET retired = 1 WHERE id = ? AND project_id = ? AND COALESCE(staged, 0) = 0");
      for (const id of input.retirePromptIds) retire.run(id, projectId);
      db.prepare("UPDATE projects SET matchup_queue = ? WHERE id = ?").run(input.nextQueue, projectId);
      return true;
    })();
  },

  async listAnswerCodeIds(runId, source) {
    const rows = getDb()
      .prepare("SELECT response_id FROM answer_codes WHERE run_id = ? AND source = ?")
      .all(runId, source) as { response_id: string }[];
    return rows.map((r) => r.response_id);
  },

  async countAnswerCodes(runId, source) {
    const row = getDb()
      .prepare("SELECT COUNT(*) AS n FROM answer_codes WHERE run_id = ? AND source = ?")
      .get(runId, source) as { n: number };
    return row.n;
  },

  async getReasonsAdapter(projectId) {
    const row = getDb()
      .prepare("SELECT reasons_adapter FROM projects WHERE id = ?")
      .get(projectId) as { reasons_adapter: string | null } | undefined;
    return row?.reasons_adapter ?? null;
  },

  async setReasonsAdapter(projectId, adapter) {
    getDb().prepare("UPDATE projects SET reasons_adapter = ? WHERE id = ?").run(adapter, projectId);
  },

  async getCoderInputs(projectId) {
    const row = getDb()
      .prepare("SELECT coder_inputs FROM projects WHERE id = ?")
      .get(projectId) as { coder_inputs: string | null } | undefined;
    return row?.coder_inputs ?? null;
  },

  async setCoderInputs(projectId, inputsJson) {
    getDb().prepare("UPDATE projects SET coder_inputs = ? WHERE id = ?").run(inputsJson, projectId);
  },
};
