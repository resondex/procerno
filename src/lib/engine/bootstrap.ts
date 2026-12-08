import { store } from "../store";
import { withCostContext } from "../cost_log";
import type { Project, ResponseMetaRow } from "../types";
import { runBrandDiscovery, runOpenDiscovery, type DiscoveryAnswer } from "./discovery";
import { consolidateTaxonomy } from "./consolidate";
import { classifyNonBrands } from "./suggest";
import { refreshBrandObservations, refreshObservedAliases } from "./observations";
import { queueJudgedForms } from "./judged_forms";
import { getDictionarySuggestions } from "./dict_suggest";
import { prewarmDictionaryExamples } from "./dict_examples";
import { setRunNote } from "./run_notes";
import { scanCodebook, scanCodedAnswers, SCAN_DICTIONARY_NOTE } from "./scan_pipeline";

/** Answer bodies one bootstrap drive loads per discovery pass - about what
 * a drive codes at concurrency 16 inside its budget. */
const DISCOVERY_BODIES_PER_DRIVE = 2000;

/** Drives in which one answer may fail a discovery pass before it is left
 * behind, and how long the count is kept. */
const DISCOVERY_MAX_FAILS = 3;
const DISCOVERY_FAIL_MEMORY_MS = 24 * 3600_000;
const discoveryFailKey = (pass: "codes" | "brands", responseId: string) => `disc_fail:${pass}:${responseId}`;

/**
 * The init bootstrap: everything a FIRST run owes between its last collected
 * answer and the user being told collection is done. The run stays "running"
 * throughout - status flips to "collected" (the codebook gate) only when all
 * of it is finished, so the user never lands on an empty proposal:
 *
 *   1. open discovery       - grok open-codes every answer (resumable per
 *   2. brand discovery        answer via responses.discovery_*)
 *   3. consolidation        - embeddings-first -> taxonomy proposal
 *   4. brand observations   - aggregate the brands pass, queue emerged names,
 *                             junk-filter, pre-warm dictionary suggestions
 *
 * Runs only while the project's taxonomy is unratified; scheduled runs on a
 * ratified taxonomy take the coding wave + finalize path instead. Every stage
 * is idempotent, so a killed chunk resumes instead of re-spending.
 *
 * RUN_COLLECT_ONLY does NOT park the bootstrap (2026-10-29, Tyler: the
 * default is collection + discovery; the flag holds CODING only, in
 * runCodingChunk). Before this, the hold bit here too and a new tracker's
 * first run parked at "collected" with no proposal - the Sephora gap: its
 * codebook gate never opened until the bootstrap was driven by hand.
 */
