# Scan - build spec (draft, 2026-12-07)

Status: draft for Tyler's review. Nothing here is built. Companion to `SAMPLE_PRODUCT_SPEC_2026-12-07.md`.

## 1. What a Scan is

A Scan is a flat list of prompts with no buyer, asked across the assistants and read for three things: who is named, who is picked, and what is cited. It replaces the half-built Visibility scan and is the home for Source Attribution (Part B of the Microsoft work).

The three products side by side:

| | Tracker | Sample | Scan |
|---|---|---|---|
| Buyers | up to 4 | 1 per category | none |
| Prompts | the buying journey | chosen question types | a flat list |
| Written by | the engine | the engine | the engine, the customer, or both |
| Reads | everything | everything but reason codes | named, picked, sources |

The first Scan is Microsoft's Part B: seven "where can I find" questions in ten wordings and seven short terms asked five times each, 945 answers on nine assistants.

## 2. Prompt kinds

Every prompt in a Scan has a kind. The kind, not a menu of metrics, decides what can be read.

| Kind | What it asks | Reworded | Reads |
|---|---|---|---|
| Asks what to get | which product, tool or firm to choose | ten wordings | named, recommended, picked, sources |
| Asks where to find | where to find research, data, examples | ten wordings | named, sources, search queries |
| Short term | a bare term, as typed | never; repeated | named, sources, search queries |

- The engine suggests a kind for each prompt and the person can change it.
- Named and sources are read on every prompt. Picked is read only on "asks what to get".
- No prompt names the customer's brand or a rival. A list is marked as engine-written (made to look like real buyer questions) or the customer's own, and the results page says which.

DECIDED (Tyler, 2026-12-07): the old scan's two brand-named prompts are dropped.

## 3. What exists and what happens to it

- **Setup (works):** the wizard's "classic" mode and `generateBatteryAi` in `src/lib/engine/suggest.ts` - twelve brand-free prompts in four loose themes plus two brand-named ones, no rewordings.
- **Results (old measurement):** `LegacyResults` in `run_results.tsx`, over the old coder and the mentions-era tables. The old coder's default model is shut down by OpenAI on 2027-01-14.
- **In this build:** the start page's "Start Visibility scan" opens the new Scan setup. Existing classic trackers keep `LegacyResults`; no new ones are created on the old path. Retiring the old path is a later cleanup.

## 4. Data model (additive)

- `projects.kind` gains the value `'scan'` (shared with the Sample spec's use of this column if that ships first; otherwise added here).
- Three new stage keys on intents: `scan_choice`, `scan_find`, `scan_term`. One intent per prompt family (a question and its rewordings, or a term).
- `prompts.repeats` INTEGER NULL - how many times each assistant is asked this prompt; NULL = the run's value. Today repeats are per run only (`runs.repeats`); `runner.ts` and `batch.ts` build tasks from the prompt's value when set. The unique index on answers already includes the repeat number.
- `responses.search_queries` TEXT (JSON) - what the assistant searched for, in order. ChatGPT returns the queries with each search (confirmed on saved September answers). Claude is believed to return each query with its results; confirm on the first build. Perplexity does not return queries.
- `projects.own_assets` TEXT (JSON) - the customer's named pieces to look for, each with its accepted name forms (for example a report's full and short name).
- The search setting from the Sample spec (`projects.search_cap`, `runs.search_cap`) applies here unchanged.

None of these ride an existing cache key at their defaults.

## 5. Setup

1. **Brand and category** - as today, with the rival list (used only to keep rivals out of prompts and to build the dictionary).
2. **Prompts** - any mix of:
   - engine-written "asks what to get" prompts (the existing battery writer) - optional. DECIDED (Tyler, 2026-12-07): setup allows a Scan with none of these;
   - the customer's own prompts, pasted in.
   The engine suggests each prompt's kind. A Scan made only of the customer's prompts is complete: each question is reworded to ten.
3. **Rewordings** - ten per question, written by the tracker's wording writer under a short rule set per kind (section 6). Short terms get a repeat count instead (default five).
4. **Your material** - the sites that count as yours (the existing Sites tab data) and your named pieces (`own_assets`).
5. **Assistants and search** - the tracker's picker and the search setting. A note says that only assistants that search return links.

## 6. Writing and checking rewordings

The tracker's wording writer and checks are built around question types with a buyer. A Scan needs a short rule set for each kind, added to `stage_structure.ts`:

- **Asks where to find:** keeps the ask for sources (where to find it, never what it says); keeps the kind of material and any quality word; keeps the topic and any audience; names no brand, publisher or source; adds no detail the original lacks.
- **Asks what to get:** keeps the ask for a named choice and the category; names no brand; adds no buyer detail the original lacks.
- **Short term:** never reworded.

The Microsoft prototype ran "where to find" rewordings through the Spotting-the-problem checker, which expects a pain; that mismatch is what this section fixes. Rule text follows the standing rule: no category or brand examples.

