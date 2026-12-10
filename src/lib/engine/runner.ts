import { store } from "../store";
import { tagCosts, withCostContext } from "../cost_log";
import { completeWithEngine, engineAvailable, getEngine } from "./providers";
import { analyzePromptHealth } from "./prompt_health";
import { prewarmContextVerdicts } from "./context_judge";
import { prewarmSiteOwners } from "./site_owner";
import { prewarmSiteTypes } from "./site_type";
import { prewarmSourceTies } from "./source_ties_run";
import { prewarmWrittenBriefs, writtenBriefsEntitled } from "./brief_writer";
import { queueUnresolvedNames, runPostQueueSteps } from "./dict_queue";
import { queueJudgedForms } from "./judged_forms";
import { batchableEngine, hasOpenBatches, pollRunBatches } from "./batch";
import { bootstrapRunChunk } from "./bootstrap";
import { loadRunPrompts, plannedAnswersPerEngine, promptRepeats } from "./surfaces";
import { namesOnlyRow, splitNamesOnly } from "./names_only";
import { markScanCoded, scanBrandsPass, SCAN_DICTIONARY_NOTE } from "./scan_pipeline";
import { coderSource } from "./coder";
import { codeWaveChunk, coderBlockKey } from "./coding_wave";
import { preflightDead, setRunNote } from "./run_notes";
import type { Project, ResponseMetaRow, Run } from "../types";

// Collection runs one worker pool PER VENDOR, sized to what each vendor's
// rate limits actually tolerate (measured on the jira battery: OpenAI and
// Anthropic take heavy concurrency; Gemini and Perplexity 429 well before
// 48). A shared pool made every vendor run at the timid common denominator
// and let one throttled vendor drag the whole run.
const VENDOR_CONCURRENCY: Record<string, number> = {
  OpenAI: Number(process.env.RUN_CONCURRENCY_OPENAI ?? 64),
  Anthropic: Number(process.env.RUN_CONCURRENCY_ANTHROPIC ?? 48),
  Google: Number(process.env.RUN_CONCURRENCY_GOOGLE ?? 16),
  xAI: Number(process.env.RUN_CONCURRENCY_XAI ?? 24),
  Perplexity: Number(process.env.RUN_CONCURRENCY_PERPLEXITY ?? 8),
};

// Circuit breaker: an engine failing this many times in a chunk with zero
// successes is parked for the REST OF THE CHUNK (its tasks stay pending and
// retry fresh next chunk). A depleted billing account or dead key burns
// hundreds of doomed attempts otherwise - the jira shakedown burned ~800
// against Gemini's drained prepaid credits.
const BREAKER_THRESHOLD = 12;

// Serverless functions cap at maxDuration=300s; leave headroom for in-flight
// completions to finish and the chain handoff to fire.
export const VERCEL_CHUNK_BUDGET_MS = 220_000;

interface Task {
  promptId: string;
  promptText: string;
  repeatIdx: number;
  /** Which engine answers this task — the third axis of the grid. */
  model: string;
}

export type ChunkOutcome =
  | "complete"
  | "continue"
  | "failed"
  | "finalize"
  /** Batch-pipeline run with vendor batches still out: nothing to do live
   * right now; the batch poller resumes the run. */
  | "waiting"
  /** Coder outage during the coding wave: collection is safe under status
   * "collected"; the chain stops and coding resumes on the next drive. */
  | "coding_blocked"
  /** Init bootstrap finished (or held): the run sits at "collected" waiting
   * on a human gate - nothing more to drive until a confirmation. */
  | "gated";

/**
 * Process as much of a run as fits in budgetMs, then report whether work
 * remains. Tasks are (prompt × repeat × engine) triples; already-stored
 * responses are skipped, so a chunk can resume a run that a killed function
 * left behind. Answers come from each engine; coding always comes from the
 * one fixed extraction model, so engine differences are real differences.
 */
