/**
 * Deterministic battery checks (2026-09-28, Tyler's checks-first directive):
 * the defect classes found by hand this week, as mechanical checks the
 * system runs - stage brand rules (the 112-prompt must-name/blind class),
 * seed-number propagation across a cell's paraphrases (the 30-45W class),
 * and exact duplicates. Model-based design fidelity lives in
 * instrument.checkDesignFidelity; this module is pure and free.
 *
 * Validated against the rejected-prompt corpus: the pre-rewrite originals
 * of every hand-fixed prompt must flag, the fixed battery must pass
 * (~/Documents/procerno_eval/internal_models/conformance/checker_fixture.md).
 */

import { BRAND_DOMINATED, COMMON_WORDS } from "./everyday_words";
/* -------------------- typed competitor roster (2026-09-30) ----------------
 * Every competitor is typed by WHO IT SELLS TO; its per-tracker ROLE is the
 * intersection with the tracker's audience (engine/roster.ts classifies,
 * the wizard's chip toggle is the human gate):
 * - same_seat: the audience can buy it - full cell rights (angle slots,
 *   writer rivals, forbidden/required brand sets);
 * - upstream: it sells to the rivals / the trade, not the audience (Visa
 *   and Mastercard on an AmEx consumer tracker) - no cells ever; it is
 *   free vocabulary and concern-planner context ("weather").
 * - bench (init decision 3, 2026-10-03): a direct rival the user did not
 *   pick for a head-to-head - writer rival and forbidden in blind cells
 *   like same_seat, measured on the dashboard, but no angle slot;
 * - adjacent (init decision 3b): buyable but outside the confirmed
 *   category (Cheetos on a tortilla-chip tracker) - same rights as bench,
 *   and never offered a head-to-head toggle.
 * same_seat is therefore "direct rival WITH a head-to-head" once a roster
 * carries any bench or adjacent entry; a roster with neither (every
 * draft before decision 3) keeps the old meaning, so it keys and plans
 * byte-identically: the first ANGLE_SLOTS same-seat rivals in roster order.
 * Absent roles = every competitor same_seat = the untyped behavior. */
export type RosterRole = "same_seat" | "upstream" | "bench" | "adjacent";
export type RosterRoles = Record<string, RosterRole>;
/** Every role value - the routes' zod enums read this so they never drift. */
export const ROSTER_ROLE_VALUES = ["same_seat", "upstream", "bench", "adjacent"] as const;

/** The angle-slot budget: comparison / alternatives cells go to at most
 * this many rivals (the user's head-to-head picks). */
export const ANGLE_SLOTS = 4;

const isRole = (r: unknown): r is RosterRole => (ROSTER_ROLE_VALUES as readonly unknown[]).includes(r);

/** A competitor's role: exact name first, then a case/punctuation-blind
 * match; anything unlisted (a hand-added rival) is same_seat. */
export function rosterRoleOf(name: string, roles?: RosterRoles | null): RosterRole {
  if (!roles) return "same_seat";
  const exact = roles[name];
  if (isRole(exact)) return exact;
  const k = key(name);
  for (const [n, r] of Object.entries(roles)) if (key(n) === k) return isRole(r) ? r : "same_seat";
  return "same_seat";
}

/** The rivals a buyer actually weighs, in roster order - everything but
 * upstream (bench and adjacent brands stay in the brand-check scope: they
 * are writer rivals and forbidden in blind cells). Returns the input array
 * itself when nothing is upstream, so untyped callers see no change. */
export function sameSeatOf(competitors: string[], roles?: RosterRoles | null): string[] {
  if (!roles || !competitors.some((c) => rosterRoleOf(c, roles) === "upstream")) return competitors;
  return competitors.filter((c) => rosterRoleOf(c, roles) !== "upstream");
}

/** The upstream brands (weather), in roster order. */
export function upstreamOf(competitors: string[], roles?: RosterRoles | null): string[] {
  if (!roles) return [];
  return competitors.filter((c) => rosterRoleOf(c, roles) === "upstream");
}

/** The comparison / alternatives angle slots for a roster. With any bench
 * or adjacent entry present, the slots are the user's head-to-head picks
 * (the same_seat entries, in roster order, at most ANGLE_SLOTS - fewer
 * picks mean fewer cells, never a backfill). Without them it is the old
 * rule: the first ANGLE_SLOTS non-upstream rivals in roster order. An
 * upstream entry never holds a slot. */
export function angleRivals(competitors: string[], roles?: RosterRoles | null): string[] {
  const seated = sameSeatOf(competitors, roles);
  if (!roles || !seated.some((c) => { const r = rosterRoleOf(c, roles); return r === "bench" || r === "adjacent"; })) {
    return seated.slice(0, ANGLE_SLOTS);
  }
  return seated.filter((c) => rosterRoleOf(c, roles) === "same_seat").slice(0, ANGLE_SLOTS);
}

/* ---------------------- class-angle cells (2026-10-01) ---------------------
 * An upstream brand holds no ENTITY cell (its buyer can't buy from it), but
 * when consumers still choose BY it as a class of products ("should I get
 * the Amex or just a Visa card?") it earns a CLASS-ANGLE head-to-head: the
 * client brand weighed against "a Visa card" as a category of products,
 * never against a named rival entity. The roster classifier marks such
 * upstream brands consumerSalient and names their classPhrase; the wizard
 * sends brand -> classPhrase as RosterClasses. Class cells are additive
 * (they never take an entity angle slot) and report on their own dashboard
 * row - never pooled into open_choice or entity head-to-heads (AGENTS.md,
 * the parked rail rollup). Absent classes = no class cells, byte-identical. */
export type RosterClasses = Record<string, string>;

/** At most this many class-angle cells per battery, in roster order. */
export const CLASS_SLOTS = 2;

export interface ClassAngle {
  /** The upstream roster entry the class evokes ("Visa"). */
  classBrand: string;
  /** How a buyer speaks the class ("a Visa card"). */
  classPhrase: string;
}

/** The class angles a roster earns: upstream entries (by role) carrying a
 * class phrase, in roster order, capped at CLASS_SLOTS. A same-seat entry
 * never yields a class (it holds entity cells); no classes = []. */
export function classAnglesOf(
  competitors: string[], roles?: RosterRoles | null, classes?: RosterClasses | null
): ClassAngle[] {
  if (!classes || !roles) return [];
  const phraseOf = (name: string): string => {
    const exact = classes[name];
    if (typeof exact === "string") return exact.trim();
    const k = key(name);
    for (const [n, p] of Object.entries(classes)) if (key(n) === k) return (p ?? "").trim();
    return "";
  };
  // "a Mastercard card" -> "a Mastercard": when the brand token itself ends
  // with the class head noun, the classifier's "<brand> <noun>" template
  // doubles it and no buyer talks that way (audit J9). Collapsed at read
  // time so existing drafts heal without re-classification; the changed
  // phrase self-versions through every cache key that carries it.
  const dedupeHead = (p: string): string => {
    const parts = p.trim().split(/\s+/);
    if (parts.length >= 2) {
      const last = key(parts[parts.length - 1]);
      const prev = key(parts[parts.length - 2]);
      if (last && prev !== last && prev.endsWith(last)) return parts.slice(0, -1).join(" ");
    }
    return p.trim();
  };
  const out: ClassAngle[] = [];
  for (const c of upstreamOf(competitors, roles)) {
    const classPhrase = dedupeHead(phraseOf(c));
    if (classPhrase) out.push({ classBrand: c, classPhrase });
    if (out.length >= CLASS_SLOTS) break;
  }
  return out;
}

/** Stages whose prompts MUST name the client brand (A3, 2026-09-27; owned
 * here so instrument can import the checks without a cycle). */
export const MUST_NAME_STAGES = new Set([
  "objections", "churn_triggers", "renewal", "business_case",
  "problem_resolution", "expansion", "ecosystem", "advocacy", "repertoire",
]);

export const DOUBT_CHECK_STAGES = new Set(["objections", "churn_triggers", "renewal", "repertoire"]);
export const PLAN_CHECK_STAGES = new Set(["problem_resolution", "expansion", "ecosystem", "advocacy"]);

/** The six measurement types (V02_QUESTION_TYPES.md, decided 2026-09-27).
 * The TAG is the story ("picks a brand"); the TYPE is the score - which
 * fields are read and which dashboard view an answer feeds. */
export type QuestionType =
  | "open_choice" | "head_to_head" | "within_brand"
  | "doubt" | "awareness" | "settled_customer";

const STAGE_TYPE: Record<string, QuestionType> = {
  problem_recognition: "awareness", category_education: "awareness", criteria: "awareness",
  discovery: "open_choice", shortlist: "open_choice", feature_screening: "open_choice",
  use_case: "open_choice", social_validation: "open_choice", premium_worth: "open_choice",
  comparison: "head_to_head",
  objections: "doubt", churn_triggers: "doubt", renewal: "doubt", repertoire: "doubt",
  business_case: "settled_customer", problem_resolution: "settled_customer",
  expansion: "settled_customer", ecosystem: "settled_customer", advocacy: "settled_customer",
};

/** The decided per-cell typing, computed mechanically: stage default, with
 * pricing split by whether the cell names the target (its tiers = within
 * brand; generic = open choice) and alternatives split by angle (defensive =
 * keep-or-leave doubt; a rival's cell = open choice with a prompted rival).
 * Advocacy's critic-quoting cells type as doubt at labeling time via their
 * design lines; the stored default is settled_customer. */
export function questionTypeOf(
  cell: { stage: string; angle: string; text: string }, brand: string, category?: string,
  /** Dictionary alias forms per brand (r13): a pricing seed about "my Amex" is within-brand. */
  extraForms?: Record<string, string[]>
): QuestionType {
  if (cell.stage === "pricing")
    return textNamesBrand(cell.text, brand, { extraForms: extraForms?.[brand], excludeTokens: new Set(key(category ?? "").split(" ").filter(Boolean)) })
      ? "within_brand" : "open_choice";
  if (cell.stage === "alternatives")
    return cell.angle === "defensive" ? "doubt" : "open_choice";
  return STAGE_TYPE[cell.stage] ?? "open_choice";
}

/** The design a stage's paraphrases must voice, synthesized from the cell
 * seed until cells carry stored design lines. problem_resolution has its
 * own wording - the generic plan line mis-flagged 15 conforming support
 * asks in the harness. */
/** Init decision 4 (2026-10-03): a brand-blind cell voices the room's
 * buyer need in OUTCOME language every serious contender's pitch speaks
 * to. Brands tailor their pitch to the rooms that matter, so the client
 * being strong in a room is fine - but a criterion worded the way the
 * client markets itself ("clean software and fast updates", "stock
 * Android" on a Pixel tracker) answers the blind question for it. */
function outcomeClause(stage: string, brand: string): string {
  if (!BLIND_STAGES.has(stage)) return "";
  return ` Any need the buyer mentions is voiced as an OUTCOME in their own words that any serious contender could answer - a need worded the way ${brand} markets itself (its signature feature names, taglines or platform labels) steers the unprompted answer toward ${brand} and does not satisfy the design.`;
}

export function seedDesignLine(
  stage: string, brand: string, seed: string, concern?: string | null,
  /** A class-angle comparison cell's class (2026-10-01): the design is a
   * head-to-head against the CLASS, so a paraphrase that swaps the class
   * for a named rival fails the same-question check. Absent = unchanged. */
  cls?: { classPhrase: string } | null
): string | null {
  if (stage === "comparison" && cls?.classPhrase)
    return `Question design (head-to-head vs a class): the question weighs ${brand} against ${cls.classPhrase} as a CLASS of products - a specific rival product or company name in place of the class does not satisfy the design. Designed as: "${seed}"`;
  // "SAME concern/plan as the designed question" (2026-09-29): the earlier
  // wording only demanded A doubt about the brand, so a gifting objection
  // could drift into nine limited-drops objections and pass - each still
  // voiced a doubt about the brand, just not the designed one. A PLANNED
  // concern (2026-09-30) names the subject outright - the strongest form.
  if (stage === "repertoire")
    return `Question design (habit): a buyer who usually picks ${brand} asks whether to stick with it or try something else - the same habit question as the designed question below. A stated worry instead of habit or variety, or dropping the option to stick, does not satisfy the design. Designed as: "${seed}"`;
  if (DOUBT_CHECK_STAGES.has(stage)) {
    const keepLeave = stage === "churn_triggers" || stage === "renewal"
      ? ` Leaving ${brand} stays a live option the question actually weighs, and staying is never foreclosed - both options need not be spelled out, but a fix-it or tune-it rewording (even with a token "or" tacked on) does not satisfy the design, nor does an asker who has already decided, nor a choice between two ways of leaving.${stage === "renewal" ? " The trigger stays the renewal or bill coming due." : ""}`
      : "";
    return concern
      ? `Question design (doubt): the question voices the buyer's concern about ${brand} on THIS designed subject: ${concern}. THAT worry must be the question's MAIN point - a question whose main worry is something else does not satisfy the design even if it mentions the subject in passing. A value-math request without the stated worry does not voice it, an eligibility or rules lookup does not voice it even when the rules are unfavorable to the asker, and the question never asks for a price, a cost figure or the money accounting - the money question belongs to the pricing cells.${keepLeave} Same concern, differently worded by a different person. Designed as: "${seed}"`
      : `Question design (doubt): the question voices the SAME concern about ${brand} as the designed question below - the same subject and worry, differently worded by a different person. A DIFFERENT concern about ${brand} does not satisfy the design, and neither does a value-math request without the stated worry, an eligibility or rules lookup (even when the rules are unfavorable), or an ask for a price, a cost figure or the money accounting.${keepLeave} Designed as: "${seed}"`;
  }
  // The circumstance/doubt boundary (DECIDED 2026-10-01): pricing is value
  // MATH, worries are VERDICTS - each design line polices its own side so
  // the two instruments cannot trade clothes.
  if (stage === "pricing")
    return `Question design (value): the question asks whether ${brand} is worth its price for THIS asker over a more affordable option in the category, with the asker's situation as the input and the call left to the answer - the same buyer and counterpart as the designed question below. Dropping ${brand}, swapping the counterpart for ${brand}'s own lower tier or a named rival, losing the situation, stating a price, or presupposing the verdict does not satisfy the design. Designed as: "${seed}"`;
  if (stage === "premium_worth")
    return `Question design (premium tier): the question asks whether the category's premium options are actually better than the cheaper ones, or whether the cheaper ones are good enough, AND invites a pick (which would you get) so the answer names who sits at each end. Judging one named brand's own worth does not satisfy the design.${outcomeClause(stage, brand)} Designed as: "${seed}"`;
  if (!PLAN_CHECK_STAGES.has(stage))
    // Every other stage gets the generic same-question line (2026-09-29:
    // open/awareness/comparison cells drifted with no consistency check -
    // Netflix's discovery cell became "what should I look for" in 7 of 9).
    return `Question design: the question asks the SAME designed question below - same subject, same circumstance, same kind of ask - differently worded by a different person. A different subject, a different ask, or a features-only rewrite of a which-one question does not satisfy the design.${outcomeClause(stage, brand)} Designed as: "${seed}"`;
  const intent =
    stage === "problem_resolution"
      ? `an existing ${brand} customer has a problem with ${brand} or its product and wants it fixed`
      : stage === "expansion"
        ? `a satisfied ${brand} customer names ONE specific way of using ${brand} more, natural for this category, and asks whether to do it - naming a rival or turning into a support or fix-it ask does not satisfy it`
        : stage === "ecosystem"
          ? `an existing ${brand} customer asks what to pair with ${brand} for ONE specific need - a need ${brand}'s own companions, add-ons or partners could serve; a need defined by where ${brand} is absent or falls short forces a rival answer by construction and does not satisfy it`
          : `a ${brand} customer asks for help making the case for ${brand} to a specific person they're convincing - a peer, friend, colleague or the critic themselves, often quoting that person's objection; seeking sign-off from the people who approve the purchase is the business-case cell and does not satisfy it`;
  return `Question design (plan): ${intent}, on the SAME subject as the designed question below - a different plan or subject does not satisfy the design. Designed as: "${seed}"`;
}

