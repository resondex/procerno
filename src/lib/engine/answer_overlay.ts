/**
 * One answer, taken apart (Tyler 2026-11-19: "the goal - producible for EVERY response from the engine, whether or
 * not it is ever a screen in the app"). answerOverlay(responseId) returns a plain JSON record sufficient to draw the
 * one-answer overlay - the brands named with their framing and order, the pick and its deciding sentence, the
 * decision rules, the arguments, the sources each line points to and the counts - with no further lookups.
 *
 * What it reads, and nothing else: the one answer (body included), its run and project, the project's dictionary,
 * prompts and intents, its codes source's rows for the run (the whole run: brand names resolve with the run's written
 * names, exactly as every view resolves them - brand_resolve.ts rs4), the setup decision (price lines), the saved
 * site owners and the saved context-judge verdicts. No model call, no write: the context judge is read cache-only,
 * and the answer's source ties are computed in memory (source_ties.ts, the same pure reader the saved row is built
 * with - the same text gives the same row).
 *
 * Every brand's framing, the pick, the owners of each site and where each brand / rule / quote sits come from the
 * fact layer's one record for the answer (facts/answer_facts.ts buildAnswerFacts) - never re-derived here. Which
 * sources count for what is source_ties.ts attribute (the attribution rule: own sentence or cell, the paragraph or
 * row reading - CODING_DECISIONS.md "Source location rules").
 */
import { store } from "../store";
import { buildAnswerFacts, type AnswerFact } from "./facts/answer_facts";
import { displayLine, mergeAttributions, pointedUrls, tiesOf, wordingSpan, type LocateHow, type TieKind, type TieStyle } from "./facts/source_ties";
import { buildRunTies, codedForms, strongForms } from "./source_ties_run";
import { siteOf } from "./facts/sources";
import { cachedContextVerdicts } from "./context_judge";
import { expandCoNamed, writtenNames } from "./brand_resolve";
import { loadSiteOwnerInputs } from "./site_owner";
import { ENGINES, engineDisplayLabel, engineFacets } from "./providers";
import type { ViewData } from "./view_data";

export type Framing = "recommended" | "named" | "negative";
export type OwnerKind = "you" | "rival" | null;

export interface OverlaySite {
  site: string;
  /** "you" = the tracker's own site; "rival" = another brand in analysis's own site; null = nobody's. */
  owner: OwnerKind;
  ownerName: string | null;
}

export interface BrandSpan {
  start: number;
  end: number;
  brandName: string;
  framing: Framing;
  /** 1-based order of first appearance among the brands the answer names. */
  order: number;
  isPick: boolean;
}

export interface OverlayLine {
  /** The line as a reader sees it (source_ties.ts displayLine): marks, link syntax and markdown markers out. */
  text: string;
  /** The line is only a list of links ("Sources: ..."). */
  footer: boolean;
  /** The sites this line points to (each counts for everything on the line - the attribution rule); null = unknown
   * (the answer's text points nowhere, or the assistant does not search). */
  sites: OverlaySite[] | null;
  brandSpans: BrandSpan[];
  /** Rules placed by "exact" or "words" carry their characters; a "best" placement has no span (see `chips.rules`). */
  ruleSpans: { start: number; end: number; ruleIndex: number }[];
  /** The deciding sentence's characters, when it sits on this line and is found word for word. */
  quoteSpan: { start: number; end: number } | null;
  /** Always empty for now: arguments carry no position until the next coder version returns their phrases. */
  argSpans: { start: number; end: number; code: string }[];
  chips: {
    /** Every rule placed on this line (by any method). */
    rules: { ruleIndex: number; choice: string; product: string | null; how: LocateHow }[];
    /** Brands first found on this line. */
    brandsFirst: { brandName: string; order: number; framing: Framing; isPick: boolean }[];
    /** The deciding sentence sits on this line. */
    pick: boolean;
  };
}

export interface OverlayRule {
  condition: string;
  choice: string;
  product: string | null;
  /** 0-based line; null = not placed. */
  line: number | null;
  how: LocateHow | null;
  /** The sites that count for it; null = unknown (or not placed). */
  sites: string[] | null;
}

