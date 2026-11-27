# Source rule: four real answers

2026-11-26. Each answer is shown whole, as the assistant wrote it (Perplexity in all four). The numbered marks are the assistant's own; the list under each answer is what the numbers point to. Read-only pull from the test copy; no model calls.

**Rule today:** a source counts for the whole line (paragraph or bullet) it is marked on. Nothing carries from other lines.

**Rule proposed:** a source counts for the text between the previous mark (or the start of the line) and itself. Nothing carries from other lines.


---

## 1. The mark comes before the paragraph ends

**Asked:** Are the cheaper or store options just as good for bagged chips, or do the premium ones come out ahead? Which one would you buy?

**Assistant:** sonar

**The answer:**

> For most **classic potato and tortilla chips, store brands are usually just as good for substantially less**. Taste rankings are flavor-specific, but store options such as Great Value, Good & Gather, Kroger, Signature Select, and 365 frequently receive strong reviews while costing noticeably less than Tostitos, Doritos, or similar national brands.[2][3][8]
>
> Premium chips can come out ahead when you care about:
>
> - **Texture:** kettle-cooked or thicker premium chips often have a crunchier bite.
> - **Distinctive flavor:** premium brands may use better seasoning balance or specialty ingredients.
> - **Consistency:** name brands can be more reliable from bag to bag.
> - **A particular style:** Cape Cod, for example, tends to stand out in salt-and-vinegar comparisons.[10]
>
> **What I’d buy:** store-brand tortilla chips for salsa or nachos—probably Great Value or 365, depending on the sale. Great Value is especially compelling: one comparison found an 18-ounce bag at $2.67 versus $5.94 for a slightly smaller Tostitos bag, with the cheaper chips still praised for crunch and flavor.[3] For plain potato chips, I’d buy the store brand first, then switch to a premium brand only if the texture or seasoning noticeably disappoints.


**Sources the numbers point to:**

1. <https://www.reddit.com/r/askTO/comments/1ecbkht/why_are_chips_so_pricey/>
2. <https://www.chowhound.com/1660613/best-tortilla-chips-grocery-store-bought/>
3. <https://www.chowhound.com/2011563/walmart-great-value-products-to-buy-and-avoid/>
4. <https://www.reddit.com/r/chips/comments/1k5sp9d/anyone_else_moving_more_towards_the_cheaper_store/>
5. <https://www.costco.com/opt/bagged-chips>
6. <https://www.reddit.com/r/ontario/comments/1b4v0hm/what_are_the_best_cheap_chips/>
7. <https://erickimphotography.com/smart-shopping-when-cheaper-brands-make-sense/>
8. <https://www.mashed.com/1663749/store-brand-chips-as-good-as-name-brand/?zsource=yahoo>
9. <https://www.mashed.com/1315225/popular-grocery-store-tortilla-chip-brands-ranked-worst-best/>
10. <https://www.tastingtable.com/1561270/salt-and-vinegar-chips-ranked/>


**Coded rule:** for salsa or nachos → basic, Great Value

**Where to look:** The paragraph that starts "What I'd buy". Source 3 sits after the price comparison; one more sentence follows it.

