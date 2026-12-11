import { z } from "zod";
import { NextResponse } from "next/server";
import { currentEngineIds, ENGINES, getEngine } from "@/lib/engine/providers";
import { SCAN_FAMILIES_MAX, SCAN_PAIR_QUESTIONS_MAX, SCAN_TERM_REPEATS_MAX, SCAN_WORDINGS } from "@/lib/engine/scan_create";

/** The Scan setup body, shared by create (POST /api/scan) and edit (PUT /api/scan/[id]). */
const Kind = z.enum(["scan_choice", "scan_find", "scan_term"]);
const Wording = z.object({
  text: z.string().trim().min(1).max(2000),
  asker: z.string().trim().max(120).nullable().optional(),
  engineText: z.string().trim().max(2000).optional(),
  edited: z.boolean().optional(),
});
const GroupName = z.string().trim().min(1).max(80);
const Rival = z.string().trim().min(1).max(80);
/** Rivals a Scan may name in all (2026-12-11): per-situation rivals add up past the tracker's twelve. */
const SCAN_RIVALS_MAX = 60;
export const Body = z.object({
  setupId: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120).optional(),
  brand: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(120),
  competitors: z.array(Rival).max(SCAN_RIVALS_MAX).default([]),
  /** The rivals for every situation (2026-12-11); read only when a situation carries its own category or rivals. */
  everyRivals: z.array(Rival).max(SCAN_RIVALS_MAX).optional(),
  audience: z.string().trim().max(160).optional(),
  engines: z.array(z.string().trim().min(1).max(80)).min(1).max(ENGINES.length),
  /** null = the product default, 0 = no cap. */
  searchCap: z.number().int().min(0).max(20).nullable(),
  prompts: z
    .array(
      z.object({
        seed: z.string().trim().min(1).max(2000),
        kind: Kind,
        kindSuggested: Kind.nullable().optional(),
        origin: z.enum(["engine", "customer"]),
        repeats: z.number().int().min(1).max(SCAN_TERM_REPEATS_MAX).nullable().optional(),
        wordings: z.array(Wording).max(SCAN_WORDINGS - 1).optional(),
        group: GroupName.nullable().optional(),
        label: z.string().trim().max(60).nullable().optional(),
      })
    )
    .max(SCAN_FAMILIES_MAX)
    .default([]),
  /** Situations with several questions (2026-12-11). The server joins each question to every situation wording. */
  pairs: z
    .array(
      z.object({
        group: GroupName,
        situation: z.string().trim().min(1).max(2000),
        situationWordings: z.array(Wording).max(SCAN_WORDINGS - 1).default([]),
        origin: z.enum(["engine", "customer"]).optional(),
        /** The situation's own category and rivals (2026-12-11), kept on its group. */
        category: z.string().trim().max(120).nullable().optional(),
        rivals: z.array(Rival).max(SCAN_RIVALS_MAX).optional(),
        questions: z
          .array(
            z.object({
              label: z.string().trim().min(1).max(60),
              text: z.string().trim().min(1).max(2000),
              kind: z.enum(["scan_choice", "scan_find"]),
              kindSuggested: Kind.nullable().optional(),
              /** The question's other wordings, matched one to one with the situation's (2026-12-11). Empty texts
               * reach expandScanPairs, which refuses them in a sentence. */
              wordings: z.array(z.string().max(2000)).max(SCAN_WORDINGS - 1).optional(),
              /** A line after the question, kept word for word. */
              closing: z.string().trim().max(500).nullable().optional(),
              /** The closing line's other wordings, matched one to one with the situation's. */
              closingWordings: z.array(z.string().max(500)).max(SCAN_WORDINGS - 1).optional(),
            })
          )
          .min(1)
          .max(SCAN_PAIR_QUESTIONS_MAX),
      })
    )
    .max(SCAN_FAMILIES_MAX)
    .default([]),
  /** Level 1 groups and the level 2 group each is part of, by name. */
  groups: z.array(z.object({ name: GroupName, parent: GroupName.nullable().optional() })).max(SCAN_FAMILIES_MAX).default([]),
  level2: z.array(z.object({ name: GroupName })).max(SCAN_FAMILIES_MAX).default([]),
  assets: z.array(z.object({ name: z.string().trim().min(1).max(160), forms: z.array(z.string().trim().min(1).max(160)).max(20).default([]) })).max(50).default([]),
  ownSites: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
});

export type ScanBody = z.infer<typeof Body>;

/** The checks both routes run after parsing: a refusal (400) or the assistants as current engine ids. */
export function checkScanBody(data: ScanBody): NextResponse | string[] {
  if (data.prompts.length === 0 && data.pairs.length === 0) return NextResponse.json({ error: "add at least one prompt" }, { status: 400 });
  if (data.prompts.some((p) => p.kind === "scan_term" && (p.wordings?.length ?? 0) > 0))
    return NextResponse.json({ error: "a short term is never reworded" }, { status: 400 });
  const engines = currentEngineIds(data.engines.filter((m) => getEngine(m)));
  if (engines.length === 0) return NextResponse.json({ error: "pick at least one assistant" }, { status: 400 });
  return engines;
}
