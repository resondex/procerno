/**
 * One AI answer, taken apart - as one standalone HTML page (engine/answer_overlay.ts renders nothing; this draws its
 * record). Switches: Brands named, The pick, Decision rules, Arguments, Sources.
 *
 *   npx tsx scripts/answer_overlay.mts <responseId> [--out <file.html>] [--json]
 *
 * Reads the store the environment points at - the test copy (SQLITE_PATH, DATABASE_URL blank) or, read-only, live
 * (DATABASE_URL). Calls no model (every model key is blanked before the engine loads) and writes NOTHING: every store
 * method that writes is replaced by one that throws before the engine runs. The answer's source ties are computed in
 * memory (the same pure reader the saved row is built with). --json prints the record instead of a page. The page
 * goes to --out, else ./answer_overlay_<first 8 of the id>.html in the current folder.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const k of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "XAI_API_KEY", "PERPLEXITY_API_KEY", "FIREWORKS_API_KEY", "GOOGLE_API_KEY"]) process.env[k] = "";

const args = process.argv.slice(2);
const id = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--out");
const outArg = args.includes("--out") ? args[args.indexOf("--out") + 1] : null;
const asJson = args.includes("--json");
if (!id) {
  console.error("usage: npx tsx scripts/answer_overlay.mts <responseId> [--out <file.html>] [--json]");
  process.exit(2);
}
const outPath = path.resolve(outArg ?? `./answer_overlay_${id.slice(0, 8)}.html`);
for (const bad of ["src", "public"]) {
  if (outPath.startsWith(path.join(ROOT, bad) + path.sep)) {
    console.error(`answer_overlay: refusing to write inside ${bad}/`);
    process.exit(2);
  }
}

const { store } = await import(ROOT + "/src/lib/store/index.ts");
// Nothing is written: every writing method throws (reads are untouched).
const WRITES = /^(set|insert|update|upsert|delete|add|remove|replace|accept|create|cacheSet|cachePurge|cacheDelete|cacheClaim|purge|write|mark|attach|ratify|reopen|confirm|retire|record|log|stage|clear|refresh|note|activate)/;
for (const k of Object.keys(store)) {
  if (typeof (store as Record<string, unknown>)[k] === "function" && WRITES.test(k)) {
    (store as Record<string, unknown>)[k] = () => {
      throw new Error(`answer_overlay: the store write ${k} was attempted - this script writes nothing`);
    };
  }
}
const { answerOverlay, ordinal } = await import(ROOT + "/src/lib/engine/answer_overlay.ts");
const { dataPoolOf } = await import(ROOT + "/src/lib/engine/facts/measure_book.ts");
const { QUESTION_TYPE_LABEL } = await import(ROOT + "/src/app/projects/[id]/question_types.ts");
type Rec = Awaited<ReturnType<typeof answerOverlay>>;

const rec: Rec = await answerOverlay(id);
if (asJson) {
  console.log(JSON.stringify(rec, null, 2));
  process.exit(0);
}

/* ------------------------------- the page ------------------------------- */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const HOW: Record<string, string> = { recommended: "recommended", named: "named only", negative: "named as one to avoid" };

interface Mark {
  start: number;
  end: number;
  open: string;
  /** 0 the deciding sentence (outermost), 1 a rule, 2 an argument, 3 a brand (innermost). */
  layer: number;
}

/** Spans that cross are split at the crossing so every tag nests (never broken markup). */
function untangle(marks: Mark[]): Mark[] {
  const out: Mark[] = [];
  const queue = [...marks].sort((a, b) => a.layer - b.layer || a.start - b.start);
  while (queue.length) {
    const m = queue.shift()!;
    if (m.end <= m.start) continue;
    const cross = out.find((a) => (a.start < m.start && m.start < a.end && a.end < m.end) || (m.start < a.start && a.start < m.end && m.end < a.end));
    if (!cross) {
      out.push(m);
      continue;
    }
    const cut = cross.start < m.start ? cross.end : cross.start;
    queue.unshift({ ...m, end: cut }, { ...m, start: cut });
  }
  return out;
}

