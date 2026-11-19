/* eslint-disable @typescript-eslint/no-explicit-any -- a test over the engine's payloads */
/**
 * Source ties end to end, zero spend (facts/source_ties.ts, engine/source_ties_run.ts): which sources an answer's text
 * points to, on which line, and where each coded rule and the deciding quote sit.
 *
 *  1. The reader on small made-up texts: numbered marks, links (with tracking parameters and trailing punctuation),
 *     a bare URL, a footer of links, a mark out of range, a mark in the middle of a line, a table separator row, the
 *     three locate methods, the rules' order for a wording on two lines, and an unlocated wording.
 *  2. A fixed answer from the test copy (Jira, response 28606ca1): every rule's line and sites, the used sites and the
 *     deciding quote, exactly as read by hand.
 *  3. The saved row on a COPY of the test db in a temporary folder (the test copy itself is never written), every
 *     model key blank: computeRunTies writes one row; a second prewarm only reads it; an identical rebuild writes
 *     nothing; the row read back equals the build; the row moves the workbench cache key, and two views that do not
 *     read ties keep their exact keys; the workbench payload then carries the ties and its "points to" cells recompute
 *     from their fact ids.
 *
 *   npx tsx scripts/source_ties_test.mts       (in scripts/check_all.sh as "ties")
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "procerno-ties-"));
const dbPath = path.join(tmp, "copy.db");
fs.copyFileSync(ROOT + "/data/dashboard_fixture.db", dbPath, fs.constants.COPYFILE_FICLONE);
const Database = (await import("better-sqlite3")).default;
{
  // The copy may carry live's saved rows (the snapshot copies them); this test starts from none.
  const h = new Database(dbPath);
  h.prepare("DELETE FROM llm_cache WHERE key LIKE 'source_ties_run:%'").run();
  h.close();
}
process.env.DATABASE_URL = "";
process.env.SQLITE_PATH = dbPath;
delete process.env.VIEW_CACHE;
for (const k of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "XAI_API_KEY", "PERPLEXITY_API_KEY", "FIREWORKS_API_KEY"]) process.env[k] = "";

const T = await import(ROOT + "/src/lib/engine/facts/source_ties.ts");
const { store } = await import(ROOT + "/src/lib/store/index.ts");
const ties = await import(ROOT + "/src/lib/engine/source_ties_run.ts");
const { dashboardRun } = await import(ROOT + "/src/lib/engine/prompt_health.ts");
const { computeWorkbenchCached } = await import(ROOT + "/src/lib/engine/workbench.ts");
const { computeBrandSummaryCached } = await import(ROOT + "/src/lib/engine/brand_summary.ts");
const { computeJourneyCached } = await import(ROOT + "/src/lib/engine/journey.ts");
const { loadViewData } = await import(ROOT + "/src/lib/engine/view_data.ts");
const { buildAnswerFacts } = await import(ROOT + "/src/lib/engine/facts/answer_facts.ts");
const { factBook } = await import(ROOT + "/src/lib/engine/facts/fact.ts");
const { parseFactId } = await import(ROOT + "/src/lib/engine/facts/statements.ts");
const { decodeFacts } = await import(ROOT + "/src/lib/engine/workbench_rows.ts");
const pc = await import(ROOT + "/src/app/projects/[id]/pivot_compute.ts");
const lib = await import(ROOT + "/src/app/projects/[id]/table_library.ts");

const failures: string[] = [];
const eq = (label: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const ok = (label: string, cond: boolean, detail = "") => {
  if (!cond) failures.push(`${label}${detail ? ` - ${detail}` : ""}`);
};

/* ------------------------------- 1. the reader ------------------------------- */
{
  const cites = ["https://www.alpha.com/a", "https://beta.org/b", "https://news.gamma.co.uk/c"];
  const marks = T.readTies("Intro line with a claim.[1][3]\n\n- Bullet with no source\n- Middle [2] of a line, and more.\n- Out of range [9]", cites);
  eq("marks: style", marks.style, "marks");
  eq("marks: lines", marks.lines.map((l: any) => l.sites), [["alpha.com", "gamma.co.uk"], [], ["beta.org"], []]);
  eq("marks: used", marks.used, ["alpha.com", "gamma.co.uk", "beta.org"]);
  eq("marks: out of range is no pointer", T.readTies("A claim [4].", cites).style, "none");
  eq("marks: a mark followed by ( is a link label", T.readTies("See [1](https://delta.com/x).", cites).lines[0].sites, ["delta.com"]);

  const links = T.readTies(
    "Use a flat-rate card. ([files.consumerfinance.gov](https://files.consumerfinance.gov/f/doc.pdf?utm_source=openai))\n" +
      "| Col | Col |\n|---|---|\n| Row | [NerdWallet](https://www.nerdwallet.com/best?utm_source=openai). |\n" +
      "Bare link: https://www.example.com/page?x=1).\n" +
      "Sources: [Alpha](https://alpha.com/1), [Beta](https://beta.org/2)",
    []
  );
  eq("links: style", links.style, "links");
  eq("links: the separator row is skipped", links.lines.length, 5);
  eq("links: per line", links.lines.map((l: any) => l.sites), [["consumerfinance.gov"], [], ["nerdwallet.com"], ["example.com"], ["alpha.com", "beta.org"]]);
  eq("links: the footer line", links.lines.map((l: any) => l.footer), [false, false, false, false, true]);
  eq("links: used leaves the footer out", links.used, ["consumerfinance.gov", "nerdwallet.com", "example.com"]);
  eq("links: all keeps it", links.all, ["consumerfinance.gov", "nerdwallet.com", "example.com", "alpha.com", "beta.org"]);
  eq("none: a text with only a list", T.tieStyle("Plain prose with no pointers.", cites), "none");

  const lines = [
    { text: "Pick **Alpha** if your team is standardized on Microsoft’s repositories, CI/CD, and enterprise tooling.[1]" },
    { text: "- **Beta** — for modern product teams that prioritize speed and a clean interface." },
    { text: "- Maximum longevity: seven years of updates." },
    { text: "**Bottom line:** choose Gamma for small teams; choose Alpha for small teams on a budget." },
    { text: "- Gamma for small teams too." },
  ];
  eq("locate exact (punctuation and quotes set aside)", T.locate(lines, "standardized on Microsoft's repositories, CI/CD"), { line: 0, how: "exact" });
  eq("locate words (stems in order, gaps)", T.locate(lines, "modern product teams prioritizing speed"), { line: 1, how: "words" });
  eq("locate best (a share of the stems)", T.locate(lines, "prioritize maximum longevity"), { line: 2, how: "best" });
  eq("locate: two lines, the first by default", T.locate(lines, "small teams"), { line: 3, how: "exact" });
  eq("locate: two lines, the first at or after the previous rule", T.locate(lines, "small teams", { after: 4 }), { line: 4, how: "exact" });
  eq("locate: before every match, the first", T.locate(lines, "small teams", { after: 9 }), { line: 3, how: "exact" });
  eq("locate: unlocated", T.locate(lines, "wants a foldable phone"), null);
  // A best tie broken by the line naming the choice.
  const tie = [{ text: "Cheap plans for families." }, { text: "Delta: cheap plans for students." }];
  eq("locate best: an unbroken tie is unlocated", T.locate(tie, "cheap plan students families", { methods: ["best"] }), null);
  eq("locate best: the tie broken by the choice", T.locate(tie, "cheap plan families students", { methods: ["best"], names: ["Delta"] }), { line: 1, how: "best" });

  // The saved form round-trips.
  const t1 = T.tiesOf(lines.map((l) => l.text).join("\n"), ["https://alpha.com"], [{ condition: "small teams", choice: "Gamma" }, { condition: "nowhere at all", choice: "X" }], "choose Gamma for small teams");
  const row = T.encodeRunTies([{ id: "a1", ties: t1 }]);
  const back = T.decodeAnswerTies(row, "a1");
  eq("saved form round-trips", { style: back.style, used: back.used, rules: back.rules, quote: back.quote }, { style: t1.style, used: t1.used, rules: t1.rules, quote: t1.quote });
  eq("saved form: each line's sites", [...back.lineSites.entries()], [[0, ["alpha.com"]]]);

  // Brand lines (brandLines): token-bounded, case set aside, plural / possessive tolerant, never part of a hyphenated
  // word, longest form first, footers skipped, everyday words only with their capitals.
  const bl = (texts: string[], forms: string[], strong: string[] = []) =>
    T.brandLines(texts.map((text) => ({ text })), forms, new Set(strong)).map((b: any) => [b.form, b.lines]);
  eq("brand lines: bounded and case set aside", bl(["We use JIRA daily.", "Jirassic park", "jira's reports"], ["Jira"]), [["Jira", [0, 2]]]);
  eq("brand lines: plurals", bl(["Two Pixels in the drawer"], ["Pixel"]), [["Pixel", [0]]]);
  eq("brand lines: a hyphenated word is one word", bl(["Microsoft-heavy enterprises", "Microsoft's tools", "a Jira-style board"], ["Microsoft", "Jira"]), [["Microsoft", [1]], ["Jira", []]]);
  eq("brand lines: hyphen or space between a form's words", bl(["Coca Cola and Coca-Cola"], ["Coca-Cola"]), [["Coca-Cola", [0]]]);
  const longest = T.brandLines([{ text: "Google Pixel 9 beats the rest; Google Maps works on any phone." }], ["Google", "Google Pixel 9"]);
  eq("brand lines: longest first - the maker word only where the product name is not", longest.map((b: any) => b.spans.map((x: any) => [x.start, x.end])), [[[31, 37]], [[0, 14]]]);
  eq("brand lines: a footer of links (readTies' flag) is skipped", T.brandLines([{ text: "Asana", footer: true }, { text: "Asana" }], ["Asana"])[0].lines, [1]);
  eq("brand lines: an everyday word needs its capitals", bl(["software teams agree", "Slack or Teams for chat"], ["Teams"]), [["Teams", [1]]]);
  eq("brand lines: an everyday word opening a clause, named only - left out", bl(["Teams wanting a visual board", "Target is my pick."], ["Teams", "Target"]), [["Teams", []], ["Target", []]]);
  eq("brand lines: ...counted when recommended or the pick", bl(["Target is my pick."], ["Target"], ["Target"]), [["Target", [0]]]);
  eq("brand lines: ...counted when every word is capitalised", bl(["Kettle Brand Honey Dijon - sweet."], ["Kettle Brand"]), [["Kettle Brand", [0]]]);
  eq("brand lines: ® dropped like the display text", bl(["The American Express® Gold Card earns points."], ["American Express® Gold Card"]), [["American Express® Gold Card", [0]]]);
  eq("display line: marks, links and markers out, table cells apart", [T.displayLine("- **Jira** — best overall.[9][10]"), T.displayLine("| Asana | Teams | [asana.com](https://asana.com/x) |"), T.displayLine("Use it ([nerdwallet.com](https://nerdwallet.com/a)).")], ["Jira — best overall.", "Asana · Teams", "Use it."]);
  eq("attribution: whole line, line order then pointer order", T.attributedSites((l: number) => (l === 3 ? ["b.com", "a.com"] : l === 1 ? ["a.com"] : []), [3, 1, 3]), ["a.com", "b.com"]);
  eq("saved form: an absent answer", T.decodeAnswerTies(row, "zz"), null);
}

