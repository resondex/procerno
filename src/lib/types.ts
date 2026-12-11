/**
 * Classic batteries use the five named themes. Grid-built batteries store
 * their stage key as the theme (problem_recognition, criteria, ...), except
 * cells that name a brand, which store "branded" so the unbranded funnel
 * stays blind — their stage identity lives on the linked intent row.
 */
export type PromptTheme =
  | "discovery"
  | "recommendation"
  | "comparison"
  | "use_case"
  | "branded"
  | (string & {});

/** "collected" = every answer stored, coding wave pending or in flight -
 * metrics are not final until "complete". */
export type RunStatus = "pending" | "running" | "collected" | "complete" | "failed";

export type Framing = "recommended" | "mentioned" | "negative";

/**
 * One page a search assistant's search returned or opened (2026-12-10, capture only - nothing reads it yet).
 * Stored in table response_search_pages, never on the responses row. Parsed by lib/engine/search_requests.ts.
 *   search  0-based index of the search that returned it (OpenAI: the web_search_call search action; Anthropic: the
 *           web_search server_tool_use block; Perplexity: always 0, it reports one result list per answer).
 *   pos     order within that search; an OpenAI page the model opened continues the same sequence after the pages
 *           its search returned.
 *   kind    "returned" = in a search's result list; "opened" = an OpenAI open_page / find_in_page action's url.
 *   date    Anthropic page_age as given ("97 days ago"); Perplexity date; else null.
 *   snippet Perplexity only, cut to 500 characters.
 */
export type SearchPage = {
  search: number;
  pos: number;
  kind: "returned" | "opened";
  url: string;
  title: string | null;
  date: string | null;
  snippet: string | null;
};

/**
 * One Claude citation's quoted passage (2026-12-10, capture only). start / end are the character offsets, in the
 * answer text exactly as stored (text blocks joined with "\n"), of the text block the citation is attached to.
 * Stored in table response_cited_passages.
 */
export type CitedPassage = {
  url: string;
  title: string | null;
  passage: string;
  start: number;
  end: number;
};

export type RunSchedule = "none" | "weekly" | "monthly";

export type Plan = "free" | "starter" | "growth" | "pro" | "enterprise";

/** Attribution stamped on llm_cache rows at write time. Metadata only -
 * never part of the cache key, so cross-tenant dedup keeps working. Enables
 * clean eviction (DELETE WHERE brand = x) and spend attribution; absent
 * fields leave any existing stamp on the row untouched. */
export type CacheMeta = {
  brand?: string | null;
  category?: string | null;
  /** "user:<id>" | "demo" | "warm" - who caused the generation. */
  source?: string | null;
  projectId?: string | null;
};

export type OrgRole = "admin" | "editor" | "viewer";

export interface Org {
  id: string;
  name: string;
  created_at: string;
}

export interface OrgMember {
  org_id: string;
  email: string; // lowercase
  role: OrgRole;
  created_at: string;
}

/** One proposed reason code from the discovery+consolidation pipeline. */
export interface ProposedCode {
  code: string;
  rows: number;
  incidence: number;
  scope: "in" | "boundary";
  recommendation: string;
  why: string;
  evidence_phrases: string[];
}

export interface Project {
  id: string;
  name: string;
  brand: string;
  competitors: string[];
  category: string;
  audience: string | null;
  schedule: RunSchedule;
  user_id: string | null;
  /** Owning organization; null = personal/legacy tracker. */
  org_id: string | null;
  /** Closed reason-code taxonomy. Discovered from collected answers and
   * ratified via the confirmation step - empty until then. */
  reason_taxonomy: string[];
  /** Discovery-derived taxonomy proposal (JSON: TaxonomyProposal) awaiting
   * confirmation; null before discovery runs. */
  taxonomy_proposal: string | null;
  /** pending -> proposed -> ratified. */
  taxonomy_status: string;
  /** Brand-dictionary gate: pending -> confirmed. Follows codebook
   * ratification; coding waits on both. */
  dictionary_status: string;
  /** Observed brand mentions from the discovery brands pass (JSON:
   * {rows, observed: [{name, entry_id|null, answers}]}). Null until the
   * pass runs. */
  brand_observations: string | null;
  /** Snapshot of reason_taxonomy the moment a proposal attached - the
   * pre-discovery seed (or []). Kept so recommended-vs-decided-vs-original
   * is analyzable across brands. */
  taxonomy_original: string | null;
  /** The confirmation's decision record (JSON): per code the machine's
   * recommendation, the human's decision, display renames, merges, and
   * user-added codes. The training data for sharpening recommendations. */
  taxonomy_decision: string | null;
  /** The core engine panel — part of the frozen instrument. Scheduled runs
   * always use it; headline metrics and the trend compute over it. Engines
   * beyond it in a run are bonus views. */
  engine_set: string[];
  dictionary_version: number;
  /** Evidence drawer availability for this project. On by default; can be
   * switched off per project when a client should not see the raw answers
   * behind a figure. */
  evidence_drawer: number;
  /** Staff-only. When on, human labels override the coder for the answers
   * that carry one, so a reported figure is a blend of reviewed and
   * unreviewed answers. Off by default — a reviewer's click must never move
   * a client-facing number without someone deliberately enabling it. */
  human_override: number;
  /** JSON Moderators when the battery was built by the instrument designer;
   * null for classic suggested batteries. */
  moderators: string | null;
  /** JSON map of scenario label -> Journey|null - which scenario buys
   * differently. Part of the frozen instrument; null pre-persistence. */
  scenario_journeys: string | null;
  /** 0 = classic battery; >=1 = grid-built, bumped on grid edits. */
  instrument_version: number;
  /** The code source the per-type views read (answer_codes.source);
   * null = nothing coded yet - the legacy metrics surfaces may render. */
  codes_source: string | null;
  /** Set when the tracker is archived (ISO timestamp); null = active.
   * Archived trackers keep every run and answer, drop off the main list,
   * take no scheduled or manual runs, and can be unarchived at any time. */
  archived_at: string | null;
  /** The product (2026-12-07, SAMPLE / SCAN specs): "tracker" (every
   * project before this date), "sample" (one category of a Sample - see
   * Sample below) or "scan" (a flat prompt list with no buyer). */
  kind: ProjectKind;
  /** The Sample this project is one category of; null on trackers and
   * scans. A project with a sample_id is never scheduled and takes one run. */
  sample_id: string | null;
  /** How many searches one search-assistant answer may run, chosen at
   * setup: null = the product default (providers.SEARCH_CAP), 0 = no cap,
   * N = cap N. Copied to the run at creation (Run.search_cap). */
  search_cap: number | null;
  created_at: string;
}

/** Which product a project is (projects.kind). */
export type ProjectKind = "tracker" | "sample" | "scan";

/** A Sample (2026-12-07, SAMPLE spec): n categories with one buyer each,
 * read once. Each category is an ordinary project (kind "sample") carrying
 * this id in projects.sample_id. */
export interface Sample {
  id: string;
  owner_id: string | null;
  name: string;
  brand: string;
  created_at: string;
}

/** One named piece of the customer's own material a Scan looks for
 * (projects.own_assets): a display name and every name form that counts
 * (a report's full and short name). Matched token-bounded, case-blind. */