export async function driveRunChunk(
  runId: string,
  budgetMs: number
): Promise<ChunkOutcome> {
  const run = await store.getRun(runId);
  if (!run) throw new Error(`run ${runId} not found`);
  if (run.status === "complete" || run.status === "failed") return run.status;
  const project = await store.getProject(run.project_id);
  if (!project) throw new Error(`project ${run.project_id} not found`);
  // Second layer of the same guard as findStalledRuns: whatever trigger
  // reaches a chunk (cron sweep, /continue, batch poll, dashboard), an
  // archived tracker never spends another cent - its runs stay as they are.
  if (project.archived_at) return "coding_blocked";
  const prompts = await loadRunPrompts(run);
  tagCosts({ projectId: project.id, runId });

  // Engines whose vendor key is missing would fail every task; drop them and
  // measure what we can rather than failing the whole run.
  let engines = (run.models.length > 0 ? run.models : [run.model]).filter(
    (m) => engineAvailable(m)
  );

  if (run.status === "pending") {
    // Preflight: one probe answer per engine BEFORE thousands of calls -
    // a drained billing account or revoked key costs one failed cent here
    // instead of a chunk of doomed retries. Failed engines are dropped for
    // the whole run, named in the run note.
    const probes = await Promise.all(
      engines.map(async (m) => {
        try {
          await withCostContext({ purpose: "run:preflight" }, () =>
            completeWithEngine(m, "Reply with the single word: ok", { searchCap: run.search_cap })
          );
          return { m, ok: true as const };
        } catch (err) {
          console.error(`preflight failed for ${m}:`, err);
          return { m, ok: false as const };
        }
      })
    );
    const dead = probes.filter((p) => !p.ok).map((p) => p.m);
    if (dead.length > 0) {
      engines = engines.filter((m) => !dead.includes(m));
      await store.updateRunStatus(
        runId,
        "running",
        `engine(s) failed preflight and were skipped: ${dead.join(", ")}`
      );
    } else {
      await store.updateRunStatus(runId, "running");
    }
  } else {
    // Later chunks honor the first chunk's verdict instead of re-probing
    // (kept as the note's first segment by run_notes.ts).
    const dead = preflightDead(run.error);
    if (dead.length > 0) engines = engines.filter((m) => !dead.includes(m));
  }
  if (engines.length === 0) {
    await store.updateRunStatus(
      runId,
      "failed",
      `no API key configured for any requested engine (${run.models.join(", ")})`
    );
    return "failed";
  }

  // Batch-pipeline runs: while vendor batches are out, the live driver only
  // collects the engines batches can't cover; the mop-up (any batch lines
  // that failed) happens live once every batch is terminal.
  const batchesOpen = run.pipeline === "batch" && (await hasOpenBatches(runId));
  if (batchesOpen) {
    engines = engines.filter((m) => !batchableEngine(m));
  }

  const doneKeys = new Set(
    (await store.listResponseMeta(runId)).map(
      (r) => `${r.prompt_id}:${r.repeat_idx}:${r.model}`
    )
  );
  // A prompt's own repeat count (a Scan's short terms) when set, else the
  // run's - prompts x run.repeats x engines for every tracker, as before.
  const total = plannedAnswersPerEngine(prompts, run) * engines.length;
  const pending: Task[] = [];
  for (const p of prompts) {
    for (let r = 0; r < promptRepeats(p, run); r++) {
      for (const model of engines) {
        if (!doneKeys.has(`${p.id}:${r}:${model}`)) {
          pending.push({
            promptId: p.id,
            promptText: p.text,
            repeatIdx: r,
            model,
          });
        }
      }
    }
  }

  if (pending.length === 0) {
    if (batchesOpen) return "waiting";
    // First-run pipeline: while the taxonomy is unratified there is nothing
    // to code against - the run owes the discovery bootstrap instead, and is
    // told "collected" only once the codebook proposal and brand
    // observations are ready for their gates.
    if ((project.taxonomy_status ?? "pending") !== "ratified") {
      return bootstrapRunChunk(runId, project, Date.now() + budgetMs);
    }
    // Coding waits on BOTH gates: the codebook AND the brand dictionary
    // (dictionary/confirm). Between the two the run sits at "collected"
    // and nothing is coded. Nothing in the app sets dictionary_status back
    // to pending once confirmed, so a scheduled run on a confirmed tracker
    // never waits here.
    if (project.dictionary_status !== "confirmed") {
      if (run.status !== "collected") {
        await setRunNote(runId, "collected", project.kind === "scan" ? SCAN_DICTIONARY_NOTE : "codebook confirmed - brands awaiting confirmation");
      }
      return "gated";
    }
    return codeCollectedChunk(runId, run.status, project, Date.now() + budgetMs, {
      expected: total,
    });
  }
  if (engines.length === 0) return "waiting";

  const deadline = Date.now() + budgetMs;
  let inserted = 0;
  const searchCap = run.search_cap;

  // Collection stores answers UNCODED (coding null): the text is the
  // expensive, irreplaceable half, and a coder outage must never cost
  // collection budget. The coding wave runs once collection is complete.
  // Per-vendor queues so each vendor runs at its own ceiling.
  const byVendor = new Map<string, Task[]>();
  for (const task of pending) {
    const vendor = getEngine(task.model)?.vendor ?? "OpenAI";
    (byVendor.get(vendor) ?? byVendor.set(vendor, []).get(vendor)!).push(task);
  }
  // Circuit breaker state, per engine, per chunk.
  const failStreak = new Map<string, number>();
  const succeeded = new Set<string>();
  const parked = new Set<string>();

  async function collectFrom(queue: Task[], cursorBox: { i: number }): Promise<void> {
    while (cursorBox.i < queue.length && Date.now() < deadline) {
      const task = queue[cursorBox.i++];
      if (parked.has(task.model)) continue;
      try {
        const { text, finishReason, citations, searchCount, searchQueries, searchPages, citedPassages, usage } = await withCostContext(
          { purpose: "run:answer" },
          () => completeWithEngine(task.model, task.promptText, { searchCap })
        );
        // An empty answer is a failed collection, not a datum - storing it
        // would waste a coding pass and pollute metrics.
        if (!text.trim()) throw new Error("empty answer");
        await store.insertResponse({
          runId,
          promptId: task.promptId,
          repeatIdx: task.repeatIdx,
          model: task.model,
          finishReason,
          citations,
          coderModel: null,
          searchCount,
          searchQueries,
          searchPages,
          citedPassages,
          inputTokens: usage.input,
          outputTokens: usage.output,
          text,
          mentions: [],
          coding: null,
        });
        inserted++;
        succeeded.add(task.model);
        failStreak.set(task.model, 0);
      } catch (err) {
        const streak = (failStreak.get(task.model) ?? 0) + 1;
        failStreak.set(task.model, streak);
        if (streak >= BREAKER_THRESHOLD && !succeeded.has(task.model)) {
          parked.add(task.model);
          console.error(
            `procerno run ${runId}: parked ${task.model} for this chunk after ${streak} straight failures`
          );
        }
        console.error(`procerno run ${runId} task failed:`, err);
      }
    }
  }

  await Promise.all(
    [...byVendor.entries()].flatMap(([vendor, queue]) => {
      const cursorBox = { i: 0 };
      const size = Math.min(VENDOR_CONCURRENCY[vendor] ?? 16, queue.length);
      return Array.from({ length: size }, () => collectFrom(queue, cursorBox));
    })
  );

  const remaining = pending.length - inserted;
  if (remaining === 0 && batchesOpen) return "waiting";
  if (remaining === 0) {
    // Collection is done; the coding wave (next chunk, fresh budget) takes
    // over, and finalize (dictionary, prompt health) follows it.
    return "continue";
  }
  if (inserted > 0) return "continue";
  if (batchesOpen) return "waiting";
  // A full chunk with zero progress: either every request errors (bad key,
  // bad model) or only permanently-failing tasks remain.
  const doneCount = total - remaining;
  if (doneCount > 0) {
    await store.updateRunStatus(
      runId,
      "complete",
      `${remaining}/${total} requests failed`
    );
    return "complete";
  }
  await store.updateRunStatus(
    runId,
    "failed",
    "every request failed — check API key and model"
  );
  return "failed";
}