| | What the source counts for |
|---|---|
| Rule today | Source 3 counts for the whole paragraph, including the last sentence about plain potato chips. |
| Rule proposed | Source 3 counts for the first two sentences (the rule's sentence and the price comparison). The potato chip sentence has no source. |


---

## 2. The marks sit at the end of the paragraph

**Asked:** Jira vs Linear for project management: which one should I pick, and why?

**Assistant:** sonar

**The answer:**

> **Pick Linear** if your team is primarily product and engineering, wants a fast, low-maintenance workflow, and is comfortable with opinionated agile practices. **Pick Jira** if you need extensive customization, granular permissions, auditability, or workflows spanning engineering and other departments.[1][3]
>
> | Consideration | Linear | Jira |
> |---|---|---|
> | Best fit | Startups and small-to-midsize software teams | Larger or cross-functional organizations |
> | User experience | Fast, clean, keyboard-friendly, minimal configuration[1][4] | More complex, with a steeper learning curve[6] |
> | Workflow | Opinionated around issues, cycles, projects, and initiatives[1] | Highly configurable: custom fields, issue types, workflows, validators, and automation[1] |
> | Administration | Usually little dedicated administration | Often benefits from a Jira admin or PMO |
> | Reporting and governance | Good for straightforward product-development tracking | Stronger for complex reporting, permissions, compliance, and audit requirements[2][3] |
> | Broader organization | Primarily product and engineering | Can support engineering, operations, business teams, and service management[8] |
> | Ecosystem | Focused and streamlined | Large marketplace and strong Confluence/Jira Service Management integration[1][3] |
>
> ## Choose Linear when
>
> - Your users are mostly developers, product managers, and designers.
> - You want to start quickly without designing elaborate workflows.
> - The team values speed and usability more than highly customized reporting.
> - You work in cycles or sprints and can follow Linear’s built-in structure.
> - Nobody wants to spend significant time administering the tracker.[1][3]
>
> ## Choose Jira when
>
> - You need custom approval paths, issue types, fields, or automation.
> - Multiple departments need to work in the same system.
> - You require detailed permissions, audit trails, compliance controls, or portfolio reporting.
> - You already rely heavily on Confluence, Jira Service Management, or Atlassian Marketplace apps.
> - Your organization has someone responsible for maintaining project-management processes.[1][3][8]
>
> ## Bottom line
>
> For a typical modern software team, start with **Linear**: it reduces process overhead and is likely to see higher day-to-day adoption. Choose **Jira** when the organization’s processes are more important than simplicity—especially for enterprise governance, service management, complex dependencies, or cross-department planning. The key trade-off is **Linear’s speed and simplicity versus Jira’s flexibility and control**.[1][3]


**Sources the numbers point to:**

1. <https://www.breeze.pm/articles/compare/linear-vs-jira>
2. <https://www.laneapp.co/blog/jira-vs-linear-which-tool-wins>
3. <https://clickup.com/blog/linear-vs-jira/>
4. <https://ones.com/blog/linear-compared-to-jira-8-strengths-and-weaknesses-ranked/>
5. <https://bundl.run/compare/linear-vs-jira>
6. <https://www.nuclino.com/solutions/linear-vs-jira>
7. <https://efficient.app/compare/linear-vs-jira>
8. <https://www.atlassian.com/software/jira/comparison/jira-vs-linear>
9. <https://ones.com/blog/linear-vs-jira-7-key-differences-to-pick-the-right-tool-in-2026/>
10. <https://www.ideaplan.io/compare/jira-vs-linear-vs-asana>


**Coded rule:** typical modern software team → Linear

**Where to look:** The closing paragraph. Its only marks are at the very end.

| | What the source counts for |
|---|---|
| Rule today | The marks at the end count for both rules in the paragraph (start with Linear; choose Jira when...). |
| Rule proposed | The same. No mark comes earlier in the paragraph, so the marks at the end reach back to its start. |


---

## 3. Three rules, one pair of marks

**Asked:** A fixed price cap has me split between new midrange and discounted last year high-end. Which phones should I narrow my choices to?

**Assistant:** sonar-pro

**The answer:**

> For a fixed cap around **$600–$700**, narrow your shortlist to these:
>
> - **Samsung Galaxy S25 FE** — best all-rounder if you want a bright display, strong everyday performance, long software support, and Samsung’s ecosystem. It is widely positioned as the standout phone near the $700 midrange ceiling.[2][3]
> - **Google Pixel 10** — choose it for excellent point-and-shoot photography, clean Android, and useful Google software features; it sits near the upper edge of midrange pricing.[5]
> - **Discounted Samsung Galaxy S25** — probably the best compromise if its sale price is close to the S25 FE. It offers a more polished flagship build and camera system, and current buying advice specifically recommends last year’s Galaxy S25 as a cheaper alternative to newer flagships.[6]
> - **Discounted iPhone 16** — the choice if you prefer iOS, compact size, long-term app support, or Apple services. Discounts can bring it to roughly $700 or below.[5]
> - **OnePlus 15R** — prioritize this for gaming, speed, and battery life; it is identified as a leading midrange value, though camera quality and software preferences may favor Samsung or Google.[2]
>
> **Best decision rule:** buy the discounted previous-generation flagship when it is no more than about **10–15% more expensive** than the new midrange model. Otherwise, choose the **Galaxy S25 FE** for the safest overall balance, the **Pixel 10** for cameras, or the **OnePlus 15R** for performance and battery. Midrange phones generally deliver most flagship capabilities, while last year’s flagships retain advantages in cameras, materials, and sustained performance.[1][2]


**Sources the numbers point to:**

1. <https://www.cnet.com/tech/mobile/shopping-for-a-new-iphone-or-android-phone-read-this-before-you-buy-2/>
2. <https://techengage.com/guide-to-buy-smartphone/>
3. <https://www.techadvisor.com/article/724318/best-phone.html>
4. <https://uk.pcmag.com/mobile-phones/119938/the-best-phones>
5. <https://www.digitaltrends.com/phones/best-smartphones/>
6. <https://www.cnet.com/tech/mobile/best-phone/>
7. <https://www.gsmarena.com/best_midrange_allrounders_buyers_guide-review-2032.php>
8. <https://vertu.com/lifestyle/are-flagship-phones-worth-it-in-2026-the-truth-about-mid-range-vs-premium-smartphones>
9. <https://www.gsmarena.com/smartphone_buyers_guide-review-2036.php>
10. <https://www.techadvisor.com/article/723509/best-mid-range-phone.html>


**Coded rule:** for the safest overall balance → Galaxy S25 FE; for cameras → Pixel 10; for performance and battery → OnePlus 15R

**Where to look:** The paragraph that starts "Best decision rule".

| | What the source counts for |
|---|---|
| Rule today | Both sources count for all three rules. |
| Rule proposed | The same. Position cannot say which source backs which phone, because the answer does not say. |


---

## 4. The rule's line has no mark; the next line does

**Asked:** which project management tools do software teams swear by most?

**Assistant:** sonar

**The answer:**

> Software teams most often swear by **Jira**, with **Linear**, **GitHub Projects**, **Azure DevOps**, and **ClickUp** also common depending on team size and workflow. Jira is especially dominant for Scrum, Kanban, backlog management, and issue tracking.[1][4][5]
>
> - **Jira** — Best default for established Agile teams, complex backlogs, releases, and large integrations.
> - **Linear** — Best for modern product-engineering teams that want a fast, clean, opinionated workflow.
> - **GitHub Projects** — Best when code, pull requests, issues, and planning should live in one ecosystem.
> - **Azure DevOps Boards** — Best for Microsoft/.NET shops already using Azure Repos, Pipelines, and Microsoft identity.
> - **ClickUp** — Best flexible “all-in-one” workspace, though teams often report needing more configuration.
> - **Trello** — Best for small teams with simple Kanban workflows; less suitable for complex dependencies.
> - **Asana or monday.com** — Best when engineering must coordinate closely with design, marketing, operations, or executives rather than manage technical work alone.[1][3][5]
>
> **Practical shortlist:** choose **Jira** for a conventional Agile software organization, **Linear** for a streamlined product startup, **GitHub Projects** for GitHub-centric teams, and **Azure DevOps** for Microsoft-heavy environments. There is no universal winner; current comparisons consistently identify Jira, Asana, monday.com, ClickUp, and Microsoft’s tools as frequent choices, but software teams tend to favor developer-oriented platforms.[3][5]


**Sources the numbers point to:**

1. <https://ones.com/blog/which-software-do-teams-actually-use-for-project-management-15-tools-ranked/>
2. <https://ones.com/blog/best-project-management-software-2025-reddit-users-swear-by/>
3. <https://www.ordio.com/en/insights/guides/project-management-software>
4. <https://baserow.io/blog/top-10-project-management-tools>
5. <https://asana.com/resources/best-project-management-software>
6. <https://www.techrepublic.com/article/project-management-software/>
7. <https://www.teamwork.com/blog/project-planning-tools/>
8. <https://www.zdnet.com/article/best-project-management-software/>
9. <https://www.forbes.com/advisor/business/software/best-project-management-software/>
10. <https://slack.com/blog/collaboration/project-management-software>


**Coded rule:** small teams with simple Kanban workflows → Trello

**Where to look:** The Trello bullet.

| | What the source counts for |
|---|---|
| Rule today | The Trello rule has no source. The marks on the next bullet are not carried up. |
| Rule proposed | The same. |
