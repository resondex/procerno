# Sample - build spec (draft 2, 2026-12-07)

Status: draft for Tyler's review, revised to his corrections of the same day. Nothing here is built. Source Attribution (Part B) is out of scope.

## 1. What a Sample is

A Sample is a one-off read of n categories with ONE buyer in each. For each category you choose which question types to ask, from the full menu a tracker has. Everything else is the tracker's: the same setup engine, the same ten wordings per question, the same assistants, the same coding and the same reads.

| | Sample | Tracker |
|---|---|---|
| Categories | n | 1 |
| Buyers per category | 1 | up to 4 |
| Question types | chosen from the full menu | chosen from the full menu |
| Wordings per question | 10 | 10 |
| Assistants | the tracker's | the tracker's |
| Reads | everything the chosen question types give | everything |
| Collected | once | on a schedule |

The Microsoft case of 2026-12-07 is one Sample: seven categories, one buyer each, three question types chosen in every category (Spotting the problem, What to buy, What to buy for one job). Prototype scripts `scripts/_ms_sample_tmp.mts` and `scripts/_ms_sample_uc_tmp.mts` (untracked), outputs in `~/Documents/procerno_eval/microsoft_setup_2026-12-07/sample/`.

## 2. Principle

A Sample is the tracker with two things changed: the buyer count is fixed at one, and there are several categories under one name. Each category is stored as an ordinary project with ordinary intents, prompts, answers and codes, so every existing check, view and card works on it unchanged.

## 3. Data model (additive)

- Table `samples (id, owner_id, name, brand, created_at)`.
- `projects.sample_id` TEXT NULL - set on each category's project. NULL on every tracker.
- A project with a `sample_id` has no schedule and takes one run.
- No change to intents, prompts, responses or answer_codes.