/** Both store drivers emit UTC; sqlite omits the T and Z. */
function utcMs(ts: string): number {
  const iso = ts.includes("T") ? ts : ts.replace(" ", "T");
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z").getTime();
}

/**
 * Auto-resume sweep: non-terminal runs with no open vendor batches and no
 * stored progress for `staleMs` are orphans - a died driver process, a
 * dropped chunk hop - and get re-driven by the caller. Held runs
 * (RUN_COLLECT_ONLY + collected: ratified trackers awaiting the coding
 * flip, plus any run parked under the pre-2026-10-29 bootstrap hold) are
 * parked on purpose, not stalled.
 */
export async function findStalledRuns(staleMs = 45 * 60 * 1000): Promise<string[]> {
  const stalled: string[] = [];
  const cutoff = Date.now() - staleMs;
  for (const project of await store.listProjects()) {
    // An archived tracker's runs are parked for good: the four September
    // trackers sit archived with ratified codebooks and "collected" runs,
    // and without this line clearing RUN_COLLECT_ONLY would send 18,790
    // held answers into the coding wave (2026-10-11).
    if (project.archived_at) continue;
    for (const run of await store.listRuns(project.id)) {
      if (!["pending", "running", "collected"].includes(run.status)) continue;
      if (run.status === "collected" && process.env.RUN_COLLECT_ONLY) continue;
      if (run.pipeline === "batch" && (await hasOpenBatches(run.id))) continue;
      const latest = await store.latestResponseAt(run.id);
      const lastActivity = latest ? utcMs(latest) : utcMs(run.created_at);
      if (lastActivity < cutoff) stalled.push(run.id);
    }
  }
  return stalled;
}

/** Local driver: chunk in-process until the run reaches a terminal state. */
// recodeRun was removed on 2026-11-28 with the /api/runs/[id]/recode route:
// it re-coded with the retired consensus coder into the old responses
// columns, ignored the coding hold and held no lease, and no screen called
// it. Reverting that commit restores both.

/**
 * Everything a run owes after its last answer lands: unmatched names into the
 * dictionary queue, the junk filter, the pre-computed Identify suggestions,
 * and the prompt health check. The run stays "running" throughout — the
 * dashboard reads that as its "Analyzing answers" stage — and is marked
 * complete only once this finishes, so a reader never opens a finished run
 * onto an empty dictionary or a health check that has not happened yet.
 *
 * Every step is individually guarded and the run is completed regardless: a
 * failure here must not strand a run with 420 good answers in "running".
 */
/**
 * The coding wave: code every uncoded stored answer, within budget. Runs
 * only after collection is complete - the collected text is the asset, and
 * a coder outage here parks the run at "collected" (data safe, coding
 * resumes on the next drive) instead of failing it.
 */
/** finish_reason values that mean the answer hit an output cap. */
const TRUNCATED_FINISH = new Set(["max_tokens", "length", "max_output_tokens"]);
/** Retry cap for truncated answers - and the self-limit: a row that
 * already produced more output than RETRY_SKIP_OUTPUT was a high-cap retry
 * that still maxed out, so it is kept as-is rather than retried forever. */
const TRUNCATION_RETRY_CAP = 16_384;
const RETRY_SKIP_OUTPUT = 12_000;
/** A truncation retry is remembered per answer (any outcome) this long. */
const RETRY_MEMORY_MS = 10 * 365 * 24 * 3600_000;
const truncationRetryKey = (responseId: string) => `trunc_retry:${responseId}`;
/** Answer bodies fetched per round trip while coding - a few waves of
 * coding workers, so a chunk that hits its deadline has read little it
 * didn't code. */