function renderText(text: string, marks: Mark[]): string {
  const sorted = untangle(marks).sort((a, b) => a.start - b.start || b.end - a.end || a.layer - b.layer);
  let html = "";
  let pos = 0;
  const stack: Mark[] = [];
  const closeTo = (limit: number) => {
    while (stack.length && stack[stack.length - 1].end <= limit) {
      const top = stack.pop()!;
      html += esc(text.slice(pos, top.end)) + "</span>";
      pos = top.end;
    }
  };
  for (const m of sorted) {
    closeTo(m.start);
    html += esc(text.slice(pos, m.start)) + m.open;
    pos = m.start;
    stack.push(m);
  }
  closeTo(Infinity);
  return html + esc(text.slice(pos));
}

const siteLabel = (s: { site: string; owner: string | null; ownerName: string | null }) =>
  s.owner === "you" ? `${s.site} (your own site)` : s.owner === "rival" ? `${s.site} (${s.ownerName}'s own site)` : s.site;
const chip = (cls: string, text: string, title?: string) => `<span class="chip ${cls}"${title ? ` title="${esc(title)}"` : ""}>${esc(text)}</span>`;
const ruleTo = (r: { choice: string; product: string | null }) => `${r.choice}${r.product && r.product !== r.choice ? `: ${r.product}` : ""}`;

const rows = rec.lines
  .map((l) => {
    const marks: Mark[] = [];
    if (l.quoteSpan) marks.push({ ...l.quoteSpan, open: '<span class="q">', layer: 0 });
    for (const r of l.ruleSpans) marks.push({ start: r.start, end: r.end, open: '<span class="r">', layer: 1 });
    for (const a of l.argSpans) marks.push({ start: a.start, end: a.end, open: '<span class="a">', layer: 2 });
    for (const b of l.brandSpans) marks.push({ start: b.start, end: b.end, open: `<span class="b ${b.framing === "recommended" ? "rec" : b.framing === "negative" ? "neg" : "men"}">`, layer: 3 });
    const chips: string[] = [];
    for (const b of l.chips.brandsFirst) chips.push(chip(`brand${b.framing === "recommended" ? "" : " men"}`, `${b.brandName} - ${b.order === 1 ? "named " : ""}${ordinal(b.order)}, ${HOW[b.framing]}`));
    if (l.chips.pick && rec.pick) chips.push(chip("pick", `The pick: ${rec.pick.name} - this sentence decides it`));
    for (const r of l.chips.rules) {
      const spanned = l.ruleSpans.some((s) => s.ruleIndex === r.ruleIndex);
      const rule = rec.rules[r.ruleIndex];
      chips.push(spanned ? chip("rule", `→ ${ruleTo(r)}`, `If ${rule.condition}`) : chip("rule", `If ${rule.condition} → ${ruleTo(r)}`, "Placed on this line by most of its words; the exact words are not in the line"));
    }
    if (l.sites === null) chips.push(chip("none", "unknown"));
    else if (l.sites.length === 0) chips.push(chip("none", "no source"));
    else for (const s of l.sites) chips.push(chip("src", siteLabel(s)));
    if (l.footer) chips.push(chip("none", "a list of sources"));
    return `    <div class="row${l.footer ? " foot" : ""}"><p class="txt">${renderText(l.text, marks)}</p>
      <div class="meta">${chips.join("")}</div></div>`;
  })
  .join("\n\n");

// Under the answer: what has no place on a line.
const below: string[] = [];
const notFound = rec.brands.filter((b) => b.lines.length === 0);
if (notFound.length)
  below.push(
    `<div class="extra brands-x"><span class="label">Named by the coder but not found in the text</span><div class="meta">${notFound.map((b) => chip(`brand${b.framing === "recommended" ? "" : " men"}`, `${b.name} - ${ordinal(b.order)}, ${HOW[b.framing]}`)).join("")}</div></div>`
  );
if (rec.pick && rec.pick.line === null)
  below.push(`<div class="extra pick-x"><span class="label">The pick</span><div class="meta">${chip("pick", `${rec.pick.name} - its deciding sentence was not found in the text`)}</div></div>`);