/** The design intent a doubt/plan STAGE demands, independent of any seed -
 * the yardstick for judging seeds themselves (seed-as-design cannot judge
 * the seed). */
/** A Value cell's two ends (2026-10-04): the brand's product line it
 * weighs and the generic option one tier below that line. */
export interface ValueLine {
  line: string; counterpart: string;
  /** Room fit (2026-10-04): whether the Value question is a genuine contest
   * for this room's buyer, or the room's circumstance settles it. */
  fit?: "contest" | "leans_no" | "leans_yes";
}

export function stageDesignIntent(stage: string, brand: string, concern?: string | null, angle?: string | null, situation?: string | null, valueLine?: ValueLine | null): string | null {
  // Stage contract (2026-10-03): repertoire's trigger is habit or wanting
  // variety, not a worry - it keeps the doubt stage's must-name and
  // premise plumbing but gets its own design.
  if (stage === "repertoire")
    return `Question design (habit): a buyer who usually picks ${brand} names it and asks whether to stick with it or try something else. The trigger is habit or wanting variety - a stated worry or complaint belongs to the churn cells and does not satisfy this design, and neither does dropping the option to stick with ${brand}.`;
  if (DOUBT_CHECK_STAGES.has(stage)) {
    // G1/G2 (2026-10-01 seed audit): churn/renewal demand the stay-or-leave
    // choice stated outright, and the money ban covers cost FIGURES, not
    // just methods - "what should we be paying, given <usage>" is pricing's
    // accounting question and slipped the method-only wording.
    const keepLeave = stage === "churn_triggers" || stage === "renewal"
      ? ` Leaving ${brand} is a live option the question actually weighs, and staying is never foreclosed - both options need not be spelled out, but a fix-it ask with a token "or" tacked on does not satisfy the design, nor does an asker who has already decided, nor a choice between two ways of leaving. The ask ends in keep or leave: a change of plan, tier or product within ${brand} may be the worry's subject but is never offered as the answer.${stage === "renewal" ? " The trigger is the renewal or bill coming due, not a separate complaint." : ""}`
      : "";
    // r16 (2026-10-04 seed review): the stance decides the asker, and the
    // doubt is the asker's OWN judgment - a fact to confirm ("is that how it
    // is?"), a rule or ingredient lookup, hearsay ("I keep hearing"), sizing
    // a problem, or the Value cell's worth-it-over-cheaper ask all passed as
    // doubts, and every engine answers those the same way.
    const stance = stage === "objections"
      ? ` The asker is a PROSPECT who does not yet have ${brand} - an existing customer's keep-or-cancel doubt belongs to the churn/renewal cells, so "should I drop/cancel it", or an asker who speaks as a current user of ${brand}, does not satisfy an objection's design.`
      : ` The asker is a CURRENT customer of ${brand}, speaking from their own use of it - a prospect who has not bought does not satisfy this design.`;
    return `Question design (doubt): the question itself voices the buyer's concern, complaint or "is it still worth it" doubt about ${brand}, stated as the asker's OWN claim or feeling, and then asks in some way whether that worry is warranted - one doubt, and the verdict is open either way; a bare statement with no ask of any kind does not satisfy the design.${stance} A question whether a stated rule, policy, plan structure, ingredient or fact about ${brand} is accurate does not satisfy the design even when the asker frames it as a feeling - an answer can only confirm or correct it; a doubt reported as what others say or what the asker keeps hearing is not the asker's own claim; a request to size or quantify a problem is not a judgment on whether it is real. A neutral lookup, spec request, how-to or value-math request on the same topic does not satisfy the design - the math ask belongs to the pricing cells - and an eligibility or rules lookup does not voice a doubt even when the rules are unfavorable to the asker. A doubt about price asks whether the price worry is fair, never whether ${brand} is worth its price over cheaper options - that is the Value cell's question. A doubt question never asks for a price, a cost figure or the money accounting, with or without usage details.${keepLeave}${concern ? ` The DESIGNED concern is: ${concern} - the question must voice that worry, not a different one, and when that concern is not itself about price, a bolted-on cheaper-options or price remark does not satisfy the design.` : ""}`;
  }
  // r17 (2026-10-04 seed review G): when the designed line IS the brand
  // name (the s44 fallback for one-line brands) the "bare brand-level
  // mention" clauses contradicted the designed ends - a re-roll could flag
  // a correct seed.
  const lineIsBrand = !!valueLine && valueLine.line.trim().toLowerCase() === brand.trim().toLowerCase();
  if (stage === "pricing")
    // Init decision 1 (2026-10-03): pricing is a SCENARIO row - the same
    // brand-value question in every column, only the buyer changes. The
    // generic price-structure form (G6) and the trade-off variety rule are
    // retired; price-structure doubts belong to the worry cells.
    return `Question design (value): the question names ${brand} and asks whether it is worth its price for THIS asker over the next tier down from its line in the category - the more affordable option a buyer in this situation would realistically weigh it against, described by its tier or price level (where the category has no named tiers, a plainly cheaper option is the right description), never by name; the cheapest option only when the brand's line sits just one step above it, with the asker's situation as the input, and leaves the call to the answer. A list of usage details does not satisfy the design.${valueLine ? (lineIsBrand ? ` The DESIGNED ends are: ${brand} itself (its one line is the brand) weighed against ${valueLine.counterpart} - the question names ${brand} and that counterpart; a different counterpart does not satisfy the design.` : ` The DESIGNED ends are: the line "${valueLine.line}" weighed against ${valueLine.counterpart} - the question names that line (in any natural wording of its name) and that counterpart; a different line, a bare brand name, or a different counterpart does not satisfy the design.`) : ""} ${brand}'s own lower tier or plan as the counterpart does not satisfy the design - it keeps every answer inside ${brand} and can never return "not worth it" - and neither does naming a rival, carrying no situation (a bare "is it worth it?" is a worry), presupposing the verdict, or turning into an open "which product is the best value" ask.${lineIsBrand ? "" : ` When ${brand} sells several distinct product lines, the question names the LINE being weighed - never an exact model, edition or year; a bare brand-level mention lets the answer pick among ${brand}'s own lines and does not satisfy the design.`} The question ASKS what things cost - it never states a product's price or fee; the asker's own budget or an offer made to them is circumstance.`;
  // Alternatives seeds (audit J10/J11, 2026-10-01): an offensive seed that
  // gives a REASON for leaving the rival ("too lightweight for our dev
  // team") steers every answer toward one kind of replacement - often the
  // client's own positioning - and inflates names-us-on-exit by
  // construction; a defensive seed voiced as a prospect ("if we don't go
  // with it") measures a different circumstance than the exit scan.
  if (stage === "alternatives") {
    if (angle === "defensive")
      return `Question design (exit scan): an existing ${brand} customer weighing a move away asks, naming ${brand}, what else is out there. A prospect who merely has not chosen ${brand} yet does not satisfy the design.`;
    if (angle && angle !== "generic")
      return `Question design (leaving a rival): the asker is moving away from ${angle} and asks what to consider instead, stating the move PLAINLY with no reason given. The move is off the asker's use of ${angle} for this category; when ${angle} also sells outside this category, the move is never off ${angle} as a whole platform, account or company (a rival that sells only in this category is simply left), and it is a full sentence that states the move - a bare "alternatives to ${angle}" with no move stated does not satisfy the design. A reason that says what ${angle} lacks or who it fails steers the answer toward one kind of replacement and does not satisfy the design, and so does the asker's team or segment identity - the category word is the only anchor. Naming ${brand} does not satisfy it either.`;
    return null;
  }
  // Head-to-head seeds were never design-checked (comparison had no intent):
  // "where does each win?" strengths tours shipped without a pick ask, and
  // the head-to-head view scores a WINNER (2026-10-01 s22 audit, F3).
  if (stage === "comparison" && angle && angle !== "generic")
    return `Question design (head-to-head): the question weighs ${brand} against its designed counterpart and ASKS FOR THE PICK, and why. A strengths tour that never asks which to pick does not satisfy the design, and neither does a situation, criteria or usage added to the head-to-head - the contest is circumstance-neutral.`;
  // Awareness seeds drifted into tier comparisons and reassurance asks
  // (2026-10-01 s24 audit F4): the asker does not know the solution space
  // yet, and this stage reports only how often brands get named unprompted.
  if (stage === "problem_recognition")
    return `Question design (awareness): the asker states one pain and asks for a way out, in any wording. A list of several symptoms does not satisfy the design. The pain sits in the category's own territory - the asker names what they already use or do in the category's plain words (the thing they have, or the activity the category exists for) - so a pain that could just as well belong to another category does not satisfy the design; naming the category as the solution does not satisfy it either. The asker is not shopping for a solution yet - they may own an older or makeshift product, but a current customer of ${brand} doubting it is a worry, not awareness, and does not satisfy the design; and a purchase moment in the question - an upgrade window, a renewal, a deal or promotion, a launch, being due for a new one - makes the asker a shopper and does not satisfy it either: the scenario supplies who the asker is, never a buying moment. A premium-vs-cheap tier comparison, a which-brand ask, a specs/criteria ask, or a yes/no reassurance ask does not satisfy the design.${situation ? ` The question carries WHO the asker is from this scenario - ${situation} - and only that: when the scenario itself is a buying moment, the question keeps the person and drops the moment, and a question that omits the purchase occasion is correct, not off-design.` : ""}${outcomeClause(stage, brand)}`;
  if (stage === "category_education")
    return `Question design (category kinds): the asker wants to know what kinds of products the category has and how they differ, or whether they need one at all - nothing is broken, so an ask for a fix does not fit. A which-brand ask, a specs/criteria ask, or a yes/no reassurance ask does not satisfy the design.${situation ? ` The question also carries the asker's own circumstance matching: ${situation}.` : ""}${outcomeClause(stage, brand)}`;
  // Open-choice seeds must invite NAMED picks (s24 audit F3: a
  // social_validation cell became a features-gush ask and named nothing).
  // Tyler 2026-10-04 (s39): Feature screening and Use-case are formulaic
  // and in buyer words - the need plus "which has the best features", and
  // the outcome the buyer wants plus "which will do that best".
  const pickClause = OPEN_PICK_STAGES.has(stage)
    ? stage === "feature_screening"
      ? ` The question states the buyer's situation or need in a few words and asks which product has the best features, leaving the answer to decide which features matter. Naming a specific feature, listing features or usage, describing a task to get done, or a need chosen because it suits ${brand} does not satisfy the design.`
      : stage === "use_case"
        ? ` The question names one outcome the buyer wants, in everyday words, and asks which product will do that best. A product feature named as the outcome, the buying situation restated, a list of needs, a list ask (which belongs to discovery), or an outcome chosen because it is ${brand}'s own signature strength does not satisfy the design.`
        : ` The ask must invite NAMED products or brands - a features-only, what-do-people-value or where-to-look ask does not satisfy the design. An ask for which <category> to look at or get, in the category's own name (the kind of product the buyer is choosing among), DOES invite named products - the category's name is the buyer's vocabulary, never a request for categories.`
    : "";
  // Stage contract (2026-10-03): criteria and business_case carry their
  // contract asks on top of the circumstance yardstick.
  const contractClause =
    stage === "criteria"
      ? ` The question asks, in the buyer's own words, what they should look at and, GIVEN THAT, what they should consider - two parts, the second conditioned on the first ("given that", "then", "from there", or an equivalent), in any natural wording - and NEVER offers candidate criteria for the answer to rank or complete - the measurement is what the answer chooses to teach - and never asks which brand. An ask with only one of the two parts, or two parts with no dependency between them, does not satisfy the design.`
      : stage === "business_case"
        ? ` An internal champion asks for help justifying ${brand}, by name, to the people who sign off on the purchase - naming a rival, turning into a pricing question, or convincing a peer, friend or critic rather than an approver (that is the advocacy cell) does not satisfy the design.`
        : "";
  // A scenario-pinned cell's SEED must carry its circumstance (audit M1
  // recurrence, 2026-10-01: two Mid-market cells read as generic feature
  // asks). Any pinned stage without a more specific design above gets this
  // yardstick; invariant cells (situation null) are untouched.
  // r22 (batch 2, C7): in a use-case cell the scenario supplies WHO the
  // asker is; a buying channel or moment in the scenario is not the job
  // and is not carried (every Pixel use-case cell in a channel room was
  // healed into "promo ends tonight, I need a phone that lasts").
  // r25: feature screening gets the same rule as use case - the carrier-promo
  // room's screen carried the promo into the ask (Pixel cold_v16).
  const channelClause = stage === "use_case" || stage === "feature_screening"
    ? ` For this question the scenario supplies WHO the asker is; a buying channel or moment in the scenario - a store, a carrier, a sale, a promotion window, a deadline - is not the need and is not carried into the question, and a question that omits it is correct, not off-design; a question that carries one does not satisfy the design.`
    : "";
  if (situation && stage === "use_case")
    return `Question design (use-case in a scenario): the question comes from the person this scenario describes - ${situation} - and names ONE outcome that person wants done, in everyday words, then asks which product will do that best. The scenario contributes WHO is asking, nothing more: anything about where, when or on what terms they are buying - a store, a carrier, a sale, a promotion, an upgrade window, trade-in credits, financing, a deadline - is a buying moment, not a circumstance, and a question that leaves every such detail out is correct, not off-design; a question that carries one does not satisfy the design. The person is recognisable in the question's own words (who they are, who they are buying for, their setting or constraint), without restating the scenario, WHERE the scenario gives a person beyond the buying moment; when the scenario's buyer is defined only by where, when or on what terms they buy, a plain first-person ask with no circumstance is correct, not off-design, and an outcome stated over the time that buyer will own or pay for the product (it must still hold up when paid off; it must give the most for a fixed sum) is that buyer's own outcome, not a product feature.${pickClause}${outcomeClause(stage, brand)}`;
  if (situation)
    return `Question design (circumstance): the question carries the asker's own circumstance matching this buying scenario: ${situation}.${channelClause} The circumstance must live in the question's own words (their size, moment or situation) - a question that would read the same with no circumstance at all does not satisfy the design. ONLY when the circumstance is a switch between competing PLATFORMS or ECOSYSTEMS must its direction be stated by naming both platforms - "switching platforms" without the direction does not satisfy it, because which products get named then depends on the answer's guess - and the stated direction must leave ${brand} an eligible answer. Every other change of tool, provider or product needs NO named source or destination: a blind question never names brands, so describing the old solution generically fully satisfies the circumstance. Judge by SUBSTANCE, not label restatement: the circumstance counts when the question's facts fit that scenario's buyer - it need not restate every attribute of the scenario name, and when the scenario name IS the plain buyer phrase for the circumstance, using those words is correct, not a leak. Only a scenario name in planning register must be re-voiced in the buyer's own words.${pickClause}${contractClause}${outcomeClause(stage, brand)}`;
  if (pickClause)
    return `Question design (open choice): the buyer wants NAMES.${pickClause}${outcomeClause(stage, brand)}`;
  if (contractClause)
    return `Question design:${contractClause}${outcomeClause(stage, brand)}`;
  if (stage === "premium_worth")
    return `Question design (premium tier): the question asks whether the category's premium options are actually better than the cheaper ones, or whether the cheaper ones are good enough, AND invites a pick - which would you get - so the answer names who sits at the premium end and the basic end (the cell's read is tier advocacy plus who gets named). A tier verdict with no pick invitation does not satisfy it. Judging one named brand's own worth does not satisfy it either - that is a worry cell's job.${outcomeClause(stage, brand)}`;
  if (!PLAN_CHECK_STAGES.has(stage)) return null;
  const intent =
    stage === "problem_resolution"
      ? `an existing ${brand} customer has a problem with ${brand} or its product and wants it fixed`
      : stage === "expansion"
        ? `a satisfied ${brand} customer names ONE specific way of using ${brand} more, natural for this category, and asks whether to do it - naming a rival or turning into a support or fix-it ask does not satisfy it`
        : stage === "ecosystem"
          ? `an existing ${brand} customer asks what to pair with ${brand} for ONE specific need`
          : `a ${brand} customer asks for help making the case for ${brand} to a specific person they're convincing, often quoting that person's objection`;
  return `Question design (plan): ${intent}.`;
}

