import { questionTypeOf, QUESTION_TYPE_LABEL } from "@/app/projects/[id]/question_types";

/**
 * The customer name of a setup stage on the Sample screens (client-safe: the Sample page and a Sample category's
 * page both list question types by these names).
 */

/** Stage keys whose customer name differs from their question group's name (both are "What to buy"). */
const STAGE_NAME: Record<string, string> = {
  discovery: "What to buy",
  use_case: "What to buy for one job",
};

/** The customer name of a setup stage, for the question-type lists. */
export function stageName(stage: string): string {
  if (STAGE_NAME[stage]) return STAGE_NAME[stage];
  const pool = questionTypeOf(stage, null);
  return pool ? QUESTION_TYPE_LABEL[pool] : stage;
}