export async function bootstrapRunChunk(
  runId: string,
  project: Project,
  deadline: number
): Promise<"continue" | "gated"> {
  // Bodies stay in the database until a stage needs them: a warm re-drive
  // (everything discovered) reads no answer text at all.
  const responses = await store.listResponseMeta(runId);
  const promptText = new Map(
    (await store.listPrompts(project.id)).map((p) => [p.id, p.text])
  );
  // Bodies for one drive's worth of answers. Capped so a drive that runs out
  // of budget hasn't paid to read bodies it never reached - the next drive
  // fetches the rest.
  const answersFor = async (rows: ResponseMetaRow[]): Promise<DiscoveryAnswer[]> => {
    const slice = rows.slice(0, DISCOVERY_BODIES_PER_DRIVE);
    const text = new Map(
      (await store.getResponseTexts(slice.map((r) => r.id))).map((t) => [t.id, t.text])
    );
    return slice.map((r) => ({
      id: r.id,
      engine: r.model,
      prompt: promptText.get(r.prompt_id) ?? "",
      text: text.get(r.id) ?? "",
    }));
  };

  // Stages 1+2: per-answer discovery, persisted as each answer lands. A few
  // answers can fail both attempts and stay null - within a 2% tolerance
  // they are left behind rather than retried (and re-billed) forever.
  // An answer that fails both attempts in DISCOVERY_MAX_FAILS drives is
  // left behind as well (counted per answer and pass, for a day): before
  // this, more than 2% of answers that always fail were re-bought on every
  // drive, forever.
  const tolerance = Math.ceil(responses.length * 0.02);
  // A Scan's open census reads only its "asks what to get" answers (scan_pipeline.ts); the brands pass reads every
  // answer. A tracker's census pool is every answer, as before.
  const scan = project.kind === "scan";
  const censusPool = scan ? await scanCodedAnswers(responses, project.id) : responses;
  const codesTolerance = scan ? Math.ceil(censusPool.length * 0.02) : tolerance;
  const missingCodes = censusPool.filter((r) => r.discovery_codes === null);
  const missingBrands = responses.filter((r) => r.discovery_brands === null);
  const fails = await store.cacheGetMany(
    [
      ...missingCodes.map((r) => discoveryFailKey("codes", r.id)),
      ...missingBrands.map((r) => discoveryFailKey("brands", r.id)),
    ],
    DISCOVERY_FAIL_MEMORY_MS
  );
  const failCount = (pass: "codes" | "brands", id: string) => Number(fails.get(discoveryFailKey(pass, id)) ?? 0);
  const countFailure = (pass: "codes" | "brands") => async (id: string) => {
    const key = discoveryFailKey(pass, id);
    const n = Number((await store.cacheGet(key, DISCOVERY_FAIL_MEMORY_MS)) ?? 0) + 1;
    await store.cacheSet(key, String(n));
  };
  const needCodes = missingCodes.filter((r) => failCount("codes", r.id) < DISCOVERY_MAX_FAILS);
  const needBrands = missingBrands.filter((r) => failCount("brands", r.id) < DISCOVERY_MAX_FAILS);
  if (needCodes.length > codesTolerance || needBrands.length > tolerance) {
    if (needCodes.length > codesTolerance) {
      await runOpenDiscovery(await answersFor(needCodes), {
        concurrency: 16,
        deadlineMs: deadline,
        onResult: (row) =>
          store.writeResponseDiscovery(row.responseId, { codes: row.reasons_open }),
        onFailure: countFailure("codes"),
      });
    }
    if (needBrands.length > tolerance && Date.now() < deadline) {
      const answers = await answersFor(needBrands);
      await withCostContext({ purpose: "discovery:brands" }, () =>
        runBrandDiscovery(answers, {
          concurrency: 16,
          deadlineMs: deadline,
          onResult: (row) =>
            store.writeResponseDiscovery(row.responseId, { brands: row.brands }),
          onFailure: countFailure("brands"),
        })
      );
    }
    // Whatever happened, the consolidation stage gets a fresh invocation of
    // its own - its single Opus call needs the whole function budget, not a
    // chunk's leftovers.
    return "continue";
  }
  // Left behind by the failure cap, not by the 2% tolerance: when that is
  // most of the run (a discovery outage, not a few hard answers), a
  // codebook built from the rest would not describe the market. The run
  // stops here, still "running", with the reason in its note; the counts
  // expire after a day, so a later drive tries those answers again.
  if (missingCodes.length * 2 > censusPool.length || missingBrands.length * 2 > responses.length) {
    await setRunNote(
      runId,
      "running",
      `discovery stopped: ${missingCodes.length} answers without open codes and ${missingBrands.length} without brands after ${DISCOVERY_MAX_FAILS} failed attempts each - check the discovery model`
    );
    console.error(`bootstrap ${runId}: discovery failed on most answers - stopped before consolidation`);
    return "gated";
  }
  const fresh = responses;

  // Stage 3 on a Scan: the census's codebook is ratified with no gate (unseen, never shown).
  if (scan) await scanCodebook(project, censusPool);
  // Stage 3: consolidation -> proposal. One shot per project; a re-drive
  // after the proposal exists skips straight past.
  else if ((project.taxonomy_status ?? "pending") === "pending") {
    const proposal = await consolidateTaxonomy(
      project.brand,
      fresh
        .filter((r) => r.discovery_codes !== null)
        .map((r) => ({
          responseId: r.id,
          phrases: JSON.parse(r.discovery_codes!) as string[],
        })),
      { category: project.category }
    );
    // The call runs for minutes: write the proposal only if nothing moved
    // the codebook meanwhile (another drive's proposal, a confirmation).
    const now = await store.getProject(project.id);
    if ((now?.taxonomy_status ?? "pending") === "pending") {
      await store.setTaxonomyProposal(project.id, JSON.stringify(proposal));
    } else {
      console.log(`bootstrap ${runId}: codebook moved to ${now?.taxonomy_status} during consolidation - proposal not written`);
    }
  }

  // Stage 4a: brand observations + the dictionary queue - the shared
  // recomputable implementation (family-aware attribution, 1% floor) - and
  // the junk filter, once per project.
  if (!project.brand_observations) {
    await refreshBrandObservations(project.id);
    // Sub-floor surface forms alias into their family's entry so read-time
    // matching keeps up with the data without human adjudication.
    try {
      await refreshObservedAliases(project.id);
    } catch (err) {
      console.error("observed-alias refresh failed:", err);
    }
    // Judge-placed product forms of active makers queue as review-flagged
    // merge pills (judged_forms.ts). Codes-era only - a no-op before coding.
    try {
      await queueJudgedForms(project);
    } catch (err) {
      console.error("judged-form queue failed:", err);
    }
    try {
      const pending = (await store.getDictionary(project.id)).filter(
        (e) => e.status === "pending"
      );
      if (pending.length > 0) {
        const nonBrands = await classifyNonBrands(pending.map((e) => e.canonical));
        let excluded = 0;
        for (const e of pending) {
          if (nonBrands.has(e.canonical.trim().toLowerCase())) {
            await store.upsertDictionaryEntry({
              id: e.id,
              projectId: project.id,
              canonical: e.canonical,
              aliases: e.aliases,
              status: "rejected",
            });
            excluded++;
          }
        }
        if (excluded > 0) await store.bumpDictionaryVersion(project.id);
      }
    } catch (err) {
      console.error("bootstrap junk filter failed:", err);
    }
  }

  // Stage 4b: the review-phase contract - by the time the run reads
  // "collected", EVERY judgment the gates will show is cached: a verdict
  // per pending name and the examples behind every flagged pill. This runs
  // on every drive (cache-first, so a re-drive of a warm project costs one
  // batch read), NOT only on the first: a killed chunk used to skip it via
  // the brand_observations guard and ship a half-warm board. Completeness
  // is verified with bounded retries - a failed suggestion batch leaves
  // names uncached, and retrying here is what keeps live model calls out
  // of the user's review session.
  try {
    let suggestions = await getDictionarySuggestions(
      project.id,
      project.category
    );
    for (let attempt = 0; attempt < 2; attempt++) {
      // Count only PENDING-name verdicts: the response also carries cached
      // verdicts for rejected names (the auto-ignore receipt's memory).
      const pendingIds = new Set(
        (await store.getDictionary(project.id))
          .filter((e) => e.status === "pending")
          .map((e) => e.id)
      );
      const covered = suggestions.filter((s) => pendingIds.has(s.entryId)).length;
      if (covered >= pendingIds.size) break;
      if (Date.now() > deadline - 30_000) {
        console.error(
          `suggestion warm still incomplete at deadline (${covered}/${pendingIds.size})`
        );
        break;
      }
      console.log(
        `suggestion warm incomplete (${covered}/${pendingIds.size}) - retrying`
      );
      suggestions = await getDictionarySuggestions(
        project.id,
        project.category
      );
    }
    await prewarmDictionaryExamples(project.id, suggestions, deadline);
  } catch (err) {
    console.error("bootstrap dictionary warm failed:", err);
  }

  await setRunNote(runId, "collected", scan ? SCAN_DICTIONARY_NOTE : "codebook proposed - awaiting confirmation");
  return "gated";
}