const unplaced = rec.rules.map((r, i) => ({ r, i })).filter(({ r }) => r.line === null);
if (unplaced.length)
  below.push(`<div class="extra rules-x"><span class="label">Rules not placed in the text</span><div class="meta">${unplaced.map(({ r }) => chip("rule", `If ${r.condition} → ${ruleTo(r)} - not placed`)).join("")}</div></div>`);
if (rec.args.length)
  below.push(
    `<div class="extra args-x"><span class="label">${rec.argsKind === "topics" ? "Topics" : "Arguments"} made somewhere in this answer</span><div class="meta">${rec.args.map((a) => chip("arg", a.code)).join("")}</div><p class="note">Made somewhere in this answer - position not yet coded. The coder records each ${rec.argsKind === "topics" ? "topic" : "argument"} for the whole answer, not where it is made, so nothing is underlined.</p></div>`
  );

const c = rec.counts;
const yesNo = (b: boolean) => (b ? "Yes" : "No");
const tiles: [string, string][] = [
  [String(c.brandsNamed), `brands named, ${c.brandsRecommended} of them recommended${c.brandsNotFound ? `; ${c.brandsNotFound} not found in the text` : ""}`],
  rec.pick
    ? [esc(rec.pick.name), `the one pick; ${c.pickSentenceSourced === null ? (rec.pick.line === null ? "its deciding sentence was not found in the text" : "whether its deciding sentence has a source is unknown") : c.pickSentenceSourced ? "its deciding sentence has a source" : "its deciding sentence has no source"}`]
    : rec.outcome === null
      ? ["-", "this kind of question asks for no pick"]
      : ["None", rec.outcome === "conditional" ? "no single pick - the answer says it depends" : rec.outcome === "clarification" ? "no pick - the answer asks the buyer for more" : "no single pick"],
  [String(c.rulesStated), "decision rules stated"],
  [c.rulesOnSourcedLine === null ? "Unknown" : `${c.rulesOnSourcedLine} of ${c.rulesStated}`, "rules on a line with a source"],
  [String(c.rulesNotPlaced), "rules not placed in the text"],
  [String(c.argumentsMade), rec.argsKind === "topics" ? "topics covered" : "arguments made"],
  c.sourcesReturned === null ? ["None", "sources - this assistant does not search"] : [c.sourcesPointed === null ? `? of ${c.sourcesReturned}` : `${c.sourcesPointed} of ${c.sourcesReturned}`, "returned sources actually pointed to in the text"],
  [yesNo(c.statesPrice), "states a price"],
  [yesNo(c.statesSpecs), "states product specs"],
];
const sitesCell = (s: string[] | null) => (s === null ? "unknown" : s.length ? esc(s.join(", ")) : "none");
const brandRows = rec.tables.brands.map((b) => `          <tr><td>${esc(b.name)}</td><td class="num">${ordinal(b.order)}</td><td>${esc(b.how)}${b.found ? "" : " (not found in the text)"}</td><td>${b.found ? sitesCell(b.sites) : "-"}</td></tr>`).join("\n");
const argRows = rec.tables.args.map((a) => `          <tr><td>${esc(a.code)}</td><td>${esc(a.where)}</td><td>not yet known</td></tr>`).join("\n");

const seenSite = new Map<string, number>();
for (const s of rec.sources ?? []) if (s.site) seenSite.set(s.site, (seenSite.get(s.site) ?? 0) + 1);
const sourceList = (rec.sources ?? [])
  .map((s) => {
    let label = s.site ?? s.url;
    if (s.site && (seenSite.get(s.site) ?? 0) > 1) {
      try {
        const p = new URL(s.url).pathname.replace(/\/$/, "");
        label += `, ${p.length > 48 ? p.slice(0, 47) + "…" : p}`;
      } catch {
        /* keep the site */
      }
    }
    const own = s.owner === "you" ? " - your own site" : s.owner === "rival" ? ` - ${s.ownerName}'s own site` : "";
    const tail = s.pointed === false ? " - never pointed to" : "";
    return `      <li${s.pointed === false ? ' class="unused"' : ""}><a href="${esc(s.url)}" rel="noopener noreferrer">${esc(label)}</a>${esc(own + tail)}</li>`;
  })
  .join("\n");

