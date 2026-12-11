import postgres from "postgres";
import type { TransactionSql } from "postgres";
import type {
  AnswerLabel,
  CodingAssignment,
  DictionaryEntry,
  Framing,
  HumanCode,
  Intent,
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

declare global {
  // eslint-disable-next-line no-var
  var __procerno_sql: ReturnType<typeof postgres> | undefined;
  // eslint-disable-next-line no-var
  var __procerno_schema: Promise<void> | undefined;
}

function getSql() {
  if (!globalThis.__procerno_sql) {
    const url = process.env.DATABASE_URL!;
    // Hosted poolers (Supabase supavisor) expect TLS; local dev databases
    // usually don't have certs. prepare:false is required for
    // transaction-mode poolers.
    const local = /localhost|127\.0\.0\.1/.test(url);
    globalThis.__procerno_sql = postgres(url, {
      prepare: false,
      max: 5,
      ssl: local ? undefined : "require",
      // ensureSchema's IF NOT EXISTS statements raise a NOTICE per existing
      // object on every cold boot; drop them (errors are unaffected).
      onnotice: () => {},
    });
  }
  return globalThis.__procerno_sql;
}

function ensureSchema(): Promise<void> {
  if (!globalThis.__procerno_schema) {
    const sql = getSql();
    globalThis.__procerno_schema = (async () => {
      // Once per DEPLOY, not once per server instance (2026-11-10): the ~110
      // idempotent statements below cost about a second on every cold start,
      // before any request could read its cache. A deploy's first instance
      // runs them and leaves a marker row; later instances of the same deploy
      // read the marker (one query) and skip them. Local runs carry no commit
      // id and always run the statements, as before.
      const sha = process.env.VERCEL_GIT_COMMIT_SHA;
      const marker = sha ? `schema_ok:${sha}` : null;
      let applied = false;
      if (marker) {
        try {
          applied = (await sql`SELECT 1 FROM llm_cache WHERE key = ${marker}`).length > 0;
        } catch {
          applied = false; // a brand-new database has no llm_cache yet
        }
      }
      if (!applied) {
      await sql`CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        brand TEXT NOT NULL,
        competitors TEXT NOT NULL,
        category TEXT NOT NULL,
        audience TEXT,
        schedule TEXT NOT NULL DEFAULT 'none',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS schedule TEXT NOT NULL DEFAULT 'none'`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS user_id TEXT`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS reason_taxonomy TEXT NOT NULL DEFAULT '[]'`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS taxonomy_proposal TEXT`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS taxonomy_status TEXT NOT NULL DEFAULT 'pending'`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS taxonomy_original TEXT`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS taxonomy_decision TEXT`;
      // The worries gate's recommended-vs-decided record (2026-10-01) -
      // the worry recommender's training data.
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS worry_decision TEXT`;
      // The whole setup's offered-vs-accepted record (2026-10-06).
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS setup_decision TEXT`;
      // The brand-dictionary gate's served-vs-decided record (2026-10-14).
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS dictionary_decision TEXT`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS dictionary_status TEXT NOT NULL DEFAULT 'pending'`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS brand_observations TEXT`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS dictionary_version INTEGER NOT NULL DEFAULT 1`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS engine_set TEXT NOT NULL DEFAULT '[]'`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS org_id TEXT`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS evidence_drawer INTEGER NOT NULL DEFAULT 1`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS human_override INTEGER NOT NULL DEFAULT 0`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS moderators TEXT`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS scenario_journeys TEXT`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS instrument_version INTEGER NOT NULL DEFAULT 0`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ`;
      await sql`CREATE TABLE IF NOT EXISTS intents (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        stage TEXT NOT NULL,
        layer TEXT NOT NULL,
        situation TEXT,
        angle TEXT NOT NULL,
        text TEXT NOT NULL,
        seq SERIAL
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_intents_project ON intents (project_id)`;
      await sql`ALTER TABLE intents ADD COLUMN IF NOT EXISTS mode TEXT`;
      await sql`ALTER TABLE intents ADD COLUMN IF NOT EXISTS qtype TEXT`;
      // The worries module (2026-10-01): a doubt cell's ratified worry -
      // the dashboard's attribution key for the doubt views.
      await sql`ALTER TABLE intents ADD COLUMN IF NOT EXISTS concern TEXT`;
      await sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS pipeline TEXT NOT NULL DEFAULT 'live'`;
      await sql`CREATE TABLE IF NOT EXISTS run_batches (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        vendor TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        provider_batch_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'submitted',
        manifest TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      await sql`CREATE TABLE IF NOT EXISTS setup_feedback (
        id TEXT PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        email TEXT,
        category TEXT NOT NULL,
        audience TEXT,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL
      )`;
      await sql`ALTER TABLE prompts ADD COLUMN IF NOT EXISTS intent_id TEXT`;
      await sql`ALTER TABLE prompts ADD COLUMN IF NOT EXISTS asker TEXT`;
      await sql`CREATE TABLE IF NOT EXISTS answer_labels (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        response_id TEXT NOT NULL,
        metric TEXT NOT NULL,
        brand_norm TEXT NOT NULL,
        brand TEXT NOT NULL,
        verdict INTEGER NOT NULL,
        labeled_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (response_id, metric, brand_norm)
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_labels_project ON answer_labels (project_id)`;
      await sql`CREATE TABLE IF NOT EXISTS coding_assignments (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        name TEXT NOT NULL,
        metric TEXT NOT NULL,
        items TEXT NOT NULL,
        token TEXT NOT NULL UNIQUE,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_codings_project ON coding_assignments (project_id)`;
      await sql`CREATE TABLE IF NOT EXISTS human_codes (
        id TEXT PRIMARY KEY,
        assignment_id TEXT NOT NULL,
        response_id TEXT NOT NULL,
        metric TEXT NOT NULL,
        brand_norm TEXT NOT NULL,
        brand TEXT NOT NULL,
        verdict INTEGER NOT NULL,
        coder TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (assignment_id, response_id, metric, brand_norm, coder)
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_human_codes_assignment ON human_codes (assignment_id)`;
      await sql`CREATE TABLE IF NOT EXISTS orgs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      await sql`CREATE TABLE IF NOT EXISTS org_members (
        org_id TEXT NOT NULL REFERENCES orgs(id),
        email TEXT NOT NULL,
        role TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (org_id, email)
      )`;
      await sql`CREATE TABLE IF NOT EXISTS staff_users (
        email TEXT PRIMARY KEY
      )`;
      await sql`INSERT INTO staff_users (email) VALUES (${"tyler@resondex.com"}) ON CONFLICT DO NOTHING`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS top_pick_brand TEXT`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS outcome TEXT`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS reason_codes TEXT`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS clarification_requested INTEGER`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS gives_recommendation INTEGER`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS includes_prices INTEGER`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS includes_specs INTEGER`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS total_recommendations INTEGER`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS focus_quote TEXT`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS focus_interpretation TEXT`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS input_tokens INTEGER`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS output_tokens INTEGER`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS coder_usage TEXT`;
      await sql`CREATE TABLE IF NOT EXISTS cost_log (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        run_id TEXT,
        purpose TEXT NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        searches INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      await sql`CREATE INDEX IF NOT EXISTS cost_log_project ON cost_log(project_id)`;
      await sql`ALTER TABLE cost_log ADD COLUMN IF NOT EXISTS rnd BOOLEAN NOT NULL DEFAULT FALSE`;
      await sql`ALTER TABLE cost_log ADD COLUMN IF NOT EXISTS setup_id TEXT`;
      // Exact collection accounting (2026-10-10): engine attribution, batch
      // flag, cache tokens, vendor-reported cost, write-time USD, raw usage.
      await sql`ALTER TABLE cost_log ADD COLUMN IF NOT EXISTS engine TEXT`;
      await sql`ALTER TABLE cost_log ADD COLUMN IF NOT EXISTS batch BOOLEAN NOT NULL DEFAULT FALSE`;
      await sql`ALTER TABLE cost_log ADD COLUMN IF NOT EXISTS cached_input_tokens INTEGER NOT NULL DEFAULT 0`;
      await sql`ALTER TABLE cost_log ADD COLUMN IF NOT EXISTS cache_write_tokens INTEGER NOT NULL DEFAULT 0`;
      await sql`ALTER TABLE cost_log ADD COLUMN IF NOT EXISTS vendor_cost_usd DOUBLE PRECISION`;
      await sql`ALTER TABLE cost_log ADD COLUMN IF NOT EXISTS cost_usd DOUBLE PRECISION`;
      await sql`ALTER TABLE cost_log ADD COLUMN IF NOT EXISTS usage_raw TEXT`;
      await sql`CREATE INDEX IF NOT EXISTS cost_log_run ON cost_log(run_id)`;
      await sql`CREATE TABLE IF NOT EXISTS dictionary_entries (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id),
        canonical TEXT NOT NULL,
        aliases TEXT NOT NULL DEFAULT '[]',
        display_name TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      await sql`ALTER TABLE dictionary_entries ADD COLUMN IF NOT EXISTS display_name TEXT`;
      await sql`ALTER TABLE dictionary_entries ADD COLUMN IF NOT EXISTS confirmed_aliases TEXT NOT NULL DEFAULT '[]'`;
      await sql`ALTER TABLE dictionary_entries ADD COLUMN IF NOT EXISTS parent TEXT`;
      await sql`ALTER TABLE dictionary_entries ADD COLUMN IF NOT EXISTS role TEXT`;
      await sql`ALTER TABLE dictionary_entries ADD COLUMN IF NOT EXISTS analyzed BOOLEAN`;
      await sql`CREATE TABLE IF NOT EXISTS user_plans (
        user_id TEXT PRIMARY KEY,
        plan TEXT NOT NULL DEFAULT 'free'
      )`;
      await sql`CREATE TABLE IF NOT EXISTS llm_cache (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      // Attribution metadata (never part of the key): eviction + spend
      // accounting per brand/source without breaking cross-tenant dedup.
      await sql`ALTER TABLE llm_cache ADD COLUMN IF NOT EXISTS brand TEXT`;
      await sql`ALTER TABLE llm_cache ADD COLUMN IF NOT EXISTS category TEXT`;
      await sql`ALTER TABLE llm_cache ADD COLUMN IF NOT EXISTS source TEXT`;
      await sql`ALTER TABLE llm_cache ADD COLUMN IF NOT EXISTS project_id TEXT`;
      await sql`CREATE INDEX IF NOT EXISTS idx_llm_cache_brand ON llm_cache (brand)`;
      await sql`CREATE TABLE IF NOT EXISTS setup_drafts (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        brand TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT '',
        competitors TEXT NOT NULL DEFAULT '[]',
        audience TEXT,
        prompts TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      await sql`ALTER TABLE setup_drafts ADD COLUMN IF NOT EXISTS wizard TEXT`;
      await sql`CREATE TABLE IF NOT EXISTS prompts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id),
        text TEXT NOT NULL,
        theme TEXT NOT NULL,
        seq SERIAL
      )`;
      await sql`ALTER TABLE prompts ADD COLUMN IF NOT EXISTS flagged INTEGER NOT NULL DEFAULT 0`;
      await sql`ALTER TABLE prompts ADD COLUMN IF NOT EXISTS flag_reason TEXT`;
      await sql`ALTER TABLE prompts ADD COLUMN IF NOT EXISTS suggested_alternatives TEXT NOT NULL DEFAULT '[]'`;
      await sql`ALTER TABLE prompts ADD COLUMN IF NOT EXISTS retired INTEGER NOT NULL DEFAULT 0`;
      // Staged replacement wordings (2026-11-11, the question check's
      // first-wave review): staged and replaced prompts are hidden from
      // every response / code listing.
      await sql`ALTER TABLE prompts ADD COLUMN IF NOT EXISTS staged INTEGER NOT NULL DEFAULT 0`;
      await sql`ALTER TABLE prompts ADD COLUMN IF NOT EXISTS replaces TEXT`;
      await sql`ALTER TABLE prompts ADD COLUMN IF NOT EXISTS replaced_by TEXT`;
      // Keeps the hidden-wording filter on every answer listing an index probe.
      await sql`CREATE INDEX IF NOT EXISTS idx_prompts_hidden ON prompts(id) WHERE staged = 1 OR replaced_by IS NOT NULL`;
      // The question check's flag log (2026-11-11): one row per (run, prompt).
      await sql`CREATE TABLE IF NOT EXISTS prompt_flags (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        prompt_id TEXT NOT NULL,
        intent_id TEXT,
        stage TEXT,
        kind TEXT NOT NULL,
        prompt_text TEXT NOT NULL,
        rate DOUBLE PRECISION,
        siblings_rate DOUBLE PRECISION,
        answers INTEGER,
        reason TEXT,
        examples TEXT,
        suggested_text TEXT,
        suggestion_meta TEXT,
        staged_prompt_id TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        resolved_at TIMESTAMPTZ,
        resolved_text TEXT,
        UNIQUE (run_id, prompt_id)
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_prompt_flags_project ON prompt_flags(project_id)`;
      await sql`CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id),
        model TEXT NOT NULL,
        repeats INTEGER NOT NULL,
        status TEXT NOT NULL,
        error TEXT,
        started_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      await sql`CREATE TABLE IF NOT EXISTS responses (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES runs(id),
        prompt_id TEXT NOT NULL REFERENCES prompts(id),
        repeat_idx INTEGER NOT NULL,
        text TEXT NOT NULL,
        seq SERIAL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      await sql`CREATE TABLE IF NOT EXISTS mentions (
        id TEXT PRIMARY KEY,
        response_id TEXT NOT NULL REFERENCES responses(id),
        brand TEXT NOT NULL,
        brand_norm TEXT NOT NULL,
        rank INTEGER NOT NULL,
        framing TEXT NOT NULL
      )`;
      // Multi-engine: a task is prompt × repeat × ENGINE. Backfill the model
      // on pre-multi-engine rows from their run, then re-key the index.
      await sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS models TEXT NOT NULL DEFAULT '[]'`;
      // Per-surface cadence (2026-10-01): JSON array of the surfaces a run
      // carried; NULL on earlier runs = every surface.
      await sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS surfaces TEXT`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS model TEXT`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS finish_reason TEXT`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS citations TEXT`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS coder_model TEXT`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS search_count INTEGER`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS discovery_codes TEXT`;
      await sql`ALTER TABLE responses ADD COLUMN IF NOT EXISTS discovery_brands TEXT`;
      await sql`UPDATE responses r SET model = ru.model FROM runs ru
        WHERE r.run_id = ru.id AND (r.model IS NULL OR r.model = '')`;
      // answer_codes (2026-10-27): v2 / Set C codes per (answer, source);
      // projects.codes_source names the source the views read.
      await sql.unsafe(`CREATE TABLE IF NOT EXISTS answer_codes (
        ${ANSWER_CODE_DDL},
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (response_id, source)
      )`);
      await sql`CREATE INDEX IF NOT EXISTS idx_answer_codes_run ON answer_codes(run_id, source)`;
      // runDataSignature's newest-code lookup, without reading the wide rows.
      await sql`CREATE INDEX IF NOT EXISTS idx_answer_codes_run_created ON answer_codes(run_id, created_at)`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS codes_source TEXT`;
      // projects.code_groups (2026-10-27): the reasons view's display rollup map.
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS code_groups TEXT`;
      // projects.site_owners (2026-11-19): the sites a person entered as brands' own, JSON (lib/site_owners.ts).
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS site_owners TEXT`;
      // projects.site_types (2026-12-10): the site types a person entered in the Sites tab, JSON (lib/site_types.ts).
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS site_types TEXT`;
      // projects.analysis_decision (2026-11-03): the analysis tier's portfolio
      // record (suggested vs decided triage per position), JSON.
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS analysis_decision TEXT`;
      // projects.matchup_queue (2026-11-13): the "Ask this matchup" queue, JSON.
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS matchup_queue TEXT`;
      // projects.reasons_adapter (2026-10-29): two-pass routing - the
      // tracker's reasons adapter model id; NULL = single-pass coding.
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS reasons_adapter TEXT`;
      // projects.coder_inputs (2026-10-29): the tracker's frozen coder prompt
      // inputs (flag vocabulary, advocacy criticisms), JSON.
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS coder_inputs TEXT`;
      // Sample / Scan foundation (2026-12-07): every column defaults to the
      // tracker behaviour (kind 'tracker', NULL = product default / none).
      // None of these tables is hashed by row text in runDataRevision.
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'tracker'`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS sample_id TEXT`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS search_cap INTEGER`;
      await sql`ALTER TABLE projects ADD COLUMN IF NOT EXISTS own_assets TEXT`;
      await sql`ALTER TABLE runs ADD COLUMN IF NOT EXISTS search_cap INTEGER`;
      await sql`ALTER TABLE prompts ADD COLUMN IF NOT EXISTS repeats INTEGER`;
      await sql`CREATE TABLE IF NOT EXISTS samples (
        id TEXT PRIMARY KEY,
        owner_id TEXT,
        name TEXT NOT NULL,
        brand TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      // What a search answer searched for: its own table, NOT a responses
      // column - runDataRevision hashes responses by whole-row text, and a
      // new column (even NULL) would change that text for every stored
      // answer and re-key every saved view.
      await sql`CREATE TABLE IF NOT EXISTS response_search_queries (
        response_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        queries TEXT NOT NULL
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_response_search_queries_run ON response_search_queries(run_id)`;
      // The pages each search returned or opened, and Claude's cited passages (2026-12-10, capture only): own
      // tables for the same reason as response_search_queries - no responses row changes, the revision stays put.
      await sql`CREATE TABLE IF NOT EXISTS response_search_pages (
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
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_response_search_pages_run ON response_search_pages(run_id)`;
      await sql`CREATE TABLE IF NOT EXISTS response_cited_passages (
        response_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        url TEXT NOT NULL,
        title TEXT,
        passage TEXT NOT NULL,
        start_pos INTEGER NOT NULL,
        end_pos INTEGER NOT NULL,
        PRIMARY KEY (response_id, seq)
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_response_cited_passages_run ON response_cited_passages(run_id)`;
      await sql`DROP INDEX IF EXISTS idx_responses_task`;
      await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_responses_task_engine
        ON responses(run_id, prompt_id, repeat_idx, model)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_prompts_project ON prompts(project_id)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_runs_project ON runs(project_id)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_responses_run ON responses(run_id)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_mentions_response ON mentions(response_id)`;
      } // end: schema statements, skipped when this deploy already applied them
      // The app reads and writes as the table owner over DATABASE_URL, which
      // bypasses RLS — but Supabase also exposes every public table through
      // its REST API to anyone holding the browser-public anon key. RLS with
      // no policies is the lock: owner unaffected, REST sees nothing. Runs on
      // every boot so a newly created table can never ship exposed.
      const bare = await sql`SELECT tablename FROM pg_tables
        WHERE schemaname = 'public' AND NOT rowsecurity`;
      for (const t of bare) {
        await sql`ALTER TABLE public.${sql(t.tablename as string)} ENABLE ROW LEVEL SECURITY`;
      }
      if (marker && !applied) {
        await sql`INSERT INTO llm_cache (key, value, created_at) VALUES (${marker}, 'ok', now())
          ON CONFLICT (key) DO NOTHING`;
      }
    })();
  }
  return globalThis.__procerno_schema;
}

async function db() {
  await ensureSchema();
  return getSql();
}

// postgres.js returns Date objects for timestamps; the app's types use strings.
function iso(v: unknown): string | null {
  return v instanceof Date ? v.toISOString() : ((v as string | null) ?? null);
}

function rowToProject(r: Record<string, unknown>): Project {
  return {
    id: r.id as string,
    name: r.name as string,
    brand: r.brand as string,
    competitors: JSON.parse(r.competitors as string),
    category: r.category as string,
    audience: (r.audience as string | null) ?? null,
    schedule: (r.schedule as Project["schedule"]) ?? "none",
    user_id: (r.user_id as string | null) ?? null,
    org_id: (r.org_id as string | null) ?? null,
    reason_taxonomy: JSON.parse((r.reason_taxonomy as string) ?? "[]"),
    taxonomy_proposal: (r.taxonomy_proposal as string | null) ?? null,
    taxonomy_status: (r.taxonomy_status as string) ?? "pending",
    taxonomy_original: (r.taxonomy_original as string | null) ?? null,
    taxonomy_decision: (r.taxonomy_decision as string | null) ?? null,
    dictionary_status: (r.dictionary_status as string) ?? "pending",
    brand_observations: (r.brand_observations as string | null) ?? null,
    engine_set: JSON.parse((r.engine_set as string) ?? "[]"),
    dictionary_version: (r.dictionary_version as number) ?? 1,
    evidence_drawer: (r.evidence_drawer as number) ?? 1,
    human_override: (r.human_override as number) ?? 0,
    moderators: (r.moderators as string | null) ?? null,
    scenario_journeys: (r.scenario_journeys as string | null) ?? null,
    instrument_version: (r.instrument_version as number) ?? 0,
    codes_source: (r.codes_source as string | null) ?? null,
    archived_at: iso(r.archived_at) ?? null,
    kind: ((r.kind as Project["kind"] | null) ?? "tracker") as Project["kind"],
    sample_id: (r.sample_id as string | null) ?? null,
    search_cap: r.search_cap == null ? null : Number(r.search_cap),
    created_at: iso(r.created_at)!,
  };
}

function rowToSample(r: Record<string, unknown>): Sample {
  return {
    id: r.id as string,
    owner_id: (r.owner_id as string | null) ?? null,
    name: r.name as string,
    brand: r.brand as string,
    created_at: iso(r.created_at)!,
  };
}

function rowToDictEntry(r: Record<string, unknown>): DictionaryEntry {
  return {
    id: r.id as string,
    project_id: r.project_id as string,
    canonical: r.canonical as string,
    aliases: JSON.parse((r.aliases as string) ?? "[]"),
    display_name: (r.display_name as string | null) ?? null,
    status: r.status as DictionaryEntry["status"],
    confirmed: JSON.parse((r.confirmed_aliases as string) ?? "[]"),
    parent: (r.parent as string | null) ?? null,
    role: (r.role as DictionaryEntry["role"]) ?? null,
    analyzed: (r.analyzed as boolean | null) ?? true,
    version: (r.version as number) ?? 1,
    created_at: iso(r.created_at)!,
  };
}

function rowToDraft(r: Record<string, unknown>): SetupDraft {
  return {
    id: r.id as string,
    user_id: (r.user_id as string | null) ?? null,
    brand: r.brand as string,
    category: (r.category as string) ?? "",
    competitors: JSON.parse((r.competitors as string) ?? "[]"),
    audience: (r.audience as string | null) ?? null,
    prompts: r.prompts ? JSON.parse(r.prompts as string) : null,
    wizard: r.wizard ? JSON.parse(r.wizard as string) : null,
    updated_at: iso(r.updated_at)!,
  };
}

function flagRow(r: Record<string, unknown>): PromptFlagRow {
  return {
    id: r.id as string,
    project_id: r.project_id as string,
    run_id: r.run_id as string,
    prompt_id: r.prompt_id as string,
    intent_id: (r.intent_id as string | null) ?? null,
    stage: (r.stage as string | null) ?? null,
    kind: r.kind as string,
    prompt_text: r.prompt_text as string,
    rate: r.rate == null ? null : Number(r.rate),
    siblings_rate: r.siblings_rate == null ? null : Number(r.siblings_rate),
    answers: r.answers == null ? null : Number(r.answers),
    reason: (r.reason as string | null) ?? null,
    examples: (r.examples as string | null) ?? null,
    suggested_text: (r.suggested_text as string | null) ?? null,
    suggestion_meta: (r.suggestion_meta as string | null) ?? null,
    staged_prompt_id: (r.staged_prompt_id as string | null) ?? null,
    status: r.status as PromptFlagRow["status"],
    created_at: iso(r.created_at)!,
    resolved_at: iso(r.resolved_at),
    resolved_text: (r.resolved_text as string | null) ?? null,
  };
}

function promptRow(r: Record<string, unknown>): Prompt {
  // prompts.repeats (2026-12-07) rides the row only when set, so a prompt with no own count is byte-identical to
  // before in every payload that carries it.
  const { repeats, ...rest } = r;
  return {
    ...rest,
    ...(repeats != null ? { repeats: Number(repeats) } : {}),
    flagged: (r.flagged as number) ?? 0,
    retired: (r.retired as number) ?? 0,
    staged: (r.staged as number) ?? 0,
    replaces: (r.replaces as string | null) ?? null,
    replaced_by: (r.replaced_by as string | null) ?? null,
    suggested_alternatives: JSON.parse((r.suggested_alternatives as string) ?? "[]"),
  } as unknown as Prompt;
}

/** Every responses column but the answer body (and seq, used only to order). */
const RESPONSE_META_COLUMNS = [
  "id", "run_id", "prompt_id", "repeat_idx", "model", "finish_reason",
  "citations", "coder_model", "search_count", "input_tokens", "output_tokens",
  "coder_usage", "top_pick_brand", "outcome", "reason_codes",
  "clarification_requested", "gives_recommendation", "includes_prices",
  "includes_specs", "total_recommendations", "focus_quote",
  "focus_interpretation", "discovery_codes", "discovery_brands", "created_at",
];

function responseMeta(r: Record<string, unknown>): ResponseMetaRow {
  return {
    id: r.id as string,
    run_id: r.run_id as string,
    prompt_id: r.prompt_id as string,
    repeat_idx: r.repeat_idx as number,
    model: (r.model as string | null) ?? "",
    finish_reason: (r.finish_reason as string | null) ?? null,
    citations: r.citations ? JSON.parse(r.citations as string) : null,
    coder_model: (r.coder_model as string | null) ?? null,
    search_count: (r.search_count as number | null) ?? null,
    input_tokens: (r.input_tokens as number | null) ?? null,
    output_tokens: (r.output_tokens as number | null) ?? null,
    coder_usage: (r.coder_usage as string | null) ?? null,
    top_pick_brand: (r.top_pick_brand as string | null) ?? null,
    outcome: (r.outcome as ResponseMetaRow["outcome"]) ?? null,
    reason_codes: (r.reason_codes as string | null) ?? null,
    clarification_requested: (r.clarification_requested as number | null) ?? null,
    gives_recommendation: (r.gives_recommendation as number | null) ?? null,
    includes_prices: (r.includes_prices as number | null) ?? null,
    includes_specs: (r.includes_specs as number | null) ?? null,
    total_recommendations: (r.total_recommendations as number | null) ?? null,
    focus_quote: (r.focus_quote as string | null) ?? null,
    focus_interpretation: (r.focus_interpretation as string | null) ?? null,
    discovery_codes: (r.discovery_codes as string | null) ?? null,
    discovery_brands: (r.discovery_brands as string | null) ?? null,
    created_at: iso(r.created_at)!,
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

function rowToRun(r: Record<string, unknown>): Run {
  return {
    id: r.id as string,
    project_id: r.project_id as string,
    model: r.model as string,
    models: (() => {
      try {
        const v = JSON.parse((r.models as string) ?? "[]");
        return Array.isArray(v) && v.length > 0 ? v : [r.model as string];
      } catch {
        return [r.model as string];
      }
    })(),
    repeats: r.repeats as number,
    status: r.status as Run["status"],
    pipeline: ((r.pipeline as Run["pipeline"]) ?? "live"),
    surfaces: parseSurfaces(r.surfaces),
    search_cap: r.search_cap == null ? null : Number(r.search_cap),
    error: (r.error as string | null) ?? null,
    started_at: iso(r.started_at),
    completed_at: iso(r.completed_at),
    created_at: iso(r.created_at)!,
  };
}

/** Replace one answer's stored search pages and/or cited passages inside the caller's transaction (null / empty =
 * none). One multi-row INSERT per table - an answer can carry 100+ pages. */
async function writeSearchCapture(
  tx: TransactionSql<Record<string, never>>,
  responseId: string,
  runId: string,
  pages: SearchPage[] | null | undefined,
  passages: CitedPassage[] | null | undefined,
  which: { pages: boolean; passages: boolean }
): Promise<void> {
  if (which.pages) {
    await tx`DELETE FROM response_search_pages WHERE response_id = ${responseId}`;
    const rows = searchPageRows(responseId, runId, pages);
    if (rows.length > 0) await tx`INSERT INTO response_search_pages ${tx(rows, ...SEARCH_PAGE_COLUMNS)}`;
  }
  if (which.passages) {
    await tx`DELETE FROM response_cited_passages WHERE response_id = ${responseId}`;
    const rows = citedPassageRows(responseId, runId, passages);
    if (rows.length > 0) await tx`INSERT INTO response_cited_passages ${tx(rows, ...CITED_PASSAGE_COLUMNS)}`;
  }
}

async function insertMentions(
  tx: TransactionSql<Record<string, never>>,
  responseId: string,
  mentions: { brand: string; framing: Framing }[]
): Promise<void> {
  for (let i = 0; i < mentions.length; i++) {
    const m = mentions[i];
    await tx`INSERT INTO mentions (id, response_id, brand, brand_norm, rank, framing)
      VALUES (${crypto.randomUUID()}, ${responseId}, ${m.brand}, ${matchKey(m.brand)}, ${i + 1}, ${m.framing})`;
  }
}

export const pgStore: Store = {
  async createProject(input) {
    const sql = await db();
    const id = crypto.randomUUID();
    await sql`INSERT INTO projects (id, name, brand, competitors, category, audience, user_id, reason_taxonomy, engine_set, moderators, scenario_journeys, instrument_version, kind, sample_id, search_cap)
      VALUES (${id}, ${input.name}, ${input.brand}, ${JSON.stringify(input.competitors)}, ${input.category}, ${input.audience}, ${input.userId}, ${JSON.stringify(input.reasonTaxonomy)}, ${JSON.stringify(input.engineSet)}, ${input.moderators ?? null}, ${input.scenarioJourneys ?? null}, ${input.instrumentVersion ?? 0}, ${input.kind ?? "tracker"}, ${input.sampleId ?? null}, ${input.searchCap ?? null})`;
    return (await this.getProject(id))!;
  },

  async createSample(input) {
    const sql = await db();
    const id = crypto.randomUUID();
    await sql`INSERT INTO samples (id, owner_id, name, brand) VALUES (${id}, ${input.ownerId}, ${input.name}, ${input.brand})`;
    return (await this.getSample(id))!;
  },

  async getSample(id) {
    const sql = await db();
    const rows = await sql`SELECT * FROM samples WHERE id = ${id}`;
    return rows[0] ? rowToSample(rows[0]) : null;
  },

  async listSamples(ownerId) {
    const sql = await db();
    const rows =
      ownerId === undefined
        ? await sql`SELECT * FROM samples ORDER BY created_at DESC`
        : await sql`SELECT * FROM samples WHERE owner_id = ${ownerId} ORDER BY created_at DESC`;
    return rows.map(rowToSample);
  },

  async listSampleProjects(sampleId) {
    const sql = await db();
    const rows = await sql`SELECT * FROM projects WHERE sample_id = ${sampleId} ORDER BY created_at`;
    return rows.map(rowToProject);
  },

  async setProjectSearchCap(projectId, cap) {
    const sql = await db();
    await sql`UPDATE projects SET search_cap = ${cap} WHERE id = ${projectId}`;
  },

  async setPromptRepeats(promptId, repeats) {
    const sql = await db();
    await sql`UPDATE prompts SET repeats = ${repeats} WHERE id = ${promptId}`;
  },

  async getOwnAssets(projectId) {
    const sql = await db();
    const rows = await sql`SELECT own_assets FROM projects WHERE id = ${projectId}`;
    return (rows[0]?.own_assets as string | null | undefined) ?? null;
  },

  async setOwnAssets(projectId, json) {
    const sql = await db();
    await sql`UPDATE projects SET own_assets = ${json} WHERE id = ${projectId}`;
  },

  async listSearchQueries(runId) {
    const sql = await db();
    const rows = await sql`SELECT response_id, queries FROM response_search_queries WHERE run_id = ${runId}`;
    const out: { responseId: string; queries: string[] }[] = [];
    for (const r of rows) {
      try {
        const q = JSON.parse(r.queries as string);
        if (Array.isArray(q)) out.push({ responseId: r.response_id as string, queries: q.filter((x): x is string => typeof x === "string") });
      } catch {
        // An unreadable row carries no queries.
      }
    }
    return out;
  },

  async listSearchPages(runId) {
    const sql = await db();
    const rows = await sql`SELECT response_id, run_id, seq, search, pos, kind, url, title, date, snippet
      FROM response_search_pages WHERE run_id = ${runId} ORDER BY response_id, seq`;
    return groupSearchPages(rows as unknown as SearchPageRow[]);
  },

  async listCitedPassages(runId) {
    const sql = await db();
    const rows = await sql`SELECT response_id, run_id, seq, url, title, passage, start_pos, end_pos
      FROM response_cited_passages WHERE run_id = ${runId} ORDER BY response_id, seq`;
    return groupCitedPassages(rows as unknown as CitedPassageRow[]);
  },

  async getDictionary(projectId) {
    const sql = await db();
    const rows =
      await sql`SELECT * FROM dictionary_entries WHERE project_id = ${projectId} ORDER BY canonical`;
    return rows.map(rowToDictEntry);
  },

  async setDictionaryParent(entryId, parent) {
    const sql = await db();
    await sql`UPDATE dictionary_entries SET parent = ${parent} WHERE id = ${entryId}`;
  },

  async renameDictionaryParent(projectId, from, to) {
    const sql = await db();
    await sql`UPDATE dictionary_entries SET parent = ${to} WHERE project_id = ${projectId} AND parent = ${from}`;
  },

  async createOrg(name) {
    const sql = await db();
    const id = crypto.randomUUID();
    await sql`INSERT INTO orgs (id, name) VALUES (${id}, ${name})`;
    const [row] = await sql`SELECT * FROM orgs WHERE id = ${id}`;
    return { id: row.id, name: row.name, created_at: iso(row.created_at)! };
  },

  async listOrgs() {
    const sql = await db();
    const rows = await sql`SELECT * FROM orgs ORDER BY name`;
    return rows.map((r) => ({ id: r.id, name: r.name, created_at: iso(r.created_at)! }));
  },

  async listOrgMembers(orgId) {
    const sql = await db();
    const rows = await sql`SELECT * FROM org_members WHERE org_id = ${orgId} ORDER BY email`;
    return rows.map((r) => ({ org_id: r.org_id, email: r.email, role: r.role, created_at: iso(r.created_at)! }));
  },

  async upsertOrgMember(orgId, email, role) {
    const sql = await db();
    await sql`INSERT INTO org_members (org_id, email, role) VALUES (${orgId}, ${email.toLowerCase()}, ${role})
      ON CONFLICT (org_id, email) DO UPDATE SET role = ${role}`;
  },

  async removeOrgMember(orgId, email) {
    const sql = await db();
    await sql`DELETE FROM org_members WHERE org_id = ${orgId} AND email = ${email.toLowerCase()}`;
  },

  async listMembershipsForEmail(email) {
    const sql = await db();
    const rows = await sql`SELECT * FROM org_members WHERE email = ${email.toLowerCase()}`;
    return rows.map((r) => ({ org_id: r.org_id, email: r.email, role: r.role, created_at: iso(r.created_at)! }));
  },

  async setProjectOrg(projectId, orgId) {
    const sql = await db();
    await sql`UPDATE projects SET org_id = ${orgId} WHERE id = ${projectId}`;
  },

  async listProjectsByOrgIds(orgIds) {
    if (orgIds.length === 0) return [];
    const sql = await db();
    const rows = await sql`SELECT * FROM projects WHERE org_id = ANY(${orgIds}) ORDER BY created_at DESC`;
    return rows.map(rowToProject);
  },

  async isStaffEmail(email) {
    const sql = await db();
    const rows = await sql`SELECT 1 FROM staff_users WHERE email = ${email.toLowerCase()}`;
    return rows.length > 0;
  },

  async isStaffUserId(userId) {
    const sql = await db();
    const rows = await sql`SELECT 1 FROM staff_users s
      JOIN auth.users u ON lower(u.email) = s.email
      WHERE u.id = ${userId}`;
    return rows.length > 0;
  },

  async listStaff() {
    const sql = await db();
    const rows = await sql`SELECT email FROM staff_users ORDER BY email`;
    return rows.map((r) => r.email as string);
  },

  async addStaff(email) {
    const sql = await db();
    await sql`INSERT INTO staff_users (email) VALUES (${email.toLowerCase()}) ON CONFLICT DO NOTHING`;
  },

  async removeStaff(email) {
    const sql = await db();
    await sql`DELETE FROM staff_users WHERE email = ${email.toLowerCase()}`;
  },

  async confirmDictionaryNames(projectId, names) {
    const sql = await db();
    const norms = new Set(names.map((n) => n.trim().toLowerCase()));
    const rows =
      await sql`SELECT * FROM dictionary_entries WHERE project_id = ${projectId}`;
    await sql.begin(async (tx) => {
      for (const row of rows) {
        const e = rowToDictEntry(row);
        const owned = [e.canonical.trim().toLowerCase(), ...e.aliases];
        const add = owned.filter((n) => norms.has(n));
        if (add.length === 0) continue;
        const next = [...new Set([...e.confirmed, ...add])];
        if (next.length !== e.confirmed.length) {
          await tx`UPDATE dictionary_entries SET confirmed_aliases = ${JSON.stringify(next)} WHERE id = ${e.id}`;
        }
      }
    });
  },

  async insertDictionaryEntries(projectId, entries) {
    if (entries.length === 0) return;
    const sql = await db();
    const rows = entries.map((e) => ({
      id: crypto.randomUUID(),
      project_id: projectId,
      canonical: e.canonical,
      aliases: JSON.stringify(e.aliases),
      status: "active",
      role: e.role ?? null,
    }));
    await sql`INSERT INTO dictionary_entries ${sql(rows, "id", "project_id", "canonical", "aliases", "status", "role")}`;
  },

  async setDictionaryRole(entryId, role) {
    const sql = await db();
    await sql`UPDATE dictionary_entries SET role = ${role} WHERE id = ${entryId}`;
  },

  async setDictionaryAnalyzed(entryId, analyzed) {
    const sql = await db();
    await sql`UPDATE dictionary_entries SET analyzed = ${analyzed} WHERE id = ${entryId}`;
  },

  async upsertDictionaryEntry(input) {
    const sql = await db();
    const id = input.id ?? crypto.randomUUID();
    const aliases = JSON.stringify(input.aliases);
    const display = input.displayName ?? null;
    await sql`INSERT INTO dictionary_entries (id, project_id, canonical, aliases, status, display_name)
      VALUES (${id}, ${input.projectId}, ${input.canonical}, ${aliases}, ${input.status}, ${display})
      ON CONFLICT (id) DO UPDATE SET
        canonical = ${input.canonical}, aliases = ${aliases},
        status = ${input.status},
        display_name = COALESCE(${display}, dictionary_entries.display_name),
        version = dictionary_entries.version + 1`;
    const rows = await sql`SELECT * FROM dictionary_entries WHERE id = ${id}`;
    return rowToDictEntry(rows[0]);
  },

  async queueDictionaryCandidates(projectId, names) {
    const sql = await db();
    const existing = new Set<string>();
    for (const e of await this.getDictionary(projectId)) {
      existing.add(e.canonical.trim().toLowerCase());
      for (const a of e.aliases) existing.add(a);
    }
    for (const raw of names) {
      const norm = raw.trim().toLowerCase();
      if (!norm || existing.has(norm)) continue;
      existing.add(norm);
      await sql`INSERT INTO dictionary_entries (id, project_id, canonical, aliases, status)
        VALUES (${crypto.randomUUID()}, ${projectId}, ${raw.trim()}, '[]', 'pending')`;
    }
  },

  async bumpDictionaryVersion(projectId) {
    const sql = await db();
    const rows = await sql`UPDATE projects
      SET dictionary_version = dictionary_version + 1
      WHERE id = ${projectId}
      RETURNING dictionary_version`;
    return rows[0].dictionary_version as number;
  },

  async getProject(id) {
    const sql = await db();
    const rows = await sql`SELECT * FROM projects WHERE id = ${id}`;
    return rows.length > 0 ? rowToProject(rows[0]) : null;
  },

  async listProjects(userId) {
    const sql = await db();
    const rows =
      userId === undefined
        ? await sql`SELECT * FROM projects ORDER BY created_at DESC`
        : // A signed-in account lists its own trackers only; unowned ones are staff-only (auth.ts projectAccess).
          await sql`SELECT * FROM projects WHERE user_id = ${userId} ORDER BY created_at DESC`;
    return rows.map(rowToProject);
  },

  async getPlan(userId) {
    const sql = await db();
    const rows =
      await sql`SELECT plan FROM user_plans WHERE user_id = ${userId}`;
    return (rows[0]?.plan as "free" | "pro" | "enterprise") ?? "free";
  },

  async cacheGet(key, maxAgeMs) {
    const sql = await db();
    const cutoff = new Date(Date.now() - maxAgeMs);
    const rows =
      await sql`SELECT value FROM llm_cache WHERE key = ${key} AND created_at > ${cutoff}`;
    return (rows[0]?.value as string | undefined) ?? null;
  },

  async cacheGetMany(keys, maxAgeMs) {
    if (keys.length === 0) return new Map<string, string>();
    const sql = await db();
    const cutoff = new Date(Date.now() - maxAgeMs);
    const rows = await sql`SELECT key, value FROM llm_cache
      WHERE key = ANY(${keys}) AND created_at > ${cutoff}`;
    return new Map(rows.map((r) => [r.key as string, r.value as string]));
  },

  async cachePurge(prefix, keep) {
    const sql = await db();
    await sql`DELETE FROM llm_cache
      WHERE key LIKE ${prefix + "%"} AND key NOT LIKE ${keep + "%"}`;
  },

  async cacheDelete(key) {
    const sql = await db();
    await sql`DELETE FROM llm_cache WHERE key = ${key}`;
  },

  async labelsRevisionForRun(runId) {
    const sql = await db();
    const rows = await sql`SELECT count(*)::int AS n,
        coalesce(max(l.created_at)::text, '0') AS m
      FROM answer_labels l
      JOIN responses r ON r.id = l.response_id
      WHERE r.run_id = ${runId}`;
    return `${rows[0]?.n ?? 0}:${rows[0]?.m ?? "0"}`;
  },

  async runDataRevision(runId) {
    const sql = await db();
    // Sums of per-row hashes: order-free, and any column change moves them.
    // Row text is hashed in place - only the four numbers come back.
    const rows = await sql`SELECT
        (SELECT count(*)::text || ':' || coalesce(sum(hashtext(r::text)), 0)::text
           FROM responses r WHERE r.run_id = ${runId}) AS resp,
        (SELECT count(*)::text || ':' || coalesce(sum(hashtext(m::text)), 0)::text
           FROM mentions m JOIN responses r ON r.id = m.response_id
           WHERE r.run_id = ${runId}) AS men,
        (SELECT count(*)::text || ':' || coalesce(sum(hashtext(l::text)), 0)::text
           FROM answer_labels l JOIN responses r ON r.id = l.response_id
           WHERE r.run_id = ${runId}) AS lab,
        (SELECT count(*)::text || ':' || coalesce(sum(hashtext(concat_ws('|', p.id, p.text, p.theme,
             coalesce(p.intent_id, ''), coalesce(p.asker, ''), p.retired::text, coalesce(p.replaced_by, '')))), 0)::text
           FROM prompts p JOIN runs ru ON ru.project_id = p.project_id
           WHERE ru.id = ${runId} AND coalesce(p.staged, 0) = 0) AS pr,
        (SELECT count(*)::text || ':' || coalesce(sum(hashtext(c::text)), 0)::text
           FROM answer_codes c WHERE c.run_id = ${runId}) AS codes`;
    const r = rows[0];
    return r ? `${r.resp}/${r.men}/${r.lab}/${r.pr}/${r.codes}` : null;
  },

  async runDataSignature(runId) {
    const sql = await db();
    // Index-only counts and newest timestamps - no row text is read, so this
    // takes milliseconds where runDataRevision takes seconds. Every app write
    // path moves it: inserts change a count, and the answer_codes and
    // answer_labels upserts stamp created_at = now() (answer_codes' newest
    // timestamp reads idx_answer_codes_run_created; a heap read of the wide
    // rows measured over a second cold). Answers are immutable once collected,
    // so their count is enough. Prompts are few and small, so they are hashed
    // outright (a flag or retire edits a prompt row in place).
    const rows = await sql`SELECT
        (SELECT count(*)::text FROM responses r WHERE r.run_id = ${runId}) AS resp,
        (SELECT count(*)::text FROM mentions m JOIN responses r ON r.id = m.response_id
           WHERE r.run_id = ${runId}) AS men,
        (SELECT count(*)::text || ':' || coalesce(max(l.created_at)::text, '')
           FROM answer_labels l JOIN responses r ON r.id = l.response_id
           WHERE r.run_id = ${runId}) AS lab,
        (SELECT count(*)::text || ':' || coalesce(sum(hashtext(concat_ws('|', p.id, p.text, p.theme,
             coalesce(p.intent_id, ''), coalesce(p.asker, ''), p.retired::text, coalesce(p.replaced_by, '')))), 0)::text
           FROM prompts p JOIN runs ru ON ru.project_id = p.project_id
           WHERE ru.id = ${runId} AND coalesce(p.staged, 0) = 0) AS pr,
        (SELECT count(*)::text || ':' || coalesce(max(c.created_at)::text, '')
           FROM answer_codes c WHERE c.run_id = ${runId}) AS codes`;
    const r = rows[0];
    return r ? `${r.resp}/${r.men}/${r.lab}/${r.pr}/${r.codes}` : null;
  },

  async createCodingAssignment(a) {
    const sql = await db();
    await sql`INSERT INTO coding_assignments
        (id, project_id, run_id, name, metric, items, token, created_by, created_at)
      VALUES (${a.id}, ${a.project_id}, ${a.run_id}, ${a.name}, ${a.metric},
        ${a.items}, ${a.token}, ${a.created_by}, now())`;
  },

  async getCodingAssignmentByToken(token) {
    const sql = await db();
    const rows =
      await sql`SELECT * FROM coding_assignments WHERE token = ${token}`;
    if (!rows[0]) return null;
    return {
      ...rows[0],
      created_at: new Date(rows[0].created_at as string).toISOString(),
    } as CodingAssignment;
  },

  async listCodingAssignments(projectId) {
    const sql = await db();
    const rows = await sql`SELECT * FROM coding_assignments
      WHERE project_id = ${projectId} ORDER BY created_at DESC`;
    return rows.map((r) => ({
      ...r,
      created_at: new Date(r.created_at as string).toISOString(),
    })) as CodingAssignment[];
  },

  async upsertHumanCode(c) {
    const sql = await db();
    await sql`INSERT INTO human_codes
        (id, assignment_id, response_id, metric, brand_norm, brand, verdict, coder)
      VALUES (${crypto.randomUUID()}, ${c.assignmentId}, ${c.responseId},
        ${c.metric}, ${c.brandNorm}, ${c.brand}, ${c.verdict ? 1 : 0}, ${c.coder})
      ON CONFLICT (assignment_id, response_id, metric, brand_norm, coder)
        DO UPDATE SET verdict = EXCLUDED.verdict, created_at = now()`;
  },

  async listHumanCodes(assignmentId) {
    const sql = await db();
    const rows = await sql`SELECT * FROM human_codes
      WHERE assignment_id = ${assignmentId} ORDER BY created_at`;
    return rows.map((r) => ({
      ...r,
      created_at: new Date(r.created_at as string).toISOString(),
    })) as HumanCode[];
  },

  async insertRunBatch(input) {
    const sql = await db();
    const id = crypto.randomUUID();
    await sql`INSERT INTO run_batches (id, run_id, vendor, endpoint, provider_batch_id, manifest)
      VALUES (${id}, ${input.runId}, ${input.vendor}, ${input.endpoint}, ${input.providerBatchId}, ${JSON.stringify(input.manifest)})`;
    return (await this.listRunBatches(input.runId)).find((b) => b.id === id)!;
  },

  async listRunBatches(runId) {
    const sql = await db();
    const rows = await sql`SELECT * FROM run_batches WHERE run_id = ${runId} ORDER BY created_at`;
    return rows.map((r) => ({
      id: r.id as string,
      run_id: r.run_id as string,
      vendor: r.vendor as "openai" | "anthropic" | "google",
      endpoint: r.endpoint as string,
      provider_batch_id: r.provider_batch_id as string,
      status: r.status as "submitted" | "ingested" | "failed",
      manifest: JSON.parse((r.manifest as string) ?? "[]"),
      created_at: String(r.created_at),
    }));
  },

  async updateRunBatchStatus(id, status) {
    const sql = await db();
    await sql`UPDATE run_batches SET status = ${status} WHERE id = ${id}`;
  },

  async feedbackAdd(e) {
    const sql = await db();
    await sql`INSERT INTO setup_feedback (id, email, category, audience, kind, payload)
      VALUES (${crypto.randomUUID()}, ${e.email}, ${e.category}, ${e.audience}, ${e.kind}, ${JSON.stringify(e.payload)})`;
  },

  async cacheClaim(key, expectedRaw, marker, maxAgeMs, meta) {
    const sql = await db();
    const brand = meta?.brand?.trim().toLowerCase() || null;
    const category = meta?.category?.trim().toLowerCase() || null;
    const source = meta?.source || null;
    const projectId = meta?.projectId || null;
    const cutoff = new Date(Date.now() - maxAgeMs);
    const rows = await sql`INSERT INTO llm_cache (key, value, created_at, brand, category, source, project_id)
      VALUES (${key}, ${marker}, now(), ${brand}, ${category}, ${source}, ${projectId})
      ON CONFLICT (key) DO UPDATE SET value = ${marker}, created_at = now(),
        brand = COALESCE(${brand}, llm_cache.brand),
        category = COALESCE(${category}, llm_cache.category),
        source = COALESCE(${source}, llm_cache.source),
        project_id = COALESCE(${projectId}, llm_cache.project_id)
      WHERE (${expectedRaw}::text IS NOT NULL AND llm_cache.value = ${expectedRaw})
         OR llm_cache.created_at <= ${cutoff}
      RETURNING key`;
    return rows.length > 0;
  },

  async cacheSet(key, value, meta) {
    const sql = await db();
    const brand = meta?.brand?.trim().toLowerCase() || null;
    const category = meta?.category?.trim().toLowerCase() || null;
    const source = meta?.source || null;
    const projectId = meta?.projectId || null;
    // COALESCE keeps an existing stamp when a later write omits meta (e.g.
    // a value overwriting its own pending marker, or a legacy call site).
    await sql`INSERT INTO llm_cache (key, value, created_at, brand, category, source, project_id)
      VALUES (${key}, ${value}, now(), ${brand}, ${category}, ${source}, ${projectId})
      ON CONFLICT (key) DO UPDATE SET value = ${value}, created_at = now(),
        brand = COALESCE(${brand}, llm_cache.brand),
        category = COALESCE(${category}, llm_cache.category),
        source = COALESCE(${source}, llm_cache.source),
        project_id = COALESCE(${projectId}, llm_cache.project_id)`;
  },

  async saveSetupDraft(input) {
    const sql = await db();
    const id = input.id ?? crypto.randomUUID();
    const competitors = JSON.stringify(input.competitors);
    const prompts = input.prompts ? JSON.stringify(input.prompts) : null;
    const wizard = input.wizard ? JSON.stringify(input.wizard) : null;
    await sql`INSERT INTO setup_drafts (id, user_id, brand, category, competitors, audience, prompts, wizard, updated_at)
      VALUES (${id}, ${input.userId}, ${input.brand}, ${input.category}, ${competitors}, ${input.audience}, ${prompts}, ${wizard}, now())
      ON CONFLICT (id) DO UPDATE SET
        brand = ${input.brand}, category = ${input.category},
        competitors = ${competitors}, audience = ${input.audience},
        prompts = ${prompts}, wizard = ${wizard}, updated_at = now()`;
    return (await this.getSetupDraft(id))!;
  },

  async getSetupDraft(id) {
    const sql = await db();
    const rows = await sql`SELECT * FROM setup_drafts WHERE id = ${id}`;
    return rows.length > 0 ? rowToDraft(rows[0]) : null;
  },

  async listSetupDrafts(userId) {
    const sql = await db();
    const rows =
      userId === null
        ? await sql`SELECT * FROM setup_drafts WHERE user_id IS NULL ORDER BY updated_at DESC`
        : await sql`SELECT * FROM setup_drafts WHERE user_id = ${userId} ORDER BY updated_at DESC`;
    return rows.map(rowToDraft);
  },

  async listSetupDraftMeta(userId) {
    const sql = await db();
    // Egress (2026-10-24): the wizard blob is the bulk of a draft row and
    // the list renders only its summary - the projection runs in the
    // database, so the blob never leaves it. Drafts are written by
    // JSON.stringify, so the ::json cast is safe. A Sample category's draft
    // (2026-12-07) also carries its Sample, so the list can file it there;
    // every other draft projects exactly as before.
    const rows =
      userId === null
        ? await sql`SELECT id, user_id, brand, category, competitors, audience, prompts, updated_at,
            CASE WHEN wizard IS NULL THEN NULL
              WHEN wizard::json->>'sampleId' IS NULL THEN json_build_object(
              'mode', wizard::json->>'mode', 'step', wizard::json->>'step',
              'studyName', wizard::json->>'studyName')::text
              ELSE json_build_object(
              'mode', wizard::json->>'mode', 'step', wizard::json->>'step',
              'studyName', wizard::json->>'studyName',
              'sampleId', wizard::json->>'sampleId', 'sampleName', wizard::json->>'sampleName')::text END AS wizard
            FROM setup_drafts WHERE user_id IS NULL ORDER BY updated_at DESC`
        : await sql`SELECT id, user_id, brand, category, competitors, audience, prompts, updated_at,
            CASE WHEN wizard IS NULL THEN NULL
              WHEN wizard::json->>'sampleId' IS NULL THEN json_build_object(
              'mode', wizard::json->>'mode', 'step', wizard::json->>'step',
              'studyName', wizard::json->>'studyName')::text
              ELSE json_build_object(
              'mode', wizard::json->>'mode', 'step', wizard::json->>'step',
              'studyName', wizard::json->>'studyName',
              'sampleId', wizard::json->>'sampleId', 'sampleName', wizard::json->>'sampleName')::text END AS wizard
            FROM setup_drafts WHERE user_id = ${userId} ORDER BY updated_at DESC`;
    return rows.map(rowToDraft);
  },

  async getSetupDraftOwner(id) {
    const sql = await db();
    const rows = await sql`SELECT user_id FROM setup_drafts WHERE id = ${id}`;
    return rows.length > 0 ? { user_id: (rows[0].user_id as string | null) ?? null } : null;
  },

  async deleteSetupDraft(id) {
    const sql = await db();
    await sql`DELETE FROM setup_drafts WHERE id = ${id}`;
  },

  async updateProjectSchedule(id, schedule) {
    const sql = await db();
    await sql`UPDATE projects SET schedule = ${schedule} WHERE id = ${id}`;
  },

  async updateProjectCategory(id, category) {
    const sql = await db();
    await sql`UPDATE projects SET category = ${category} WHERE id = ${id}`;
  },

  async updateProjectFlags(id, flags) {
    const sql = await db();
    if (flags.evidenceDrawer !== undefined) {
      await sql`UPDATE projects SET evidence_drawer = ${flags.evidenceDrawer ? 1 : 0} WHERE id = ${id}`;
    }
    if (flags.humanOverride !== undefined) {
      await sql`UPDATE projects SET human_override = ${flags.humanOverride ? 1 : 0} WHERE id = ${id}`;
    }
  },

  async setProjectArchived(id, archived) {
    const sql = await db();
    if (archived) {
      await sql`UPDATE projects SET archived_at = COALESCE(archived_at, now()) WHERE id = ${id}`;
    } else {
      await sql`UPDATE projects SET archived_at = NULL WHERE id = ${id}`;
    }
  },

  async upsertAnswerLabel(input) {
    const sql = await db();
    await sql`INSERT INTO answer_labels
        (id, project_id, response_id, metric, brand_norm, brand, verdict, labeled_by)
      VALUES (${crypto.randomUUID()}, ${input.projectId}, ${input.responseId},
        ${input.metric}, ${input.brandNorm}, ${input.brand},
        ${input.verdict ? 1 : 0}, ${input.labeledBy})
      ON CONFLICT (response_id, metric, brand_norm) DO UPDATE
        SET verdict = EXCLUDED.verdict,
            brand = EXCLUDED.brand,
            labeled_by = EXCLUDED.labeled_by,
            created_at = now()`;
  },

  async listLabelsForRun(runId) {
    const sql = await db();
    const rows = await sql`SELECT l.* FROM answer_labels l
      JOIN responses r ON r.id = l.response_id
      WHERE r.run_id = ${runId}`;
    return rows.map((r) => ({
      ...r,
      created_at: new Date(r.created_at as string).toISOString(),
    })) as AnswerLabel[];
  },

  async updateProjectEngineSet(id, engineSet) {
    const sql = await db();
    await sql`UPDATE projects SET engine_set = ${JSON.stringify(engineSet)} WHERE id = ${id}`;
  },

  async insertPrompts(projectId, prompts) {
    const sql = await db();
    const rows = prompts.map((p) => ({
      id: crypto.randomUUID(),
      project_id: projectId,
      text: p.text,
      theme: p.theme,
      intent_id: p.intentId ?? null,
      asker: p.asker ?? null,
      repeats: p.repeats ?? null,
    }));
    if (rows.length > 0) {
      await sql`INSERT INTO prompts ${sql(rows, "id", "project_id", "text", "theme", "intent_id", "asker", "repeats")}`;
    }
    return this.listPrompts(projectId);
  },

  async insertIntents(projectId, intents) {
    const sql = await db();
    const rows = intents.map((i) => ({
      id: crypto.randomUUID(),
      project_id: projectId,
      stage: i.stage,
      layer: i.layer,
      situation: i.situation,
      angle: i.angle,
      mode: i.mode ?? null,
      qtype: i.qtype ?? null,
      concern: i.concern ?? null,
      text: i.text,
    }));
    if (rows.length > 0) {
      await sql`INSERT INTO intents ${sql(rows, "id", "project_id", "stage", "layer", "situation", "angle", "mode", "qtype", "concern", "text")}`;
    }
    return this.listIntents(projectId);
  },

  async listIntents(projectId) {
    const sql = await db();
    const rows = await sql`SELECT * FROM intents WHERE project_id = ${projectId} ORDER BY seq`;
    return rows.map((r) => ({ ...r }) as unknown as Intent);
  },

  async listPrompts(projectId) {
    const sql = await db();
    const rows =
      await sql`SELECT id, project_id, text, theme, intent_id, asker, flagged, flag_reason, suggested_alternatives, retired,
          staged, replaces, replaced_by, repeats
        FROM prompts WHERE project_id = ${projectId} AND coalesce(staged, 0) = 0 ORDER BY seq`;
    return rows.map((r) => promptRow(r));
  },

  async listStagedPrompts(projectId) {
    const sql = await db();
    const rows =
      await sql`SELECT id, project_id, text, theme, intent_id, asker, flagged, flag_reason, suggested_alternatives, retired,
          staged, replaces, replaced_by, repeats
        FROM prompts WHERE project_id = ${projectId} AND staged = 1 AND replaces IS NOT NULL ORDER BY seq`;
    return rows.map((r) => promptRow(r));
  },

  async insertStagedPrompt(projectId, p) {
    const sql = await db();
    const id = crypto.randomUUID();
    await sql`INSERT INTO prompts (id, project_id, text, theme, intent_id, asker, staged, replaces)
      VALUES (${id}, ${projectId}, ${p.text}, ${p.theme}, ${p.intentId}, ${p.asker}, 1, ${p.replaces})`;
    return (await this.listStagedPrompts(projectId)).find((x) => x.id === id)!;
  },

  async acceptStagedPrompt({ stagedId, oldId, flagId, resolvedText }) {
    const sql = await db();
    await sql.begin(async (tx) => {
      await tx`UPDATE prompts SET staged = 0, flagged = 0, flag_reason = NULL, suggested_alternatives = '[]'
        WHERE id = ${stagedId}`;
      await tx`UPDATE prompts SET retired = 1, replaced_by = ${stagedId}, flagged = 0, flag_reason = NULL,
        suggested_alternatives = '[]' WHERE id = ${oldId}`;
      if (flagId)
        await tx`UPDATE prompt_flags SET status = 'replaced', staged_prompt_id = ${stagedId},
          resolved_text = ${resolvedText}, resolved_at = now() WHERE id = ${flagId}`;
    });
  },

  async listResponseMetaForPrompts(runId, promptIds) {
    if (promptIds.length === 0) return [];
    const sql = await db();
    const rows = await sql`SELECT ${sql(RESPONSE_META_COLUMNS)} FROM responses
      WHERE run_id = ${runId} AND prompt_id IN ${sql(promptIds)} ORDER BY seq`;
    return rows.map((r) => responseMeta(r));
  },

  async upsertPromptFlag(row) {
    const sql = await db();
    // A resolved row (replaced/kept) is never reopened by a re-check; a
    // cleared row reopens when the flag fires again.
    const rows = await sql`INSERT INTO prompt_flags (id, project_id, run_id, prompt_id, intent_id, stage, kind,
        prompt_text, rate, siblings_rate, answers, reason, examples, suggested_text, suggestion_meta,
        staged_prompt_id, status)
      VALUES (${crypto.randomUUID()}, ${row.project_id}, ${row.run_id}, ${row.prompt_id}, ${row.intent_id},
        ${row.stage}, ${row.kind}, ${row.prompt_text}, ${row.rate}, ${row.siblings_rate}, ${row.answers},
        ${row.reason}, ${row.examples}, ${row.suggested_text ?? null}, ${row.suggestion_meta ?? null},
        ${row.staged_prompt_id ?? null}, ${row.status})
      ON CONFLICT (run_id, prompt_id) DO UPDATE SET
        intent_id = EXCLUDED.intent_id, stage = EXCLUDED.stage, kind = EXCLUDED.kind,
        prompt_text = EXCLUDED.prompt_text, rate = EXCLUDED.rate, siblings_rate = EXCLUDED.siblings_rate,
        answers = EXCLUDED.answers, reason = EXCLUDED.reason, examples = EXCLUDED.examples,
        status = CASE WHEN prompt_flags.status IN ('replaced', 'kept') THEN prompt_flags.status ELSE EXCLUDED.status END,
        resolved_at = CASE
          WHEN prompt_flags.status IN ('replaced', 'kept') THEN prompt_flags.resolved_at
          WHEN EXCLUDED.status = 'cleared' AND prompt_flags.status <> 'cleared' THEN now()
          WHEN EXCLUDED.status = 'open' THEN NULL
          ELSE prompt_flags.resolved_at END
      RETURNING *`;
    return flagRow(rows[0]);
  },

  async listPromptFlags(filter = {}) {
    const sql = await db();
    const rows = await sql`SELECT * FROM prompt_flags WHERE true
      ${filter.projectId ? sql`AND project_id = ${filter.projectId}` : sql``}
      ${filter.runId ? sql`AND run_id = ${filter.runId}` : sql``}
      ${filter.status ? sql`AND status = ${filter.status}` : sql``}
      ORDER BY created_at, id`;
    return rows.map((r) => flagRow(r));
  },

  async getPromptFlag(id) {
    const sql = await db();
    const rows = await sql`SELECT * FROM prompt_flags WHERE id = ${id}`;
    return rows[0] ? flagRow(rows[0]) : null;
  },

  async updatePromptFlag(id, patch) {
    const sql = await db();
    const allowed = ["suggested_text", "suggestion_meta", "staged_prompt_id", "status", "resolved_text"] as const;
    const set: Record<string, unknown> = {};
    for (const k of allowed) if (k in patch) set[k] = patch[k] ?? null;
    if (Object.keys(set).length === 0) return;
    await sql`UPDATE prompt_flags SET ${sql(set)}
      ${patch.status && patch.status !== "open" ? sql`, resolved_at = now()` : patch.status === "open" ? sql`, resolved_at = NULL` : sql``}
      WHERE id = ${id}`;
  },

  async setPromptFlag(promptId, flag) {
    const sql = await db();
    await sql`UPDATE prompts SET flagged = ${flag ? 1 : 0},
      flag_reason = ${flag?.reason ?? null},
      suggested_alternatives = ${JSON.stringify(flag?.alternatives ?? [])}
      WHERE id = ${promptId}`;
  },

  async retirePrompt(promptId) {
    const sql = await db();
    await sql`UPDATE prompts SET retired = 1 WHERE id = ${promptId}`;
  },

  async createRun(input) {
    const sql = await db();
    const id = crypto.randomUUID();
    const models =
      input.models && input.models.length > 0 ? input.models : [input.model];
    await sql`INSERT INTO runs (id, project_id, model, models, repeats, status, pipeline, surfaces, search_cap)
      VALUES (${id}, ${input.projectId}, ${models[0]}, ${JSON.stringify(models)}, ${input.repeats}, 'pending', ${input.pipeline ?? "live"}, ${input.surfaces ? JSON.stringify(input.surfaces) : null}, ${input.searchCap ?? null})`;
    return (await this.getRun(id))!;
  },

  async getRun(id) {
    const sql = await db();
    const rows = await sql`SELECT * FROM runs WHERE id = ${id}`;
    return rows.length > 0 ? rowToRun(rows[0]) : null;
  },

  async listRuns(projectId) {
    const sql = await db();
    const rows =
      await sql`SELECT * FROM runs WHERE project_id = ${projectId} ORDER BY created_at DESC`;
    return rows.map(rowToRun);
  },

  async latestRuns(projectIds) {
    if (projectIds.length === 0) return {};
    const sql = await db();
    const rows = await sql`SELECT DISTINCT ON (project_id) * FROM runs
      WHERE project_id = ANY(${projectIds}) ORDER BY project_id, created_at DESC`;
    const out: Record<string, Run> = {};
    for (const r of rows) out[r.project_id as string] = rowToRun(r);
    return out;
  },

  async updateRunStatus(id, status, error) {
    const sql = await db();
    if (status === "complete" || status === "failed") {
      await sql`UPDATE runs SET status = ${status}, error = ${error ?? null}, completed_at = now() WHERE id = ${id}`;
      return;
    }
    // Non-terminal: a passed note is stored (the preflight verdict, a hold or
    // gate reason); no note keeps the existing one. started_at is set by the
    // first "running" write only.
    if (status === "running") {
      if (error !== undefined) {
        await sql`UPDATE runs SET status = ${status}, error = ${error}, started_at = COALESCE(started_at, now()) WHERE id = ${id}`;
      } else {
        await sql`UPDATE runs SET status = ${status}, started_at = COALESCE(started_at, now()) WHERE id = ${id}`;
      }
    } else if (error !== undefined) {
      await sql`UPDATE runs SET status = ${status}, error = ${error} WHERE id = ${id}`;
    } else {
      await sql`UPDATE runs SET status = ${status} WHERE id = ${id}`;
    }
  },

  async insertResponse(input) {
    const sql = await db();
    const responseId = crypto.randomUUID();
    // Column list is derived from the shared coding shape, never hand-written,
    // so insert and recode cannot drift. See lib/coding_columns.ts.
    const row = {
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
    await sql.begin(async (tx) => {
      // DO NOTHING + unique(run, prompt, repeat): overlapping chunk workers
      // can race on the same task; only the first insert lands.
      const res = await tx`INSERT INTO responses ${tx(row)}
        ON CONFLICT (run_id, prompt_id, repeat_idx, model) DO NOTHING`;
      if (res.count === 0) return;
      await insertMentions(tx, responseId, input.mentions);
      if (input.searchQueries && input.searchQueries.length > 0) {
        await tx`INSERT INTO response_search_queries (response_id, run_id, queries)
          VALUES (${responseId}, ${input.runId}, ${JSON.stringify(input.searchQueries)})
          ON CONFLICT (response_id) DO UPDATE SET queries = EXCLUDED.queries`;
      }
      if ((input.searchPages && input.searchPages.length > 0) || (input.citedPassages && input.citedPassages.length > 0)) {
        await writeSearchCapture(tx, responseId, input.runId, input.searchPages, input.citedPassages, { pages: true, passages: true });
      }
    });
  },

  async latestResponseAt(runId) {
    const sql = await db();
    const rows = await sql`SELECT MAX(created_at) AS t FROM responses WHERE run_id = ${runId}`;
    return iso(rows[0]?.t) ?? null;
  },

  async replaceResponseAnswer(responseId, input) {
    const sql = await db();
    await sql`UPDATE responses SET
      text = ${input.text},
      finish_reason = ${input.finishReason},
      citations = ${input.citations ? JSON.stringify(input.citations) : null},
      search_count = ${input.searchCount},
      input_tokens = ${input.inputTokens},
      output_tokens = ${input.outputTokens}
      WHERE id = ${responseId}`;
    if (input.searchQueries !== undefined) {
      await sql.begin(async (tx) => {
        await tx`DELETE FROM response_search_queries WHERE response_id = ${responseId}`;
        if (input.searchQueries && input.searchQueries.length > 0) {
          await tx`INSERT INTO response_search_queries (response_id, run_id, queries)
            SELECT id, run_id, ${JSON.stringify(input.searchQueries)} FROM responses WHERE id = ${responseId}`;
        }
      });
    }
    if (input.searchPages !== undefined || input.citedPassages !== undefined) {
      const rows = await sql`SELECT run_id FROM responses WHERE id = ${responseId}`;
      const runId = rows[0]?.run_id as string | undefined;
      if (runId) {
        await sql.begin(async (tx) => {
          await writeSearchCapture(tx, responseId, runId, input.searchPages, input.citedPassages, {
            pages: input.searchPages !== undefined,
            passages: input.citedPassages !== undefined,
          });
        });
      }
    }
  },

  async listProjectBrandRows(projectId) {
    const sql = await db();
    const disc = await sql`SELECT r.id, r.discovery_brands FROM responses r
      JOIN runs ru ON ru.id = r.run_id
      WHERE ru.project_id = ${projectId} AND r.discovery_brands IS NOT NULL`;
    const out = disc.map((r) => {
      try {
        return { responseId: r.id as string, brands: JSON.parse(r.discovery_brands) as string[] };
      } catch {
        return { responseId: r.id as string, brands: [] };
      }
    });
    const covered = new Set(out.map((r) => r.responseId));
    const men = await sql`SELECT m.response_id, m.brand FROM mentions m
      JOIN responses r ON r.id = m.response_id
      JOIN runs ru ON ru.id = r.run_id
      WHERE ru.project_id = ${projectId}`;
    const byResp = new Map<string, string[]>();
    for (const m of men) {
      if (covered.has(m.response_id as string)) continue;
      (byResp.get(m.response_id) ?? byResp.set(m.response_id, []).get(m.response_id)!).push(m.brand as string);
    }
    for (const [responseId, brands] of byResp) out.push({ responseId, brands });
    return out;
  },

  async getResponseTexts(ids) {
    if (ids.length === 0) return [];
    const sql = await db();
    const rows = await sql`SELECT id, text FROM responses WHERE id = ANY(${ids})`;
    return rows.map((r) => ({ id: r.id as string, text: r.text as string }));
  },

  async writeResponseDiscovery(responseId, d) {
    const sql = await db();
    if (d.codes !== undefined) {
      await sql`UPDATE responses SET discovery_codes = ${JSON.stringify(d.codes)} WHERE id = ${responseId}`;
    }
    if (d.brands !== undefined) {
      await sql`UPDATE responses SET discovery_brands = ${JSON.stringify(d.brands)} WHERE id = ${responseId}`;
    }
  },

  async setTaxonomyProposal(projectId, proposalJson) {
    const sql = await db();
    // Snapshot the pre-discovery list once - COALESCE keeps the first
    // snapshot if a proposal is ever re-attached.
    await sql`UPDATE projects SET taxonomy_proposal = ${proposalJson},
      taxonomy_status = 'proposed',
      taxonomy_original = COALESCE(taxonomy_original, reason_taxonomy)
      WHERE id = ${projectId}`;
  },

  async ratifyTaxonomy(projectId, codes, decisionJson) {
    const sql = await db();
    await sql`UPDATE projects SET reason_taxonomy = ${JSON.stringify(codes)},
      taxonomy_decision = ${decisionJson},
      taxonomy_status = 'ratified' WHERE id = ${projectId}`;
  },

  async setSetupDecision(projectId, decisionJson) {
    const sql = await db();
    await sql`UPDATE projects SET setup_decision = ${decisionJson} WHERE id = ${projectId}`;
  },

  async getSetupDecision(projectId) {
    const sql = await db();
    const rows = await sql`SELECT setup_decision FROM projects WHERE id = ${projectId}`;
    return (rows[0]?.setup_decision as string | null | undefined) ?? null;
  },

  async setupIdForProject(projectId, brand) {
    const sql = await db();
    const rows = await sql`SELECT key FROM llm_cache
      WHERE brand = ${brand.trim().toLowerCase()} AND key LIKE 'setup_created:%' AND value = ${projectId}
      ORDER BY created_at DESC LIMIT 1`;
    const key = rows[0]?.key as string | undefined;
    return key ? key.slice("setup_created:".length) : null;
  },

  async getDictionaryDecision(projectId) {
    const sql = await db();
    const rows = await sql`SELECT dictionary_decision FROM projects WHERE id = ${projectId}`;
    return (rows[0]?.dictionary_decision as string | null | undefined) ?? null;
  },

  async setDictionaryDecision(projectId, decisionJson) {
    const sql = await db();
    await sql`UPDATE projects SET dictionary_decision = ${decisionJson} WHERE id = ${projectId}`;
  },

  async setWorryDecision(projectId, decisionJson) {
    const sql = await db();
    await sql`UPDATE projects SET worry_decision = ${decisionJson} WHERE id = ${projectId}`;
  },

  async getWorryDecision(projectId) {
    const sql = await db();
    const rows = await sql`SELECT worry_decision FROM projects WHERE id = ${projectId}`;
    return (rows[0]?.worry_decision as string | null | undefined) ?? null;
  },

  async reopenTaxonomy(projectId) {
    const sql = await db();
    await sql`UPDATE projects SET taxonomy_status = 'proposed'
      WHERE id = ${projectId} AND taxonomy_status = 'ratified'`;
  },

  async confirmDictionary(projectId) {
    const sql = await db();
    await sql`UPDATE projects SET dictionary_status = 'confirmed' WHERE id = ${projectId}`;
  },

  async setBrandObservations(projectId, json) {
    const sql = await db();
    await sql`UPDATE projects SET brand_observations = ${json} WHERE id = ${projectId}`;
  },

  async insertCostEntry(input) {
    const sql = await db();
    await sql`INSERT INTO cost_log ${sql({
      id: crypto.randomUUID(),
      project_id: input.projectId ?? null,
      run_id: input.runId ?? null,
      purpose: input.purpose,
      model: input.model,
      input_tokens: input.inputTokens,
      output_tokens: input.outputTokens,
      searches: input.searches ?? 0,
      setup_id: input.setupId ?? null,
      rnd: input.rnd ?? false,
      engine: input.engine ?? null,
      batch: input.batch ?? false,
      cached_input_tokens: input.cachedInputTokens ?? 0,
      cache_write_tokens: input.cacheWriteTokens ?? 0,
      vendor_cost_usd: input.vendorCostUsd ?? null,
      cost_usd: input.costUsd ?? null,
      usage_raw: input.usageRaw ?? null,
    })}`;
  },

  async attachSetupCosts(projectId, setupId) {
    const sql = await db();
    const res = await sql`UPDATE cost_log SET project_id = ${projectId}
      WHERE setup_id = ${setupId} AND project_id IS NULL`;
    return res.count ?? 0;
  },

  async summarizeCostLog() {
    const sql = await db();
    const rows = await sql`SELECT project_id, purpose, model, engine,
        COUNT(*)::int AS calls,
        COALESCE(SUM(input_tokens), 0)::bigint AS input_tokens,
        COALESCE(SUM(cached_input_tokens), 0)::bigint AS cached_input_tokens,
        COALESCE(SUM(output_tokens), 0)::bigint AS output_tokens,
        COALESCE(SUM(searches), 0)::int AS searches,
        COALESCE(SUM(cost_usd), 0)::float8 AS cost_usd,
        COUNT(*) FILTER (WHERE cost_usd IS NULL)::int AS unpriced_calls
      FROM cost_log
      GROUP BY project_id, purpose, model, engine
      ORDER BY purpose, model, engine`;
    return rows.map((r) => ({
      project_id: (r.project_id as string | null) ?? null,
      purpose: r.purpose as string,
      model: r.model as string,
      engine: (r.engine as string | null) ?? null,
      calls: Number(r.calls),
      input_tokens: Number(r.input_tokens),
      cached_input_tokens: Number(r.cached_input_tokens),
      output_tokens: Number(r.output_tokens),
      searches: Number(r.searches),
      cost_usd: Number(r.cost_usd),
      unpriced_calls: Number(r.unpriced_calls),
    }));
  },

  async writeResponseCoding(responseId, coding, coderModel, mentions, coderUsage) {
    const sql = await db();
    const cols: Record<string, unknown> = { ...codingColumns(coding, coderModel) };
    if (coderUsage !== undefined) cols.coder_usage = JSON.stringify(coderUsage);
    await sql.begin(async (tx) => {
      await tx`UPDATE responses SET ${tx(cols)} WHERE id = ${responseId}`;
      await tx`DELETE FROM mentions WHERE response_id = ${responseId}`;
      await insertMentions(tx, responseId, mentions);
    });
  },

  async deleteRun(runId) {
    const sql = await db();
    await sql.begin(async (tx) => {
      await tx`DELETE FROM mentions WHERE response_id IN (SELECT id FROM responses WHERE run_id = ${runId})`;
      await tx`DELETE FROM answer_codes WHERE run_id = ${runId}`;
      await tx`DELETE FROM response_search_queries WHERE run_id = ${runId}`;
      await tx`DELETE FROM response_search_pages WHERE run_id = ${runId}`;
      await tx`DELETE FROM response_cited_passages WHERE run_id = ${runId}`;
      await tx`DELETE FROM responses WHERE run_id = ${runId}`;
      await tx`DELETE FROM runs WHERE id = ${runId}`;
    });
  },

  async resetInstrument(projectId, input) {
    const sql = await db();
    await sql.begin(async (tx) => {
      await tx`UPDATE projects SET
        name = ${input.name},
        category = ${input.category},
        audience = ${input.audience},
        competitors = ${JSON.stringify(input.competitors)},
        moderators = ${input.moderators},
        scenario_journeys = ${input.scenarioJourneys},
        engine_set = ${JSON.stringify(input.engineSet)},
        reason_taxonomy = ${JSON.stringify(input.reasonTaxonomy)}
        WHERE id = ${projectId}`;
      await tx`DELETE FROM prompts WHERE project_id = ${projectId}`;
      await tx`DELETE FROM intents WHERE project_id = ${projectId}`;
      await tx`DELETE FROM dictionary_entries WHERE project_id = ${projectId}`;
    });
  },

  async replaceInstrument(projectId, input) {
    const sql = await db();
    const intentRows = input.cells.map((c) => ({
      id: crypto.randomUUID(),
      project_id: projectId,
      stage: c.intent.stage,
      layer: c.intent.layer,
      situation: c.intent.situation,
      angle: c.intent.angle,
      mode: c.intent.mode ?? null,
      qtype: c.intent.qtype ?? null,
      concern: c.intent.concern ?? null,
      text: c.intent.text,
    }));
    const promptRows = input.cells.flatMap((c, i) =>
      c.prompts.map((p) => ({
        id: crypto.randomUUID(),
        project_id: projectId,
        text: p.text,
        theme: p.theme,
        intent_id: intentRows[i].id,
        asker: p.asker ?? null,
        repeats: p.repeats ?? null,
      }))
    );
    const reset = input.reset;
    await sql.begin(async (tx) => {
      if (reset) {
        await tx`UPDATE projects SET
          name = ${reset.name},
          category = ${reset.category},
          audience = ${reset.audience},
          competitors = ${JSON.stringify(reset.competitors)},
          moderators = ${reset.moderators},
          scenario_journeys = ${reset.scenarioJourneys},
          engine_set = ${JSON.stringify(reset.engineSet)},
          reason_taxonomy = ${JSON.stringify(reset.reasonTaxonomy)}
          WHERE id = ${projectId}`;
        if (reset.brand !== undefined) await tx`UPDATE projects SET brand = ${reset.brand} WHERE id = ${projectId}`;
        await tx`DELETE FROM prompts WHERE project_id = ${projectId}`;
        await tx`DELETE FROM intents WHERE project_id = ${projectId}`;
        if (!reset.keepDictionary) await tx`DELETE FROM dictionary_entries WHERE project_id = ${projectId}`;
      }
      if (intentRows.length > 0) {
        await tx`INSERT INTO intents ${tx(intentRows, "id", "project_id", "stage", "layer", "situation", "angle", "mode", "qtype", "concern", "text")}`;
      }
      if (promptRows.length > 0) {
        await tx`INSERT INTO prompts ${tx(promptRows, "id", "project_id", "text", "theme", "intent_id", "asker", "repeats")}`;
      }
    });
  },

  async deleteProject(projectId) {
    const sql = await db();
    await sql.begin(async (tx) => {
      await tx`DELETE FROM mentions WHERE response_id IN (
        SELECT r.id FROM responses r JOIN runs ru ON ru.id = r.run_id
        WHERE ru.project_id = ${projectId})`;
      await tx`DELETE FROM answer_codes WHERE project_id = ${projectId}`;
      await tx`DELETE FROM response_search_queries WHERE run_id IN (SELECT id FROM runs WHERE project_id = ${projectId})`;
      await tx`DELETE FROM response_search_pages WHERE run_id IN (SELECT id FROM runs WHERE project_id = ${projectId})`;
      await tx`DELETE FROM response_cited_passages WHERE run_id IN (SELECT id FROM runs WHERE project_id = ${projectId})`;
      await tx`DELETE FROM responses WHERE run_id IN (SELECT id FROM runs WHERE project_id = ${projectId})`;
      await tx`DELETE FROM runs WHERE project_id = ${projectId}`;
      await tx`DELETE FROM prompts WHERE project_id = ${projectId}`;
      await tx`DELETE FROM intents WHERE project_id = ${projectId}`;
      await tx`DELETE FROM dictionary_entries WHERE project_id = ${projectId}`;
      await tx`DELETE FROM projects WHERE id = ${projectId}`;
    });
  },

  async countResponses(runId) {
    const sql = await db();
    const rows =
      await sql`SELECT COUNT(*)::int AS n FROM responses WHERE run_id = ${runId}
        AND prompt_id NOT IN (SELECT id FROM prompts WHERE staged = 1 OR replaced_by IS NOT NULL)`;
    return rows[0].n as number;
  },

  async countResponsesByModel(runId) {
    const sql = await db();
    const rows =
      await sql`SELECT model, COUNT(*)::int AS n FROM responses WHERE run_id = ${runId}
        AND prompt_id NOT IN (SELECT id FROM prompts WHERE staged = 1 OR replaced_by IS NOT NULL) GROUP BY model`;
    return Object.fromEntries(
      rows.map((r) => [r.model as string, r.n as number])
    );
  },

  async listResponses(runId) {
    const sql = await db();
    const rows =
      await sql`SELECT * FROM responses WHERE run_id = ${runId}
        AND prompt_id NOT IN (SELECT id FROM prompts WHERE staged = 1 OR replaced_by IS NOT NULL) ORDER BY seq`;
    return rows.map(
      (r) => ({ ...responseMeta(r), text: r.text }) as ResponseRow
    );
  },

  async getResponse(id) {
    const sql = await db();
    const rows = await sql`SELECT * FROM responses WHERE id = ${id}`;
    return rows.length ? ({ ...responseMeta(rows[0]), text: rows[0].text } as ResponseRow) : null;
  },

  async listResponseMeta(runId: string, opts?: { textStats: true }) {
    const sql = await db();
    // Every column but the body. Text stats ride along only when asked:
    // the split costs the database a pass over every body.
    const rows = opts?.textStats
      ? await sql`SELECT ${sql(RESPONSE_META_COLUMNS)},
          left(text, 700) AS text_head,
          coalesce(array_length(regexp_split_to_array(text, '[[:space:]]+'), 1), 1) AS word_count
          FROM responses WHERE run_id = ${runId}
          AND prompt_id NOT IN (SELECT id FROM prompts WHERE staged = 1 OR replaced_by IS NOT NULL) ORDER BY seq`
      : await sql`SELECT ${sql(RESPONSE_META_COLUMNS)}
          FROM responses WHERE run_id = ${runId}
          AND prompt_id NOT IN (SELECT id FROM prompts WHERE staged = 1 OR replaced_by IS NOT NULL) ORDER BY seq`;
    return rows.map((r) =>
      opts?.textStats
        ? { ...responseMeta(r), text_head: r.text_head as string, word_count: r.word_count as number }
        : responseMeta(r)
    ) as ResponseStatsRow[];
  },

  async listResponseMetaByIds(runId: string, ids: string[]) {
    if (ids.length === 0) return [];
    const sql = await db();
    const rows = await sql`SELECT ${sql(RESPONSE_META_COLUMNS)}
      FROM responses WHERE run_id = ${runId} AND id IN ${sql(ids)}
      AND prompt_id NOT IN (SELECT id FROM prompts WHERE staged = 1 OR replaced_by IS NOT NULL) ORDER BY seq`;
    return rows.map((r) => responseMeta(r));
  },

  async listMentionsForRun(runId) {
    const sql = await db();
    const rows = await sql`SELECT m.* FROM mentions m
      JOIN responses r ON r.id = m.response_id
      WHERE r.run_id = ${runId}`;
    return rows.map((r) => ({ ...r }) as unknown as MentionRow);
  },

  async upsertAnswerCodes(codes) {
    if (!codes.length) return;
    const sql = await db();
    const set = sql.unsafe(
      ANSWER_CODE_COLUMNS.filter((c) => c !== "response_id" && c !== "source")
        .map((c) => `${c} = EXCLUDED.${c}`).join(", ") + ", created_at = now()"
    );
    for (let i = 0; i < codes.length; i += 500) {
      const rows = codes.slice(i, i + 500).map(answerCodesToRow);
      await sql`INSERT INTO answer_codes ${sql(rows, ...ANSWER_CODE_COLUMNS)}
        ON CONFLICT (response_id, source) DO UPDATE SET ${set}`;
    }
  },

  async listAnswerCodes(runId, source) {
    const sql = await db();
    const rows = await sql`SELECT ${sql(ANSWER_CODE_COLUMNS as string[])} FROM answer_codes
      WHERE run_id = ${runId} AND source = ${source}
      AND response_id NOT IN (SELECT r.id FROM responses r WHERE r.run_id = ${runId}
        AND r.prompt_id IN (SELECT id FROM prompts WHERE staged = 1 OR replaced_by IS NOT NULL))
      ORDER BY response_id`;
    // (ORDER BY, 2026-11-17: with none, rows came in stored order, and that order reached the output - which
    // sample wordings a reason group shows the theme model - so a table rewrite could rename the reason groups.)
    return rows.map((r) => answerCodesFromRow(r));
  },

  async listAnswerPicks(runId, source) {
    const sql = await db();
    const rows = await sql`SELECT top_pick, destinations, redirect_to FROM answer_codes
      WHERE run_id = ${runId} AND source = ${source}
      AND (top_pick IS NOT NULL OR destinations IS NOT NULL OR redirect_to IS NOT NULL)
      AND response_id NOT IN (SELECT r.id FROM responses r WHERE r.run_id = ${runId}
        AND r.prompt_id IN (SELECT id FROM prompts WHERE staged = 1 OR replaced_by IS NOT NULL))`;
    return rows.map((r) => ({
      top_pick: (r.top_pick as string | null) ?? null,
      destinations: r.destinations == null ? null : JSON.parse(r.destinations as string),
      redirect_to: r.redirect_to == null ? null : JSON.parse(r.redirect_to as string),
    }));
  },

  async getCodesSource(projectId) {
    const sql = await db();
    const rows = await sql`SELECT codes_source FROM projects WHERE id = ${projectId}`;
    return (rows[0]?.codes_source as string | null | undefined) ?? null;
  },

  async setCodesSource(projectId, source) {
    const sql = await db();
    await sql`UPDATE projects SET codes_source = ${source} WHERE id = ${projectId}`;
  },

  async getCodeGroups(projectId) {
    const sql = await db();
    const rows = await sql`SELECT code_groups FROM projects WHERE id = ${projectId}`;
    return (rows[0]?.code_groups as string | null | undefined) ?? null;
  },

  async setCodeGroups(projectId, groupsJson) {
    const sql = await db();
    await sql`UPDATE projects SET code_groups = ${groupsJson} WHERE id = ${projectId}`;
  },

  async getSiteOwners(projectId) {
    const sql = await db();
    const rows = await sql`SELECT site_owners FROM projects WHERE id = ${projectId}`;
    return (rows[0]?.site_owners as string | null | undefined) ?? null;
  },

  async setSiteOwners(projectId, json) {
    const sql = await db();
    await sql`UPDATE projects SET site_owners = ${json} WHERE id = ${projectId}`;
  },

  async getSiteTypes(projectId) {
    const sql = await db();
    const rows = await sql`SELECT site_types FROM projects WHERE id = ${projectId}`;
    return (rows[0]?.site_types as string | null | undefined) ?? null;
  },

  async setSiteTypes(projectId, json) {
    const sql = await db();
    await sql`UPDATE projects SET site_types = ${json} WHERE id = ${projectId}`;
  },

  async getAnalysisDecision(projectId) {
    const sql = await db();
    const rows = await sql`SELECT analysis_decision FROM projects WHERE id = ${projectId}`;
    return (rows[0]?.analysis_decision as string | null | undefined) ?? null;
  },

  async setAnalysisDecision(projectId, decisionJson) {
    const sql = await db();
    await sql`UPDATE projects SET analysis_decision = ${decisionJson} WHERE id = ${projectId}`;
  },

  async getMatchupQueue(projectId) {
    const sql = await db();
    const rows = await sql`SELECT matchup_queue FROM projects WHERE id = ${projectId}`;
    return (rows[0]?.matchup_queue as string | null | undefined) ?? null;
  },

  async setMatchupQueue(projectId, queueJson) {
    const sql = await db();
    await sql`UPDATE projects SET matchup_queue = ${queueJson} WHERE id = ${projectId}`;
  },

  async insertHiddenPrompts(projectId, prompts) {
    const sql = await db();
    const rows = prompts.map((p) => ({
      id: crypto.randomUUID(),
      project_id: projectId,
      text: p.text,
      theme: p.theme,
      intent_id: p.intentId,
      asker: p.asker,
      staged: 1,
    }));
    if (rows.length > 0) {
      await sql`INSERT INTO prompts ${sql(rows, "id", "project_id", "text", "theme", "intent_id", "asker", "staged")}`;
    }
    return rows.map((r) => r.id);
  },

  async deleteHiddenPrompts(projectId, ids) {
    if (ids.length === 0) return 0;
    const sql = await db();
    const rows = await sql`DELETE FROM prompts
      WHERE id IN ${sql(ids)} AND project_id = ${projectId} AND staged = 1 AND replaces IS NULL
      RETURNING id`;
    return rows.length;
  },

  async activateMatchups(projectId, input) {
    const sql = await db();
    return sql.begin(async (tx) => {
      // FOR UPDATE: a concurrent activation waits here, then sees the new queue and stops.
      const rows = await tx`SELECT matchup_queue FROM projects WHERE id = ${projectId} FOR UPDATE`;
      if (((rows[0]?.matchup_queue as string | null | undefined) ?? null) !== input.expectQueue) return false;
      for (const i of input.intents) {
        await tx`INSERT INTO intents (id, project_id, stage, layer, situation, angle, mode, qtype, concern, text)
          VALUES (${i.id}, ${projectId}, ${i.stage}, ${i.layer}, ${i.situation}, ${i.angle}, ${i.mode}, ${i.qtype}, ${i.concern}, ${i.text})
          ON CONFLICT (id) DO NOTHING`;
      }
      if (input.livePromptIds.length > 0)
        await tx`UPDATE prompts SET staged = 0
          WHERE id IN ${tx(input.livePromptIds)} AND project_id = ${projectId} AND staged = 1 AND replaces IS NULL`;
      if (input.retirePromptIds.length > 0)
        await tx`UPDATE prompts SET retired = 1
          WHERE id IN ${tx(input.retirePromptIds)} AND project_id = ${projectId} AND coalesce(staged, 0) = 0`;
      await tx`UPDATE projects SET matchup_queue = ${input.nextQueue} WHERE id = ${projectId}`;
      return true;
    }) as Promise<boolean>;
  },

  async listAnswerCodeIds(runId, source) {
    const sql = await db();
    const rows = await sql`SELECT response_id FROM answer_codes WHERE run_id = ${runId} AND source = ${source}`;
    return rows.map((r) => r.response_id as string);
  },

  async countAnswerCodes(runId, source) {
    const sql = await db();
    const rows = await sql`SELECT COUNT(*)::int AS n FROM answer_codes WHERE run_id = ${runId} AND source = ${source}`;
    return (rows[0]?.n as number) ?? 0;
  },

  async getReasonsAdapter(projectId) {
    const sql = await db();
    const rows = await sql`SELECT reasons_adapter FROM projects WHERE id = ${projectId}`;
    return (rows[0]?.reasons_adapter as string | null | undefined) ?? null;
  },

  async setReasonsAdapter(projectId, adapter) {
    const sql = await db();
    await sql`UPDATE projects SET reasons_adapter = ${adapter} WHERE id = ${projectId}`;
  },

  async getCoderInputs(projectId) {
    const sql = await db();
    const rows = await sql`SELECT coder_inputs FROM projects WHERE id = ${projectId}`;
    return (rows[0]?.coder_inputs as string | null | undefined) ?? null;
  },

  async setCoderInputs(projectId, inputsJson) {
    const sql = await db();
    await sql`UPDATE projects SET coder_inputs = ${inputsJson} WHERE id = ${projectId}`;
  },
};