/* ------------------------------- 2. the fixed answer ------------------------------- */
const EXAMPLE = "28606ca1-72af-404d-be60-8d3a13e23b8e";
{
  const h = new Database(dbPath, { readonly: true });
  const r: any = h.prepare("SELECT r.text, r.citations, c.decision_rules, c.quote FROM responses r JOIN answer_codes c ON c.response_id = r.id JOIN projects p ON p.id = (SELECT project_id FROM runs WHERE id = r.run_id) WHERE r.id = ? AND c.source = p.codes_source").get(EXAMPLE);
  h.close();
  ok("the example answer is on the copy", !!r);
  if (r) {
    const t = T.tiesOf(r.text, JSON.parse(r.citations), JSON.parse(r.decision_rules), r.quote);
    eq("example: style", t.style, "marks");
    eq("example: used sites", [...t.used].sort(), ["asana.com", "atlassian.com", "forbes.com", "ordio.com", "techrepublic.com"]);
    const line = (i: number) => (t.rules[i] ? t.rules[i].line : null);
    const sites = (i: number) => (t.rules[i] ? [...t.rules[i].sites].sort() : null);
    eq("example: rule 1 (software teams) on the opening line", [line(0), sites(0)], [0, ["asana.com", "atlassian.com", "techrepublic.com"]]);
    eq("example: Linear bullet, no source", [line(1), sites(1)], [3, []]);
    eq("example: GitHub Projects bullet, no source", [line(2), sites(2)], [4, []]);
    eq("example: Azure DevOps Boards bullet, no source", [line(3), sites(3)], [5, []]);
    eq("example: YouTrack bullet, no source", [line(4), sites(4)], [6, []]);
    eq("example: Trello bullet with asana.com", [line(5), sites(5)], [7, ["asana.com"]]);
    eq("example: Asana bullet with asana.com", [line(6), sites(6)], [8, ["asana.com"]]);
    eq("example: ClickUp bullet with ordio.com and forbes.com", [line(7), sites(7)], [9, ["forbes.com", "ordio.com"]]);
    for (const i of [8, 9, 10, 11]) eq(`example: rule ${i + 1} in the Bottom line paragraph, no source`, [line(i), sites(i)], [10, []]);
    eq("example: every rule located", t.rules.every(Boolean), true);
    eq("example: the deciding quote in the Bottom line paragraph, no source", t.quote ? [t.quote.line, t.quote.sites] : null, [10, []]);
  }
}