const CODING_BODY_PAGE = 256;

/** Exported for hand-run admin drivers (scripts/code_runs.mts) that code a
 * held run in-process WITHOUT the finalize hop; the app reaches it only
 * through driveRunChunk. */
export async function codeCollectedChunk(
  runId: string,
  status: string,
  project: Project,
  deadline: number,
  health: { expected: number }
): Promise<ChunkOutcome> {
  const projectId = project.id;
  // Bodies stay in the database until an answer is actually worked on: a
  // chunk reads the whole run's bookkeeping, but only the bodies it codes.
  const responses = await store.listResponseMeta(runId);
  // Coded = carries answer_codes under THIS coder's source (2026-10-29: the
  // wave writes procerno_reason_coder's codes to answer_codes, not the
  // legacy responses coder columns). The source names the coder and, for an
  // onboarding-tier tracker, its reasons adapter - a new coder or adapter
  // is a new source and codes the run afresh. Pure reads: nothing here can
  // spend before the RUN_COLLECT_ONLY hold below.
  const adapter = await store.getReasonsAdapter(projectId);
  const source = coderSource(adapter);
  const coded = new Set(await store.listAnswerCodeIds(runId, source));
  let uncoded = responses.filter((r) => !coded.has(r.id));
  const bodies = new Map<string, string>();
  const loadBodies = async (ids: string[]) => {
    const missing = ids.filter((id) => !bodies.has(id));
    for (const t of await store.getResponseTexts(missing)) bodies.set(t.id, t.text);
  };

  // Operational hold: with RUN_COLLECT_ONLY set, runs park at "collected"
  // and never spend a coding cent - used while the coder question (solo vs
  // consensus vs fast) is unsettled. Clear the env and hit /continue to
  // code a held run. Since 2026-10-29 this is the flag's ONLY bite point:
  // collection AND the init bootstrap (discovery -> codebook gate) run by
  // default; only coding is held (Tyler, after the Sephora gate gap).
  if (process.env.RUN_COLLECT_ONLY && uncoded.length > 0) {
    await setRunNote(runId, "collected", "collect-only hold (RUN_COLLECT_ONLY): coding deferred");
    return "coding_blocked";
  }
  // The hold also holds a run that is already fully coded (a hand-run
  // driver coded it): finalize would spend on its steps and mark the run
  // complete, so the drive stops here instead of returning "finalize".
  if (process.env.RUN_COLLECT_ONLY) {
    if (status !== "collected") {
      await setRunNote(runId, "collected", "collect-only hold (RUN_COLLECT_ONLY): finalize deferred");
    }
    return "coding_blocked";
  }

  // Names-only answers (Scan's "where to find" and short-term questions, 2026-12-07) are never coded: their
  // rows are written from the brands pass under this coder's source, with no model call. Trackers never carry
  // these stages, so a tracker reads nothing extra here.
  if (project.kind !== "tracker" && uncoded.length > 0) {
    const [prompts, intents] = await Promise.all([store.listPrompts(projectId), store.listIntents(projectId)]);
    const { namesOnly, rest } = splitNamesOnly(uncoded, prompts, intents);
    // A scheduled Scan run never ran the bootstrap's brands pass: run it here on the answers that lack it.
    if (project.kind === "scan" && namesOnly.length > 0) await scanBrandsPass(namesOnly, project, deadline);
    if (namesOnly.length > 0) {
      const base = { source, run_id: runId, project_id: projectId };
      const rows = namesOnly.map((r) => namesOnlyRow(r, base)).filter((r): r is NonNullable<typeof r> => r !== null);
      if (rows.length > 0) await store.upsertAnswerCodes(rows);
      const waiting = namesOnly.length - rows.length;
      if (waiting > 0) {
        // The brands pass has not run on these answers yet: hold rather than finalize without them.
        await setRunNote(runId, "collected", `${waiting} names-only answer(s) wait for the brands pass before this run can finish`);
        return "coding_blocked";
      }
      uncoded = rest;
    }
  }

  // Recollect truncated answers at a higher cap BEFORE any coding spend:
  // coding a cut-off answer measures our cap, not the assistant.
  // Only engines that honour the higher cap are retried (completeWithEngine
  // raises max_tokens for the Anthropic SDK only; any other vendor would
  // re-buy the same cut-off answer), and each row is retried at most once:
  // the attempt is remembered per response id, so a retry that fails or
  // still truncates is not re-bought on every chunk.
  const truncatedRows = uncoded.filter(
    (r) =>
      TRUNCATED_FINISH.has(r.finish_reason ?? "") &&
      (r.output_tokens ?? 0) < RETRY_SKIP_OUTPUT &&
      getEngine(r.model)?.sdk === "anthropic"
  );
  const triedBefore = truncatedRows.length > 0
    ? await store.cacheGetMany(truncatedRows.map((r) => truncationRetryKey(r.id)), RETRY_MEMORY_MS)
    : new Map<string, string>();
  const retryable = truncatedRows.filter((r) => !triedBefore.has(truncationRetryKey(r.id)));
  const attempted = new Set<string>();
  let recollected = 0;
  if (retryable.length > 0) {
    await loadBodies(retryable.map((r) => r.id));
    const promptText = new Map(
      (await store.listPrompts(projectId)).map((p) => [p.id, p.text])
    );
    // The run's search cap rides the retry like the first ask.
    const retryCap = (await store.getRun(runId))?.search_cap ?? null;
    for (const r of retryable) {
      if (Date.now() >= deadline) break;
      const text = promptText.get(r.prompt_id);
      if (!text) continue;
      attempted.add(r.id);
      try {
        const fresh = await withCostContext({ purpose: "run:truncation_retry" }, () =>
          // A 16K generation can outrun the client's default deadline, so
          // the retry also carries a longer per-request timeout.
          completeWithEngine(r.model, text, {
            maxTokens: TRUNCATION_RETRY_CAP,
            timeoutMs: 240_000,
            searchCap: retryCap,
          })
        );
        if (!fresh.text.trim()) continue;
        // Keep the longer read: a retry that truncated even higher is
        // still more of the answer than we had.
        if (fresh.text.length >= (bodies.get(r.id) ?? "").length) {
          await store.replaceResponseAnswer(r.id, {
            text: fresh.text,
            finishReason: fresh.finishReason,
            citations: fresh.citations,
            searchCount: fresh.searchCount,
            inputTokens: fresh.usage.input,
            outputTokens: fresh.usage.output,
            searchQueries: fresh.searchQueries,
            searchPages: fresh.searchPages,
            citedPassages: fresh.citedPassages,
          });
          bodies.set(r.id, fresh.text);
          r.finish_reason = fresh.finishReason;
          r.output_tokens = fresh.usage.output;
          recollected++;
        }
      } catch (err) {
        console.error(`truncation retry failed for response ${r.id}:`, err);
      } finally {
        await store
          .cacheSet(truncationRetryKey(r.id), new Date().toISOString())
          .catch((err) => console.error(`truncation retry memory failed for ${r.id}:`, err));
      }
    }
    // Budget died mid-recollect: resume the rows not yet tried next chunk
    // before coding starts.
    const stillPending = retryable.some((r) => !attempted.has(r.id) && promptText.has(r.prompt_id));
    if (stillPending && Date.now() >= deadline) return "continue";
  }

  if (status !== "collected" && uncoded.length > 0) {
    // Health gate at the wave boundary: how much of the grid actually
    // arrived - and in what shape - is recorded before a coding cent is
    // spent.
    const truncated = responses.filter((r) =>
      TRUNCATED_FINISH.has(r.finish_reason ?? "")
    ).length;
    const parts: string[] = [];
    if (responses.length < health.expected) {
      parts.push(`collected ${responses.length}/${health.expected} answers`);
    }
    if (truncated > 0 || recollected > 0) {
      parts.push(`${truncated} truncated, ${recollected} recollected at a higher cap`);
    }
    await setRunNote(runId, "collected", parts.length > 0 ? parts.join("; ") : undefined);
  }
  if (uncoded.length === 0) {
    // A Scan's results page reads the coder's source once every answer has a row.
    await markScanCoded(project, source);
    return "finalize";
  }

  // Bodies arrive a page ahead of the workers, one shared fetch per page.
  const pages = new Map<number, Promise<void>>();
  const bodyOf = async (i: number, rows: ResponseMetaRow[]): Promise<string> => {
    const page = Math.floor(i / CODING_BODY_PAGE);
    if (!pages.has(page)) {
      const start = page * CODING_BODY_PAGE;
      pages.set(
        page,
        loadBodies(rows.slice(start, start + CODING_BODY_PAGE).map((r) => r.id))
          // A failed page is retried by the next worker that needs it.
          .catch((err) => { pages.delete(page); throw err; })
      );
    }
    await pages.get(page);
    return bodies.get(rows[i].id) ?? "";
  };
  // The wave itself: procerno_reason_coder on Fireworks (coding_wave.ts).
  // The deprecated extractCodingConsensus path is no longer called here.
  const wave = await codeWaveChunk({ runId, project, source, adapter, uncoded, bodyOf, deadline });
  if (wave.outcome === "blocked") {
    await setRunNote(runId, "collected", wave.message);
    // The reason is also kept where the coding checks read it back
    // (coderBlockKey) - besides the note and the log.
    await store.cacheSet(coderBlockKey(runId), JSON.stringify({ message: wave.message, at: new Date().toISOString() }));
    console.error(`procerno run ${runId} coding halted: ${wave.message}`);
    return "coding_blocked";
  }
  if (wave.outcome === "finalize") await markScanCoded(project, source);
  return wave.outcome;
}

