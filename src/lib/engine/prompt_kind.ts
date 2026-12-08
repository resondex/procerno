import { createHash } from "crypto";
import { tagCosts } from "../cost_log";
import { store } from "../store";
import { openaiClient } from "./providers";
import { PROMPT_KIND_MODEL } from "./models";

/**
 * The kind of a Scan prompt (2026-12-07, SCAN spec section 5): "asks what to get" (scan_choice), "asks where to
 * find" (scan_find) or a short term (scan_term). The person can always change it.
 *
 * Mechanical first (kindByRule, pure): only clear shapes are placed. The rest go to ONE model call per prompt text,
 * cached forever under the rules version and model (suggestPromptKinds). The prompt carries no category or brand
 * example. NOT measured on real prompts yet, and never called by the tests (no spend).
 */

export type PromptKind = "scan_choice" | "scan_find" | "scan_term";
export const PROMPT_KIND_VERSION = "pk1";

const WH_START = /^\s*(?:what|which|where|who|how|why|when|is|are|can|could|should|would|do|does|any|best|top|recommend|suggest|help|point|i\b|i'm|we|my|our)\b/i;
const FIND = /\b(?:where (?:can|could|should|do|would) (?:i|we|one|you) (?:find|get|read|look|turn|see|search)|where to (?:find|look|read|get)|point (?:me|us) (?:to|toward|towards|at)|(?:recommend|suggest) (?:a |some |any )?(?:sources?|places?)|which sources|what sources|who publishes|sources? (?:for|on|of|about|covering|that)|good places? to (?:find|look|read|get|see))\b/i;
const CHOICE = /\b(?:which|what) (?:\w+ ){0,4}(?:should|would|do|could) (?:i|we|you) (?:get|use|buy|choose|pick|go with|consider|look at|try|recommend)\b|\bwhich (?:\w+ ){0,4}(?:is|are) (?:the )?best\b|\bwhat(?:'s| is| are) (?:the )?best\b|\b(?:best|top) (?:\w+ ){0,3}for\b|\brecommend (?:a|an|some|the best)\b/i;

/** The kind a prompt has by its shape alone, or null when the shape does not decide it. */
export function kindByRule(text: string): PromptKind | null {
  const t = text.trim();
  if (!t) return null;
  const words = t.split(/\s+/).length;
  // A few words with no question mark and no question opening is a term typed into a search box.
  if (!t.includes("?") && words <= 5 && !WH_START.test(t)) return "scan_term";
  if (FIND.test(t)) return "scan_find";
  if (CHOICE.test(t)) return "scan_choice";
  return null;
}

const SYSTEM =
  "You sort prompts a person types into an AI assistant into one of three kinds. " +
  "choice: the prompt asks the assistant to name which product, service or provider to get, use or consider. " +
  "find: the prompt asks where to find something to read or consult - sources, never an answer to the topic itself. " +
  "term: a short phrase typed as a search term rather than a question. " +
  "Answer with the kind only, by calling the prompt_kind tool.";

const KIND_OF: Record<string, PromptKind> = { choice: "scan_choice", find: "scan_find", term: "scan_term" };

function verdictKey(text: string): string {
  const h = createHash("sha256").update(text.trim().toLowerCase()).digest("hex").slice(0, 24);
  return `prompt_kind:${PROMPT_KIND_VERSION}:${PROMPT_KIND_MODEL}:${h}`;
}

/** Each prompt's suggested kind: the rule's when it decides, else a cached model verdict (one call per uncached
 * text). A model failure leaves that prompt null (the person picks). SPENDS on uncached texts the rule cannot
 * place. */
export async function suggestPromptKinds(texts: string[]): Promise<(PromptKind | null)[]> {
  const out: (PromptKind | null)[] = texts.map((t) => kindByRule(t));
  const open = texts.map((t, i) => ({ t, i })).filter((x) => out[x.i] === null && x.t.trim());
  if (open.length === 0) return out;
  const cached = await store.cacheGetMany(open.map((x) => verdictKey(x.t)), 100 * 365 * 24 * 3600_000);
  const todo: typeof open = [];
  for (const x of open) {
    const hit = cached.get(verdictKey(x.t));
    if (hit && KIND_OF[hit]) out[x.i] = KIND_OF[hit];
    else todo.push(x);
  }
  if (todo.length === 0 || !PROMPT_KIND_MODEL.startsWith("gpt")) return out;
  tagCosts({ purpose: "setup:prompt_kind" });
  await Promise.all(
    todo.map(async (x) => {
      try {
        const res = await openaiClient().chat.completions.create({
          model: PROMPT_KIND_MODEL,
          max_completion_tokens: 200,
          reasoning_effort: "none",
          messages: [
            { role: "system", content: SYSTEM },
            { role: "user", content: x.t },
          ],
          tools: [
            {
              type: "function",
              function: {
                name: "prompt_kind",
                parameters: {
                  type: "object",
                  additionalProperties: false,
                  properties: { kind: { type: "string", enum: ["choice", "find", "term"] } },
                  required: ["kind"],
                },
              },
            },
          ],
          tool_choice: { type: "function", function: { name: "prompt_kind" } },
        } as never);
        const call = (res as { choices: { message?: { tool_calls?: { function?: { arguments?: string } }[] } }[] })
          .choices[0]?.message?.tool_calls?.[0]?.function?.arguments;
        const kind = call ? (JSON.parse(call) as { kind?: string }).kind : undefined;
        if (kind && KIND_OF[kind]) {
          out[x.i] = KIND_OF[kind];
          await store.cacheSet(verdictKey(x.t), kind);
        }
      } catch (err) {
        console.error("prompt kind suggestion failed:", err);
      }
    })
  );
  return out;
}