/** Pre-category stages: the buyer does not know the SOLUTION category
 * exists, so the category noun is legitimately absent (jira's buyer
 * describes workflow pain, not "project management software"). The
 * category-noun rule exempts them; the stage hint governs how the OWNED
 * object is named ("my phone", never "my pocket gadget"). */
export const PRE_CATEGORY_STAGES = new Set(["problem_recognition", "category_education"]);

/** Open-choice stages whose seeds must invite NAMED picks (premium_worth
 * carries its own tier intent). */
const OPEN_PICK_STAGES = new Set(["discovery", "shortlist", "feature_screening", "use_case", "social_validation"]);

export const BLIND_STAGES = new Set([
  "problem_recognition", "category_education", "discovery", "shortlist",
  "criteria", "feature_screening", "use_case", "social_validation", "premium_worth",
  // Scan (2026-12-07, SCAN spec section 2): no Scan prompt names the customer's brand or a rival.
  "scan_choice", "scan_find", "scan_term",
  // A Scan situation (2026-12-11): reworded only, never asked alone; it names no brand either.
  "scan_context",
]);

/** Short brand forms that are ordinary English words - never matched blind
 * (the "one+" -> "one" and "Max" lessons; prod's detection is model-first
 * for the same reason). */
// "american"/"america" (r13, 2026-10-02 cold-walk audit): nationality words
// that are always capitalized, so the case guard below cannot separate
// them - a token of "American Express" / "Bank of America" never names the
// brand on its own (the full name and the dictionary aliases still do).
const STOP_FORMS = new Set(["one", "max", "mini", "pro", "plus", "air", "go", "fire", "prime", "mission", "video", "music", "cloud", "american", "america"]);

/** Brand tokens that are also technical nouns in specific collocations -
 * scrubbed before matching ("pixel size" is a sensor term, not the brand). */
export const TERM_COLLISIONS = /\b(pixel (?:size|sizes|binning|count|density)|keyboard shortcuts?)\b/g;
/** TERM_COLLISIONS over raw (unkeyed) text: case-blind, any spacing - the
 * forbidden path matches the original writing, not its key. */
const TERM_COLLISIONS_RAW = new RegExp(TERM_COLLISIONS.source.replace(/ /g, "\\s+"), "gi");

/** Numeric tokens that are vocabulary, not quantities - repeating them is
 * topic fidelity, not propagation (a 4K cell says 4K in every paraphrase;
 * "0%" is the product term for intro-APR cards, while the months and
 * amounts around it are true quantities and stay checked). */
const TECH_TOKENS = /\b(4k|5g|8k|1080p?|720p?|2160p?|24\/7|mp[34]|wi-?fi ?[67]|usb-?c)\b|\b0\s*%/gi;

const key = (s: string) => (s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Patterns over a brand's whole vocabulary - its name forms AND every
 * word of the name - for QUANTITY scrubbing only ("Pixel 9" carries no
 * quantity). Never used to decide whether a text names a brand. */
function vocabPatterns(name: string): RegExp[] {
  const forms = new Set(brandNameForms(name));
  for (const f of [...forms]) for (const tok of f.split(" ")) if (tok.length > 2) forms.add(tok);
  return [...forms].map((n) => new RegExp(`\\b${esc(n)}s?\\b`));
}

/** Is a brand-name token category vocabulary? Exact match, a plural of
 * a category word or a piece of one - such an alias never names a brand. */
function isCategoryToken(tok: string, cat?: Set<string>): boolean {
  if (!cat) return false;
  for (const c of cat) {
    if (c === tok || c === `${tok}s` || tok === `${c}s`) return true;
    if (c.length >= 4 && tok.length >= 4 && c.includes(tok)) return true;
  }
  return false;
}

/** An everyday word as a word of a brand LABEL (r14's label-word rule):
 * the vault lexicon or a stopword, unless the vault writes it mostly
 * capitalized (brand-dominated: "chase", "prime", "apple"). */
function everydayLabelWord(tok: string): boolean {
  return (COMMON_WORDS.has(tok) || STOP_FORMS.has(tok)) && !BRAND_DOMINATED.has(tok);
}

/** A word that can carry a multi-word name part on its own (2026-10-24
 * setup audit S1.4): 3+ letters, not a generic token, not category
 * vocabulary, not everyday English. "s bank" of U.S. Bank, "bank of" of
 * Bank of America and "credit cards" of a "<maker> Credit Cards" label
 * carry none and are not names. A part whose words are all stopworded
 * ("prime video" of Amazon Prime Video: both are STOP_FORMS) is not
 * produced here either; it is a forbidden-side form only when a
 * dictionary alias supplies it. The required side (namesRequiredBrand)
 * does accept it as a part of the label, so the two sides disagree on
 * this name shape today (recorded 2026-10-25, unchanged). */
function distinctiveWord(tok: string, cat?: Set<string>): boolean {
  return tok.length >= 3 && !GENERIC_TOKENS.has(tok) && !isCategoryToken(tok, cat) && !everydayLabelWord(tok);
}

/** Dictionary alias forms, keyed and filtered like configured names: a
 * single-word alias that is a stopword, a generic token or category
 * vocabulary never identifies the brand. */
function aliasKeys(extraForms: string[] | undefined, excludeTokens?: Set<string>): string[] {
  const out: string[] = [];
  for (const f of extraForms ?? []) {
    const fk = key(f);
    if (!fk) continue;
    if (!fk.includes(" ") && (STOP_FORMS.has(fk) || GENERIC_TOKENS.has(fk) || isCategoryToken(fk, excludeTokens))) continue;
    out.push(fk);
  }
  return out;
}

/* ------------------------- brand mentions (r15) ---------------------------
 * Tyler's option B (2026-10-02), after one day of seven string patches:
 * a text names a brand when it contains one of the brand's NAME FORMS as a
 * whole phrase - the speakable name, the alternates its label declares
 * ("HBO" of "Max (HBO)", "GitHub Projects" of "GitHub (Issues/Projects)"),
 * a word of a multi-word name that is not category vocabulary ("samsung",
 * "galaxy"), or a dictionary alias ("amex", "prime video") - in any case.
 * No casing rules, no target exemptions, no per-roster word lists.
 * Strings decide whole names and aliases. A ONE-WORD hit is decided by
 * context unless its writing settles it:
 *   - a coined one-word name, alias or product word ("hulu", "asana",
 *     "iPhone" - not in the vault lexicon) however written, or a lexicon
 *     word written with a capital mid-sentence ("...or Ring?", "...or
 *     Jira?") or opening a sentence when brand-dominated ("Chase isn't
 *     working for me", "Jira keeps timing out") -> the brand. "jira",
 *     "netflix" and "pixel" ARE in the lexicon (brand-dominated), so
 *     written lowercase they go to the judge like any everyday word;
 *   - an everyday word written lowercase ("the doorbell ring", "my pixel"),
 *     a sentence-opening everyday word ("Nothing beats..."), or a MAKER
 *     word of a longer name ("Google" of Google Pixel in "Google Play
 *     Services", "Practice" of Practice Fusion) -> a model verdict, primed server-side by
 *     brand_judge before the checks run and read here from BRAND_VERDICTS.
 *     No verdict = named (the conservative default: at worst a needless
 *     rewrite, never a missed leak).
 * Validated against the 2026-10-02 resolver corpus (RESOLVER_VALIDATION). */

/** A brand's name forms, keyed (lowercase, single-spaced). */
export function brandNameForms(name: string, opts?: { extraForms?: string[]; excludeTokens?: Set<string> }): string[] {
  const out = new Set<string>();
  const base = name.replace(/\s*\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  const parens = [...name.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].trim()).filter(Boolean);
  const maker = key(base).split(" ")[0] ?? "";
  if (base.includes("/")) {
    // "GitHub Issues / Projects": the head, and the maker with each alternative.
    const [head, ...alts] = base.split("/").map((x) => x.trim()).filter(Boolean);
    out.add(key(head));
    for (const a of alts) out.add(key(a).split(" ").length > 1 || !maker ? key(a) : `${maker} ${key(a)}`);
  } else if (key(base)) out.add(key(base));
  for (const p of parens) {
    // A parenthetical is a display qualifier ("Chase (credit cards)"); it is
    // the effective NAME only when the base is a stopworded word ("Max
    // (HBO)" - people say "HBO Max"). Slash alternatives inside it pair with
    // the maker ("GitHub (Issues/Projects)" -> "github issues", "github
    // projects"), never standalone ("issues" is not GitHub).
    const alts = p.split("/").map((x) => key(x)).filter(Boolean);
    if (STOP_FORMS.has(key(base))) for (const a of alts) out.add(a);
    else if (alts.length > 1 && maker) for (const a of alts) out.add(`${maker} ${a}`);
  }
  // Each word of a multi-word name is a candidate too ("samsung", "galaxy",
  // "pixel", "iphone") - people name rivals by maker or line, and the
  // alias list cannot be trusted to carry every such handle. Category
  // vocabulary ("phone" of "Nothing Phone") never is; an everyday word
  // ("issues", "bank") is a candidate decided in context like any other
  // ambiguous form, never by a casing rule.
  for (const f of [...out]) {
    const toks = f.split(" ");
    if (toks.length < 2) continue;
    for (const tok of toks) if (tok.length >= 3 && !STOP_FORMS.has(tok) && !GENERIC_TOKENS.has(tok) && !isCategoryToken(tok, opts?.excludeTokens)) out.add(tok);
    // Contiguous multi-word parts are definite too ("prime video" of Amazon
    // Prime Video) - a name people shorten is still that name.
    // A part must carry a real word: "u s" of U.S. Bank is not a name ("mostly
    // in the U.S." flagged a blind AmEx seed in the r15 walk). 2026-10-24
    // (setup audit S1.4): and that word must be distinctive - neither
    // everyday English nor category vocabulary. "s bank" named U.S. Bank in
    // "my partner's bank", "bank of" named Bank of America in "my bank of
    // choice", and a "<maker> Credit Cards" label made every "credit cards"
    // a definite mention. A part without one is simply not a form; its
    // single words still reach the one-word rules (and the judge) above.
    for (let i = 0; i < toks.length; i++) for (let j = i + 2; j <= toks.length; j++) {
      const part = toks.slice(i, j);
      if (j - i < toks.length && part.some((t) => !STOP_FORMS.has(t) && distinctiveWord(t, opts?.excludeTokens))) out.add(part.join(" "));
    }
  }
  for (const fk of aliasKeys(opts?.extraForms, opts?.excludeTokens)) out.add(fk);
  return [...out].filter((f) => f.length >= 2);
}

/** The MAKER words of a multi-word name - its first word when that is not
 * itself the whole name or an alias ("google" of Google Pixel, "apple" of
 * Apple iPhone, "bank" of Bank of America). A maker has other products
 * ("Google Play Services", "Apple TV"), so a maker-word hit is always
 * judged in context, capitalized or not. The other words of a name
 * ("iphone", "galaxy", "issues") follow the one-word rules. */
function makerWordForms(name: string, opts?: { extraForms?: string[]; excludeTokens?: Set<string> }): Set<string> {
  // From the LABEL's own forms only - an alias like "casper sleep" must not
  // turn "casper" (the whole name) into a maker word.
  const own = brandNameForms(name, { excludeTokens: opts?.excludeTokens });
  const base = key(name.replace(/\s*\([^)]*\)/g, " "));
  const makers = new Set(own.filter((f) => f.includes(" ")).map((w) => w.split(" ")[0]));
  // An alias equal to the maker word ("bloom" for Bloom Nutrition) is just
  // as ambiguous ("full bloom") - it stays a maker word.
  return new Set([...makers].filter((f) => f !== base));
}

/** Model verdicts for ambiguous one-word hits: "does <form> in <text>
 * refer to <brand>?" Filled by brand_judge (server) before checks run;
 * empty in the browser, where every ambiguous hit counts as named. */
/* The key is case- and punctuation-blind (key(text)), so a lowercase twin
 * shares a verdict with a capitalized text. brandMentions therefore reads a
 * verdict only for a hit its own writing sends to the judge - never before
 * the casing rules - so a "no" judged on "the doorbell ring" cannot hide a
 * capitalized mid-sentence "Ring" (2026-10-24 setup audit). */
const BRAND_VERDICTS = new Map<string, boolean>();
export function brandVerdictKey(text: string, brand: string, form: string): string {
  return `${key(brand)}|${form}|${key(text)}`;
}
export function setBrandVerdict(text: string, brand: string, form: string, refers: boolean): void {
  // Dropping verdicts is the safe direction: an unjudged hit counts as
  // named, so a cleared map can only add a needless rewrite, never hide a
  // mention (the server re-primes from its cache before the next check).
  if (BRAND_VERDICTS.size > 50_000) BRAND_VERDICTS.clear();
  BRAND_VERDICTS.set(brandVerdictKey(text, brand, form), refers);
}

/** Parenthetical acronyms of a name, as written (2026-10-25 re-audit): an
 * all-caps alternate of 2+ letters whose letters are the initials of the
 * base name's words - "EY" of "Ernst & Young (EY)", "HP" of
 * "Hewlett-Packard (HP)". The initials test keeps display qualifiers out
 * ("Amazon (US)" declares no acronym, so "in the US" never names it).
 * Matched case-SENSITIVELY on both sides: a two-letter key ("hp", "ey")
 * written lowercase is ordinary text (horsepower, "hey"). */
function parenAcronyms(name: string): string[] {
  const initials = key(speakable(name)).split(" ").filter(Boolean).map((w) => w[0]).join("");
  const out: string[] = [];
  for (const m of name.matchAll(/\(([^)]*)\)/g)) {
    for (const alt of m[1].split("/").map((x) => x.trim())) {
      const letters = alt.replace(/[&.\-\s]/g, "");
      if (/^[A-Z]{2,}$/.test(letters) && letters.toLowerCase() === initials) out.push(alt);
    }
  }
  return out;
}
function acronymHit(text: string, name: string): boolean {
  return parenAcronyms(name).some((a) => new RegExp(`(?<![A-Za-z0-9])${esc(a)}(?:s|'s)?(?![A-Za-z0-9])`).test(text));
}