## 7. Reading the answers

| Read | Kinds | How |
|---|---|---|
| Named | all | the brands pass, then the brand dictionary |
| Recommended, picked | asks what to get | the coder, choice schema |
| Sources, whose site | all | the existing sources layer and site check |
| Your pieces named | all | matched in the answer text by name form, no model |
| What a citation supports | all, where the answer marks its links | the line-level source reads (built, not yet live) |
| Search queries | where and term kinds first | stored with the answer; counted for searches aimed at your sites |

Details:

- **A new code schema, names only,** for `scan_find` and `scan_term`: the answer's brand names and nothing else. Written by the brands pass under the tracker's codes source, so the fact layer reads one source. `schemaOf` and `SCHEMA_FIELDS` gain it; `viewsOf` routes the three stages to their own views.
- **The coder reads only `scan_choice`.** It gets a code list from an unseen census, as decided for Samples, and its reason codes are never shown.
- **Brand dictionary:** DECIDED (Tyler, 2026-12-07) - a staff read, as for Samples. Same for the unseen census and no reason codes shown.
- **Kinds of site: NOT in this build.** Labelling a site as analyst, consultancy, publisher or vendor needs its own design work (Tyler, 2026-12-07: a to-do). Until then "who is cited instead" lists sites with whose they are, ungrouped.
- **New measures** in `facts/measure_book.ts`: names one of your pieces; searched one of your sites. The three stages join the rulebook's question types so existing measures (named, picked, cites) are legal on them.

## 8. The results page

One page, `/projects/[id]` for a Scan. No Map, no By rival, no Brief.

1. **Headline:** you are named in X% of answers; your material is cited in Y% of answers that cite anything; one of your pieces is named in Z%.
2. **Named:** you and the others, across all prompts and per prompt.
3. **Picked** (only if the list has "asks what to get" prompts): how often the AI commits to one, and each brand's share.
4. **Sources:** the most cited sites and whose they are; your sites and pieces; for answers that mark their links, the sentences your material is cited for.
5. **Searches:** what the assistants searched for most, and how often they searched your sites directly.
6. **By assistant** and **short term against question**, as tables.

Base sizes: one question in ten wordings on thirteen assistants is 130 answers; one assistant on one question is ten. The product's floor of 20 applies, so a number is shown per question across assistants, or per assistant across questions, never for one assistant on one question. Every number opens its answers. The Data page stays available.

## 9. Collection and cost

The ordinary run path and batch pipeline. Each collection needs Tyler's go.

Measured 2026-12-07 with no search cap: ChatGPT free $0.023 an answer, ChatGPT paid $0.072, Claude free $0.079, Claude paid $0.113 (live prices). Microsoft's Part B, 945 answers on nine assistants: about $22 on the batch route (estimate). Reading adds the brands pass (pennies) and, only for "asks what to get" prompts, a coder stretch.

## 10. Phases

**Phase 0 - by hand.** Microsoft's Part B by script, on Tyler's go.

**Phase 1 - the Scan on the current measurement.**
1. Stage keys, the names-only schema, per-prompt repeats, saved search queries.
2. Setup: pasted prompts, kind suggestion, rewordings under the new rule sets, your pieces.
3. Reading: brands pass into answer codes, the coder on choice prompts, piece matching.
4. The results page.
5. Start page points at the new setup.

**Phase 2.** Line-level "what a citation supports" once that read is live; retiring the old scan path; plan rules and price.

## 11. Verification

- `scripts/check_all.sh` passes with the new columns at their defaults and tracker cache keys byte-identical.
- A Scan fixture from Microsoft's Part B prompts, for the results page and its base-size rule.
- Every number on the results page recomputes from its fact id.
- The new wording rules run against the 70 Part B wordings already written: the five hand edits made on 2026-12-07 are the cases the rules must catch.
- Claude's search queries confirmed on real answers before the Searches block ships for Claude.

## 12. Not in this spec

- Microsoft Copilot as an assistant.
- Which search service an assistant uses (the vendors do not disclose it).
- Buyers. A prompt list that needs a buyer is a Sample.
- Site labels (analyst, consultancy, publisher, vendor): a to-do with its own design.

## 13. Decisions

None open.

Decided (Tyler, 2026-12-07): the Sample's reading rules apply (staff read of the brand dictionary, unseen census, no reason codes shown); the two brand-named prompts are dropped and engine-written prompts are optional; a Scan runs once by default and can also repeat on a schedule; site labels are a separate to-do.

Schedule: a scheduled Scan uses the tracker's schedule setting and collection path. Its results page then needs a change-since-last-run read, which is not designed here.

Build order (a recommendation, not a decision): the two shared fields first (the product kind and the search setting), then the Sample, then the Scan. The Sample is the smaller build because it reuses the tracker's setup and pages.