/* ------------------------------- 2b. the overlay record of the fixed answer ------------------------------- */
{
  const { answerOverlay } = await import(ROOT + "/src/lib/engine/answer_overlay.ts");
  const o: any = await answerOverlay(EXAMPLE);
  eq("overlay: brands in order", o.brands.map((b: any) => b.name), ["Jira", "Linear", "GitHub Projects", "Azure DevOps Boards", "Microsoft", "YouTrack", "Trello", "Asana", "ClickUp"]);
  eq("overlay: framing (first four recommended)", o.brands.map((b: any) => b.framing), ["recommended", "recommended", "recommended", "recommended", "named", "named", "named", "named", "named"]);
  eq("overlay: Jira is the pick", o.brands.map((b: any) => b.isPick), [true, false, false, false, false, false, false, false, false]);
  eq("overlay: Jira's lines and sources", [o.brands[0].lines, [...o.brands[0].sites].sort()], [[0, 2, 10], ["asana.com", "atlassian.com", "techrepublic.com"]]);
  eq("overlay: Microsoft only where it is not part of Microsoft-heavy", o.brands[4].lines, [5]);
  eq("overlay: the pick, its deciding sentence in the Bottom line paragraph, no source there", [o.pick.name, o.pick.line, o.pick.quoteSites], ["Jira", 10, []]);
  eq("overlay: the deciding sentence's span", o.lines[10].quoteSpan && o.lines[10].text.slice(o.lines[10].quoteSpan.start, o.lines[10].quoteSpan.end), "Choose Jira by default for a conventional software organization.");
  eq("overlay: the pick's own lines have sources (its brand's lines)", [...o.pick.sites].sort(), ["asana.com", "atlassian.com", "techrepublic.com"]);
  eq("overlay: 12 rules, their lines", o.rules.map((r: any) => r.line), [0, 3, 4, 5, 6, 7, 8, 9, 10, 10, 10, 10]);
  eq(
    "overlay: rules' sources",
    o.rules.map((r: any) => [...r.sites].sort()),
    [["asana.com", "atlassian.com", "techrepublic.com"], [], [], [], [], ["asana.com"], ["asana.com"], ["forbes.com", "ordio.com"], [], [], [], []]
  );
  eq("overlay: a rule's span", o.lines[5].ruleSpans.map((r: any) => o.lines[5].text.slice(r.start, r.end)), ["standardized on Microsoft’s repositories, CI/CD"]);
  eq("overlay: Microsoft's span inside the rule's", o.lines[5].brandSpans.map((b: any) => o.lines[5].text.slice(b.start, b.end)), ["Azure DevOps Boards", "Microsoft"]);
  eq("overlay: counts", [o.counts.brandsNamed, o.counts.brandsRecommended, o.counts.rulesStated, o.counts.rulesOnSourcedLine, o.counts.rulesNotPlaced, o.counts.argumentsMade, o.counts.sourcesPointed, o.counts.sourcesReturned, o.counts.pickSentenceSourced, o.counts.statesPrice, o.counts.statesSpecs], [9, 4, 12, 4, 0, 4, 5, 10, false, false, false]);
  eq("overlay: the URLs never pointed to", o.sources.filter((x: any) => !x.pointed).map((x: any) => x.site), ["projectmanager.com", "techrepublic.com", "pcmag.com", "airtable.com", "teamwork.com"]);
  eq("overlay: arguments carry no position yet", o.args.map((a: any) => [a.code, a.phrases.length, a.sites]), [["agile execution", 0, null], ["developer tooling", 0, null], ["ease of use", 0, null], ["process fit", 0, null]]);
  ok("overlay: tie style marks", o.tie.style === "marks" && o.tie.sentence === null);
}

