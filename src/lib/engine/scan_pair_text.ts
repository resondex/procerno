/**
 * The prompt texts of one situation and one question that follows it (2026-12-11). Pure, no imports: used by the
 * server (expandScanPairs), the setup screen's preview, and by scripts that build a Scan's prompts outside the app.
 *
 * Prompt 0 is the original situation, the original question and the closing line (when there is one), each joined by
 * one space. Prompt j (j >= 1) is situation wording j, then question wording j when the question has its own wordings
 * (else the original question, word for word), then closing wording j when the closing has its own wordings (else the
 * one closing line, word for word). Wording j of each list is matched one to one: the lists of other wordings must all
 * have the same length as the situation's.
 *
 * To build a full prompt list outside the app: pass the situation, its other wordings (in order), the question, its
 * other wordings (same count, same order) and, optionally, the closing line and its other wordings. The result is
 * exactly what expandScanPairs stores for that family (its seed, then its other wordings) when the inputs are already
 * trimmed and the situation's wordings carry no duplicates; saving through updateScan / createScan with the same
 * situation, situationWordings and question fields reproduces it.
 */
export interface ScanPairTextInput {
  situation: string;
  /** The situation's other wordings, in order. */
  situationWordings: string[];
  question: string;
  /** The question's other wordings, matched one to one with situationWordings; absent or empty = the question is
   * asked word for word after every situation wording. */
  questionWordings?: string[] | null;
  /** A short line after the question, kept word for word (never sent to a writer). */
  closing?: string | null;
  /** The closing line's other wordings, matched one to one with situationWordings; absent or empty = the one closing
   * line on every prompt. */
  closingWordings?: string[] | null;
}

/** The ten (or fewer) prompts, first one first. Throws when a list of other wordings does not match the situation's
 * count, or closing wordings come without a closing line. */
export function scanPairPrompts(input: ScanPairTextInput): string[] {
  const n = input.situationWordings.length;
  const qw = input.questionWordings && input.questionWordings.length > 0 ? input.questionWordings : null;
  const closing = input.closing?.trim() ? input.closing : null;
  const cw = input.closingWordings && input.closingWordings.length > 0 ? input.closingWordings : null;
  if (qw && qw.length !== n) throw new Error(`the question has ${qw.length} other wordings; the situation has ${n}`);
  if (cw && !closing) throw new Error("the closing line's other wordings need the closing line itself");
  if (cw && cw.length !== n) throw new Error(`the closing line has ${cw.length} other wordings; the situation has ${n}`);
  const tail = (j: number) => {
    const q = j === 0 || !qw ? input.question : qw[j - 1];
    const c = j === 0 || !cw ? closing : cw[j - 1];
    return c ? `${q} ${c}` : q;
  };
  return [input.situation, ...input.situationWordings].map((s, j) => `${s} ${tail(j)}`);
}

/** What follows the situation in prompt j (0 = the first prompt): the question (or its wording j) and the closing. */
export function scanPairTail(pair: { question: string; questionWordings?: string[]; closing?: string; closingWordings?: string[] }, j: number): string {
  const q = j > 0 && pair.questionWordings?.length ? pair.questionWordings[j - 1] ?? pair.question : pair.question;
  const c = j > 0 && pair.closingWordings?.length ? pair.closingWordings[j - 1] ?? pair.closing : pair.closing;
  return c ? `${q} ${c}` : q;
}