/** Scheduled-run contract: a run is marked "complete" - the user's "run
 * finished" signal - only after collection, the coding wave, and everything
 * here (new-name dictionary triggers, junk filter, pre-warmed suggestions,
 * prompt health) have finished. Future codebook triggers (drift detection on
 * a ratified taxonomy) belong in this function, before the status flip. */
/** Why a run may not be finalized now (null = it may). The coding hold
 * holds finalize too: finalizing spends (judge, site check, wording review,
 * written briefs, dictionary steps) and marks the run complete. */
export function finalizeRefusal(project: Pick<Project, "archived_at">): string | null {
  if (process.env.RUN_COLLECT_ONLY) return "finalize is held while the coding hold (RUN_COLLECT_ONLY) is set";
  if (project.archived_at) return "the tracker is archived";
  return null;
}

/** Whether every planned answer of the run is stored: each prompt the run
 * asks x repeat x engine (engines with a key, minus the preflight's dead
 * ones - the same panel driveRunChunk collects), and no vendor batch open. */
export async function plannedAnswersLanded(run: Run): Promise<boolean> {
  if (run.pipeline === "batch" && (await hasOpenBatches(run.id))) return false;
  const dead = preflightDead(run.error);
  const engines = (run.models.length > 0 ? run.models : [run.model]).filter(
    (m) => engineAvailable(m) && !dead.includes(m)
  );
  if (engines.length === 0) return false;
  const prompts = await loadRunPrompts(run);
  const done = new Set(
    (await store.listResponseMeta(run.id)).map((r) => `${r.prompt_id}:${r.repeat_idx}:${r.model}`)
  );
  for (const p of prompts) {
    for (let r = 0; r < promptRepeats(p, run); r++) {
      for (const m of engines) if (!done.has(`${p.id}:${r}:${m}`)) return false;
    }
  }
  return true;
}

