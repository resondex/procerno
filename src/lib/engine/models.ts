/**
 * Internal (non-answer-engine) model choices, one per job, so each job can
 * move to a new model on its own evidence. Every job reads its own env
 * override first, then the legacy shared SUGGEST_MODEL (which used to set
 * all of the gpt-5-mini jobs at once), then its default. Defaults are the
 * models each job was calibrated on; changing one is a per-job decision
 * backed by a side-by-side test (see AGENTS.md, "Internal-model tests A-G").
 * Switched to gpt-6-luna 2026-09-27: dictionary seed, junk filter, battery
 * lint, verbatims (tested wins) and the study summary (Tyler's call, untested -
 * no coded run existed to summarize).
 *
 * Not here: answer engines (providers.ts ENGINES), the answer coder
 * (EXTRACT_MODEL), discovery (DISCOVERY_MODEL), consolidation
 * (CONSOLIDATE_MODEL + its embedding model), the insights writer
 * (INSIGHTS_MODEL), and instrument.ts's market read, cell writer and
 * journey classifier (READ_MODEL, CELLS_MODEL, JOURNEY_MODEL), which
 * already had their own overrides.
 */
const pick = (own: string, fallback: string) =>
  process.env[own] ?? process.env.SUGGEST_MODEL ?? fallback;

/** Brand-board verdicts (dict_suggest.ts). Part of the verdict cache key.
 * gpt-6-luna with the v10 rules since 2026-10-14 (Tyler); verdicts cached
 * under gpt-5-mini keys keep serving through dict_suggest's fallback. */
export const DICT_SUGGEST_MODEL = pick("DICT_SUGGEST_MODEL", "gpt-6-luna");
/** Setup pre-fill: category, competitors, audience (suggest.ts). gpt-6-sol
 * since 2026-10-14 (Tyler): it listed 76% of the competitors the October
 * trackers' answers name most, vs gpt-5-mini 70% and gpt-6-luna 71%
 * (internal_models/seed/profile_score_oct14.md). The model is in the profile
 * cache key, so only brands analyzed from now on get a sol profile. */
export const BRAND_PROFILE_MODEL = pick("BRAND_PROFILE_MODEL", "gpt-6-sol");
/** Starting aliases for the target and competitors (suggest.ts). */
export const DICT_SEED_MODEL = pick("DICT_SEED_MODEL", "gpt-6-luna");
/** Post-run filter of non-brand names before they reach the board (suggest.ts). */
export const JUNK_FILTER_MODEL = pick("JUNK_FILTER_MODEL", "gpt-6-luna");
/** Legacy prompt-battery drafting (suggest.ts) - the classic "Visibility
 * scan" setup. gpt-6-luna since 2026-10-14 (Tyler: switch without a test,
 * ahead of gpt-5-mini's 2026-12-11 shutdown). Batteries cached under the
 * old model keep serving: the battery key carries no model. */
export const BATTERY_MODEL = pick("BATTERY_MODEL", "gpt-6-luna");
/** Battery lint (anchoring / spec-sheet) and its repair round (suggest.ts). */
export const PROMPT_LINT_MODEL = pick("PROMPT_LINT_MODEL", "gpt-6-luna");
/** Post-run prompt health audit (prompt_health.ts). gpt-6-luna since
 * 2026-10-14 (Tyler): on the defective-only contract it judged every prompt
 * on every run of the four held runs; gpt-5-mini timed out on AmEx's 280. */
export const PROMPT_HEALTH_MODEL = pick("PROMPT_HEALTH_MODEL", "gpt-6-luna");
/** Study executive summary (study.ts). */
export const STUDY_SUMMARY_MODEL = pick("STUDY_SUMMARY_MODEL", "gpt-6-luna");
/** Insights narrative when the Claude writer is unavailable (insights.ts).
 * Never runs in prod (an Anthropic key is always set); moved off gpt-5-mini
 * ahead of its 2026-12-11 API shutdown without a test for that reason. */
export const INSIGHTS_FALLBACK_MODEL = pick("INSIGHTS_FALLBACK_MODEL", "gpt-6-luna");
/** The instrument's small setup jobs: moderators, scenario suggest / near,
 * reword, journey and scenario fit, cell review (instrument.ts). gpt-6-luna
 * since 2026-10-21 (Tyler; helpers bakeoff internal_models/helpers/score.md:
 * better or tied on six of seven jobs, a quarter of the cost). */
export const INSTRUMENT_HELPER_MODEL = pick("INSTRUMENT_HELPER_MODEL", "gpt-6-luna");
/** The scenarios-gate room review (reviewScenarios) alone. gpt-6-luna since
 * 2026-10-22 (Tyler; mixed-round internal_models/helpers/mixed_round): with
 * the two-different-buyers mixed line (scenario_review9), false alarms on
 * confirmed rooms 33% -> 15% at mini-level stability, planted two-buyer
 * rooms caught 10/10. */