const typeLabel = (() => {
  const pool = dataPoolOf(rec.questionType as never);
  return pool ? QUESTION_TYPE_LABEL[pool as keyof typeof QUESTION_TYPE_LABEL] : rec.questionType;
})();
const search = rec.tie.search;
const h1 = search ? "Which parts of an AI's recommendation come with a source?" : "One AI answer, taken apart";
const lede = `This is one answer from ${esc(rec.assistant.label)} (${esc(rec.assistant.company)}) to a question about ${esc(rec.tracker.category)} - ${esc(typeLabel)}, on the ${esc(rec.tracker.brand)} tracker. The switches mark five things on it: the brands it names, the one it picks, the "choose X if" rules it states, the arguments it makes, and the sources it points to on each line.`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>One Answer, Sourced</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Space+Grotesk:wght@500;600&display=swap">
<style>
/* Layout: one reading column. The question, five switches, the answer line by line with its marks, then small counts. */
:root {
  --bg: #f6f7f9; --surface: #ffffff; --fg: #1b2230; --muted: #5d6677; --line: #dfe3ea;
  --rule-bg: #dce9fb; --rule-fg: #14457f;
  --arg-line: #c9820f; --arg-bg: #fbefd6; --arg-fg: #6d4605;
  --src-bg: #dff3ea; --src-fg: #0c5a42; --none-bg: #eceef2; --none-fg: #6a7282;
  --brand-bg: #e9e4fb; --brand-fg: #43318f;
  --pick: #c2410c; --pick-bg: #fde6da; --pick-fg: #7a2a08;
  --font-body: "Inter", system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-head: "Space Grotesk", "Inter", system-ui, sans-serif;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --bg: #12151b; --surface: #1a1e26; --fg: #e7eaf0; --muted: #9aa3b3; --line: #2c323d;
  --rule-bg: #17365e; --rule-fg: #b9d6f8;
  --arg-line: #e0a23a; --arg-bg: #47340f; --arg-fg: #f3d7a0;
  --src-bg: #123d30; --src-fg: #a6e2cb; --none-bg: #262b35; --none-fg: #98a1b0;
  --brand-bg: #2f2760; --brand-fg: #cfc6f7;
  --pick: #f08a5d; --pick-bg: #4a2412; --pick-fg: #f8c9b3;
  color-scheme: dark } }
:root[data-theme="dark"] {
  --bg: #12151b; --surface: #1a1e26; --fg: #e7eaf0; --muted: #9aa3b3; --line: #2c323d;
  --rule-bg: #17365e; --rule-fg: #b9d6f8;
  --arg-line: #e0a23a; --arg-bg: #47340f; --arg-fg: #f3d7a0;
  --src-bg: #123d30; --src-fg: #a6e2cb; --none-bg: #262b35; --none-fg: #98a1b0;
  --brand-bg: #2f2760; --brand-fg: #cfc6f7;
  --pick: #f08a5d; --pick-bg: #4a2412; --pick-fg: #f8c9b3;
  color-scheme: dark }