export async function finalizeRun(runId: string): Promise<void> {
  const run = await store.getRun(runId);
  if (!run || run.status === "complete" || run.status === "failed") return;
  const project = await store.getProject(run.project_id);
  if (!project) return;
  const refusal = finalizeRefusal(project);
  if (refusal) {
    console.log(`procerno run ${runId}: finalize refused - ${refusal}`);
    return;
  }
  // One finalize per run at a time: two overlapping ones would both spend
  // on every step below.
  const leaseKey = `run_finalize:${runId}`;
  const token = await claimRunLease(leaseKey).catch(() => null);
  if (!token) {
    console.log(`procerno run ${runId}: finalize already in progress`);
    return;
  }
  const stopBeat = leaseHeartbeat(leaseKey, token);
  try {
    // Re-read under the lease: another finalize may have just completed it.
    const current = await store.getRun(runId);
    if (!current || current.status === "complete" || current.status === "failed") return;
    await finalizeHeld(runId, current, project);
  } finally {
    stopBeat();
    await releaseRunLease(leaseKey, token);
  }
}

async function finalizeHeld(runId: string, run: Run, project: Project): Promise<void> {
  const finalizeStart = Date.now();
  tagCosts({ projectId: project.id, runId, purpose: "run:finalize" });
  // Context-judge verdicts for the names the dictionary cannot place, over
  // the same inputs the views read, so the first dashboard open is a cache
  // hit - and BEFORE the dictionary queue, so a maker-less product the
  // judge places under an existing brand never lands as a pending pill.
  // No codes source = no-op. 90s soft budget, clamped to leave the 300s
  // finalize route room for the dictionary steps and the flip.
  try {
    const source = await store.getCodesSource(project.id);
    const codes = source ? await store.listAnswerCodes(runId, source) : [];
    if (codes.length > 0) {
      const warm = await prewarmContextVerdicts(
        {
          project,
          dictionary: await store.getDictionary(project.id),
          codes,
          meta: { brand: project.brand, category: project.category, projectId: project.id },
        },
        Math.min(Date.now() + 90_000, finalizeStart + 240_000)
      );
      if (warm.incomplete) {
        console.log(`context judge warm: ${warm.judged} judged, names remain for the views`);
      }
    }
  } catch (err) {
    console.error("context judge warm failed:", err);
  }
  // Whose own site each cited site is (site_owner.ts): the run's never-checked sites, cited by at least three answers,
  // judged in batches so the Data page's source numbers read a saved check. No key or no codes source is a no-op.
  // 60s soft budget, clamped like the judge warm above.
  try {
    const sw = await prewarmSiteOwners(run, project, { deadlineMs: Math.min(Date.now() + 60_000, finalizeStart + 240_000) });
    if (sw.judged > 0 || sw.failed > 0) console.log(`site owner check: ${sw.judged} judged, ${sw.cached} cached, ${sw.failed} left of ${sw.sites} sites`);
  } catch (err) {
    console.error("site owner check failed:", err);
  }
  // What kind of site each cited site is (site_type.ts): the run's never-typed sites (a type is global - a site typed
  // for any tracker is a cache hit), so the Data page's site-type numbers read a saved check. No key is a no-op.
  // Three passes per site (three times the owner check's calls), so a 90s soft budget, clamped like the owner check above.
  try {
    const ty = await prewarmSiteTypes(run, project, { deadlineMs: Math.min(Date.now() + 90_000, finalizeStart + 240_000) });
    if (ty.judged > 0 || ty.failed > 0) console.log(`site type check: ${ty.judged} judged, ${ty.cached} cached, ${ty.failed} left of ${ty.sites} sites`);
  } catch (err) {
    console.error("site type check failed:", err);
  }
  // Where each answer's text points to its sources (source_ties_run.ts): read once from the cited answers' bodies and
  // saved, so the Data page's "points to this source" numbers never read a body. No model, no spend.
  try {
    const st = await prewarmSourceTies(run, project);
    if (st?.wrote) console.log(`source ties: ${st.read} cited answers read`);
  } catch (err) {
    console.error("source ties failed:", err);
  }
  // The question check, then - on a tracker's first wave - the wording
  // review: one suggested replacement per flagged wording, and with two
  // flags or fewer those replacements collected and coded ahead (staged,
  // invisible until accepted), so the dashboard's warning can swap one in
  // instantly. After the judge warm (the check resolves names through its
  // cached verdicts), before the status flip. Bounded: a cut-short review
  // leaves its flags open and the accept does the work on demand.
  try {
    await analyzePromptHealth(project.id, runId);
  } catch (err) {
    console.error("prompt health check failed:", err);
  }
  try {
    const { prepareFirstWaveReview } = await import("./wording_review");
    await prepareFirstWaveReview(project, run, Math.min(Date.now() + 150_000, finalizeStart + 180_000));
  } catch (err) {
    console.error("wording review failed:", err);
  }
  // The tracker's own written Briefs (option B), so a written-tier reader's
  // first open is a cache hit - only when the owner's plan serves written
  // briefs (writtenBriefsEntitled; staff and composed tiers generate
  // lazily). Cache-first; no key or no codes source is a no-op. 120s soft
  // budget, clamped to leave the finalize route room.
  try {
    if (await writtenBriefsEntitled(project)) {
      const wb = await prewarmWrittenBriefs(run, project, Math.min(Date.now() + 120_000, finalizeStart + 250_000));
      if (wb.written > 0 || wb.cached > 0) {
        console.log(`written brief warm: ${wb.written} written, ${wb.cached} cached, ${wb.skipped} skipped`);
      }
    }
  } catch (err) {
    console.error("written brief warm failed:", err);
  }
  try {
    // New names: every brand-valued field of whatever coded the run (the
    // tracker's codes source, else the coder's; else the legacy mentions
    // table), resolved through the views' resolver and the judge verdicts
    // warmed above - a name the board or the judge already places is not
    // queued (dict_queue.ts).
    const q = await queueUnresolvedNames(project, run);
    if (q.queued > 0 || q.judgedAway > 0) {
      console.log(
        `dictionary queue: ${q.queued} new name(s) pending of ${q.candidates} (${q.makerQueued} judged makers), ${q.judgedAway} placed or ruled out by the context judge`
      );
    }
    // Judge-placed product forms of active makers: pending names with a
    // pre-set, review-flagged merge into the maker (judged_forms.ts). After
    // the unresolved queue, so a maker it just queued holds its forms back.
    const jf = await queueJudgedForms(project, { run });
    if (jf.queued.length > 0) {
      console.log(`dictionary queue: ${jf.queued.length} judged product form(s) flagged for review under their makers`);
    }
    // Junk filter, suggestions warm, examples warm (shared with the
    // queue_unresolved route). Examples clamped to the finalize route's
    // budget now that the judge warm runs first.
    await runPostQueueSteps(project, {
      examplesDeadline: Math.min(Date.now() + 120_000, finalizeStart + 260_000),
    });
  } catch (err) {
    console.error("dictionary finalize failed:", err);
  }
  await store.updateRunStatus(runId, "complete", null);
}