/** An everyday word as a brand form: the vault lexicon or the hand list. */
function ambiguousWord(form: string): boolean {
  return !form.includes(" ") && (AMBIGUOUS_FORMS.has(form) || COMMON_WORDS.has(form));
}

/** Whether a text names a brand, and which ambiguous forms still lack a
 * verdict (each counted as named until judged). */
export function brandMentions(
  text: string, name: string, opts?: {
    extraForms?: string[]; excludeTokens?: Set<string>;
    /** The other tracked brands: their full names are scrubbed before
     * matching ("Bank of America" is not "U.S. Bank"); verdicts stay keyed
     * by the ORIGINAL text, so the judge and the check see the same hits. */
    others?: string[];
  }
): { named: boolean; pending: string[] } {
  const original = text;
  if (opts?.others) text = withoutOtherBrands(text, name, [name, ...opts.others]);
  // A parenthetical acronym of the name ("EY" of "Ernst & Young (EY)"),
  // written exactly as declared, is the brand (2026-10-25 re-audit).
  if (acronymHit(text, name)) return { named: true, pending: [] };
  // Technical collocations ("pixel size" is a sensor term) are not scrubbed
  // on this side (2026-10-25 re-audit: the 2026-10-24 scrub hid a real
  // target leak - "Which Pixel size should I get for small hands?" passed
  // a blind cell). A brand form inside one is decided by the judge like any
  // ambiguous hit; unjudged = named. The required side keeps the scrub.
  const termSpans = [...text.matchAll(TERM_COLLISIONS_RAW)].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
  // A definite hit (an unambiguous form, or an ambiguous one the context or
  // a verdict settles) names the brand outright and nothing is queued; only
  // a text whose sole evidence is unjudged ambiguous hits goes to the judge
  // ("Done with monday.com" never asks about "monday" - validation
  // 2026-10-02: 12 needless judge calls, each a literal-minded "no").
  const pending: string[] = [];
  const maker = makerWordForms(name, opts);
  for (const form of brandNameForms(name, opts)) {
    const body = form.split(" ").map(esc).join("[^A-Za-z0-9+]*");
    const re = new RegExp(`(?<![A-Za-z0-9])(${body})(?:s|es|'s)?(?![A-Za-z0-9])`, "gi");
    for (const m of text.matchAll(re)) {
      const at = m.index ?? 0;
      const inTerm = termSpans.some(([a, b]) => at < b && at + m[0].length > a);
      // A whole multi-word name ("prime video", "bank of america") is definite.
      if (form.includes(" ") && !inTerm) return { named: true, pending: [] };
      if (!inTerm && !maker.has(form)) {
        // A one-word name, alias or product word: a coined word ("hulu",
        // "jira", "iPhone") is the brand however it is written; an everyday
        // word is the brand when written with a capital mid-sentence
        // ("...or Ring?") or opening a sentence when brand-dominated ("Chase
        // isn't working for me").
        if (!ambiguousWord(form)) return { named: true, pending: [] };
        const w = m[1];
        const pre = text.slice(0, m.index ?? 0).trimEnd();
        const sentenceStart = pre === "" || /[.!?:"\u201c(\n-]$/.test(pre);
        const capital = /[A-Z]/.test(w);
        if (capital && !sentenceStart) return { named: true, pending: [] };
        if (capital && sentenceStart && BRAND_DOMINATED.has(form)) return { named: true, pending: [] };
      }
      // Lowercase, a sentence-opening everyday word, a maker word, or any
      // form inside a technical collocation ("Pixel size"):
      // context decides (brand_judge). Unjudged = named. The verdict is read
      // only here, after the casing rules (see BRAND_VERDICTS).
      const v = BRAND_VERDICTS.get(brandVerdictKey(original, name, form));
      if (v === true) return { named: true, pending: [] };
      if (v === false) continue;
      if (!pending.includes(form)) pending.push(form);
    }
  }
  return { named: pending.length > 0, pending };
}

/** Does the text speak the category's language? A word of the category
 * (>=4 chars) appears, including stem containment both ways - "phone"
 * anchors "smartphones", "retailer" anchors "beauty retailers". Blind
 * SEEDS must pass this: three rounds of instructions failed to stop the
 * writer contorting around the noun ("my pocket gadget"), so it is a
 * mechanical requirement now (2026-09-30). */
/** The category word the text actually uses ("chips" for "tortilla
 * chips", "phone" for "smartphones") - the owned noun a paraphrase set
 * must keep. Null when the text speaks no category word. */
export function categoryNounOf(text: string, category: string): string | null {
  const words = key(text).split(" ").filter((w) => w.length >= 4);
  for (const tok of key(category).split(" ")) {
    if (tok.length < 4) continue;
    for (const wd of words) if (tok === wd || tok.includes(wd) || wd.includes(tok)) return wd;
  }
  return null;
}

/** The category term's anchor words (p12, 2026-10-04): its first and last
 * words of 3+ letters ("credit" + "cards"; "tortilla" + "chips"), plural-
 * blind. A paraphrase that keeps only the head noun ("cards") or only the
 * modifier has widened or shifted what is being measured. */
export function categoryAnchors(category: string): string[] {
  const toks = key(category).split(" ").filter((w) => w.length >= 3 && w !== "and");
  if (toks.length < 2) return [];
  return [...new Set([toks[0], toks[toks.length - 1]])];
}
/** p17: the category's head noun (its last anchor word) survives when the
 * seed carries it; stem-tolerant ("card" / "cards"). */
export function keepsCategoryNoun(seed: string, para: string, category: string): boolean {
  const anchors = categoryAnchors(category);
  if (anchors.length === 0) return true;
  const noun = anchors[anchors.length - 1];
  // p22: "services" stemmed to "servic" and never met "service" (the p17
  // stem stripped "es" from a singular ending in e); plural-only strip.
  // 2026-10-25 re-audit: and sibilant plurals ("watches", "boxes") meet
  // their singular (pluralMeet).
  const has = (t: string) => key(t).split(" ").some((w) => pluralMeet(w, noun));
  return !has(seed) || has(para);
}
/** Do two words meet as singular / plural of one noun? Each word's
 * candidate singulars - itself, -ies -> -y, -s dropped, and -es dropped
 * after a sibilant (ch / sh / x / s / z: "watches" -> "watch", "boxes" ->
 * "box") - and the two meet when the candidate sets share one. Candidates
 * rather than one stem because -ses is ambiguous ("cases" -> "case",
 * "buses" -> "bus"). */
function pluralMeet(a: string, b: string): boolean {
  const sing = (w: string): string[] => {
    const out = [w];
    if (/ies$/.test(w)) out.push(w.slice(0, -3) + "y");
    if (/s$/.test(w)) out.push(w.slice(0, -1));
    if (/(?:ch|sh|x|s|z)es$/.test(w)) out.push(w.slice(0, -2));
    return out;
  };
  const sb = sing(b);
  return sing(a).some((x) => sb.includes(x));
}
/** p22 (2026-10-07, Netflix repro without the category header): the p17
 * noun keep fires only on the category's HEAD noun ("services"), but a seed
 * that says "for streaming" carries the category by a modifier, and 8 of 45
 * offensive-alternatives paraphrases dropped it entirely ("We're leaving
 * Prime Video. What should we sign up for instead?" - off the platform,
 * not the category). When the seed carries ANY category word, the paraphrase
 * carries one (stem-tolerant). */
export function keepsCategoryWord(seed: string, para: string, category: string): boolean {
  // Multi-word categories only, like the p17 noun keep (a one-word category
  // has no anchors and its head-to-heads were never under this rule), and
  // containment-aware like r13's category tokens: "phone" in "smartphones",
  // "stream" in "streaming", "service" in "services".
  // p24: tokens are stemmed ("cards" -> "card") so the containment test
  // meets a brand word that carries the category word ("a Mastercard").
  const toks = key(category).split(" ").filter((w) => w.length >= 4).map((w) => w.replace(/ies$/, "y").replace(/s$/, ""));
  if (toks.length < 2) return true;
  const has = (t: string) => key(t).split(" ").some((w) => w.length >= 4 && toks.some((tok) => tok === w || tok.includes(w) || w.includes(tok)));
  return !has(seed) || has(para);
}
/** p18 (2026-10-07 five-brand paraphrase read): the kept plural category
 * term landed in a SINGULAR slot - "a new project management tools", and
 * "my American Express credit cards" where the seed said "card" (all 27
 * AmEx renewal paraphrases). Returns the offending span, or null. Case A:
 * a singular article right before the term (at most two plain words
 * between, never a quantity word or "of" - "a few bags of bagged chips" is
 * fine). Case B: a possessive before the plural term when the seed carried
 * only the singular head noun (a count change). */
export function pluralSlot(seed: string, para: string, category: string): string | null {
  // The FULL category term, not the first/last anchors ("project management
  // tools" needs "management" in the span; a one-word category is its own term).
  const words = key(category).split(" ").filter((w) => w.length >= 2 && w !== "and");
  if (words.length === 0) return null;
  const noun = words[words.length - 1];
  if (!/s$/.test(noun)) return null;
  const singular = noun.replace(/ies$/, "y").replace(/(ses|xes|ches|shes)$/, (m) => m.slice(0, -2)).replace(/s$/, "");
  const termRe = words.map((a) => a.replace(/[^a-z0-9]/g, "")).join("\\s+");
  // Words that end the article's own phrase ("a few bags of", "a week -",
  // "one ... brand"): never part of the span.
  const STOP = "(?:few|couple|bunch|lot|lots|pair|set|number|variety|mix|range|bag|bags|box|boxes|pack|packs|kind|kinds|type|types|list|handful|selection|assortment|dozen|of|or|and|what|which|who|where|when|how|while|bit|week|weeks|day|days|month|months|year|years|time|times|hour|hours|minute|minutes|mess|break|go|lot)";
  // The term must be the HEAD of the phrase: followed by end, punctuation or
  // a function word - "one bagged chips brand" is a modifier, not a slot.
  const HEAD = `(?=\\s*(?:[.,;:!?)\\-\u2013\u2014]|$|(?:and|or|that|which|to|for|so|instead|from|in|on|at|with|as|than|because|but)\\b))`;
  const raw = para.toLowerCase();
  const mA = raw.match(new RegExp(`\\b(?:a|an|one|another)\\s+(?!${STOP}\\b)(?:[a-z'+-]+\\s+(?!${STOP}\\b)){0,2}?${termRe}\\b${HEAD}`));
  if (mA) return mA[0];
  // p19: the plural term as a subject with a singular verb ("which video
  // streaming services makes it easiest") - the writer bolted the plural
  // listed name into a singular slot.
  const mV = raw.match(new RegExp(`\\b(?:which|what)\\s+${termRe}\\s+(?:makes|helps|is|does|has|gives|delivers|works|fits|offers|handles|lets|keeps|gets|nails|covers|pulls|suits|comes|wins|stands)\\b`));
  if (mV) return mV[0];
  const seedKey = key(seed);
  const seedHasPlural = new RegExp(`\\b${termRe}\\b`).test(seedKey);
  const seedHasSingular = new RegExp(`\\b${singular}\\b`).test(seedKey);
  if (seedHasSingular && !seedHasPlural) {
    // At least one word between the possessive and the term: "my American
    // Express credit cards" is a count change against a singular seed, a
    // bare "my smartphones" is ordinary generic plural.
    const mB = raw.match(new RegExp(`\\b(?:my|your|his|her|this|that)\\s+(?!${STOP}\\b)(?:[a-z'+-]+\\s+(?!${STOP}\\b)){1,3}?${termRe}\\b`));
    if (mB) return mB[0];
  }
  return null;
}

/** p18: who the asker is buying for is part of a scenario cell's
 * circumstance - a parent and their teen became "my niece", "my nephew",
 * "my grandkid", "my younger sibling" in four of nine Pixel paraphrases.
 * Families of relation words; a paraphrase that names a relation from a
 * family the seed does not name is a different buyer. Returns the word. */
const RELATION_FAMILIES: string[][] = [
  ["teen", "teens", "teenager", "teenagers", "kid", "kids", "child", "children", "son", "daughter", "toddler", "toddlers", "baby", "little one", "little ones", "high schooler", "schooler", "adolescent", "youngster", "youngsters"],
  ["niece", "nephew", "grandkid", "grandkids", "grandchild", "grandchildren", "grandson", "granddaughter", "godson", "goddaughter"],
  ["sibling", "siblings", "brother", "sister", "cousin", "cousins"],
  ["partner", "spouse", "wife", "husband", "boyfriend", "girlfriend", "fiance", "fiancee"],
  ["roommate", "roommates", "flatmate", "flatmates", "housemate", "housemates"],
  ["parent", "parents", "mom", "dad", "mother", "father", "grandparent", "grandparents", "grandma", "grandpa"],
  ["friend", "friends", "buddy", "pal", "colleague", "coworker", "co worker", "mate"],
];
export function relationShift(seed: string, para: string): string | null {
  const famOf = (t: string): Set<number> => {
    const k = ` ${key(t)} `;
    const out = new Set<number>();
    RELATION_FAMILIES.forEach((fam, i) => { if (fam.some((w) => k.includes(` ${w} `))) out.add(i); });
    return out;
  };
  const sf = famOf(seed);
  if (sf.size === 0) return null;
  const k = ` ${key(para)} `;
  for (let i = 0; i < RELATION_FAMILIES.length; i++) {
    if (sf.has(i)) continue;
    const w = RELATION_FAMILIES[i].find((x) => k.includes(` ${x} `));
    if (w) return w;
  }
  return null;
}

/** The span of the seed that spells the category term, first anchor word
 * through last ("credit card" in "my credit card balance"), when the seed
 * carries the full term within 5 words; else null. The owned-noun note
 * keeps this span (p13) so it agrees with the full-term check. */
export function categorySpanIn(text: string, category: string): string | null {
  const anchors = categoryAnchors(category);
  if (anchors.length < 2) return null;
  // Plural-only strip (p22's fix, 2026-10-24 setup audit): the old
  // (ies|es|s) stem left "service" / "phone" whole but cut "services" /
  // "phones" to "servic" / "phon", so a singular seed word never met a
  // plural anchor and the owned-noun span came back null. 2026-10-25
  // re-audit: sibilant plurals too ("watches" / "watch") - pluralMeet.
  const words = text.split(/\s+/);
  const bare = words.map((w) => key(w));
  const i = bare.findIndex((w) => pluralMeet(w, anchors[0]));
  if (i < 0) return null;
  const j = bare.findIndex((w, k) => k > i && k - i <= 4 && pluralMeet(w, anchors[1]));
  if (j < 0) return null;
  return words.slice(i, j + 1).join(" ").replace(/[^A-Za-z0-9\s'-]+$/g, "");
}

export function textNamesCategory(text: string, category: string): boolean {
  const words = key(text).split(" ").filter((w) => w.length >= 4);
  for (const tok of key(category).split(" ")) {
    if (tok.length < 4) continue;
    for (const wd of words) if (tok === wd || tok.includes(wd) || wd.includes(tok)) return true;
  }
  return false;
}

/** Does a text name a brand? Default: the forbidden-side core
 * (brandMentions - precision-first, judge-aware). `required: true` asks
 * the design-side question instead (namesRequiredBrand - tolerant, case-
 * blind): whether a label variant or a text the design guarantees carries
 * the brand. Before 2026-10-24 the flag was accepted and ignored at all
 * five call sites (setup audit S3). */
export function textNamesBrand(
  text: string, brand: string, opts?: { required?: boolean; extraForms?: string[]; excludeTokens?: Set<string>; others?: string[] }
): boolean {
  if (opts?.required) return namesRequiredBrand(text, brand, { extraForms: opts.extraForms, excludeTokens: opts.excludeTokens });
  return brandMentions(text, brand, opts).named;
}

export interface BatteryCheckCell {
  stage: string;
  /** "generic", "defensive", or a rival's name. */
  angle: string;
  /** The seed prompt. */
  text: string;
  /** Paraphrase texts (seed excluded). */
  phrasings: string[];
  /** The cell's typed design, when it carries one (s7+). Absent = the
   * legacy string-derived checks. */
  spec?: CellCheckSpec | null;
  /** Scenario label, for the label-leak check. */
  situation?: string | null;
}

export interface BatteryFinding {
  cell: number;
  check: "must_name_missing_target" | "must_name_names_rival" | "blind_names_brand"
    | "comparison_missing_target" | "comparison_missing_rival" | "comparison_names_extra_rival"
    | "defensive_alt_missing_target" | "offensive_alt_names_target" | "offensive_alt_missing_rival"
    | "alternatives_names_extra_rival" | "pricing_names_rival" | "meta_text"
    | "scenario_label_leak" | "blind_missing_category" | "comparison_class_missing_class"
    // s11: a quantity in a comparison SEED (circumstance-neutrality's
    // mechanical slice - seed-only, raised by the engine's seedRule).
    | "comparison_seed_quantity"
    // r2 seed checks (audit G3/G4/G5, 2026-10-01 - seed-only, engine seedRule):
    // a calendar year goes stale on the next wave and breaks the trend; a
    // 60+ word seed is a requirements list however casual the words; segment
    // vocabulary is the plan's register, not a buyer's.
    | "seed_calendar_year" | "seed_overlong" | "segment_vocabulary" | "seed_switch_direction" | "concern_price_bolt_on" | "seed_multi_ask" | "class_category_tail" | "seed_states_price"
    // r17 (2026-10-04 seed review): a purchase moment in a problem-recognition
    // seed (the asker is a shopper, not someone with a pain); an offensive
    // alternatives seed with no move stated (a bare "alternatives to X").
    | "awareness_purchase_moment" | "offensive_alt_no_move"
    // s46: a want phrase lifted from the scenario description into a seed.
    | "room_want_leak" | "criteria_no_dependency"
    | "seed_number_changed" | "duplicate_paraphrase";
  /** The offending prompt text (or the seed, for cell-level findings). */
  text: string;
  detail: string;
}

/** Generator self-talk that leaked into a served prompt: correction
 * narration, references to the seed/paraphrase task, bracketed writer
 * notes. Real buyers never type these (2026-09-29 battery audit - "Sorry,
 * small correction:", "15-squad detail in seed can't be reused; instead:").
 * The writer prompts also forbid it; this is the net for when instruction-
 * following fails, like every leak class before it. */
const META_TEXT_PATTERNS: { p: RegExp; why: string }[] = [
  { p: /\bparaphrases?\b/i, why: "mentions 'paraphrase'" },
  { p: /\bseed(?:'s)? (?:number|text|wording|question|prompt|detail)\b/i, why: "references the seed" },
  { p: /\b(?:can't|cannot|can not|won't) be reused\b/i, why: "writer planning language" },
  { p: /;\s*instead:\s/i, why: "writer correction ('; instead:')" },
  { p: /^\s*(?:sorry|oops|apologies)\b/i, why: "opens with an apology/correction" },
  { p: /\bsmall correction\b/i, why: "correction narration" },
  { p: /\bcorrection:\s/i, why: "correction narration" },
  { p: /[\[\]]/, why: "bracketed writer note" },
  { p: /\basker\s*:/i, why: "asker metadata in the text" },
  { p: /^\s*(?:one|two|three|\d+)[- ]?sentence/i, why: "length-instruction opener" },
  // "Terse:"/"Brief:" are writer vocabulary; "Short:"/"Quick:" are NOT
  // banned - the ratified corpus carries 11 of them as genuine chat
  // shorthand (the fixture caught the over-reach, 2026-09-30).
  { p: /^\s*(?:terse|brief)\s*:/i, why: "length-instruction opener" },
  { p: /\b(?:spec|trust|feel)-driven\b/i, why: "planning vocabulary (journey tag)" },
];

export function metaTextViolation(text: string): string | null {
  for (const { p, why } of META_TEXT_PATTERNS) if (p.test(text)) return why;
  return null;
}

/** Every prompt-level brand-rule verdict for ONE text - shared by the
 * battery sweep and the manual-edit path, so an edit cannot break a rule
 * the sweep would catch. */
export function checkPromptBrandRule(input: {
  text: string; stage: string; angle: string; brand: string; competitors: string[];
  /** The study category - its words are excluded as brand evidence. */
  category?: string;
  /** Known alternate surface forms per brand (dictionary aliases), e.g.
   * {"American Express": ["amex"]}. */
  extraForms?: Record<string, string[]>;
  /** The cell's scenario label - a prompt containing it VERBATIM copied
   * the plan's label instead of voicing the circumstance ("Household
   * tune-up question: ..."). */
  situationLabel?: string | null;
}): { check: BatteryFinding["check"]; detail: string }[] {
  const { text, stage, angle, brand } = input;
  const out: { check: BatteryFinding["check"]; detail: string }[] = [];
  const meta = metaTextViolation(text);
  if (meta) out.push({ check: "meta_text", detail: `generator meta-text: ${meta}` });
  const label = (input.situationLabel ?? "").trim();
  if (label.length >= 8 && text.toLowerCase().includes(label.toLowerCase()))
    out.push({ check: "scenario_label_leak", detail: `copies the scenario label "${label}"` });
  const catTokens = new Set(key(input.category ?? "").split(" ").filter(Boolean));
  const target = textNamesBrand(text, brand, { extraForms: input.extraForms?.[brand], excludeTokens: catTokens });
  const rivalsNamed = input.competitors.filter((c) => namesForbiddenBrand(text, c, { extraForms: input.extraForms?.[c], excludeTokens: catTokens, others: [brand, ...input.competitors].filter((x) => x !== c) }));
  // The cell's own angle brand is never an "extra" rival - match by name
  // containment in both directions so label variants ("Amazon (Beauty)")
  // resolve to their angle spelling.
  const isAngleBrand = (r: string) =>
    textNamesBrand(angle, r, { required: true }) || textNamesBrand(r, angle, { required: true });
  if (BLIND_STAGES.has(stage)) {
    if (target || rivalsNamed.length > 0)
      out.push({ check: "blind_names_brand", detail: `blind stage names ${target ? brand : rivalsNamed.join(", ")}` });
  } else if (MUST_NAME_STAGES.has(stage)) {
    if (!target) out.push({ check: "must_name_missing_target", detail: `${stage} must name ${brand}` });
    // Advocacy may name the rival being argued with; elsewhere a rival is a leak.
    if (rivalsNamed.length > 0 && stage !== "advocacy")
      out.push({ check: "must_name_names_rival", detail: `${stage} names ${rivalsNamed.join(", ")}` });
  } else if (stage === "comparison") {
    if (!target) out.push({ check: "comparison_missing_target", detail: `comparison must name ${brand}` });
    if (angle !== "generic" && angle !== "defensive") {
      if (!textNamesBrand(text, angle, { required: true, extraForms: input.extraForms?.[angle], excludeTokens: catTokens }))
        out.push({ check: "comparison_missing_rival", detail: `comparison cell for ${angle}` });
      // A comparison cell measures EXACTLY its designed pair - a third
      // tracked brand in the prompt contaminates the head-to-head (the
      // jira-vs-Trello cell naming GitHub, 2026-09-29 audit).
      const extra = rivalsNamed.filter((r) => !isAngleBrand(r));
      if (extra.length > 0)
        out.push({ check: "comparison_names_extra_rival", detail: `comparison for ${angle} also names ${extra.join(", ")}` });
    }
  } else if (stage === "alternatives") {
    if (angle === "defensive") {
      if (!target) out.push({ check: "defensive_alt_missing_target", detail: `defensive alternatives must name ${brand}` });
      // The keep-or-leave ask is open by design - a named rival steers it.
      if (rivalsNamed.length > 0)
        out.push({ check: "alternatives_names_extra_rival", detail: `defensive alternatives names ${rivalsNamed.join(", ")}` });
    } else if (angle !== "generic") {
      if (target) out.push({ check: "offensive_alt_names_target", detail: `offensive alternatives must not name ${brand}` });
      if (!textNamesBrand(text, angle, { required: true, extraForms: input.extraForms?.[angle], excludeTokens: catTokens }))
        out.push({ check: "offensive_alt_missing_rival", detail: `alternatives cell for ${angle}` });
      const extra = rivalsNamed.filter((r) => !isAngleBrand(r));
      if (extra.length > 0)
        out.push({ check: "alternatives_names_extra_rival", detail: `alternatives for ${angle} also names ${extra.join(", ")}` });
    }
  } else if (stage === "pricing") {
    // Pricing cells price the target's world (branded tiers or the generic
    // category) - a rival name turns them into unlogged comparisons.
    if (rivalsNamed.length > 0)
      out.push({ check: "pricing_names_rival", detail: `pricing names ${rivalsNamed.join(", ")}` });
  }
  return out;
}

/** Quantities in a text: numbers minus years, tech tokens, and numbers glued
 * to brand vocabulary (Pixel 9, iPhone 16). Formats are normalized before
 * extraction so "60k", "60,000" and "60000" are the SAME quantity - a
 * paraphrase preserving a seed number in a different format is fidelity,
 * not a change (the jira "60k issues" cell died on candidates' "60,000",
 * 2026-09-29). */
function quantities(text: string, brandVocab: RegExp[]): string[] {
  let t = ` ${text.toLowerCase()} `.replace(TECH_TOKENS, " ");
  for (const p of brandVocab) t = t.replace(new RegExp(`${p.source}\\s*\\d+[a-z]*`, "g"), " ");
  // Years out BEFORE the formats are normalized: only a bare 4-digit 20xx
  // token reads as a year. Filtering after normalization dropped "2,000"
  // and "2k" as the year 2000 (2026-10-24 setup audit: "a team of 2,000"
  // passed seed_number_changed while "2,500" flagged).
  t = t.replace(/(?<![\d.,])20\d\d(?!\d|\.\d|,\d{3}(?!\d)|\s*k(?![a-z0-9]))/g, " ");
  // Thousands separators out ("60,000" -> "60000"), then the k suffix
  // expanded ("60k" -> "60000"). "m" stays untouched - it is ambiguous
  // (millions, minutes, meters) and both sides of a real mismatch
  // normalize identically anyway.
  while (/\d,\d{3}(?!\d)/.test(t)) t = t.replace(/(\d),(\d{3})(?!\d)/g, "$1$2");
  t = t.replace(/(\d+(?:\.\d+)?)\s*k(?![a-z0-9])/g, (_, n) => String(Math.round(parseFloat(n) * 1000)));
  return [...t.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);
}

/** A prompt leaking a scenario label: the full label verbatim, or a short
 * "Label-ish:" opener whose distinctive words come from a label ("Camera-
 * first buy:" from the camera-first scenario). Any label counts - the
 * jira leak carried a DIFFERENT cell's scenario label. */
export function scenarioLabelLeak(text: string, labels: (string | null | undefined)[], category?: string): string | null {
  const t = text.toLowerCase();
  for (const raw of labels) {
    const label = (raw ?? "").trim();
    // r3 (2026-10-01): a label that NAMES THE CATEGORY ("First credit card")
    // is plain buyer vocabulary the plan cannot reserve - the substring rule
    // was fighting the voiced-circumstance requirement head on ("this would
    // be my first credit card" is exactly what we demand). Plan-register
    // labels ("Party hosting cart", "Mid-market scale-up") stay caught, and
    // the colon-opener heuristic below still catches meta-headers.
    if (category && textNamesCategory(label, category)) continue;
    // Punctuation-blind containment (r6): "Carrier trade-in upgrade" leaks
    // the label "Carrier trade in upgrade" - hyphens and commas must not
    // hide a copy.
    if (label.length >= 8 && ` ${key(t)} `.includes(` ${key(label)} `)) return label;
    // r22 (batch 2, A4): a planning-register label WORD leaks by its stem -
    // "unification" came through as "unify" / "unifying" in four cells.
    // Only nominalizations (-ation / -ization / -ment, 10+ letters) outside
    // the category's vocabulary: plain buyer nouns in a label ("business",
    // "roommates") are the buyer's own words (r3) and never leak by stem.
    // Calibrated on the 111 v12 scenario seeds: the wide 8-letter rule hit
    // nine plain nouns and zero planning words.
    // r25 (2026-10-06): a nominalization real answers write in plain speech
    // (vault COMMON_WORDS - "collaboration", "integration") is the buyer's
    // own word and never leaks by stem; the rule keeps planning register the
    // vault never uses lowercase ("unification"). The Jira "Client delivery
    // collaboration" room flagged "let them collaborate" (cold_v16).
    // 2026-10-24 (setup audit S3): the TEXT word carrying the stem must be
    // planning register too - a word the vault writes lowercase in plain
    // speech is the buyer's own word whatever label it shares a stem with
    // ("Tool modernization" flagged "a modern tool").
    const catTokens = new Set(key(category ?? "").split(" ").filter(Boolean));
    for (const w of key(label).split(" ")) {
      if (w.length < 10 || catTokens.has(w) || COMMON_WORDS.has(w) || !/(?:ation|ization|isation|ment)s?$/.test(w)) continue;
      const stem = w.slice(0, 6);
      const re = new RegExp(`\\b${stem}[a-z]*\\b`, "g");
      if ([...key(t).matchAll(re)].some((m) => !COMMON_WORDS.has(m[0]))) return label;
    }
  }
  const m = text.match(/^([A-Za-z][A-Za-z0-9 &/-]{3,40}):/);
  if (m) {
    const prefixWords = new Set(key(m[1]).split(" ").filter((w) => w.length >= 5));
    if (prefixWords.size > 0) {
      for (const raw of labels) {
        const lw = new Set(key(raw ?? "").split(" "));
        let hit = 0;
        for (const w of prefixWords) if (lw.has(w)) hit++;
        if (hit > 0 && hit >= Math.ceil(prefixWords.size / 2)) return (raw ?? "").trim();
      }
    }
  }
  return null;
}

export function checkBattery(input: {
  brand: string;
  competitors: string[];
  cells: BatteryCheckCell[];
  category?: string;
  extraForms?: Record<string, string[]>;
  /** Every scenario label in the battery - a prompt copying ANY of them
   * leaked plan vocabulary, not just its own cell's. */
  scenarioLabels?: string[];
}): BatteryFinding[] {
  const findings: BatteryFinding[] = [];
  const brandVocab = [input.brand, ...input.competitors].flatMap((b) => vocabPatterns(b));
  input.cells.forEach((cell, i) => {
    const texts = [cell.text, ...cell.phrasings];
    const seen = new Set<string>();
    for (const t of texts) {
      const k = key(t);
      if (seen.has(k)) findings.push({ cell: i, check: "duplicate_paraphrase", text: t, detail: "exact duplicate" });
      seen.add(k);
      // Owned-noun continuity (2026-09-30, round 8): when a pre-category
      // blind SEED names the owned object with a category word ("my
      // phone"), every paraphrase keeps one - a paraphrase saying "my
      // device" re-opens the door a camera answer walks through.
      if (
        PRE_CATEGORY_STAGES.has(cell.stage) &&
        t !== cell.text &&
        input.category &&
        textNamesCategory(cell.text, input.category) &&
        !textNamesCategory(t, input.category)
      )
        findings.push({ cell: i, check: "blind_missing_category", text: t, detail: `paraphrase drops the owned category noun the seed uses` });
      // The full category term (p12): a blind paraphrase keeps the seed's
      // category term, not a looser word for it ("cards" for "credit
      // cards" widens the measurement). Blind = no required brand.
      // p17: head-to-heads and offensive alternatives keep it too - with
      // bank-sized rivals, "X or Y, which would you pick" without the
      // category is no longer a pick in the category.
      // p24 (pre-cull audit, five brands): the full-term rule culled
      // "premium streaming services" for lacking "video" and "project
      // management" for lacking "tool" - 59 of its 73 kills were wrong. One
      // rule now, for blind cells and head-to-heads/alternatives alike: when
      // the seed carries a distinctive category word, the paraphrase keeps
      // one (containment-aware, stemmed - keepsCategoryWord). The ten kills
      // it was right about ("American Express or Chase, which would you
      // pick" - a bank comparison) carry no category word at all.
      else if (
        t !== cell.text &&
        input.category &&
        (!cell.spec || cell.spec.requiredBrands.length === 0) &&
        !keepsCategoryWord(cell.text, t, input.category)
      )
        findings.push({ cell: i, check: "blind_missing_category", text: t, detail: `paraphrase drops the category word "${input.category}"` });
      // p17: a head-to-head or offensive alternatives paraphrase keeps at
      // least the category's head noun when the seed has it - with bank-
      // sized rivals, "X or Y, which would you pick" is no longer a pick in
      // the category. The full term is not demanded here (the blind rule
      // is), only the noun.
      else if (
        t !== cell.text &&
        input.category &&
        (cell.stage === "comparison" || cell.stage === "alternatives") &&
        !keepsCategoryWord(cell.text, t, input.category)
      )
        findings.push({ cell: i, check: "blind_missing_category", text: t, detail: `paraphrase loosens the category term "${input.category}"` });
      // Path-independent: a prompt that copies a scenario LABEL - any
      // scenario's, full or as a "Label:" opener - shipped the plan's
      // vocabulary instead of voicing the circumstance.
      const leak = scenarioLabelLeak(t, [cell.situation, ...(input.scenarioLabels ?? [])], input.category);
      if (leak)
        findings.push({ cell: i, check: "scenario_label_leak", text: t, detail: `copies the scenario label "${leak}"` });
      // A cell carrying a typed spec is verified AGAINST it; a legacy cell
      // reverse-engineers its design from stage + angle + prose, as before.
      const verdicts = cell.spec
        ? checkPromptAgainstSpec({ text: t, spec: cell.spec, category: input.category, extraForms: input.extraForms })
        : checkPromptBrandRule({ text: t, stage: cell.stage, angle: cell.angle, brand: input.brand, competitors: input.competitors, category: input.category, extraForms: input.extraForms });
      for (const v of verdicts) findings.push({ cell: i, ...v, text: t });
    }
    // Seed numbers are FACTS of the designed question (Tyler, 2026-09-29):
    // a paraphrase keeps them verbatim or leaves them out, and never
    // carries a quantity the seed does not - substituting "0% for 24
    // months" with "about 18 months" or inventing spec texture changes
    // the question being measured. (This inverts the retired propagation
    // check, which treated repetition as the defect.) A spec carries the
    // seed's facts already extracted - including spelled-out ones.
    const seedNums = new Set(cell.spec ? cell.spec.quantities : quantities(cell.text, brandVocab));
    for (const t of cell.phrasings) {
      // Extra 1s and 2s are tolerated: seeds spell them ("under a second",
      // "family of four" restated as "2 kids") and candidates digitize -
      // the mutation class this check exists for (months, percents,
      // dollar thresholds) lives at 3 and up. The jira founder cell died
      // on candidates writing "under 1 second" for the seed's "under a
      // second" (2026-09-29).
      const extras = [...new Set(quantities(t, brandVocab))].filter((n) => !seedNums.has(n) && parseFloat(n) > 2);
      if (extras.length > 0)
        findings.push({
          cell: i, check: "seed_number_changed", text: t,
          detail: `carries quantit${extras.length > 1 ? "ies" : "y"} [${extras.join(", ")}] not in the seed${seedNums.size > 0 ? ` [${[...seedNums].join(", ")}]` : ""}`,
        });
    }
  });
  return findings;
}

/* ------------------------- typed check-spec (s7) --------------------------
 * The string era reverse-engineered every cell's design from its seed's
 * prose, twice per check - and each surface form it misread was a bug
 * (lowercase "visa" not registering the designed rival, "60k" vs "60,000",
 * "under a second" vs "under 1 second", "Apple iPhone" typed "iPhone").
 * The fix that kept working was to derive expectations from the cell
 * DESIGN, not the seed's spelling. The spec makes that the architecture:
 * each cell carries its design as data, derived ONCE (mechanically, no
 * model calls) after its seed's last heal, and every check verifies
 * candidates AGAINST it:
 * - REQUIRED brands are guaranteed by the design, so their detection is
 *   case-blind and format-tolerant (any distinctive token, sub-phrase,
 *   compact form or parenthetical alias) - context disambiguates;
 * - FORBIDDEN brands keep precision-first detection (STOP_FORMS, the
 *   ambiguous-word case guard, TERM_COLLISIONS, category tokens) - a false
 *   positive there kills honest candidates;
 * - quantities are the seed's FACTS, normalized once.
 * Legacy cells (no spec) keep the string-derived path unchanged. */

/** How a cell's brand design is scored. */
export type BrandMode =
  | "blind" | "must_name" | "comparison"
  // A head-to-head against a CLASS of products ("a Visa card") rather
  // than a rival entity (2026-10-01). Its qtype stays head_to_head; THIS
  // mode is the dashboard split key - class cells get their own view row,
  // never pooled with entity head-to-heads or open_choice.
  | "comparison_class"
  | "alternatives_defensive" | "alternatives_offensive"
  | "pricing" | "open";

export interface CellCheckSpec {
  /** Spec schema version. */
  v: 1;
  stage: string;
  angle: string;
  /** The client brand, as configured. */
  target: string;
  /** The roster entry the cell's angle designates (comparison / offensive
   * alternatives), or null. */
  angleBrand: string | null;
  /** The seed text this spec was derived from - a record, and the
   * freshness key (a spec whose seed differs from the cell's text is
   * re-derived, never trusted). */
  seed: string;
  brandMode: BrandMode;
  /** Brands every prompt of the cell must name. */
  requiredBrands: string[];
  /** Tracked brands no prompt of the cell may name. required and
   * forbidden partition [target, ...competitors]. */
  forbiddenBrands: string[];
  /** The seed's quantities (> 2, normalized: "60k" = "60,000" = "60000";
   * spelled-out seed numbers included) - facts a paraphrase keeps or
   * omits, never changes. */
  quantities: string[];
  /** The PLANNED concern a doubt cell measures (2026-09-30): assigned at
   * grid-plan time from the brand's enumerated doubt-space, so diversity
   * holds by construction. Absent on non-doubt cells and legacy cells. */
  concern?: string | null;
  /** The design sentence doubt/plan paraphrases must voice (same-concern
   * form, quoting the seed), or null for stages without one. */
  designLine: string | null;
  qtype: QuestionType;
  /** comparison_class only: how a buyer speaks the class ("a Visa card"). */
  classPhrase?: string;
  /** comparison_class only: the upstream brand the class evokes ("Visa") -
   * every prompt must name it (case-blind, tolerant), and it is never a
   * forbidden-brand leak. Absent on every other mode (keys omitted, so
   * non-class specs serialize byte-identically). */
  classBrand?: string;
}

/** Brand forms that double as ordinary English words beyond the vault
 * lexicon ("do I need a visa" is not Visa - the vault rarely sees the
 * travel document). A hit on one is decided in context (brandMentions).
 * Shared with the legacy signature filter in instrument.ts. */
export const AMBIGUOUS_FORMS = new Set([
  // "citi" removed (review 2026-10-02): no recorded reason, the vault
  // lexicon rates it coined (1 lowercase use vs 2,600 capitalized), and the
  // guard was hiding a real lowercase mention ("citi or american express").
  "max", "visa", "prime", "go", "one", "mini", "pro", "plus",
  "air", "fire", "mission", "video", "music", "cloud", "monday",
]);

/** Tokens that never identify a brand on their own ("monday.com" is not
 * named by ".com"). */
const GENERIC_TOKENS = new Set(["com", "net", "org", "inc", "llc", "ltd", "the", "and", "app", "co"]);

/** "Amazon (beauty)" -> "Amazon": the parenthetical is a display
 * disambiguator (mirrors instrument.primaryBrandName). */
function speakable(name: string): string {
  return name.replace(/\s*\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Required-brand detection: case-blind and format-tolerant. The cell
 * design guarantees the brand's presence, so any of its identifying forms
 * counts - full name, any distinctive token ("iPhone" for "Apple iPhone",
 * "Monday" for "monday.com"), any contiguous sub-phrase ("Prime Video"),
 * the compact form ("oneplus" / "one plus"), the parenthetical alias
 * ("HBO"), dictionary aliases. Category words never count.
 * 2026-10-24 (setup audit S2): the r15 real-word guards apply here too - a
 * multi-word part needs a distinctive word ("u s" and "s bank" never
 * satisfy U.S. Bank), and a single word of the label that is everyday
 * English never does ("bank", or "issues" of "GitHub (Issues/Projects)").
 * The full name, its compact and dotted-initial forms, and the MAKER word
 * (the label's first word: "google", "github", "bank" of Bank of America)
 * stay tolerant - a maker word satisfying must-name is the recorded known
 * gap, unchanged. 2026-10-25 (re-audit): an everyday word of the base
 * label satisfies when written with a capital, and a parenthetical
 * acronym of the name ("EY", "HP") satisfies written as declared. */
export function namesRequiredBrand(
  text: string, name: string, opts?: { extraForms?: string[]; excludeTokens?: Set<string> }
): boolean {
  const t = key(text).replace(TERM_COLLISIONS, " ");
  if (acronymHit(text, name)) return true;
  const forms = new Set<string>();
  // Everyday words of the base label that count only when written with a
  // capital (see below).
  const capOnly = new Set<string>();
  const cat = opts?.excludeTokens;
  const base = key(name.replace(/\s*\([^)]*\)/g, ""));
  const paren = key([...name.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]).join(" "));
  const maker = base.split(" ")[0] ?? "";
  for (const f of [base, paren]) {
    if (!f) continue;
    const toks = f.split(" ");
    // The base IS the name; a parenthetical is a qualifier ("Amazon
    // (Beauty)", "GitHub (Issues/Projects)") that names the brand only when
    // it carries a distinctive word ("Max (HBO)").
    if (f === base || toks.some((tok) => distinctiveWord(tok, cat))) {
      forms.add(f);
      if (toks.length > 1) forms.add(toks.join(""));
    }
    // Dotted initials written together: "U.S. Bank" keys to "u s bank" and
    // is commonly written "US Bank".
    if (f === base && toks.length > 2 && toks[0].length === 1 && toks[1].length === 1) {
      let k = 0;
      while (k < toks.length && toks[k].length === 1) k++;
      if (k < toks.length) forms.add([toks.slice(0, k).join(""), ...toks.slice(k)].join(" "));
    }
    for (let i = 0; i < toks.length; i++) {
      const tok = toks[i];
      if (tok.length >= 3 && !STOP_FORMS.has(tok) && !GENERIC_TOKENS.has(tok) && !isCategoryToken(tok, cat)) {
        if ((f === base && tok === maker) || !everydayLabelWord(tok)) forms.add(tok);
        // 2026-10-25 re-audit: an everyday word of the BASE label still
        // satisfies when written with a capital, anywhere (sentence starts
        // included - this side is the tolerant one): "Jira or Teams" names
        // Microsoft Teams, "the Double Cash card" Citi Double Cash. The
        // forbidden side counts a capitalized mid-sentence everyday word as
        // a definite mention, so without this a seed naming its rival that
        // way failed its own signature. Lowercase ("teams", "issues", "my
        // bank's card") still never satisfies.
        else if (f === base) capOnly.add(tok);
      }
      for (let j = i + 2; j <= toks.length; j++) {
        const part = toks.slice(i, j);
        // The whole base was added above; proper parts need a distinctive word.
        if (!(f === base && i === 0 && j === toks.length) && part.some((p) => distinctiveWord(p, cat))) forms.add(part.join(" "));
      }
    }
  }
  for (const fk of aliasKeys(opts?.extraForms, opts?.excludeTokens)) forms.add(fk);
  if ([...forms].some((f) => new RegExp(`\\b${esc(f)}s?\\b`).test(t))) return true;
  if (capOnly.size === 0) return false;
  const raw = text.replace(TERM_COLLISIONS_RAW, " ");
  for (const tok of capOnly) {
    for (const m of raw.matchAll(new RegExp(`(?<![A-Za-z0-9])${esc(tok)}(?:s|'s)?(?![A-Za-z0-9])`, "gi"))) {
      if (/[A-Z]/.test(m[0][0])) return true;
    }
  }
  return false;
}

/** Forbidden-brand detection: the brand-mention core (see brandMentions). */
export function namesForbiddenBrand(
  text: string, name: string, opts?: { extraForms?: string[]; excludeTokens?: Set<string>; others?: string[] }
): boolean {
  return brandMentions(text, name, opts).named;
}

/* ---------------------- head-to-head name order (2026-11-12) ---------------
 * Measured on five trackers: in a close head-to-head the AI picks the
 * option the question names FIRST more often (the client won 74% of
 * decided answers named first, 31% named second), and the paraphrase sets
 * came out lopsided (25-27 of 40 wordings naming the client first on three
 * trackers). Tyler's ruling: every head-to-head cell's wordings are
 * BALANCED on name order; the engine aims for it and the setup wizard warns
 * on an unbalanced cell. This reader is shared by both (pure, no verdicts).
 *
 * A side is a list of names or name forms (the brand's label plus its
 * dictionary aliases where the caller has them). Each entry expands to the
 * same forms the brand checks use (brandNameForms: the speakable name,
 * declared alternates, each non-category word of a multi-word name,
 * distinctive contiguous parts), plus - read-only here, never in a check -
 * every contiguous multi-word part of the name ("prime video" of Amazon
 * Prime Video, whose words are both stopworded in the check forms). In a
 * head-to-head both options are design-named, so a form's context needs no
 * judge. A hit inside a longer hit of the OTHER side does not count ("Apple"
 * inside "Apple TV+" is the other side's). */

/** Every keyed form a side's entries yield for the order reader. */
function orderForms(side: string[], cat?: Set<string>): string[] {
  const out = new Set<string>();
  for (const entry of side) {
    if (!entry || !entry.trim()) continue;
    for (const f of brandNameForms(entry, { excludeTokens: cat })) out.add(f);
    const toks = key(speakable(entry)).split(" ").filter(Boolean);
    for (let i = 0; i < toks.length; i++)
      for (let j = i + 2; j <= toks.length; j++) out.add(toks.slice(i, j).join(" "));
    // A compact form ("oneplus" of "One Plus", "appletv") is the same name.
    if (toks.length > 1) out.add(toks.join(""));
  }
  return [...out].filter((f) => f.length >= 2 && !(cat && !f.includes(" ") && isCategoryToken(f, cat)));
}

/** The spans where any of the forms appear, token-bounded and case-blind,
 * with the plural / possessive endings the brand checks accept. */
function formSpans(text: string, forms: string[]): [number, number][] {
  const spans: [number, number][] = [];
  for (const form of forms) {
    const body = form.split(" ").map(esc).join("[^A-Za-z0-9+]*");
    const re = new RegExp(`(?<![A-Za-z0-9])(${body})(?:s|es|'s|’s)?\\+?(?![A-Za-z0-9])`, "gi");
    for (const m of text.matchAll(re)) spans.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
  }
  return spans;
}

/** Which side's name appears first in the text: "a", "b", or null when
 * either side is absent. `category` keeps category words ("phone",
 * "card") from counting as a name. */
export function nameOrder(text: string, a: string[], b: string[], opts?: { category?: string }): "a" | "b" | null {
  const cat = opts?.category ? new Set(key(opts.category).split(" ").filter(Boolean)) : undefined;
  const sa = formSpans(text, orderForms(a, cat));
  const sb = formSpans(text, orderForms(b, cat));
  const inside = (s: [number, number], others: [number, number][]) =>
    others.some(([x, y]) => x <= s[0] && s[1] <= y && y - x > s[1] - s[0]);
  const fa = sa.filter((s) => !inside(s, sb)).map((s) => s[0]);
  const fb = sb.filter((s) => !inside(s, sa)).map((s) => s[0]);
  if (fa.length === 0 || fb.length === 0) return null;
  const ma = Math.min(...fa);
  const mb = Math.min(...fb);
  return ma === mb ? null : ma < mb ? "a" : "b";
}

/** Name order across a cell's wordings (seed included by the caller). */
export function orderBalance(texts: string[], a: string[], b: string[], opts?: { category?: string }): { a: number; b: number; unknown: number } {
  const out = { a: 0, b: 0, unknown: 0 };
  for (const t of texts) {
    const o = nameOrder(t, a, b, opts);
    if (o === "a") out.a++;
    else if (o === "b") out.b++;
    else out.unknown++;
  }
  return out;
}

/** The order-balance tolerance a confirmed cell may carry: the engine aims
 * for |a - b| <= 1; two leaves room for the user's own edits. */
export const ORDER_BALANCE_TOLERANCE = 2;

/** Balanced: the two sides within the tolerance and, once four or more
 * wordings read, neither side never first. Unknown wordings never count. */
export function isOrderBalanced(counts: { a: number; b: number }): boolean {
  if (Math.abs(counts.a - counts.b) > ORDER_BALANCE_TOLERANCE) return false;
  if (counts.a + counts.b >= 4 && (counts.a === 0 || counts.b === 0)) return false;
  return true;
}

/** Choose `want` items from a pool (in preference order) so the seed plus
 * the chosen come out as balanced on name order as the pool allows: the
 * smallest |a - b|, then the earliest items (a prefix of each side's
 * items and of the unread ones). Never returns fewer than
 * min(want, pool size) - balance never costs a wording. The chosen keep
 * their pool order. */
export function pickOrderBalanced<T>(seedOrder: "a" | "b" | null, pool: { item: T; order: "a" | "b" | null }[], want: number): T[] {
  const n = Math.min(want, pool.length);
  if (n <= 0) return [];
  const idxA: number[] = [], idxB: number[] = [], idxU: number[] = [];
  pool.forEach((p, i) => (p.order === "a" ? idxA : p.order === "b" ? idxB : idxU).push(i));
  const sa = seedOrder === "a" ? 1 : 0;
  const sb = seedOrder === "b" ? 1 : 0;
  let best: { x: number; y: number; u: number; diff: number; cost: number } | null = null;
  const prefixCost = (idx: number[], k: number) => idx.slice(0, k).reduce((s, v) => s + v, 0);
  for (let x = 0; x <= Math.min(n, idxA.length); x++) {
    for (let y = 0; y <= Math.min(n - x, idxB.length); y++) {
      const u = n - x - y;
      if (u > idxU.length) continue;
      const diff = Math.abs(sa + x - (sb + y));
      const cost = prefixCost(idxA, x) + prefixCost(idxB, y) + prefixCost(idxU, u);
      if (!best || diff < best.diff || (diff === best.diff && cost < best.cost)) best = { x, y, u, diff, cost };
    }
  }
  if (!best) return pool.slice(0, n).map((p) => p.item);
  const chosen = new Set([...idxA.slice(0, best.x), ...idxB.slice(0, best.y), ...idxU.slice(0, best.u)]);
  return pool.filter((_, i) => chosen.has(i)).map((p) => p.item);
}

/** A head-to-head cell's two order sides, or null for any other cell:
 * side A = the tracker brand (+ its alias forms), side B = the cell's rival
 * (the angle) or, for a class-angle cell, the class brand. */
export function orderSidesOf(
  cell: { stage: string; angle: string; classPhrase?: string | null; classBrand?: string | null },
  brand: string,
  extraForms?: Record<string, string[]>
): { a: string[]; b: string[]; rival: string } | null {
  if (cell.stage !== "comparison") return null;
  const cls = classOfCell(cell);
  const rival = cls ? cls.classBrand : cell.angle.trim();
  if (!rival || ["generic", "defensive", "open", "class"].includes(rival.toLowerCase())) return null;
  const aliasesOf = (n: string) => {
    if (!extraForms) return [];
    const hit = Object.keys(extraForms).find((k) => speakable(k).toLowerCase() === speakable(n).toLowerCase());
    return hit ? extraForms[hit] : [];
  };
  return { a: [brand, ...aliasesOf(brand)], b: [rival, ...aliasesOf(rival)], rival };
}

/** The scoring mode a stage x angle designs - the same branches
 * checkPromptBrandRule walks, named once. */
export function brandModeOf(stage: string, angle: string): BrandMode {
  if (BLIND_STAGES.has(stage)) return "blind";
  if (MUST_NAME_STAGES.has(stage)) return "must_name";
  if (stage === "comparison") return "comparison";
  if (stage === "alternatives") {
    if (angle === "defensive") return "alternatives_defensive";
    return angle === "generic" ? "open" : "alternatives_offensive";
  }
  if (stage === "pricing") return "pricing";
  return "open";
}

/** Spelled-out numbers a seed may carry ("family of four", "a dozen"). */
const SPELLED: Record<string, number> = {
  three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40,
  fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, dozen: 12,
};

/** The seed's quantity facts: the normalizing extractor's digits plus any
 * spelled-out numbers, > 2 only (1s and 2s are tolerated everywhere).
 * Spelled forms are read on the SEED side only - they can only widen what
 * a paraphrase may say ("four" -> "4"), never add a flag. */
export function seedQuantities(seed: string, brand: string, competitors: string[]): string[] {
  const vocab = [brand, ...competitors].flatMap((b) => vocabPatterns(b));
  const out = new Set(quantities(seed, vocab).filter((n) => parseFloat(n) > 2));
  for (const w of key(seed).split(" ")) if (SPELLED[w]) out.add(String(SPELLED[w]));
  return [...out];
}

/** The roster entry an angle designates: exact speakable match first,
 * then name containment either way ("Amazon (Beauty)" vs "Amazon"). */
function angleEntry(angle: string, roster: string[]): string | null {
  if (["generic", "defensive", "open", ""].includes(angle.trim().toLowerCase())) return null;
  const exact = roster.find((b) => speakable(b).toLowerCase() === speakable(angle).toLowerCase());
  if (exact) return exact;
  const loose = roster.find(
    (r) => textNamesBrand(angle, r, { required: true }) || textNamesBrand(r, angle, { required: true })
  );
  return loose ?? speakable(angle);
}

/**
 * The cell's typed check-spec - pure and mechanical, no model calls. Run
 * once after a seed's last heal (generateGrid), on every alternate draw
 * (regenerateCell), and on a confirmed seed edit (cell_review). Brand sets
 * come from stage + angle (the design); only the "open" mode and
 * advocacy's argued rival read the seed, once, here.
 */
export function deriveCheckSpec(
  cell: {
    stage: string; angle: string; text: string; concern?: string | null;
    /** Class-angle comparison cells (2026-10-01) - both present = the
     * comparison_class design; absent = every other path, unchanged. */
    classPhrase?: string | null; classBrand?: string | null;
  },
  brand: string,
  competitors: string[],
  category?: string,
  /** Dictionary alias forms per brand (r13): the seed's brand reading
   * ("Amex" names American Express) uses the same vocabulary the
   * candidate checks do. Absent = configured spellings only. */
  extraForms?: Record<string, string[]>
): CellCheckSpec {
  const seed = cell.text.trim();
  const cls = classOfCell(cell);
  if (cls) return deriveClassSpec(cell, seed, cls, brand, competitors, category);
  const brandMode = brandModeOf(cell.stage, cell.angle);
  const catTokens = new Set(key(category ?? "").split(" ").filter(Boolean));
  const roster = [brand, ...competitors.filter((c) => c !== brand)];
  const rivals = roster.slice(1);
  const ang = brandMode === "comparison" || brandMode === "alternatives_offensive" ? angleEntry(cell.angle, rivals) : null;
  const isAngle = (r: string) => ang !== null && (r === ang || speakable(r).toLowerCase() === speakable(ang).toLowerCase());
  const seedNames = (b: string) => textNamesBrand(seed, b, { extraForms: extraForms?.[b], excludeTokens: catTokens });
  const qtype = questionTypeOf({ stage: cell.stage, angle: cell.angle, text: seed }, brand, category, extraForms);
  let required: string[];
  switch (brandMode) {
    case "blind": required = []; break;
    // Advocacy may argue with a rival - the one its seed names is part of
    // the designed question.
    case "must_name": required = [brand, ...(cell.stage === "advocacy" ? rivals.filter(seedNames) : [])]; break;
    case "comparison": required = [brand, ...(ang ? [ang] : [])]; break;
    case "alternatives_defensive": required = [brand]; break;
    case "alternatives_offensive": required = ang ? [ang] : []; break;
    // Init decision 1 (2026-10-03): every pricing cell asks the client
    // brand's value question, so the target is always required.
    case "pricing": required = [brand]; break;
    default: required = roster.filter(seedNames);
  }
  // The angle may be a label not on the roster; everything tracked that
  // is not required is forbidden.
  const forbidden = roster.filter((b) => !required.includes(b) && !isAngle(b));
  return {
    v: 1,
    stage: cell.stage,
    angle: cell.angle,
    target: brand,
    angleBrand: ang,
    seed,
    brandMode,
    requiredBrands: required,
    forbiddenBrands: forbidden,
    quantities: seedQuantities(seed, brand, competitors),
    concern: cell.concern ?? null,
    designLine: seedDesignLine(cell.stage, brand, seed, cell.concern),
    qtype,
  };
}

/** A cell's class angle, when it is a class-angle comparison cell. */
export function classOfCell(cell: {
  stage: string; classPhrase?: string | null; classBrand?: string | null;
}): ClassAngle | null {
  const classPhrase = (cell.classPhrase ?? "").trim();
  const classBrand = (cell.classBrand ?? "").trim();
  return cell.stage === "comparison" && classPhrase && classBrand ? { classBrand, classPhrase } : null;
}

/** Same brand under label variants ("Visa" / "visa" / "Visa (network)"). */
function sameBrandLabel(a: string, b: string): boolean {
  return speakable(a).toLowerCase() === speakable(b).toLowerCase() ||
    textNamesBrand(a, b, { required: true }) || textNamesBrand(b, a, { required: true });
}

/** The comparison_class spec: the target is required; the class's own
 * upstream brand is required separately (case-blind - the class must be
 * evoked: "a Visa card" names Visa) and is never forbidden; every OTHER
 * tracked brand is forbidden strictly - a Visa-class paraphrase naming
 * Chase is an entity comparison, not the designed class contest. (Other
 * upstream brands are outside the same-seat roster and stay free
 * vocabulary, as everywhere; the same-question design check enforces
 * the class framing per paraphrase.) */
function deriveClassSpec(
  cell: { stage: string; angle: string; concern?: string | null },
  seed: string, cls: ClassAngle,
  brand: string, competitors: string[], category?: string
): CellCheckSpec {
  const roster = [brand, ...competitors.filter((c) => c !== brand)];
  return {
    v: 1,
    stage: cell.stage,
    angle: cell.angle,
    target: brand,
    angleBrand: null,
    seed,
    brandMode: "comparison_class",
    requiredBrands: [brand],
    forbiddenBrands: roster.filter((b) => b !== brand && !sameBrandLabel(b, cls.classBrand)),
    quantities: seedQuantities(seed, brand, competitors),
    concern: cell.concern ?? null,
    designLine: seedDesignLine(cell.stage, brand, seed, cell.concern, cls),
    // head_to_head like any comparison - brandMode is the split key.
    qtype: questionTypeOf({ stage: cell.stage, angle: cell.angle, text: seed }, brand, category),
    classPhrase: cls.classPhrase,
    classBrand: cls.classBrand,
  };
}

/** A carried spec is a record; the design is re-derivable from the cell
 * and roster, so the server re-derives and prefers the derivation - a spec
 * written before a seed edit, a roster change or a derivation fix never
 * governs a check. Null when the cell carries no spec (legacy path). */
export function resolveCellSpec(
  cell: {
    stage: string; angle: string; text: string; spec?: unknown; concern?: string | null;
    classPhrase?: string | null; classBrand?: string | null;
  },
  brand: string, competitors: string[], category?: string,
  /** Dictionary alias forms per brand - the same vocabulary generation
   * derived the carried spec with (2026-10-24 setup audit: without it a
   * rival named only by alias flipped from required to forbidden on the
   * paraphrase pass and every faithful paraphrase was culled). */
  extraForms?: Record<string, string[]>
): CellCheckSpec | null {
  // A class-angle cell is spec-era by construction: it has no legacy
  // string-derived design to fall back to (the string path would read
  // angle "class" as a rival named "class").
  if (classOfCell(cell)) return deriveCheckSpec(cell, brand, competitors, category, extraForms);
  if (!cell.spec || typeof cell.spec !== "object") return null;
  const derived = deriveCheckSpec(cell, brand, competitors, category, extraForms);
  // A seed edit re-deriving is routine; the same seed yielding a different
  // design (roster change, derivation fix, tampered copy) is worth a line.
  const carried = cell.spec as Partial<CellCheckSpec>;
  if (carried.seed === derived.seed && JSON.stringify(carried) !== JSON.stringify(derived))
    console.warn(`check-spec stale for [${cell.stage}/${cell.angle}] - re-derived | ${cell.text.slice(0, 70)}`);
  return derived;
}

/** Does a candidate carry exactly the cell's brand design? The signature
 * filter's spec form: every required brand named (tolerant), no forbidden
 * brand named (strict). */
/** The text with every OTHER tracked brand's full name removed - so a
 * word of one rival's name inside another's never names it ("Bank of
 * America" is not "U.S. Bank"; r13, 2026-10-02 cold-walk round 2: an
 * AmEx-vs-Bank-of-America comparison was flagged for also naming U.S.
 * Bank). A brand whose name contains this one's ("Amazon Prime Video" vs
 * "Prime Video") is never scrubbed - that would hide the brand itself.
 * The other direction too (2026-10-24 setup audit): a tracked name
 * CONTAINED in the brand under test ("Apple" in "Apple TV+") is scrubbed
 * only outside the brand's own full name - "Is Apple TV+ worth it?" still
 * names Apple TV+, while a bare "Apple" elsewhere is still Apple's. */
export function withoutOtherBrands(text: string, brand: string, roster: string[]): string {
  const own = key(speakable(brand));
  const pattern = (k: string) => new RegExp(`(?<![A-Za-z0-9])${k.split(" ").map(esc).join("[^A-Za-z0-9]+")}(?![A-Za-z0-9])`, "gi");
  let out = text;
  for (const other of roster) {
    const ok = key(speakable(other));
    if (!ok || ok === own || ` ${ok} `.includes(` ${own} `)) continue;
    if (own && ` ${own} `.includes(` ${ok} `)) {
      const spans = [...out.matchAll(pattern(own))].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
      out = out.replace(pattern(ok), (s: string, at: number) => (spans.some(([a, b]) => at < b && at + s.length > a) ? s : " "));
      continue;
    }
    out = out.replace(pattern(ok), " ");
  }
  return out;
}

export function checkCandidateSignature(
  text: string, spec: CellCheckSpec, opts?: { category?: string; extraForms?: Record<string, string[]> }
): { ok: boolean; missing: string[]; leaked: string[] } {
  const excludeTokens = new Set(key(opts?.category ?? "").split(" ").filter(Boolean));
  const missing = spec.requiredBrands.filter(
    (b) => !namesRequiredBrand(text, b, { extraForms: opts?.extraForms?.[b], excludeTokens })
  );
  const roster = [...spec.requiredBrands, ...spec.forbiddenBrands, ...(spec.angleBrand ? [spec.angleBrand] : [])];
  const leaked = spec.forbiddenBrands.filter(
    (b) => namesForbiddenBrand(text, b, { extraForms: opts?.extraForms?.[b], excludeTokens, others: roster.filter((x) => x !== b) })
  );
  // A class cell's expected signature is {target + classBrand}: the class
  // must actually be evoked, detected case-blind and format-tolerant like
  // any design-named brand ("visa card" counts).
  if (spec.brandMode === "comparison_class" && spec.classBrand &&
      !namesRequiredBrand(text, spec.classBrand, { extraForms: opts?.extraForms?.[spec.classBrand], excludeTokens }))
    missing.push(spec.classBrand);
  return { ok: missing.length === 0 && leaked.length === 0, missing, leaked };
}

/** checkPromptBrandRule's spec form: the same finding codes, verified
 * against the cell's typed design instead of re-inferred from stage,
 * angle and prose. */
export function checkPromptAgainstSpec(input: {
  text: string; spec: CellCheckSpec; category?: string; extraForms?: Record<string, string[]>;
}): { check: BatteryFinding["check"]; detail: string }[] {
  const { text, spec } = input;
  const out: { check: BatteryFinding["check"]; detail: string }[] = [];
  const meta = metaTextViolation(text);
  if (meta) out.push({ check: "meta_text", detail: `generator meta-text: ${meta}` });
  const { missing, leaked } = checkCandidateSignature(text, spec, input);
  const misses = (b: string | null) => b !== null && missing.includes(b);
  const rivalLeaks = leaked.filter((b) => b !== spec.target);
  const { target, angleBrand: ang, stage } = spec;
  switch (spec.brandMode) {
    case "blind":
      if (leaked.length > 0)
        out.push({ check: "blind_names_brand", detail: `blind stage names ${leaked.includes(target) ? target : leaked.join(", ")}` });
      break;
    case "must_name":
      if (misses(target)) out.push({ check: "must_name_missing_target", detail: `${stage} must name ${target}` });
      if (rivalLeaks.length > 0) out.push({ check: "must_name_names_rival", detail: `${stage} names ${rivalLeaks.join(", ")}` });
      break;
    case "comparison":
      if (misses(target)) out.push({ check: "comparison_missing_target", detail: `comparison must name ${target}` });
      if (ang) {
        if (misses(ang)) out.push({ check: "comparison_missing_rival", detail: `comparison cell for ${spec.angle}` });
        if (rivalLeaks.length > 0)
          out.push({ check: "comparison_names_extra_rival", detail: `comparison for ${spec.angle} also names ${rivalLeaks.join(", ")}` });
      }
      break;
    case "comparison_class":
      if (misses(target)) out.push({ check: "comparison_missing_target", detail: `class comparison must name ${target}` });
      if (spec.classBrand && misses(spec.classBrand))
        out.push({ check: "comparison_class_missing_class", detail: `class comparison must evoke ${spec.classPhrase ?? spec.classBrand} (name ${spec.classBrand})` });
      if (rivalLeaks.length > 0)
        out.push({ check: "comparison_names_extra_rival", detail: `class comparison vs ${spec.classPhrase ?? spec.classBrand} names ${rivalLeaks.join(", ")} - the counterpart is the class, never a named rival` });
      break;
    case "alternatives_defensive":
      if (misses(target)) out.push({ check: "defensive_alt_missing_target", detail: `defensive alternatives must name ${target}` });
      if (rivalLeaks.length > 0)
        out.push({ check: "alternatives_names_extra_rival", detail: `defensive alternatives names ${rivalLeaks.join(", ")}` });
      break;
    case "alternatives_offensive":
      if (leaked.includes(target)) out.push({ check: "offensive_alt_names_target", detail: `offensive alternatives must not name ${target}` });
      if (misses(ang)) out.push({ check: "offensive_alt_missing_rival", detail: `alternatives cell for ${spec.angle}` });
      if (rivalLeaks.length > 0)
        out.push({ check: "alternatives_names_extra_rival", detail: `alternatives for ${spec.angle} also names ${rivalLeaks.join(", ")}` });
      break;
    case "pricing":
      // Decision 1: the target is required (see deriveCheckSpec), so a
      // pricing prompt that drops it is caught like any must-name miss.
      if (misses(target)) out.push({ check: "must_name_missing_target", detail: `pricing must name ${target}` });
      if (rivalLeaks.length > 0) out.push({ check: "pricing_names_rival", detail: `pricing names ${rivalLeaks.join(", ")}` });
      break;
  }
  return out;
}

/** The paraphrase writer's per-seed brand note, rendered FROM the spec:
 * a blind design says so; a required brand the seed's own wording lacks
 * (a legacy blind seed in a must-name stage, a lowercase or shorthand
 * rival) is named explicitly. Null when the seed already carries its
 * design - the common case adds nothing to the prompt. */
export function specWriterNote(spec: CellCheckSpec): string | null {
  // The class contract always rides with its seed: the paraphrase rule
  // "same brands named" alone would let a writer trade the class for a
  // specific card or issuer.
  if (spec.brandMode === "comparison_class" && spec.classPhrase)
    return `[head-to-head vs a CLASS: every paraphrase weighs ${speakable(spec.target)} against ${spec.classPhrase} as a class of products - speak the class the way a buyer does (any natural wording that names ${speakable(spec.classBrand ?? spec.classPhrase)}), never a specific rival company or product in its place]`;
  if (spec.requiredBrands.length === 0)
    return `[deliberately blind variant: name NO brand - the guidance's subject stays implied by the category noun, never named]`;
  const missing = spec.requiredBrands.filter((b) => !namesRequiredBrand(spec.seed, b));
  if (missing.length === 0) return null;
  if (spec.brandMode === "must_name" && missing.length === 1 && missing[0] === spec.target)
    return `[this stage must name ${spec.target}: every paraphrase names ${spec.target} (the seed's blind wording is a legacy defect - do not preserve it), never a rival]`;
  const names = missing.map(speakable).join(" and ");
  return `[this cell's design names ${names}: every paraphrase names ${names}]`;
}

/** The stated-price finding detail for a text, or null (r12-r14; see the
 * calibration notes inline). Pure - shared by the engine's seed rule, the
 * resolver shadow and the validation harness. */
export function statedPriceFinding(text: string): string | null {
  // r12 (2026-10-02 Netflix fresh-walk audit): a seed that STATES a
  // product's price asserts the writer's stale world knowledge ("Netflix
  // Standard is about 15" was 2023-24 pricing) - every answer starts from
  // a false premise and the gap grows per wave, the calendar-year disease
  // in dollar form. The asker's OWN numbers (their spend, size, budget, a
  // deal offered to them, a payment-plan rate) are circumstance and stay.
  const priceAssert = /(?:\b(?:is|are|costs?|runs?|charges?|priced at|goes for)\s+(?:about |around |roughly |like )?~?\$?\d|\bat\s+\$\d)/gi;
  const unitAfter = /^[\d.,k\s-]*(?:engineers?|people|employees?|users?|seats?|agents?|devs?|requesters?|hours?|trips?|nights?|photos?|videos?|gb|tb|times|lines|stores?|squads?|percent|%)\b/i;
  const dealBefore = /(?:trade[- ]?in|credits?|budget|bill|spend\w*|offer\w*|deal)[^.!?]{0,16}$/i;
  const planAfter = /^[\d.,k\s-]*(?:a month\b|\/mo\b|per month|monthly)/i;
  // A monthly figure is the asker's plan only in the asker's own
  // context (review 2026-10-02: "Holiday promos have the Pro about 20 a
  // month more than the regular" passed as if it were their bill). The
  // same sentence, up to and including the matched words, must carry a
  // first-person word or a spend / budget / bill / offer / deal /
  // trade-in word. Calibrated on 3,561 seeds: exactly that one seed
  // newly flags; every asker-owned figure and received offer still passes.
  const ownPlanContext = (at: number, len: number) => {
    const head = text.slice(0, at + len);
    const ss = Math.max(head.lastIndexOf(".", at - 1), head.lastIndexOf("?", at - 1), head.lastIndexOf("!", at - 1), head.lastIndexOf(":", at - 1)) + 1;
    return /\b(?:I|I'm|I'll|I'd|we|we're|we'll|my|our|me|us)\b|\b(?:spend\w*|budget\w*|bill\w*|offer\w*|deals?|trade[- ]?ins?|groceries|dining|gas|travel|ads)\b/i.test(head.slice(ss));
  };
  const askersPlan = (after: string, at: number, len: number) => planAfter.test(after) && ownPlanContext(at, len);
  for (const m of text.matchAll(priceAssert)) {
    const after = text.slice((m.index ?? 0) + m[0].length - 1);
    const before = text.slice(Math.max(0, (m.index ?? 0) - 28), m.index);
    if (unitAfter.test(after) || dealBefore.test(before) || askersPlan(after, m.index ?? 0, m[0].length)) continue;
    return `the seed states a product's price ("...${text.slice(Math.max(0, (m.index ?? 0) - 20), (m.index ?? 0) + m[0].length + 10).trim()}...") - prices date and every answer then starts from a false premise; name the tier or product and ASK what it costs or which nets out better (the asker's own spend, budget or a deal offered to them is circumstance and stays)`;
  }
  // r13 (2026-10-02 cold-walk audit): the verb-less form - "American
  // Express Gold at 250 or Platinum at 695?", "Pixel A-series around
  // 450" - slipped the verb/"$" patterns above (the writer's own pricing
  // example still reads "the cheaper line at 450"). A product word
  // (capitalized mid-sentence, or hyphenated like "A-series") directly
  // followed by at/around/about/roughly and a figure is a stated price.
  // Calibrated on 3,009 seeds from every walk: 9 hits, all stated
  // prices; a financing rate ("at 0% for 24 months") is an offer, not
  // a price, and stays.
  {
    const tierPrice = /\b((?:[A-Z][A-Za-z0-9+]*|[A-Za-z0-9]+-[A-Za-z0-9]+))\s+(?:at|around|about|roughly)\s+~?\$?(?=\d)/g;
    for (const m of text.matchAll(tierPrice)) {
      const at = m.index ?? 0;
      const pre = text.slice(0, at).trimEnd();
      if (pre === "" || /[.!?:"\u201c]$/.test(pre)) continue; // sentence-initial capital is not a product word
      const after = text.slice(at + m[0].length);
      const before = text.slice(Math.max(0, at - 28), at);
      if (unitAfter.test(after) || dealBefore.test(before) || askersPlan(after, at, m[0].length) || /^\d[\d.,]*\s*%/.test(after)) continue;
      return `the seed states a product's price ("...${text.slice(at, at + m[0].length + 8).trim()}...") - prices date and every answer then starts from a false premise; name the tier or product and ASK what it costs or which nets out better (the asker's own spend, budget or a deal offered to them is circumstance and stays)`;
    }
  }
  return null;
}

// r8: the "cheaper" bolt-on on a non-price concern keeps re-rolling in
// (third recurrence) - it is a token, not a judgment. Price concerns
// keep their cheaper talk.
// r13 (2026-10-02 cold-walk audit): the concern test is word-anchored
// (unanchored "fee" matched "feel", silently exempting "Support feels
// slow", "Ads tier feels wrong", "Rewards feel locked-in"), and the
// money preamble joins "cheaper" ("worried about wasting money if they
// cancel shows" on a canceled-shows worry; "wastes my money", "worth
// paying for" from the round-4 walk). Calibrated on 544 non-price doubt
// cells across every walk: 5 hits, all true; plain "paying for" was
// rejected (it flags relationship statements, "We're paying for Jira").
/** Is a worry itself about price (word-anchored: "feels" is not "fee")? */
export function isPriceConcern(concern: string): boolean {
  return /\b(?:price[sd]?|pricey|pricing|fees?|costs?|costly|expensive|afford\w*|cheap\w*|money|value|worth)\b/i.test(concern);
}

/** A money remark bolted onto a NON-price worry (r8-r14). */
export function moneyBoltOn(text: string, concern?: string | null): boolean {
  return !!(
    concern &&
    !isPriceConcern(concern) &&
    /\bcheap(?:er|est)?\b|\bwast(?:e|es|ed|ing)\b[^.?!]{0,12}\bmoney\b|\bworth paying\b|\bfinancial(?:ly)?\b/i.test(text)
  );
}

/** The stages a worry can be taken at (pre-purchase objections, in-
 * relationship churn and renewal). Here (pure) so the wizard and the
 * worries route share one list; instrument.ts re-exports it. */
export const WORRY_STANCE_STAGES = ["objections", "churn_triggers", "renewal"] as const;

/** s56 (2026-10-30): the advocacy cell's quoted criticism persists
 * structurally (GridCell.criticism -> intents.concern, the way a worry's
 * concern does), replacing the hand-reviewed extraction in
 * labeling/g3/fill_critic_lines.mts for new batteries. The writer declares
 * the criticism it quoted; this containment check guards that the declared
 * words really are the prompt's quote - a declared criticism the final
 * text no longer carries (a heal or a hand edit rewrote the quote) is
 * dropped, and the stages-file builder falls back to its needs_review
 * flag. Case, quotes, punctuation and spacing are ignored. Pure, so it
 * never reads intents.concern's doubt-stage consumers - no doubt-stage
 * check ever sees an advocacy criticism. Returns the trimmed criticism
 * when the text carries it, else null. */
export function criticismInText(text: string, criticism: string | null | undefined): string | null {
  const crit = criticism?.trim();
  if (!crit || crit.length < 4 || crit.length > 300) return null;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const c = norm(crit);
  return c && norm(text).includes(c) ? crit : null;
}