export const SCENARIO_REVIEW_MODEL = pick("SCENARIO_REVIEW_MODEL", "gpt-6-luna");
/** The paraphrase writer (p26, 2026-10-08 writer bakeoff): gpt-6-luna on
 * the contract prompt - 1.7% meaning changes vs gpt-5-mini's 3.8% on the
 * same seeds, zero brand-rule violations, a third of the cost. */
export const PHRASINGS_WRITER_MODEL = pick("PHRASINGS_WRITER_MODEL", "gpt-6-luna");
/** Negative-verbatim explanations (runs/[id]/verbatims). Never followed
 * SUGGEST_MODEL, so it doesn't now. */
export const VERBATIM_MODEL = process.env.VERBATIM_MODEL ?? "gpt-6-luna";
/** Category-reach advisory (engine/category_reach.ts, 2026-10-23): does an
 * approved competitor fall outside the category label's wording? A bounded
 * judgment job, so luna (the month's pattern). */
export const CATEGORY_REACH_MODEL = pick("CATEGORY_REACH_MODEL", "gpt-6-luna");
/** Typed competitor roster: who each competitor sells to, intersected with
 * the tracker's audience (roster.ts, 2026-09-30). One cached call per
 * roster at setup; a world-knowledge job, so a full model. gpt-6-sol since
 * 2026-10-23 (Tyler; setup-engine round: 100% role stability, 97% role
 * agreement with gpt-5). The roster key already carries ROSTER_MODEL. */
export const ROSTER_MODEL = process.env.ROSTER_MODEL ?? "gpt-6-sol";
/** The Brief pill's option B (brief_writer.ts, 2026-11-05): one writing
 * pass that turns a composed memo into executive prose, every number
 * guarded mechanically against the composed memo. A generative writing job,
 * so a full Anthropic model; brief_writer refuses a non-Claude value (falls
 * back to the composed memo) since the call is Anthropic-only. Part of the
 * written-memo cache key. */
export const BRIEF_WRITER_MODEL = pick("BRIEF_WRITER_MODEL", "claude-opus-5-5");
/** Parent-company suggestions for the brand dictionary's Parents tab
 * (parent_suggest.ts, 2026-11-11): one batched call per never-seen set of
 * active brands, "who owns this brand". A bounded world-knowledge judgment,
 * so luna; OpenAI-only. Part of the per-name parent cache key. */
export const PARENT_SUGGEST_MODEL = pick("PARENT_SUGGEST_MODEL", "gpt-6-luna");
/** The dossier slide-over's reason themes (dossiers.ts, do4, 2026-11-09):
 * two bounded grouping calls per compute (per buying situation, then across
 * situations) over the run's condition-group labels. A bounded judgment job,
 * so luna; OpenAI-only (the call path is the OpenAI client). Part of the
 * per-call theme cache key. */
export const DOSSIER_THEME_MODEL = process.env.DOSSIER_THEME_MODEL ?? "gpt-6-luna";
/** The panel claims' question labels (question_labels.ts, am31, 2026-11-15):
 * one short clause per single-question map position (what the asker
 * wants to know), written once per (tracker, seed question) and cached
 * forever. A bounded rewording job, so luna; gpt-* goes through the OpenAI
 * client, anything else through Anthropic. Part of the label cache key. */
export const QUESTION_LABEL_MODEL = pick("QUESTION_LABEL_MODEL", "gpt-6-luna");
/** Whose own site a cited site is (site_owner.ts, so1, 2026-11-19): one batched call per ~40 never-checked sites of a
 * run, given the category and the board (brands in analysis with their parent companies). A bounded world-knowledge
 * judgment, so luna; OpenAI-only (a non-gpt value makes the check a no-op). Part of the per-site verdict cache key
 * and of the source views' key. */
export const SITE_OWNER_MODEL = pick("SITE_OWNER_MODEL", "gpt-6-luna");
/** What kind of site a cited site is (site_type.ts, ty2, 2026-12-10): three calls per 40 never-typed sites, no
 * tracker context - a site's type is the same on every tracker. gpt-6-sol, not luna: run the way live runs (each
 * call holds one tracker's sites) luna called the big publications of a field general news (13 of 55 hand-typed
 * specialist publications on two trackers, five unanimously); sol kept all 55 as publications or comparison sites
 * and matched the hand key on 93% against 86% (~/Documents/procerno_eval/site_types_fix_2026-12-10/, round 4).
 * About a tenth of a cent a site, once. OpenAI-only (a non-gpt value makes the check a no-op). Part of the per-site
 * verdict cache key and of the workbench view's key. */
export const SITE_TYPE_MODEL = pick("SITE_TYPE_MODEL", "gpt-6-sol");
/** Which kind a Scan prompt is (prompt_kind.ts, 2026-12-07): asked only for the prompts the mechanical reading
 * cannot place, one cached verdict per prompt text. A bounded classification, so luna; OpenAI-only. Part of the
 * verdict cache key. Not yet measured on real prompts. */
export const PROMPT_KIND_MODEL = pick("PROMPT_KIND_MODEL", "gpt-6-luna");