export function runInBackground(runId: string): Promise<void> {
  return (async () => {
    let outcome = await driveRunChunk(runId, 7 * 24 * 3600 * 1000);
    while (outcome === "continue" || outcome === "waiting") {
      if (outcome === "waiting") {
        // Local driver doubles as the batch poller.
        const { open } = await pollRunBatches(runId);
        if (open > 0) await new Promise((r) => setTimeout(r, 60_000));
      }
      // loop — retries tasks that failed transiently
      outcome = await driveRunChunk(runId, 7 * 24 * 3600 * 1000);
    }
    if (outcome === "finalize") await finalizeRun(runId);
  })().catch(async (err) => {
    console.error(`procerno run ${runId} crashed:`, err);
    await failRunIfEmpty(runId, err);
  });
}

/**
 * Serverless driver: process one budgeted chunk, then hand the rest to a
 * fresh invocation via the run's /continue endpoint so no single function
 * has to outlive maxDuration.
 */
/** One driver per run at a time. Every trigger - the run launch, the chunk
 * hop, the batch cron, the dashboard's opportunistic poll, stalled-run
 * resume - lands in driveAndChain, and each used to start its own chunk:
 * on the AmEx batch run (2026-10-10) ~9 overlapping chains each re-sent
 * every still-pending live task, so Grok was called 4,204 times for 455
 * stored answers (the unique index dropped the duplicate answers, the
 * vendor billed every call). The lease lives in llm_cache via the CAS
 * claim; a holder that dies is reclaimable once the lease outlives the
 * longest possible chunk (maxDuration 300s). */
export const RUN_LEASE_MS = 310_000;
const LEASE_RELEASED = "released";

export async function claimRunLease(key: string): Promise<string | null> {
  const token = `lease:${crypto.randomUUID()}`;
  return (await store.cacheClaim(key, LEASE_RELEASED, token, RUN_LEASE_MS)) ? token : null;
}

export async function releaseRunLease(key: string, token: string): Promise<void> {
  // Only the holder releases (CAS on its own token).
  await store.cacheClaim(key, token, LEASE_RELEASED, RUN_LEASE_MS).catch(() => false);
}

/** Keep a held lease fresh while its holder works past RUN_LEASE_MS - the
 * init bootstrap's consolidation call runs 400-700s inside the continue
 * route's 800s, and without this a second drive could claim the expired
 * lease and start a second consolidation. The CAS on the holder's own
 * token rewrites only its own row (refreshing its timestamp); a holder that
 * dies stops beating and the lease expires as before. Returns the stop. */