export interface OwnAsset {
  name: string;
  forms: string[];
}

/**
 * One cell of a grid-built battery: a stage × situation × angle position in
 * the buying decision. Prompts link back via intent_id; the intent keeps the
 * stage identity even when the prompt stores theme "branded".
 */
export interface Intent {
  id: string;
  project_id: string;
  stage: string;
  layer: string;
  situation: string | null;
  angle: string;
  /** Buyer mode this cell serves; null = every mode. */
  mode: string | null;
  /** Measurement type (open_choice/head_to_head/within_brand/doubt/
   * awareness/settled_customer); null on cells created before 2026-09-28. */
  qtype: string | null;
  /** The ratified worry a doubt cell measures (worries module, 2026-10-01)
   * - the dashboard's attribution key; null on non-doubt cells and on
   * cells created before the module. */
  concern: string | null;
  text: string;
  seq: number;
}

/** Metrics a human can adjudicate from the evidence drawer. */
export type LabelMetric = "mentioned" | "recommended" | "chosen";

/** Metrics a coding assignment can ask about — the drawer's three plus
 * negative framing, which the drawer has no cell for. */
export type CodingMetric = LabelMetric | "negative";

/**
 * A batch of answers frozen for human coding: one metric, one fixed sample
 * of (answer, brand) pairs, one public coder link. Items are sampled once
 * at creation and stored verbatim so every coder sees the same set and the
 * comparison against the LLM coder is reproducible forever.
 */
export interface CodingAssignment {
  id: string;
  project_id: string;
  run_id: string;
  name: string;
  metric: CodingMetric;
  /** JSON: [{response_id, brand, brand_norm}] — the frozen sample. */
  items: string;
  /** Public link token — anyone holding it can code, nothing else. */
  token: string;
  created_by: string | null;
  created_at: string;
}

/** One human verdict on one assignment item, per coder — multiple coders
 * on the same item are the point (inter-rater agreement). */
export interface HumanCode {
  id: string;
  assignment_id: string;
  response_id: string;
  metric: CodingMetric;
  brand_norm: string;
  brand: string;
  /** 1 = yes, 0 = no. */
  verdict: number;
  coder: string;
  created_at: string;
}

/**
 * One human verdict on one answer, for one metric, for one brand. Stored
 * apart from the coding columns on purpose: re-coding overwrites coding, and
 * ground truth that lived alongside it would be destroyed by the very
 * experiments it exists to judge.
 */
export interface AnswerLabel {
  id: string;
  project_id: string;
  response_id: string;
  metric: LabelMetric;
  /** Fossilized brand identity, matching the canonicalizer's norm. */
  brand_norm: string;
  brand: string;
  /** 1 = the answer does support this metric, 0 = it does not. */
  verdict: number;
  labeled_by: string | null;
  created_at: string;
}

export interface Prompt {
  id: string;
  project_id: string;
  text: string;
  theme: PromptTheme;
  /** Grid-built prompts link to their intent; null for classic batteries. */
  intent_id: string | null;
  /** The buyer voice this phrasing is written in; null for seeds/classic. */
  asker: string | null;
  /** Set by the post-first-run health check when a prompt looks defective. */
  flagged: number;
  flag_reason: string | null;
  suggested_alternatives: string[];
  /** Retired prompts keep their history but are excluded from future runs. */
  retired: number;
  /** 1 = a staged replacement wording (2026-11-11): invisible to every
   * reader until accepted - store.listPrompts never returns it, and its
   * answers are hidden from every response / code listing. */
  staged?: number;
  /** A staged prompt: the live prompt it would replace. */
  replaces?: string | null;
  /** Set when this wording was replaced on its first wave by an accepted
   * replacement: its answers are hidden from every response / code listing
   * (all runs - the replace path is first-wave only). Also retired. */
  replaced_by?: string | null;
  /** How many times each assistant is asked this prompt (2026-12-07, a
   * Scan's short terms); null / absent = the run's repeats. */
  repeats?: number | null;
}

/** The question check's flag log (2026-11-11): one row per (run, prompt)
 * flag, append-only in spirit - a flag that stops firing becomes "cleared",
 * never deleted - for reviewing problems across trackers. */
export type PromptFlagStatus = "open" | "replaced" | "kept" | "cleared";
export interface PromptFlagRow {
  id: string;
  project_id: string;
  run_id: string;
  prompt_id: string;
  intent_id: string | null;
  stage: string | null;
  /** "wording" (counted, question_fit.ts) | "model" (legacy model check). */
  kind: string;
  /** The wording as asked. */
  prompt_text: string;
  rate: number | null;
  siblings_rate: number | null;
  answers: number | null;
  reason: string | null;
  /** JSON {off: string[], siblingsOn: string[]} - response ids. */
  examples: string | null;
  suggested_text: string | null;
  /** JSON {model, checks, ...}. */
  suggestion_meta: string | null;
  staged_prompt_id: string | null;
  status: PromptFlagStatus;
  created_at: string;
  resolved_at: string | null;
  resolved_text: string | null;
}

/** "core" collects on the tracker's cadence; "worries" (concern-bearing
 * doubt cells) collects on monthly-inclusion waves only. */
export type RunSurface = "core" | "worries";