export interface OverlayBrand {
  /** The name as the answer writes it (the coder's first written form). */
  name: string;
  /** The brand it resolves to in the tracker's dictionary (the fact layer's name: what the dashboard counts). */
  entry: string;
  /** 1-based order of first appearance. */
  order: number;
  framing: Framing;
  isPick: boolean;
  /** Named only as the pick, never in the coded mentions. */
  mentioned: boolean;
  /** 0-based lines it is found on ([] = named by the coder but not found in the text). */
  lines: number[];
  /** The sites that count for it; null = unknown. */
  sites: string[] | null;
}

export interface OverlayRecord {
  responseId: string;
  question: string;
  questionType: string;
  assistant: { id: string; label: string; company: string; mode: string };
  tracker: { brand: string; category: string };
  codesSource: string;
  tie: { style: TieStyle; search: boolean; sentence: string | null };
  lines: OverlayLine[];
  rules: OverlayRule[];
  brands: OverlayBrand[];
  pick: { name: string; quote: string | null; line: number | null; quoteSites: string[] | null; sites: string[] | null } | null;
  outcome: string | null;
  args: { code: string; phrases: { line: number; start: number; end: number }[]; sites: null }[];
  argsKind: "reasons" | "topics" | null;
  flags: { statesPrice: boolean; statesSpecs: boolean; offCodebook: string | null };
  /** Every URL returned with the answer (null = the assistant does not search). */
  sources: { url: string; site: string | null; pointed: boolean | null; owner: OwnerKind; ownerName: string | null }[] | null;
  counts: {
    brandsNamed: number;
    brandsRecommended: number;
    brandsNotFound: number;
    pick: string | null;
    /** The deciding sentence's line points to a source; null = unknown or no pick. */
    pickSentenceSourced: boolean | null;
    /** A line the pick sits on (its brand's lines or the deciding sentence's) points to a source; null = unknown. */
    pickSourced: boolean | null;
    rulesStated: number;
    /** null = unknown. */
    rulesOnSourcedLine: number | null;
    rulesNotPlaced: number;
    argumentsMade: number;
    /** URLs pointed to next to a claim, of the URLs returned; null = unknown. */
    sourcesPointed: number | null;
    sourcesReturned: number | null;
    statesPrice: boolean;
    statesSpecs: boolean;
  };
  tables: {
    brands: { name: string; order: number; how: string; found: boolean; sites: string[] | null }[];
    args: { code: string; where: string; sites: string[] | null }[];
  };
  /** What was coded by a model and what was read mechanically, truthfully, for the page's note. */
  note: string;
}

const TIE_NONE_SENTENCE = "This assistant's answers do not record which line each source belongs to.";
const NO_SEARCH_SENTENCE = "This assistant does not search the web, so the answer comes with no sources.";