export function leaseHeartbeat(key: string, token: string, everyMs = 60_000): () => void {
  const timer = setInterval(() => {
    void store.cacheClaim(key, token, token, RUN_LEASE_MS).catch((err) => {
      console.error(`lease heartbeat failed for ${key}:`, err);
    });
  }, everyMs);
  return () => clearInterval(timer);
}

/** A run whose drive threw keeps its status when it already has stored
 * answers (the stalled sweep or the next trigger resumes it); only a run
 * with nothing collected is marked failed - "failed" is terminal and would
 * strand every answer it holds. */
async function failRunIfEmpty(runId: string, err: unknown): Promise<void> {
  const latest = await store.latestResponseAt(runId).catch(() => "unknown");
  if (latest) {
    console.error(`procerno run ${runId}: drive threw with answers stored - status left for the next drive:`, err);
    return;
  }
  await store.updateRunStatus(runId, "failed", String(err));
}

/** Hand a run's next drive to a FRESH invocation (the continue route),
 * for callers that have already spent part of their own time budget - a
 * batch poll ingesting thousands of answers, or a cron looping over runs.
 * Driving inline there could outlive maxDuration: the function was killed
 * after its chunk, the hop to the next chunk was lost, and the run sat
 * (Doritos, 2026-10-11: one Sonar Pro retry waited 7h). */
export async function continueRun(runId: string, origin: string): Promise<void> {
  await fetch(`${origin}/api/runs/${runId}/continue`, {
    method: "POST",
    headers: process.env.CRON_SECRET
      ? { authorization: `Bearer ${process.env.CRON_SECRET}` }
      : undefined,
  }).catch((err) => console.error(`continue hop failed for run ${runId}:`, err));
}

/** The chunk hop is the only thing keeping a run alive between invocations;
 * a single failed fetch strands the run until the daily cron's stalled sweep
 * or a viewed dashboard (Jira's redone census finished its chunk at
 * 18:14Z on 2026-10-12 and never consolidated - no hop was logged). Three
 * attempts with backoff; a hop that still fails is logged loudly. */
export async function hop(url: string, runId: string): Promise<void> {
  const headers = process.env.CRON_SECRET ? { authorization: `Bearer ${process.env.CRON_SECRET}` } : undefined;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { method: "POST", headers });
      if (res.ok || res.status === 202) return;
      console.error(`procerno run ${runId}: hop ${url} returned ${res.status} (attempt ${attempt})`);
    } catch (err) {
      console.error(`procerno run ${runId}: hop ${url} failed (attempt ${attempt}):`, err);
    }
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }
  console.error(`procerno run ${runId}: hop ${url} gave up after 3 attempts - the run waits for the stalled sweep`);
}

export async function driveAndChain(
  runId: string,
  origin: string
): Promise<void> {
  const leaseKey = `run_drive:${runId}`;
  const token = await claimRunLease(leaseKey).catch(() => null);
  if (!token) return; // another driver holds the run; it chains on itself
  let released = false;
  // The lease is kept fresh for the whole chunk: a chunk is normally inside
  // RUN_LEASE_MS, but the init bootstrap's consolidation call is not.
  const stopBeat = leaseHeartbeat(leaseKey, token);
  const release = async () => {
    if (released) return;
    released = true;
    stopBeat();
    await releaseRunLease(leaseKey, token);
  };
  try {
    const outcome = await driveRunChunk(runId, VERCEL_CHUNK_BUDGET_MS);
    // Release BEFORE any hop: the next invocation must be able to claim.
    await release();
    if (outcome === "finalize") {
      // Fresh invocation, fresh budget. If the hop cannot be made at all,
      // finalize inline rather than leaving the run stuck in "running". A
      // 409 is the route refusing (coding hold, archived, answers still
      // missing) - finalizing inline then would bypass the refusal.
      try {
        const res = await fetch(`${origin}/api/runs/${runId}/finalize`, {
          method: "POST",
          headers: process.env.CRON_SECRET
            ? { authorization: `Bearer ${process.env.CRON_SECRET}` }
            : undefined,
        });
        if (!res.ok && res.status !== 409) await finalizeRun(runId);
      } catch {
        await finalizeRun(runId);
      }
    } else if (outcome === "waiting") {
      // Vendor batches are out (and the live engines have nothing to do
      // right now). The run checks back on itself: a wait hop sleeps, polls
      // the batches, then hands back here. Relying on the batch cron (daily
      // on Hobby) or a watched dashboard left two runs parked for 9+ hours
      // on 2026-10-11 - Jira's finished Claude batch never ingested, and
      // Pixel's Grok tasks stopped when its chain went to "waiting".
      await hop(`${origin}/api/runs/${runId}/continue?wait=1`, runId);
    } else if (outcome === "continue") {
      // Server-to-server hop carries no session cookies; the continue route
      // accepts the cron secret as chain credentials.
      await hop(`${origin}/api/runs/${runId}/continue`, runId);
    }
  } catch (err) {
    console.error(`procerno run ${runId} crashed:`, err);
    await failRunIfEmpty(runId, err);
  } finally {
    await release();
  }
}