`sample_id` rides no existing cache key (a tracker's keys stay byte-identical, proven in the fixture).

## 4. Setup

One pass of the regular setup wizard per category, with the buyer count locked at one.

1. **Market step** - brand, category, rivals and head-to-head picks, as today.
2. **Buyer** - one buyer: a short label and one sentence of circumstance. The scenarios gate shows one card, with the engine's suggestions as today.
3. **Worries gate** - shown only if a worry question type is chosen.
4. **Question types** - the coverage map with one buyer column. The engine recommends every question type that fits the category, as it does for a tracker, and you tick the ones you want. Nothing is preset to three.
5. **Questions** - the engine writes one question per chosen type (and one per rival or worry where the type has several), with the same checks and the same "needs your call" flags.
6. **Wordings** - ten per question, same writer, same checks, same top-up.
7. **Assistants and search** - the tracker's picker and defaults, and the search setting (section 5).

A Sample-level screen lists its categories and lets you add one, copy the question-type choice from another category, and see each category's setup state.

Changes needed:

- **Buyer count of one** as a mode of the wizard (today the scenario cap comes from the plan).
- **Brand profile by category.** `suggestBrandProfile` takes a brand only; the prototype passed "Microsoft (<category>)" to get a category-specific rival list. Add an optional category argument that rides the profile cache key only when present.
- **Who can create.** Phase 1: staff only. Phase 2: any plan that includes Samples.

Measured setup cost in the prototype: about $0.10 per category for three question types.

## 5. Collection

The ordinary run path and batch pipeline, once per category, on the category's assistants. No schedule is offered. Each collection needs Tyler's go, and RUN_COLLECT_ONLY keeps its meaning.

Search: DECIDED (Tyler, 2026-12-07) - how much the assistants may search is a parameter chosen in setup, per category: a cap of N searches per answer, or no cap. It is stored on the project and copied to the run at creation (`projects.search_cap`, `runs.search_cap`; NULL = the product default, 0 = no cap), and `providers.ts` and `batch.ts` read the run's value instead of the `SEARCH_CAP` constant. Measured with no cap on 2026-12-07: 1.2 to 2.3 searches per answer, never more than four.

## 6. Reading the answers

The same pipeline as a tracker: brands pass, brand dictionary, coder, fact layer. Every read the chosen question types give is available.

**Open problem - the reason codebook.** A tracker's codebook comes from a discovery census over its whole first collection (thousands of answers across every question type and four buyers) and is confirmed at a gate. A Sample category has one buyer and a few question types - 390 answers for three types on thirteen assistants - so a census over them may be too thin and too narrow to give a codebook worth confirming. Without a codebook there are no argument reads ("what the answer weighs", arguments by who is picked), and the coder's prompt format has nothing in its required code block.

What does NOT depend on the codebook: who is named, recommended and picked, the commit rate, verdicts on worries and value, the buyer conditions ("choose you if ..."), products named, sources.

DECIDED (Tyler, 2026-12-07): a Sample shows NO codebook reasons and leans on the buyer conditions.

- The census and consolidation still run on the category's own answers, unseen and unconfirmed, only because the coder's prompt format requires a code list. No gate, no staff read of the codebook. Confirmed by Tyler the same day ("keep the unseen census"): the coder is not run with an empty code list, which is untested.
- The coder's reason codes are stored and never shown on a Sample.
- Every block that reads reason codes is hidden on a Sample's pages: "What the answer weighs", arguments by who is picked, the argument findings on the Overview and in the Brief, topics covered, and the Arguments tables on the Data page.
- Buyer conditions ("choose you if ...") are shown wherever a question type has them. They need no codebook.
- "What to look for" is not offered on a Sample: its whole read is reason codes. It is left out of the question-type menu, with a line saying why.

Options considered and not taken: a staff-read codebook from the Sample's answers; a wider discovery-only collection; raw reasons grouped with no fixed list; a model-written codebook.

The brand dictionary: DECIDED (Tyler, 2026-12-07) - staff read each category's board before delivery; there is no customer gate on a Sample. The board is stored with a status that marks it staff-read, so nothing mistakes it for a customer-confirmed one.

A reason codebook shared across categories is ruled out (Tyler, 2026-12-07): each category gets its own or none.

Coding answers into live tables needs Tyler's go, as always.

## 7. What the customer sees

Per category: the tracker's dashboard for what was asked - Overview, Map, Data and Brief - with only the chosen question types and the one buyer. A buyer's cell rests on 130 answers (ten wordings on thirteen assistants), the same as a tracker cell.

To check before building, on a Sample-sized cut of the fixture:

- the Overview's findings and the Brief's views with most question types absent (they are written to appear only when their answers exist, but this has not been seen at Sample size);
- the Map with one buyer column;
- any page that speaks of schedules or the next collection, which must not show on a Sample.

Per Sample: one new page, `/samples/[id]`, listing the categories side by side with each one's headline numbers for the question types it asked, each row opening that category. Categories are never pooled or ranked into one number: each is a different contest. A share link can point at the Sample.

## 8. Plans and price

Not decided. For the build, a placeholder constant in `auth.ts`, as with `ADDED_MATCHUP_FEE_USD`.

Cost to serve, estimated from the 2026-12-07 probe and past collections, for three question types on thirteen assistants: about $9 a category to collect on the batch route, plus reading (the coder's GPU stretch is shared across a Sample's categories).

## 9. Phases

**Phase 0 - by hand.** The Microsoft deck and scripts.

**Phase 1 - staff-run.**
1. `samples` table and `projects.sample_id`; no schedule on a Sample's projects.
2. The wizard's one-buyer mode and the Sample screen that lists categories.
3. The brand profile's category argument.
4. The `/samples/[id]` page and its share link.
5. Hiding every reason-code block on a Sample's pages, and leaving "What to look for" off its menu.

**Phase 2 - self-serve.** Plan rules and price.

## 10. Verification

- The fixture and `scripts/check_all.sh` pass with `sample_id` NULL everywhere, and tracker cache keys are byte-identical.
- A Sample fixture: one confirmed tracker cut to one buyer and three question types, to walk every page at Sample size.
- A cold walk of the one-buyer wizard on two categories of different buying styles.

## 11. Not in this spec

- Source Attribution.
- Turning a Sample into a tracker.
- Microsoft Copilot as an assistant.

## 12. Decisions for Tyler

None open.

Decided: no codebook reasons on a Sample, buyer conditions instead; the brand dictionary gets a staff read; the search setting is a setup parameter; no codebook shared across categories.