/** The record for one answer, from the store (read-only, no model). Throws when the answer or its code row is not found. */
export async function answerOverlay(responseId: string): Promise<OverlayRecord> {
  const resp = await store.getResponse(responseId);
  if (!resp) throw new Error(`answer ${responseId}: not found`);
  const run = await store.getRun(resp.run_id);
  if (!run) throw new Error(`answer ${responseId}: its run ${resp.run_id} is not found`);
  const project = await store.getProject(run.project_id);
  if (!project) throw new Error(`answer ${responseId}: its project is not found`);
  const source = await store.getCodesSource(project.id);
  if (!source) throw new Error(`${project.brand}: the tracker reads no codes source`);
  const dictionary = await store.getDictionary(project.id);
  const [allCodes, prompts, intents, setupDecision, siteOwners] = await Promise.all([
    store.listAnswerCodes(run.id, source),
    store.listPrompts(project.id),
    store.listIntents(project.id),
    store.getSetupDecision(project.id),
    loadSiteOwnerInputs(project, run.id, dictionary),
  ]);
  const rawCode = allCodes.find((c) => c.response_id === responseId);
  if (!rawCode) throw new Error(`answer ${responseId}: no coded row under ${source}`);
  // The fact layer's resolution of names: the run's written names, a two-brand name naming both (rs3) - as readShared.
  const expanded = expandCoNamed(allCodes, dictionary);
  const code = expanded.find((c) => c.response_id === responseId)!;
  const { judged } = await cachedContextVerdicts({ project, dictionary, codes: [code] });
  const citations = Array.isArray(resp.citations) ? resp.citations : [];
  const sourceTies =
    citations.length > 0 ? buildRunTies([{ id: responseId, text: resp.text, citations, rules: rawCode.decision_rules, quote: rawCode.quote, forms: codedForms(rawCode), strong: strongForms(rawCode) }]) : null;
  const data: ViewData = {
    run,
    project: { ...project, engine_set: [resp.model] },
    source,
    codes: [code],
    names: writtenNames(expanded),
    responses: [{ id: resp.id, prompt_id: resp.prompt_id, model: resp.model, citations: citations.length ? citations : null }],
    prompts,
    intents,
    dictionary,
    setupDecision,
    judged,
    siteOwners,
    sourceTies,
  } as ViewData;
  const set = buildAnswerFacts(data);
  const fact = set.facts[0];
  if (!fact) throw new Error(`answer ${responseId}: its question routes to no question type (a retired stage?)`);
  return buildOverlay({
    fact,
    targetKey: set.target.key,
    nameOf: set.nameOf,
    text: resp.text,
    citations,
    question: prompts.find((p) => p.id === resp.prompt_id)?.text ?? "",
    rawRules: rawCode.decision_rules ?? [],
    quote: rawCode.quote ?? null,
    forms: codedForms(rawCode),
    strong: strongForms(rawCode),
    flags: { statesPrice: !!rawCode.includes_prices, statesSpecs: !!rawCode.includes_specs, offCodebook: rawCode.uncoded?.trim() ? rawCode.uncoded.trim() : null },
    outcome: rawCode.outcome ?? null,
    tracker: { brand: project.brand, category: project.category },
    codesSource: source,
  });
}

export interface OverlayInput {
  fact: AnswerFact;
  targetKey: string;
  nameOf: (key: string) => string;
  text: string;
  citations: readonly string[];
  question: string;
  rawRules: readonly { condition: string; choice: string; product?: string }[];
  quote: string | null;
  forms: readonly string[];
  strong: ReadonlySet<string>;
  flags: OverlayRecord["flags"];
  outcome: string | null;
  tracker: OverlayRecord["tracker"];
  codesSource: string;
}

const ordinal = (n: number) => {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
};
export { ordinal };