/* ------------------------------- 3. the saved row ------------------------------- */
{
  const project = (await store.listProjects()).find((p: any) => !p.archived_at && p.brand === "Jira");
  if (!project) throw new Error("the test copy has no Jira tracker");
  const run = await dashboardRun(project.id);

  const orig = store.cacheGet.bind(store);
  async function keysNow(): Promise<Record<string, string>> {
    const got: Record<string, string> = {};
    (store as any).cacheGet = async (key: string, age: number) => {
      const m = key.match(/^(workbench|brand_summary|journey):/);
      if (m) {
        got[m[1]] = key;
        return "null";
      }
      return orig(key, age);
    };
    await computeWorkbenchCached(run, project);
    await computeBrandSummaryCached(run, project);
    await computeJourneyCached(run, project);
    (store as any).cacheGet = orig;
    return got;
  }
  const keysBefore = await keysNow();
  ok("no row before the prewarm", (await ties.readRunTies(run, project)) === null);

  const w1 = await ties.prewarmSourceTies(run, project);
  ok("prewarm writes the row", !!w1 && w1.wrote && w1.answers > 0 && w1.read === w1.answers, JSON.stringify(w1 && { ...w1, row: undefined }));
  const saved = await ties.readRunTies(run, project);
  ok("the row reads back as built", JSON.stringify(saved) === JSON.stringify(w1!.row));
  ok("the fixed answer is in the row", !!saved && !!saved.answers[EXAMPLE]);
  const w2 = await ties.prewarmSourceTies(run, project);
  ok("a second prewarm only reads", !!w2 && !w2.wrote && w2.read === 0, JSON.stringify(w2 && { ...w2, row: undefined }));
  const w3 = await ties.computeRunTies(run, project);
  ok("an identical rebuild writes nothing", !!w3 && !w3.wrote);
  const h = new Database(dbPath, { readonly: true });
  const rows = (h.prepare("SELECT key FROM llm_cache WHERE key LIKE 'source_ties_run:%'").all() as any[]).map((r) => r.key);
  h.close();
  eq("one saved row on the copy", rows, [w1!.key]);

  const keysAfter = await keysNow();
  ok("the row moves the workbench key", keysAfter.workbench !== keysBefore.workbench, keysAfter.workbench);
  ok("brand_summary keeps its key", keysAfter.brand_summary === keysBefore.brand_summary);
  ok("journey keeps its key", keysAfter.journey === keysBefore.journey);

  // The workbench now carries the ties; its "points to" cells recompute from their fact ids on a fresh book.
  const data: any = await loadViewData(run, project, { setupDecision: true, judge: true, siteOwners: true, sourceTies: true });
  ok("the view data loads the row", !!data.sourceTies && Object.keys(data.sourceTies.answers).length === w1!.answers);
  const { computeWorkbench } = await import(ROOT + "/src/lib/engine/workbench.ts");
  const wb: any = computeWorkbench(data, {});
  const decoded = decodeFacts(wb);
  ok("readable answers in the payload", decoded.some((f: any) => f.ties && f.ties.style !== "none"));
  ok("an answer whose text points nowhere carries no used flags", decoded.every((f: any) => !(f.ties?.style === "none") || f.sources.every((s: any) => s.used === undefined)));
  const book = factBook(buildAnswerFacts({ ...data }, {}));
  const entry = lib.LIBRARY.find((e: any) => e.id === "sources_in_text");
  ok("the points-to table is offered", !!entry && lib.entryAvailable(entry, wb));
  let cells = 0;
  for (const t of [
    lib.entrySettings(entry),
    { pool: "what_to_buy", measures: ["cites_unused"], row: "source", col: "vendor", brand: null, arg: null, src: null, where: null },
    { pool: "what_to_buy", measures: ["pick_line_sourced"], row: "engine", col: "none", brand: null, arg: null, src: null, where: null },
  ]) {
    const res = pc.resolveSettings(t, wb);
    if (!res) continue;
    for (const [key, a] of pc.computePivot(res, wb).cells as Map<string, any>) {
      cells++;
      const { measure, subject, scope } = parseFactId(a.fact);
      const f = book.fact(measure, subject, scope);
      if (f.id !== a.fact || f.k !== a.k || f.n !== a.n || f.text !== a.text) failures.push(`cell ${key} ${a.fact}: ${a.k}/${a.n} ${a.text} vs ${f.k}/${f.n} ${f.text}`);
    }
  }
  ok("points-to cells computed", cells > 50, String(cells));
  console.log(`saved row: ${w1!.answers} cited answers read, ${rows.length} row; ${cells} points-to cells recomputed`);
}

fs.rmSync(tmp, { recursive: true, force: true });
for (const f of failures) console.log(`FAIL ${f}`);
console.log(failures.length ? `FAIL: ${failures.length} failures` : "PASS");
process.exit(failures.length ? 1 : 0);