export interface Run {
  id: string;
  project_id: string;
  /** Primary engine — kept for display and pre-multi-engine runs. */
  model: string;
  /** Every engine this run samples. One answer per prompt × repeat × engine. */
  models: string[];
  repeats: number;
  status: RunStatus;
  error: string | null;
  /** "live" collects via the streaming drivers; "batch" submits batchable
   * engines to the vendors' 50%-discount batch APIs (scheduled runs, and
   * enterprise first runs) with live mop-up for the rest. */
  pipeline: "live" | "batch";
  /** Collection surfaces this run carried, decided at creation (see
   * engine/surfaces.ts). null = created before per-surface cadence, which
   * collected every prompt - reads as every surface. */
  surfaces: RunSurface[] | null;
  /** The search cap this run collects under, copied from the project at
   * creation: null = the product default (providers.SEARCH_CAP), 0 = no
   * cap, N = cap N. */
  search_cap: number | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

/** One vendor batch job belonging to a batch-pipeline run. */
export interface RunBatch {
  id: string;
  run_id: string;
  vendor: "openai" | "anthropic" | "google";
  /** Provider endpoint the batch targets ("messages" for Anthropic). */
  endpoint: string;
  provider_batch_id: string;
  status: "submitted" | "ingested" | "failed";
  /** custom_id "i<n>" resolves to manifest[n]. */
  manifest: { promptId: string; repeatIdx: number; engine: string }[];
  created_at: string;
}

/** How decisive an answer was. "conditional" = recommends different
 * options for different situations, so it crowns nobody. */
export type AnswerOutcome =
  | "pick"
  | "conditional"
  | "no_pick"
  | "clarification";

export interface ResponseRow {
  id: string;
  run_id: string;
  prompt_id: string;
  repeat_idx: number;
  input_tokens: number | null;
  output_tokens: number | null;
  /** JSON: model -> {input, output}. Null predates exact coder metering. */
  coder_usage: string | null;
  /** The engine that produced this answer. */
  model: string;
  /** Vendor-reported stop reason — 'length'/'max_tokens' = truncated. */
  finish_reason: string | null;
  /** Grounded engines' source URLs (Perplexity), JSON-parsed. */
  citations: string[] | null;
  /** Which extraction model coded this answer — per-response provenance. */
  coder_model: string | null;
  /** Web searches the engine chose to run for this answer. 0 = had the
   * search tool but answered from weights; null = not reported. */
  search_count: number | null;
  text: string;
  /** Brand the answer explicitly crowns as its choice (raw, pre-dictionary). */
  top_pick_brand: string | null;
  outcome: AnswerOutcome | null;
  reason_codes: string | null; // pipe-joined, from the project taxonomy
  clarification_requested: number | null;
  gives_recommendation: number | null;
  includes_prices: number | null;
  includes_specs: number | null;
  total_recommendations: number | null;
  focus_quote: string | null;
  focus_interpretation: string | null;
  /** Discovery-pass outputs for the init bootstrap (JSON string arrays):
   * open-coded argument phrases and brand mentions. Null until each pass
   * reaches this answer - the resumability marker for the bootstrap. */
  discovery_codes: string | null;
  discovery_brands: string | null;
  created_at: string;
}

/** A response without its answer body. The body is ~85% of a row's bytes,
 * and most readers (metrics, collection bookkeeping, finalize, admin) never
 * touch it - they load this and fetch bodies by id when they need them. */
export type ResponseMetaRow = Omit<ResponseRow, "text">;

/** Meta plus the two text-derived facts metrics needs: the first 700
 * characters (Postgres counts code points, JS UTF-16 units - 700 code points
 * always cover a 600-unit verbatim and its truncation test) and the
 * whitespace word count, computed in SQL to match `text.split(/\s+/)`. */
export type ResponseStatsRow = ResponseMetaRow & {
  text_head: string;
  word_count: number;
};

export interface DictionaryEntry {
  id: string;
  project_id: string;
  /** Fossilized match string — never destroyed, keeps runs comparable. */
  canonical: string;
  aliases: string[]; // normalized lowercase — also fossilized match strings
  /** User-facing label; renameable at any time without touching matching. */
  display_name: string | null;
  status: "active" | "pending" | "rejected";
  /** Normalized names the user has explicitly confirmed in the Identify
   * view — drives the red (new) / blue (confirmed) pill states. */
  confirmed: string[];
  /** Parent-company label for rollups; null = not assigned to a parent. */
  parent: string | null;
  /** Tracked rival or model-volunteered discovery. null = derive from the
   * setup-time competitor list (pre-migration entries). The target brand's
   * role is always derived from the project, never stored. */
  role: "competitor" | "emerged" | null;
  /** Analysis-settings toggle: false = tracked and matched as usual but
   * left out of dashboards. Distinct from rejected - reversible in place. */
  analyzed: boolean;
  version: number;
  created_at: string;
}

export interface MentionRow {
  id: string;
  response_id: string;
  brand: string;
  brand_norm: string;
  rank: number;
  framing: Framing;
}

/** One answer's codes under the v2 / Set C contracts (2026-10-27), from one
 * SOURCE - the reference labeler or a coder. A field is null when its
 * schema does not ask it; an asked list that came back empty is []. Brands
 * are stored as written; dictionary resolution is read-time. Column list
 * and (de)serialization live in answer_codes.ts. */
export interface AnswerPickRow {
  top_pick: string | null;
  destinations: string[] | null;
  redirect_to: string[] | null;
}

export interface AnswerCodes {
  response_id: string;
  source: string;
  run_id: string;
  project_id: string;
  contract: string;
  schema: string;
  outcome: string | null;
  top_pick: string | null;
  tier_stance: string | null;
  worth_it: string | null;
  proceed_or_avoid: string | null;
  keep_or_leave: string | null;
  premise_verdict: string | null;
  category_routed: string | null;
  relationship_verdict: string | null;
  case_strength: string | null;
  growth_stance: string | null;
  clarification_requested: boolean | null;
  includes_prices: boolean | null;
  includes_specs: boolean | null;
  quote: string | null;
  premise_quote: string | null;
  reasons: string[] | null;
  topics: string[] | null;
  uncoded: string | null;
  destinations: string[] | null;
  redirect_to: string[] | null;
  pairings: { name: string; maker_relation: string; framing: string }[] | null;
  /** rank = order of first appearance in the answer, 1-based. */
  mentions: { brand: string; framing: string; rank: number }[] | null;
  /** v0.4 field; null until a contract that asks it. */
  decision_rules: { condition: string; choice: string; product?: string }[] | null;
}

export interface ExtractedMention {
  brand: string;
  framing: Framing;
}

/** Full per-answer coding returned by the extraction model. */
export interface ExtractionResult {
  mentions: ExtractedMention[];
  top_pick_brand: string | null;
  outcome: AnswerOutcome;
  reasons: string[];
  clarification_requested: boolean;
  gives_recommendation: boolean;
  includes_prices: boolean;
  includes_specs: boolean;
  total_recommendations: number;
  focus_quote: string | null;
  focus_interpretation: string | null;
}

export interface BrandStats {
  brand: string;
  isTarget: boolean;
  isCompetitor: boolean;
  mentionCount: number;
  mentionRate: number;
  /** Answers that endorse the brand — the funnel's middle stage. A crowned
   * brand always counts as recommended, so the funnel can never invert. */
  recommendedCount: number;
  recommendedRate: number;
  /** Answers that crown this brand, over the same base as the two above. */
  chosenCount: number;
  chosenRate: number;
  ciLow: number;
  ciHigh: number;
  /** Answers whose value for this brand a human label changed. 0 unless the
   * project has human override on. Surfaced so a blended figure never reads
   * as pure coder output. */
  overrides?: number;
  avgRank: number | null;
  shareOfVoice: number;
  framing: Record<Framing, number>;
}

export interface PromptStats {
  promptId: string;
  text: string;
  theme: PromptTheme;
  responses: number;
  targetMentions: number;
  targetRate: number;
  targetAvgRank: number | null;
}

export interface ThemeStats {
  theme: PromptTheme;
  prompts: number;
  responses: number;
  targetMentions: number;
  targetRate: number;
  ciLow: number;
  ciHigh: number;
  /** Answers whose value for this brand a human label changed. 0 unless the
   * project has human override on. Surfaced so a blended figure never reads
   * as pure coder output. */
  overrides?: number;
  targetAvgRank: number | null;
}

export type PromptBadge = "win" | "contested" | "absent";

export interface RunMetrics {
  runId: string;
  model: string;
  totalResponses: number;
  unbrandedResponses: number;
  brands: BrandStats[];
  prompts: PromptStats[];
  themes: ThemeStats[];
  verbatims: { promptText: string; text: string; mentionsTarget: boolean }[];
  /** Whether this run carries the full coding layer (top pick, reasons…). */
  coded: boolean;
  firstPick: {
    rate: number;
    ciLow: number;
    ciHigh: number;
    count: number;
    of: number;
  } | null;
  outcomes: {
    pick: number;
    conditional: number;
    no_pick: number;
    clarification: number;
  } | null;
  /** Target position distribution among answers where it appears. */
  positionDist: { r1: number; r2: number; r3: number; r4plus: number } | null;
  /** Who wins instead: first-pick leaderboard over decided unbranded answers. */
  topPicks:
    | {
        brand: string;
        isTarget: boolean;
        isCompetitor: boolean;
        picks: number;
        shareOfDecided: number;
      }[]
    | null;
  reasonLift:
    | {
        code: string;
        n: number;
        shareAll: number;
        shareWins: number;
        shareAbsent: number;
        lift: number;
        /** The counts behind the shares — small denominators should read
         * loosely, so every surface can show them. */
        of: number;
        winsN: number;
        winsOf: number;
        absentN: number;
        absentOf: number;
      }[]
    | null;
  promptGrid:
    | {
        promptId: string;
        text: string;
        theme: PromptTheme;
        answers: number;
        decided: number;
        modalPick: string | null;
        modalShare: number | null;
        targetNamed: number;
        targetPicks: number;
        badge: PromptBadge;
      }[]
    | null;
  negatives:
    | { promptText: string; quote: string | null; interpretation: string | null }[]
    | null;
  /** Where grounded answers got their facts — present when any sampled
   * engine returned citations. Domains ranked by distinct citing answers. */
  sources:
    | {
        citedAnswers: number;
        domains: {
          domain: string;
          answers: number;
          share: number;
          brand: string | null;
          /** Brands most co-occurring in the answers that cite this domain. */
          topBrands: { brand: string; answers: number }[];
        }[];
      }
    | null;
  /** The engine panel headline numbers were computed over, and any bonus
   * engines sampled beyond it (shown per-engine, excluded from headlines). */
  coreModels: string[];
  bonusModels: string[];
  /** Per-engine breakdown — one entry per engine sampled in the run. */
  engines:
    | {
        model: string;
        /** Instinct (trained knowledge) vs search (may retrieve mid-answer). */
        mode: "instinct" | "search";
        answers: number;
        named: number;
        namedRate: number;
        ciLow: number;
        ciHigh: number;
        picks: number;
        pickRate: number;
        avgPosition: number | null;
        /** Share of answers where the engine chose to search; null when the
         * vendor doesn't report search counts (e.g. Perplexity). */
        searchRate: number | null;
        citedAnswers: number;
        /** How the engine's answers behave — the Style view. */
        outcomes: {
          pick: number;
          conditional: number;
          no_pick: number;
          clarification: number;
        };
        style: {
          avgWords: number;
          /** Distinct brands the engine names per answer — category crowding. */
          avgBrands: number;
          recRate: number;
          priceRate: number;
          specRate: number;
          clarRate: number;
          avgOptions: number;
        };
      }[]
    | null;
  /** The instinct-vs-search cut: the same headline questions, split by
   * whether engines could retrieve. Two rows when a run samples both. */
  modes:
    | {
        mode: "instinct" | "search";
        engines: string[];
        answers: number;
        named: number;
        namedRate: number;
        ciLow: number;
        ciHigh: number;
        picks: number;
        pickRate: number;
        avgPosition: number | null;
        /** Answers where the engine actually searched (reported only). */
        searchedAnswers: number | null;
        searchRate: number | null;
        citedAnswers: number;
      }[]
    | null;
  /** Parent-company rollup — present when any grouping has a parent. */
  parentRollup:
    | {
        parent: string;
        brands: string[];
        mentionCount: number;
        responses: number;
        mentionRate: number;
        ciLow: number;
        ciHigh: number;
        shareOfVoice: number;
        includesTarget: boolean;
      }[]
    | null;
  dictionaryVersion: number;
}

export interface RunProgress {
  run: Run;
  completed: number;
  total: number;
}

export interface SetupDraft {
  id: string;
  user_id: string | null;
  brand: string;
  category: string;
  competitors: string[];
  audience: string | null;
  prompts: { text: string; theme: PromptTheme }[] | null;
  /** Setup-wizard state saved at every gate (mode, step, grid, engines). */
  wizard: Record<string, unknown> | null;
  updated_at: string;
}

export interface TrendPoint {
  rate: number;
  ciLow: number;
  ciHigh: number;
  /** Answers whose value for this brand a human label changed. 0 unless the
   * project has human override on. Surfaced so a blended figure never reads
   * as pure coder output. */
  overrides?: number;
  shareOfVoice: number;
}

export interface TrendSeries {
  brand: string;
  isTarget: boolean;
  points: TrendPoint[];
}

export interface ProjectTrend {
  runs: { runId: string; date: string; model: string; unbranded: number }[];
  series: TrendSeries[];
}

/**
 * Async storage interface implemented by both drivers (SQLite for local dev,
 * Postgres when DATABASE_URL is set — serverless filesystems don't persist).
 */
/** One aggregated ledger line: spend for a (project, purpose, model). */
export interface CostSummaryRow {
  project_id: string | null;
  purpose: string;
  model: string;
  /** Answer engine id; null for internal jobs and pre-2026-10-10 rows. */
  engine: string | null;
  calls: number;
  input_tokens: number;
  cached_input_tokens: number;
  output_tokens: number;
  searches: number;
  /** Sum of exact write-time costs over the rows that carry one. */
  cost_usd: number;
  /** Rows in the group written before exact costing (cost_usd null) -
   * those still price from the token columns. */
  unpriced_calls: number;
}

export interface Store {
  createProject(input: {
    name: string;
    brand: string;
    competitors: string[];
    category: string;
    audience: string | null;
    userId: string | null;
    reasonTaxonomy: string[];
    engineSet: string[];
    /** JSON Moderators for grid-built batteries. */
    moderators?: string | null;
    /** JSON map of scenario label -> Journey|null. The deviating
     * scenario's delta is part of the frozen instrument: without it a
     * later edit-hydration recomputes the mask flat (the Doritos
     * party-column flattening). */
    scenarioJourneys?: string | null;
    instrumentVersion?: number;
    /** 2026-12-07: omitted = "tracker", the sample id and search cap NULL -
     * the insert is then byte-identical to the pre-Sample one. */
    kind?: ProjectKind;
    sampleId?: string | null;
    searchCap?: number | null;
  }): Promise<Project>;
  // --- samples (2026-12-07, SAMPLE spec) ---
  createSample(input: { ownerId: string | null; name: string; brand: string }): Promise<Sample>;
  getSample(id: string): Promise<Sample | null>;
  /** Every Sample when ownerId is omitted; the owner's own otherwise. */
  listSamples(ownerId?: string): Promise<Sample[]>;
  /** The category projects of a Sample, oldest first. */
  listSampleProjects(sampleId: string): Promise<Project[]>;
  /** projects.search_cap: null = product default, 0 = no cap, N = cap. */
  setProjectSearchCap(projectId: string, cap: number | null): Promise<void>;
  /** prompts.repeats: null = the run's repeats. */
  setPromptRepeats(promptId: string, repeats: number | null): Promise<void>;
  /** projects.own_assets (2026-12-07, SCAN spec): JSON OwnAsset[]; not part
   * of the Project payload, like site_owners. null = none entered. */
  getOwnAssets(projectId: string): Promise<string | null>;
  setOwnAssets(projectId: string, json: string | null): Promise<void>;
  /** What each search answer of a run searched for, in order (table
   * response_search_queries, 2026-12-07). Answers with none stored are
   * absent. Kept off the responses row so the run revision's row hash of
   * responses is unchanged for every existing answer. */
  listSearchQueries(runId: string): Promise<{ responseId: string; queries: string[] }[]>;
  /** The pages each search answer of a run got back from its searches, cited or not, in (search, pos) order (table
   * response_search_pages, 2026-12-10, capture only). Answers with none stored are absent. Off the responses row
   * for the same reason as listSearchQueries. */
  listSearchPages(runId: string): Promise<{ responseId: string; pages: SearchPage[] }[]>;
  /** Claude's cited passages per answer of a run, in citation order (table response_cited_passages, 2026-12-10,
   * capture only). Answers with none stored are absent. */
  listCitedPassages(runId: string): Promise<{ responseId: string; passages: CitedPassage[] }[]>;
  getDictionary(projectId: string): Promise<DictionaryEntry[]>;
  upsertDictionaryEntry(input: {
    id: string | null;
    projectId: string;
    canonical: string;
    aliases: string[];
    status: DictionaryEntry["status"];
    displayName?: string | null;
  }): Promise<DictionaryEntry>;
  /** Queue unmatched raw names as pending entries (skip known names). */
  queueDictionaryCandidates(projectId: string, names: string[]): Promise<void>;
  /** Bulk-insert active entries for a fresh project (one write, no upsert). */
  insertDictionaryEntries(
    projectId: string,
    entries: {
      canonical: string;
      aliases: string[];
      role?: "competitor" | "emerged" | null;
    }[]
  ): Promise<void>;
  /** Flip a brand between tracked competitor and discovered. */
  setDictionaryRole(
    entryId: string,
    role: "competitor" | "emerged"
  ): Promise<void>;
  /** Analysis-settings include/exclude - status and matching untouched. */
  setDictionaryAnalyzed(entryId: string, analyzed: boolean): Promise<void>;
  // --- orgs, membership, staff ---
  createOrg(name: string): Promise<Org>;
  listOrgs(): Promise<Org[]>;
  listOrgMembers(orgId: string): Promise<OrgMember[]>;
  upsertOrgMember(orgId: string, email: string, role: OrgRole): Promise<void>;
  removeOrgMember(orgId: string, email: string): Promise<void>;
  /** Org memberships for a user's email → [{org_id, role}]. */
  listMembershipsForEmail(email: string): Promise<OrgMember[]>;
  setProjectOrg(projectId: string, orgId: string | null): Promise<void>;
  listProjectsByOrgIds(orgIds: string[]): Promise<Project[]>;
  isStaffEmail(email: string): Promise<boolean>;
  listStaff(): Promise<string[]>;
  addStaff(email: string): Promise<void>;
  removeStaff(email: string): Promise<void>;
  /** Mark names (normalized) as user-confirmed on whichever entry owns them. */
  confirmDictionaryNames(projectId: string, names: string[]): Promise<void>;
  /** Assign (or clear, with null) an entry's parent-company label. */
  setDictionaryParent(entryId: string, parent: string | null): Promise<void>;
  /** Rename a parent label across every entry in the project that has it. */
  renameDictionaryParent(
    projectId: string,
    from: string,
    to: string
  ): Promise<void>;
  bumpDictionaryVersion(projectId: string): Promise<number>;
  getProject(id: string): Promise<Project | null>;
  /** All projects when userId is omitted (cron); the user's own otherwise. */
  listProjects(userId?: string): Promise<Project[]>;
  updateProjectSchedule(id: string, schedule: RunSchedule): Promise<void>;
  /** Category-label rename (the reach advisory's accept); matching, prompts
   * and cached verdicts are untouched - future judgments read the new label. */
  updateProjectCategory(id: string, category: string): Promise<void>;
  updateProjectEngineSet(id: string, engineSet: string[]): Promise<void>;
  /** Edit-setup for a ZERO-RUN tracker: update the setup fields and wipe
   * the instrument (intents, prompts, dictionary) so the caller can
   * re-insert the edited one. Callers must verify no runs exist - after
   * the first run the instrument is locked for comparability. */
  resetInstrument(
    id: string,
    input: {
      name: string;
      category: string;
      audience: string | null;
      competitors: string[];
      moderators: string | null;
      scenarioJourneys: string | null;
      engineSet: string[];
      reasonTaxonomy: string[];
    }
  ): Promise<void>;
  /** Write a tracker's grid instrument in ONE transaction (2026-10-24):
   * with `reset`, the edit-setup reset (setup fields updated; prompts,
   * intents and dictionary wiped) runs first in the same transaction, so a
   * failure never leaves a tracker without an instrument and two writers
   * can never interleave reset and inserts. Each cell is one intent plus
   * its prompts (seed first). Callers on the reset path must verify no
   * runs exist, as for resetInstrument. */
  replaceInstrument(
    projectId: string,
    input: {
      reset: {
        name: string;
        category: string;
        audience: string | null;
        competitors: string[];
        moderators: string | null;
        scenarioJourneys: string | null;
        engineSet: string[];
        reasonTaxonomy: string[];
        /** A Scan edit (2026-12-11) may rename the brand; absent = the brand is left as it is. */
        brand?: string;
        /** A Scan edit (2026-12-11) keeps the dictionary; absent/false = the dictionary is cleared, as before. */
        keepDictionary?: boolean;
      } | null;
      cells: {
        intent: {
          stage: string;
          layer: string;
          situation: string | null;
          angle: string;
          mode?: string | null;
          qtype?: string | null;
          concern?: string | null;
          text: string;
        };
        prompts: { text: string; theme: PromptTheme; asker?: string | null; repeats?: number | null }[];
      }[];
    }
  ): Promise<void>;
  /** Per-project switches for the evidence drawer and human override. */
  updateProjectFlags(
    id: string,
    flags: { evidenceDrawer?: boolean; humanOverride?: boolean }
  ): Promise<void>;
  /** Archive (true) or unarchive (false) a tracker. Nothing is deleted. */
  setProjectArchived(id: string, archived: boolean): Promise<void>;
  /** Record (or change) one human verdict. Re-labelling the same cell
   * replaces the previous verdict rather than accumulating duplicates. */
  upsertAnswerLabel(input: {
    projectId: string;
    responseId: string;
    metric: LabelMetric;
    brand: string;
    brandNorm: string;
    verdict: boolean;
    labeledBy: string | null;
  }): Promise<void>;
  listLabelsForRun(runId: string): Promise<AnswerLabel[]>;
  /** Cheap fingerprint of this run's human labels — changes on any label
   * write (upserts refresh created_at), so cache keys built on it stay
   * correct without invalidation hooks. */
  labelsRevisionForRun(runId: string): Promise<string>;
  /** Fingerprint of everything a run's metrics read - its responses,
   * mentions, labels and the project's prompts - hashed in the database so
   * nothing but one short string leaves it. Moves on any write; null means
   * the store can't fingerprint cheaply and callers should not cache. */
  runDataRevision(runId: string): Promise<string | null>;
  /** A cheap stand-in for runDataRevision: counts and newest timestamps of the
   * same tables (prompts hashed outright). It moves whenever an app write
   * path touches the run, so an unchanged signature means the stored
   * revision is still good. null where the store cannot fingerprint. */
  runDataSignature(runId: string): Promise<string | null>;
  createCodingAssignment(a: CodingAssignment): Promise<void>;
  getCodingAssignmentByToken(token: string): Promise<CodingAssignment | null>;
  listCodingAssignments(projectId: string): Promise<CodingAssignment[]>;
  upsertHumanCode(c: {
    assignmentId: string;
    responseId: string;
    metric: CodingMetric;
    brandNorm: string;
    brand: string;
    verdict: boolean;
    coder: string;
  }): Promise<void>;
  listHumanCodes(assignmentId: string): Promise<HumanCode[]>;
  getPlan(userId: string): Promise<Plan>;
  /** Whether this user id belongs to a staff member (postgres joins
   * auth.users to staff_users by email; sqlite has no auth schema and
   * always answers false). Failure-tolerant callers treat errors as false. */
  isStaffUserId(userId: string): Promise<boolean>;
  /** Cached value no older than maxAgeMs, else null. */
  cacheGet(key: string, maxAgeMs: number): Promise<string | null>;
  /** Batch read: one roundtrip for many keys (misses simply absent from the
   * map). The per-name suggestion cache reads ~100 keys per board open -
   * point-querying them serialized on the pool was the board's whole
   * latency. */
  cacheGetMany(keys: string[], maxAgeMs: number): Promise<Map<string, string>>;
  cacheSet(key: string, value: string, meta?: CacheMeta): Promise<void>;
  /** Atomic compare-and-set claim (2026-10-02): writes `marker` only when the
   * stored value still equals `expectedRaw` (null = expect absent) OR the row
   * is older than `maxAgeMs` (cacheGet reports an expired row as null while
   * it still exists). Returns whether the claim was won - the read-then-write
   * races in coalesced() and the grid unit claims lose silently otherwise. */
  cacheClaim(key: string, expectedRaw: string | null, marker: string, maxAgeMs: number, meta?: CacheMeta): Promise<boolean>;
  /** Append-only setup feedback log (rejected variants, review verdicts and
   * choices). For OUR visibility only - it is never read back into
   * generation: one user's rejections say nothing about quality. */
  feedbackAdd(e: {
    email: string | null;
    category: string;
    audience: string | null;
    kind: string;
    payload: unknown;
  }): Promise<void>;
  /** Delete cache rows matching prefix except those matching keep — used to
   * drop a run's stale slice snapshots when its cache key generation moves. */
  cachePurge(prefix: string, keep: string): Promise<void>;
  /** Delete exactly one cache row by key (no LIKE matching). cachePurge cannot
   * do this: its `keep` is a NOT LIKE prefix, so keep "" spares every row. */
  cacheDelete(key: string): Promise<void>;
  saveSetupDraft(input: {
    id: string | null;
    userId: string | null;
    brand: string;
    category: string;
    competitors: string[];
    audience: string | null;
    prompts: { text: string; theme: PromptTheme }[] | null;
    wizard?: Record<string, unknown> | null;
  }): Promise<SetupDraft>;
  getSetupDraft(id: string): Promise<SetupDraft | null>;
  listSetupDrafts(userId: string | null): Promise<SetupDraft[]>;
  /** The drafts list WITHOUT the wizard blob (2026-10-24 egress fix):
   * every column but `wizard`, which comes back reduced to the summary
   * the list renders - { mode, step, studyName } - or null. Resuming a
   * draft reads the full row with getSetupDraft. */
  listSetupDraftMeta(userId: string | null): Promise<SetupDraft[]>;
  /** Ownership probe for a draft id (no blob read): null = no such draft. */
  getSetupDraftOwner(id: string): Promise<{ user_id: string | null } | null>;
  deleteSetupDraft(id: string): Promise<void>;
  insertIntents(
    projectId: string,
    intents: {
      stage: string;
      layer: string;
      situation: string | null;
      angle: string;
      mode?: string | null;
      qtype?: string | null;
      /** The ratified worry a doubt cell measures (worries module). */
      concern?: string | null;
      text: string;
    }[]
  ): Promise<Intent[]>;
  listIntents(projectId: string): Promise<Intent[]>;
  insertPrompts(
    projectId: string,
    prompts: { text: string; theme: PromptTheme; intentId?: string | null; asker?: string | null; repeats?: number | null }[]
  ): Promise<Prompt[]>;
  /** Every prompt of the project EXCEPT staged replacements (staged = 1). */
  listPrompts(projectId: string): Promise<Prompt[]>;
  /** The project's staged replacement wordings (never returned by listPrompts;
   * a queued matchup's hidden prompts, which replace nothing, are left out). */
  listStagedPrompts(projectId: string): Promise<Prompt[]>;
  /** Insert one staged replacement wording for `replaces`; returns it. */
  insertStagedPrompt(
    projectId: string,
    p: { text: string; theme: PromptTheme; intentId: string | null; asker: string | null; replaces: string }
  ): Promise<Prompt>;
  /** Accept a staged replacement in ONE transaction: the staged prompt goes
   * live (staged 0, flag cleared), the old prompt is retired with
   * replaced_by set and its flag cleared, and the flag log row (when given)
   * reads "replaced" with the text that went live. */
  acceptStagedPrompt(input: { stagedId: string; oldId: string; flagId: string | null; resolvedText: string }): Promise<void>;
  /** A run's response meta for these prompts, INCLUDING hidden (staged or
   * replaced) ones - the staged collection's done-keys. */
  listResponseMetaForPrompts(runId: string, promptIds: string[]): Promise<ResponseMetaRow[]>;
  /** The flag log: insert or update by (run_id, prompt_id). On update the
   * row's created_at and id are kept; a resolved row (replaced/kept) is
   * never reopened by a re-check. */
  upsertPromptFlag(row: Omit<PromptFlagRow, "id" | "created_at" | "resolved_at" | "resolved_text" | "suggested_text" | "suggestion_meta" | "staged_prompt_id"> &
    Partial<Pick<PromptFlagRow, "suggested_text" | "suggestion_meta" | "staged_prompt_id">>): Promise<PromptFlagRow>;
  /** Flag log rows, filtered (no filter = every row, every tracker). */
  listPromptFlags(filter?: { projectId?: string; runId?: string; status?: PromptFlagStatus }): Promise<PromptFlagRow[]>;
  getPromptFlag(id: string): Promise<PromptFlagRow | null>;
  /** Patch a flag log row (suggestion, staged prompt, status). A status
   * change to replaced/kept/cleared stamps resolved_at. */
  updatePromptFlag(
    id: string,
    patch: Partial<Pick<PromptFlagRow, "suggested_text" | "suggestion_meta" | "staged_prompt_id" | "status" | "resolved_text">>
  ): Promise<void>;
  setPromptFlag(
    promptId: string,
    flag: { reason: string; alternatives: string[] } | null
  ): Promise<void>;
  retirePrompt(promptId: string): Promise<void>;
  createRun(input: {
    projectId: string;
    model: string;
    models?: string[];
    repeats: number;
    pipeline?: "live" | "batch";
    /** Omitted = NULL (every surface, the pre-cadence behavior). */
    surfaces?: RunSurface[];
    /** The project's search cap copied onto the run; omitted = NULL (the
     * product default). */
    searchCap?: number | null;
  }): Promise<Run>;
  insertRunBatch(input: {
    runId: string;
    vendor: RunBatch["vendor"];
    endpoint: string;
    providerBatchId: string;
    manifest: RunBatch["manifest"];
  }): Promise<RunBatch>;
  listRunBatches(runId: string): Promise<RunBatch[]>;
  updateRunBatchStatus(id: string, status: RunBatch["status"]): Promise<void>;
  getRun(id: string): Promise<Run | null>;
  listRuns(projectId: string): Promise<Run[]>;
  /** The newest run per project, one roundtrip for many projects (the
   * trackers list reads only listRuns(id)[0]). Projects with no run are
   * absent from the record. */
  latestRuns(projectIds: string[]): Promise<Record<string, Run>>;
  updateRunStatus(
    id: string,
    status: RunStatus,
    error?: string | null
  ): Promise<void>;
  insertResponse(input: {
    runId: string;
    promptId: string;
    repeatIdx: number;
    model: string;
    finishReason?: string | null;
    citations?: string[] | null;
    coderModel?: string | null;
    searchCount?: number | null;
    /** Vendor-reported answer-call usage; null when the vendor omits it. */
    inputTokens?: number | null;
    outputTokens?: number | null;
    /** Exact per-model extraction usage (coders + focus + adjudicator),
     * vendor-metered; null for answers coded before metering existed. */
    coderUsage?: Record<string, { input: number; output: number }> | null;
    /** What the assistant searched for, in order (response_search_queries);
     * null / empty = nothing stored. */
    searchQueries?: string[] | null;
    /** Pages the answer's searches returned or opened (response_search_pages); null / empty = nothing stored. */
    searchPages?: SearchPage[] | null;
    /** Claude's cited passages (response_cited_passages); null / empty = nothing stored. */
    citedPassages?: CitedPassage[] | null;
    text: string;
    mentions: { brand: string; framing: Framing }[];
    coding: Omit<ExtractionResult, "mentions"> | null;
  }): Promise<void>;
  /**
   * Re-code an existing answer in place: overwrite the coding columns and
   * replace its mentions, leaving the collected text untouched. Shares its
   * column list with insertResponse (see lib/coding_columns.ts) so the two
   * write paths cannot fall out of step.
   */
  /** Newest response timestamp for a run, or null when none stored -
   * cheap staleness probe for the auto-resume sweep. */
  latestResponseAt(runId: string): Promise<string | null>;
  /** Replace a stored answer in place (truncation recollect): the row keeps
   * its identity and coding state; only the collected answer changes. */
  replaceResponseAnswer(
    responseId: string,
    input: {
      text: string;
      finishReason: string | null;
      citations: string[] | null;
      searchCount: number | null;
      inputTokens: number | null;
      outputTokens: number | null;
      /** Replaces the stored search queries when given (empty = none). */
      searchQueries?: string[] | null;
      /** Replace the stored search pages / cited passages when given (null or empty = none). */
      searchPages?: SearchPage[] | null;
      citedPassages?: CitedPassage[] | null;
    }
  ): Promise<void>;
  /** Append one row to the token-spend ledger (see lib/cost_log.ts). */
  /** Persist one answer's discovery-pass output (either pass, or both). */
  writeResponseDiscovery(
    responseId: string,
    d: { codes?: string[]; brands?: string[] }
  ): Promise<void>;
  /** Attach a discovery-derived taxonomy proposal; status -> proposed. */
  setTaxonomyProposal(projectId: string, proposalJson: string): Promise<void>;
  /** The worries gate's recommended-vs-decided record (JSON) - the worry
   * recommender's training data, written once at create. */
  setWorryDecision(projectId: string, decisionJson: string): Promise<void>;
  /** The stored worry_decision JSON (not part of the Project payload) -
   * read by edit-setup to rebuild the worries gate's picks. */
  getWorryDecision(projectId: string): Promise<string | null>;
  /** The whole setup's offered-vs-accepted record (JSON, 2026-10-06, Tyler):
   * base read, rooms, stages and per-room scope, Value lines, cells and
   * paraphrases - what the engine offered and what was sent for analysis.
   * Written once at create and on every edit-setup. */
  setSetupDecision(projectId: string, decisionJson: string): Promise<void>;
  /** The stored setup_decision JSON (not part of the Project payload). */
  getSetupDecision(projectId: string): Promise<string | null>;
  /** The setup-wizard draft id a tracker was created from, read back from
   * the create route's `setup_created:<setupId>` cache row (value = the
   * project id), narrowed through the indexed brand column. Null when the
   * tracker predates that row or was created without a setup id. */
  setupIdForProject(projectId: string, brand: string): Promise<string | null>;
  /** The brand-dictionary gate's served-vs-decided record (JSON:
   * DictDecisionRecord, 2026-10-14), one version per gate walk. Read
   * separately from Project so the record never rides project payloads. */
  getDictionaryDecision(projectId: string): Promise<string | null>;
  setDictionaryDecision(projectId: string, decisionJson: string): Promise<void>;
  /** Ratify the confirmed code list with its decision record;
   * status -> ratified. */
  ratifyTaxonomy(projectId: string, codes: string[], decisionJson: string): Promise<void>;
  /** Back out of a ratified codebook to revise it: status -> proposed. The
   * decision record is kept so the review reopens with the user's edits.
   * No-op unless currently ratified. */
  reopenTaxonomy(projectId: string): Promise<void>;
  /** Mark the brand dictionary reviewed - the second confirmation gate. */
  confirmDictionary(projectId: string): Promise<void>;
  /** Attach observed brand mentions from the discovery brands pass. */
  setBrandObservations(projectId: string, json: string): Promise<void>;
  /** Per-answer detected brand-name lists for a project - discovery_brands
   * where present, mentions rows otherwise. Light: never loads answer text. */
  listProjectBrandRows(
    projectId: string
  ): Promise<{ responseId: string; brands: string[] }[]>;
  /** Answer texts for a handful of sampled response ids. */
  getResponseTexts(ids: string[]): Promise<{ id: string; text: string }[]>;
  insertCostEntry(input: {
    projectId?: string | null;
    runId?: string | null;
    purpose: string;
    model: string;
    /** Base-rate (uncached) input tokens. */
    inputTokens: number;
    outputTokens: number;
    searches?: number;
    /** Answer engine id the call collected for (null for internal jobs). */
    engine?: string | null;
    /** Vendor batch job (tokens at 50%). */
    batch?: boolean;
    cachedInputTokens?: number;
    cacheWriteTokens?: number;
    /** Cost the vendor itself reported on the response, when it does. */
    vendorCostUsd?: number | null;
    /** Exact USD cost of the call, priced at write time. */
    costUsd?: number | null;
    /** The vendor's raw usage JSON, for audit. */
    usageRaw?: string | null;
    /** Setup-phase spend books against the wizard's setup id until the
     * project exists; attachSetupCosts transfers it at create. */
    setupId?: string | null;
    /** REWORK spend (fixes, repairs, redos, experiments) backed out so the
     * real cost of a tracker stays readable. Additional dimension - never
     * replaces project/run attribution; production COGS = WHERE NOT rnd. */
    rnd?: boolean;
  }): Promise<void>;
  /** Transfer setup-phase ledger rows onto the created project. */
  attachSetupCosts(projectId: string, setupId: string): Promise<number>;
  /** Ledger totals grouped by project x purpose x model. */
  summarizeCostLog(): Promise<CostSummaryRow[]>;
  writeResponseCoding(
    responseId: string,
    coding: Omit<ExtractionResult, "mentions"> | null,
    coderModel: string | null,
    mentions: { brand: string; framing: Framing }[],
    /** Cumulative exact coder usage after this re-code (prior + this pass);
     * omitted leaves the stored coder_usage untouched. */
    coderUsage?: Record<string, { input: number; output: number }>
  ): Promise<void>;
  /** Delete a run and its responses/mentions. Prompts and dictionary stay. */
  deleteRun(runId: string): Promise<void>;
  /** Delete a project and everything under it: runs, prompts, dictionary. */
  deleteProject(projectId: string): Promise<void>;
  /** Hidden answers (2026-11-11): every response / code listing below -
   * countResponses, countResponsesByModel, listResponses, listResponseMeta,
   * listAnswerCodes - leaves out answers to a staged prompt or to a prompt
   * with replaced_by set. listResponseMetaForPrompts is the one exception. */
  countResponses(runId: string): Promise<number>;
  /**
   * Answers landed so far per engine. Powers live progress: engines are the
   * innermost loop of the task list, so they advance together and the laggards
   * are what the reader is actually waiting on.
   */
  countResponsesByModel(runId: string): Promise<Record<string, number>>;
  listResponses(runId: string): Promise<ResponseRow[]>;
  /** One answer by id, body included (any prompt, hidden or not); null = no such answer. Read-only. */
  getResponse(id: string): Promise<ResponseRow | null>;
  /** listResponses without answer bodies - see ResponseMetaRow. */
  listResponseMeta(runId: string): Promise<ResponseMetaRow[]>;
  listResponseMeta(
    runId: string,
    opts: { textStats: true }
  ): Promise<ResponseStatsRow[]>;
  /** listResponseMeta narrowed to the given ids within one run (same
   * hidden-prompt filter): an id from another run, or a hidden answer, is
   * simply absent. For routes that check a few ids belong to a run. */
  listResponseMetaByIds(runId: string, ids: string[]): Promise<ResponseMetaRow[]>;
  listMentionsForRun(runId: string): Promise<MentionRow[]>;
  /** Insert or replace codes keyed by (response_id, source). */
  upsertAnswerCodes(rows: AnswerCodes[]): Promise<void>;
  /** A run's codes from one source - no answer bodies. */
  listAnswerCodes(runId: string, source: string): Promise<AnswerCodes[]>;
  /** listAnswerCodes narrowed to the three columns that name a pick or an
   * exit - what the board's picked-ignore flag reads. */
  listAnswerPicks(runId: string, source: string): Promise<AnswerPickRow[]>;
  /** The code source the project's views read (null = none yet). */
  getCodesSource(projectId: string): Promise<string | null>;
  setCodesSource(projectId: string, source: string | null): Promise<void>;
  /** The reasons view's display rollup map, JSON {groups: [{name, codes}]};
   * null = no map (the view shows the fine codes only). Never a labeling grain. */
  getCodeGroups(projectId: string): Promise<string | null>;
  setCodeGroups(projectId: string, groupsJson: string | null): Promise<void>;
  /** projects.site_owners (2026-11-19): the sites a person entered as brands' own, JSON
   * {[site]: {owners: entry ids, at}} (lib/site_owners.ts). Not part of the Project payload; read by the views that
   * count sources and by the Sites tab. null = nothing entered. */
  getSiteOwners(projectId: string): Promise<string | null>;
  setSiteOwners(projectId: string, json: string | null): Promise<void>;
  /** projects.site_types (2026-12-10): the site types a person entered in the Sites tab, JSON
   * {[site]: {type, at}} (lib/site_types.ts). Not part of the Project payload; read by the views that count site
   * types and by the Sites tab. null = nothing entered. */
  getSiteTypes(projectId: string): Promise<string | null>;
  setSiteTypes(projectId: string, json: string | null): Promise<void>;
  /** projects.analysis_decision (2026-11-03): the analysis tier's portfolio
   * record - suggested vs decided triage per position plus the playbook
   * flag, stored as JSON (AnalysisDecision in engine/analysis_types). Not
   * part of the Project payload, like taxonomy_decision / worry_decision. */
  getAnalysisDecision(projectId: string): Promise<string | null>;
  setAnalysisDecision(projectId: string, decisionJson: string | null): Promise<void>;
  /** projects.matchup_queue (2026-11-13): the "Ask this matchup" queue -
   * direct matchups the customer asked for, waiting for the next collection
   * or already live (MatchupQueue in engine/matchups.ts), JSON. Not part of
   * the Project payload. */
  getMatchupQueue(projectId: string): Promise<string | null>;
  setMatchupQueue(projectId: string, queueJson: string | null): Promise<void>;
  /** A queued matchup's questions, stored HIDDEN until the next run's
   * creation: staged = 1 with no `replaces`, so listPrompts, every response
   * and code listing and the run revision skip them, and the wording
   * review (which only reads staged rows that replace a wording) never
   * sees them. Returns the new ids in order. */
  insertHiddenPrompts(
    projectId: string,
    prompts: { text: string; theme: PromptTheme; intentId: string; asker: string | null }[]
  ): Promise<string[]>;
  /** Delete queued hidden prompts by id (only staged rows with no
   * `replaces` - never a live prompt or a staged replacement wording);
   * returns how many went. */
  deleteHiddenPrompts(projectId: string, ids: string[]): Promise<number>;
  /** Queued matchups go live in ONE transaction, only if the stored queue
   * still equals `expectQueue` (else nothing changes and false comes back):
   * the intents are inserted with their pre-assigned ids (existing ids
   * skipped), the hidden prompts become live (staged 0), the dropped
   * matchups' prompts are retired, and the queue becomes `nextQueue`. */
  activateMatchups(
    projectId: string,
    input: {
      expectQueue: string | null;
      nextQueue: string;
      intents: { id: string; stage: string; layer: string; situation: string | null; angle: string; mode: string | null; qtype: string | null; concern: string | null; text: string }[];
      livePromptIds: string[];
      retirePromptIds: string[];
    }
  ): Promise<boolean>;
  /** Response ids that already carry codes from one source (no bodies, no
   * code columns) - the coding wave's "already coded" set. */
  listAnswerCodeIds(runId: string, source: string): Promise<string[]>;
  /** How many of a run's answers carry codes from one source - the
   * dashboard's "is this run measured" check, a count so the id list
   * never ships to the client path that only needs the number. */
  countAnswerCodes(runId: string, source: string): Promise<number>;
  /** Two-pass routing (2026-10-29): the tracker's reasons adapter (a
   * Fireworks model id warm-started from the configured coder); null =
   * single-pass. Set by hand per onboarding-tier tracker, cleared when a
   * retrain absorbs the tracker's labels into the base. */
  getReasonsAdapter(projectId: string): Promise<string | null>;
  setReasonsAdapter(projectId: string, adapter: string | null): Promise<void>;
  /** Per-tracker frozen coder prompt inputs (JSON CoderInputs: flag
   * vocabulary, advocacy criticisms) written by scripts/coder_inputs.mts;
   * null = not recorded (the coding wave refuses to run). */
  getCoderInputs(projectId: string): Promise<string | null>;
  setCoderInputs(projectId: string, inputsJson: string | null): Promise<void>;
}