/** The record from the fact and the answer's text (pure). */
export function buildOverlay(inp: OverlayInput): OverlayRecord {
  const { fact: f, targetKey, nameOf } = inp;
  const search = f.sources !== null;
  const ties = tiesOf(inp.text, inp.citations, inp.rawRules, inp.quote, inp.forms, inp.strong);
  // The fact's tie style when it has one (it is the same reader); an answer that cites nothing reads "none".
  const style: TieStyle = search && inp.citations.length > 0 ? ties.style : "none";
  const readable = style !== "none";
  const cited = new Set((f.sources ?? []).map((s) => s.site));
  const ownersOf = new Map((f.sources ?? []).map((s) => [s.site, s.owners]));
  const siteRef = (site: string): OverlaySite => {
    const owners = ownersOf.get(site) ?? [];
    return { site, owner: owners.includes(targetKey) ? "you" : owners.length ? "rival" : null, ownerName: owners.length ? owners.map(nameOf).join(", ") : null };
  };
  const sitesOfLine = (l: number) => (ties.lines[l]?.sites ?? []).filter((s) => cited.has(s));
  const citedOnly = (a: { sites: string[]; tie: TieKind | null }) => {
    const sites = a.sites.filter((s) => cited.has(s));
    return { sites, tie: sites.length ? a.tie : null };
  };

  // Brands: the fact's (framing, order, the pick); where each sits from the fact's attach when readable, else from
  // the same reader in memory (positions are read whatever the style; only the sites need a readable style).
  const pickKey = f.pick.state !== "none" ? f.pick.key : null;
  const byForm = new Map<string, number>();
  f.brands.forEach((b, i) => b.forms.forEach((form) => byForm.has(form) || byForm.set(form, i)));
  const formLines = new Map(ties.brands.map((b) => [b.form, b]));
  const framingOf = (b: AnswerFact["brands"][number]): Framing => (b.negative ? "negative" : b.recommended ? "recommended" : "named");
  const brands: OverlayBrand[] = f.brands.map((b) => {
    const lines = b.at ? b.at.lines : [...new Set(b.forms.flatMap((form) => formLines.get(form)?.lines ?? []))].sort((x, y) => x - y);
    const fromForms = () => mergeAttributions(b.forms.map((form) => formLines.get(form)).map((x) => (x ? citedOnly({ sites: x.sites ?? [], tie: x.tie ?? null }) : null))).sites;
    return {
      name: b.written || b.name,
      entry: b.name,
      order: b.order + 1,
      framing: framingOf(b),
      isPick: b.key === pickKey,
      mentioned: b.mentioned,
      lines,
      sites: readable ? (b.at ? b.at.sites : fromForms()) : null,
    };
  });

  // Rules: the fact's placement when readable (the same reader); positions from the reader otherwise.
  const rules: OverlayRule[] = (f.rules ?? []).map((r, i) => {
    const t = ties.rules[i] ?? null;
    return {
      condition: r.condition,
      choice: r.choice,
      product: r.product,
      line: t ? t.line : null,
      how: t ? t.how : null,
      sites: readable && t ? citedOnly(t).sites : null,
    };
  });

  const quoteLoc = ties.quote;
  const lines: OverlayLine[] = ties.lines.map((l, li) => {
    const text = displayLine(l.text);
    const brandSpans: BrandSpan[] = [];
    for (const bl of ties.brands) {
      const bi = byForm.get(bl.form);
      if (bi === undefined) continue;
      const b = brands[bi];
      for (const sp of bl.spans) if (sp.line === li) brandSpans.push({ start: sp.start, end: sp.end, brandName: b.name, framing: b.framing, order: b.order, isPick: b.isPick });
    }
    brandSpans.sort((a, b) => a.start - b.start);
    const ruleSpans: OverlayLine["ruleSpans"] = [];
    const chipRules: OverlayLine["chips"]["rules"] = [];
    rules.forEach((r, ri) => {
      if (r.line !== li || !r.how) return;
      chipRules.push({ ruleIndex: ri, choice: r.choice, product: r.product, how: r.how });
      const sp = wordingSpan(text, r.condition, r.how);
      if (sp) ruleSpans.push({ ...sp, ruleIndex: ri });
    });
    const onQuote = !!quoteLoc && quoteLoc.line === li && !!inp.quote;
    const quoteSpan = onQuote ? wordingSpan(text, inp.quote!, quoteLoc!.how) : null;
    const brandsFirst = brands.filter((b) => b.lines.length && b.lines[0] === li).map((b) => ({ brandName: b.name, order: b.order, framing: b.framing, isPick: b.isPick }));
    return {
      text,
      footer: l.footer,
      sites: readable ? sitesOfLine(li).map(siteRef) : null,
      brandSpans,
      ruleSpans,
      quoteSpan,
      argSpans: [],
      chips: { rules: chipRules, brandsFirst, pick: onQuote },
    };
  });

  const pickBrand = brands.find((b) => b.isPick) ?? null;
  const pickLines = pickBrand ? [...new Set([...pickBrand.lines, ...(quoteLoc ? [quoteLoc.line] : [])])] : [];
  const pickFact = f.brands.find((b) => b.key === pickKey);
  const pickBrandAt = pickFact ? mergeAttributions(pickFact.forms.map((form) => formLines.get(form)).map((x) => (x ? citedOnly({ sites: x.sites ?? [], tie: x.tie ?? null }) : null))) : null;

  const pick = pickKey
    ? {
        name: f.pick.written ?? f.pick.name ?? "",
        quote: inp.quote,
        line: quoteLoc ? quoteLoc.line : null,
        quoteSites: readable && quoteLoc ? citedOnly(quoteLoc).sites : null,
        sites: readable ? (f.pick.at ? f.pick.at.sites : mergeAttributions([pickBrandAt, quoteLoc ? citedOnly(quoteLoc) : null]).sites) : null,
      }
    : null;

  const pointed = readable ? pointedUrls(inp.text, inp.citations) : null;
  const sources = search
    ? inp.citations.map((url, i) => {
        const site = siteOf(url);
        const ref = site ? siteRef(site) : { owner: null as OwnerKind, ownerName: null };
        return { url, site, pointed: pointed ? pointed.has(i) : null, owner: ref.owner, ownerName: ref.ownerName };
      })
    : null;

  const args = (f.args ?? []).map((code) => ({ code, phrases: [] as { line: number; start: number; end: number }[], sites: null }));
  const howOf = (b: OverlayBrand) =>
    b.framing === "negative" ? "Named as one to avoid" : b.isPick ? (b.mentioned ? "Recommended, and the pick" : "The pick (named only as the pick)") : b.framing === "recommended" ? "Recommended" : "Named only";

  const counts: OverlayRecord["counts"] = {
    brandsNamed: brands.length,
    brandsRecommended: brands.filter((b) => b.framing === "recommended").length,
    brandsNotFound: brands.filter((b) => b.lines.length === 0).length,
    pick: pick?.name ?? null,
    pickSentenceSourced: pick && pick.quoteSites ? pick.quoteSites.length > 0 : null,
    pickSourced: pick && pick.sites ? (pickLines.length ? pick.sites.length > 0 : null) : null,
    rulesStated: rules.length,
    rulesOnSourcedLine: readable ? rules.filter((r) => (r.sites?.length ?? 0) > 0).length : null,
    rulesNotPlaced: rules.filter((r) => r.line === null).length,
    argumentsMade: args.length,
    sourcesPointed: sources && pointed ? sources.filter((s) => s.pointed).length : null,
    sourcesReturned: sources ? sources.length : null,
    statesPrice: inp.flags.statesPrice,
    statesSpecs: inp.flags.statesSpecs,
  };

  const how = style === "marks" ? "the numbered marks the assistant put on each line" : style === "links" ? "the links the assistant put in each line" : null;
  const note = [
    "How to read this. Coded by a model from the answer: the brands it names and how it treats each (recommended, named only, named as one to avoid), the pick and its deciding sentence, the decision rules, the arguments" +
      `${f.argsKind === "topics" ? " (topics)" : ""} and the price and spec flags.`,
    "Read mechanically, with no model: where each brand's name, each rule's wording and the deciding sentence sit in the text (matched by their words), " +
      (how ? `and the sources each line points to, from ${how}.` : "and nothing about sources: " + (search ? TIE_NONE_SENTENCE : NO_SEARCH_SENTENCE)),
    "A source counts for the sentence it is marked on (or its table cell); marks only at the very end of a paragraph count for the whole paragraph, and a mark only in the last cell of a one-product-per-row table counts for the row. Nothing carries between lines. Where each argument is made is not yet coded, so arguments are shown for the whole answer.",
  ].join(" ");

  const engine = ENGINES.find((e) => e.id === f.engine.id);
  return {
    responseId: f.responseId,
    question: inp.question,
    questionType: f.type,
    assistant: { id: f.engine.id, label: engine ? engineDisplayLabel(engine) : f.engine.id, company: engineFacets(f.engine.id).vendor, mode: f.engine.mode },
    tracker: inp.tracker,
    codesSource: inp.codesSource,
    tie: { style, search, sentence: !search ? NO_SEARCH_SENTENCE : style === "none" ? TIE_NONE_SENTENCE : null },
    lines,
    rules,
    brands,
    pick,
    outcome: inp.outcome,
    args,
    argsKind: f.argsKind,
    flags: inp.flags,
    sources,
    counts,
    tables: {
      brands: brands.map((b) => ({ name: b.name, order: b.order, how: howOf(b), found: b.lines.length > 0, sites: b.sites })),
      args: args.map((a) => ({ code: a.code, where: "Somewhere in this answer - position not yet coded", sites: null })),
    },
    note,
  };
}