body { margin: 0; background: var(--bg); color: var(--fg); font-family: var(--font-body); font-size: 15px; line-height: 1.6; }
.wrap { max-width: 760px; margin: 0 auto; padding-block: 36px 56px; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); display: flex; flex-direction: column; gap: 22px; }
h1 { font-family: var(--font-head); font-weight: 600; font-size: 28px; line-height: 1.2; margin: 0; text-wrap: balance; }
h2 { font-family: var(--font-head); font-weight: 600; font-size: 17px; margin: 0; }
p { margin: 0; }
a { color: inherit; }
.lede { color: var(--muted); max-width: 65ch; }
.label { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
.question { font-size: 18px; font-weight: 500; overflow-wrap: anywhere; }
.switches { display: flex; flex-wrap: wrap; gap: 8px; position: sticky; top: env(safe-area-inset-top, 0px); background: var(--bg); padding-block: 10px; z-index: 5; border-bottom: 1px solid var(--line); }
body::before { content: ""; position: fixed; inset: 0 0 auto; height: env(safe-area-inset-top, 0px); z-index: 10; background: var(--bg); }
.sw { font: inherit; font-size: 13px; font-weight: 500; display: inline-flex; align-items: center; gap: 8px; padding: 7px 12px; border-radius: 999px; border: 1px solid var(--line); background: var(--surface); color: var(--muted); cursor: pointer; }
.sw:focus-visible { outline: 2px solid var(--rule-fg); outline-offset: 2px; }
.sw .dot { width: 10px; height: 10px; border-radius: 50%; border: 1.5px solid var(--muted); background: transparent; }
.sw[aria-pressed="true"] { color: var(--fg); border-color: var(--muted); }
#sw-rules[aria-pressed="true"] .dot { background: var(--rule-fg); border-color: var(--rule-fg); }
#sw-args[aria-pressed="true"] .dot { background: var(--arg-line); border-color: var(--arg-line); }
#sw-srcs[aria-pressed="true"] .dot { background: var(--src-fg); border-color: var(--src-fg); }
#sw-brands[aria-pressed="true"] .dot { background: var(--brand-fg); border-color: var(--brand-fg); }
#sw-pick[aria-pressed="true"] .dot { background: var(--pick); border-color: var(--pick); }
.answer { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 4px 20px; }
.row { padding: 14px 0; border-top: 1px solid var(--line); min-width: 0; }
.row:first-child { border-top: 0; }
.row.foot .txt { color: var(--muted); font-size: 13.5px; }
.txt { font-size: 15.5px; line-height: 1.85; overflow-wrap: anywhere; }
body.show-rules .r { background: var(--rule-bg); color: var(--rule-fg); border-radius: 4px; padding: 1px 3px; }
body.show-args .a { border-bottom: 2px solid var(--arg-line); }
body.show-brands .b { color: var(--brand-fg); font-weight: 600; }
body.show-brands .b.rec { background: var(--brand-bg); border-radius: 4px; padding: 1px 3px; }
body.show-brands .b.neg { text-decoration: underline wavy var(--pick); text-underline-offset: 3px; }
body.show-pick .q { outline: 2px solid var(--pick); outline-offset: 3px; border-radius: 3px; }
.meta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.chip { font-size: 12px; padding: 2px 9px; border-radius: 999px; max-width: 100%; overflow-wrap: anywhere; }
.chip.rule { background: var(--rule-bg); color: var(--rule-fg); }
.chip.arg { background: var(--arg-bg); color: var(--arg-fg); }
.chip.src { background: var(--src-bg); color: var(--src-fg); }
.chip.none { background: var(--none-bg); color: var(--none-fg); }
.chip.brand { background: var(--brand-bg); color: var(--brand-fg); }
.chip.brand.men { background: transparent; box-shadow: inset 0 0 0 1px var(--brand-fg); }
.chip.pick { background: var(--pick-bg); color: var(--pick-fg); }
body:not(.show-rules) .chip.rule, body:not(.show-args) .chip.arg, body:not(.show-srcs) .chip.src, body:not(.show-srcs) .chip.none, body:not(.show-brands) .chip.brand, body:not(.show-pick) .chip.pick { display: none; }
body:not(.show-rules) .rules-x, body:not(.show-args) .args-x, body:not(.show-brands) .brands-x, body:not(.show-pick) .pick-x { display: none; }
.extra { display: flex; flex-direction: column; gap: 4px; }
.counts { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.count { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; min-width: 0; }
.count b { display: block; font-family: var(--font-head); font-weight: 600; font-size: 22px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.count span { font-size: 12.5px; color: var(--muted); }
.tablewrap { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; font-size: 13.5px; }
th, td { text-align: left; padding: 7px 10px 7px 0; border-top: 1px solid var(--line); vertical-align: top; }
th { border-top: 0; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
td.num { font-variant-numeric: tabular-nums; }
.note { font-size: 13px; color: var(--muted); max-width: 70ch; }
ol.cites { margin: 0; padding-left: 22px; font-size: 13.5px; display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 2px 24px; overflow-wrap: anywhere; }
ol.cites li.unused { color: var(--muted); }
</style>
</head>
<body>
<div class="wrap">
  <header style="display:flex;flex-direction:column;gap:10px">
    <span class="label">One AI answer, taken apart</span>
    <h1>${h1}</h1>
    <p class="lede">${lede}</p>
  </header>

  <div style="display:flex;flex-direction:column;gap:4px">
    <span class="label">The question asked</span>
    <p class="question">${esc(rec.question)}</p>
  </div>

  <div class="switches" role="group" aria-label="What to mark on the answer">
    <button class="sw" id="sw-brands" type="button" aria-pressed="true"><span class="dot"></span>Brands named</button>
    <button class="sw" id="sw-pick" type="button" aria-pressed="true"><span class="dot"></span>The pick</button>
    <button class="sw" id="sw-rules" type="button" aria-pressed="true"><span class="dot"></span>Decision rules</button>
    <button class="sw" id="sw-args" type="button" aria-pressed="true"><span class="dot"></span>Arguments</button>
    <button class="sw" id="sw-srcs" type="button" aria-pressed="true"><span class="dot"></span>Sources</button>
  </div>
${rec.tie.sentence ? `\n  <p class="note">${esc(rec.tie.sentence)}</p>\n` : ""}
  <section class="answer" aria-label="The answer, line by line">
${rows}
  </section>
${below.length ? `\n  <section style="display:flex;flex-direction:column;gap:14px">\n    ${below.join("\n    ")}\n  </section>\n` : ""}
  <section style="display:flex;flex-direction:column;gap:12px">
    <h2>The counts</h2>
    <div class="counts">
${tiles.map(([b, s]) => `      <div class="count"><b>${b}</b><span>${esc(s)}</span></div>`).join("\n")}
    </div>
${
  rec.tables.args.length
    ? `    <div class="tablewrap">
      <table>
        <thead><tr><th>${rec.argsKind === "topics" ? "Topic" : "Argument"}</th><th>Where it is made</th><th>Sources</th></tr></thead>
        <tbody>
${argRows}
        </tbody>
      </table>
    </div>\n`
    : ""
}${
  rec.tables.brands.length
    ? `    <div class="tablewrap">
      <table>
        <thead><tr><th>Brand</th><th>Named</th><th>How</th><th>Sources on its lines</th></tr></thead>
        <tbody>
${brandRows}
        </tbody>
      </table>
    </div>\n`
    : ""
}  </section>
${
  rec.sources
    ? `
  <section style="display:flex;flex-direction:column;gap:10px">
    <h2>The ${rec.sources.length === 1 ? "source" : `${rec.sources.length} sources`} returned with the answer</h2>
${rec.sources.length ? `    <ol class="cites">\n${sourceList}\n    </ol>` : `    <p class="note">The assistant searched but returned no sources with this answer.</p>`}${rec.tie.style === "none" && rec.sources.length ? `\n    <p class="note">${esc(rec.tie.sentence ?? "")} Whether each was pointed to is unknown.</p>` : ""}
  </section>
`
    : ""
}
  <p class="note">${esc(rec.note)}</p>
</div>

<script>
(function () {
  var map = { "sw-brands": "show-brands", "sw-pick": "show-pick", "sw-rules": "show-rules", "sw-args": "show-args", "sw-srcs": "show-srcs" };
  Object.keys(map).forEach(function (id) {
    var b = document.getElementById(id);
    document.body.classList.add(map[id]);
    b.addEventListener("click", function () {
      var on = b.getAttribute("aria-pressed") !== "true";
      b.setAttribute("aria-pressed", String(on));
      document.body.classList.toggle(map[id], on);
    });
  });
})();
</script>
</body>
</html>
`;
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, html);
console.log(outPath);
