# Source location rules: old (whole line) vs new, on the test copy

2026-11-26. Read-only on `data/dashboard_fixture.db` (a snapshot of live), no model calls. Answers: coded answers on each tracker's run whose text points to its sources (numbered marks or links); Claude search answers (no pointers in the text) are left out. Sites are cited sites only. Old = a source counts for the whole line it is marked on. New = the 2026-11-26 rules (source_ties.ts `attribute`). Script: `scripts/_source_rule_measure_tmp.mts`.

Readable answers: American Express 1785, Doritos 1091, Google Pixel 1523, Jira 1633, Netflix 1301, Sephora 1597.

## Decision rules

Located decision rules (any method). The tie columns split the new-rule rules with a site by how close the closest site sits.

| Tracker | Located | With a site, old | With a site, new | own sentence | own cell | paragraph | row |
|---|---|---|---|---|---|---|---|
| American Express | 4354 | 38.1% (1660/4354) | 37.7% (1641/4354) | 807 | 82 | 597 | 155 |
| Doritos | 2047 | 47.6% (975/2047) | 46.8% (958/2047) | 765 | 0 | 193 | 0 |
| Google Pixel | 4303 | 40.2% (1730/4303) | 39.3% (1690/4303) | 826 | 18 | 766 | 80 |
| Jira | 5594 | 37.9% (2122/5594) | 36.7% (2054/5594) | 873 | 91 | 622 | 468 |
| Netflix | 3964 | 50.5% (2001/3964) | 49.9% (1978/3964) | 1315 | 16 | 615 | 32 |
| Sephora | 2578 | 67.2% (1733/2578) | 66.1% (1703/2578) | 1019 | 55 | 585 | 44 |
| **All six** | 22840 | 44.8% (10221/22840) | 43.9% (10024/22840) | 5605 | 262 | 3378 | 779 |

## The deciding quote

The deciding quote, where located.

| Tracker | Located | With a site, old | With a site, new | own sentence | own cell | paragraph | row |
|---|---|---|---|---|---|---|---|
| American Express | 1771 | 28.2% (500/1771) | 27.3% (483/1771) | 110 | 0 | 372 | 1 |
| Doritos | 1075 | 45.7% (491/1075) | 44.3% (476/1075) | 116 | 0 | 360 | 0 |
| Google Pixel | 1495 | 29.2% (436/1495) | 28.7% (429/1495) | 82 | 1 | 346 | 0 |
| Jira | 1600 | 28.3% (453/1600) | 28.0% (448/1600) | 78 | 0 | 370 | 0 |
| Netflix | 1296 | 41.8% (542/1296) | 41.0% (532/1296) | 143 | 0 | 389 | 0 |
| Sephora | 1570 | 53.9% (846/1570) | 53.1% (833/1570) | 191 | 0 | 642 | 0 |
| **All six** | 8807 | 37.1% (3268/8807) | 36.3% (3201/8807) | 720 | 1 | 2479 | 1 |

## Brand mentions

Each brand form the coder wrote that is found in the text (one per answer and form).

| Tracker | Located | With a site, old | With a site, new | own sentence | own cell | paragraph | row |
|---|---|---|---|---|---|---|---|
| American Express | 8130 | 68.6% (5577/8130) | 67.5% (5491/8130) | 3383 | 186 | 1377 | 545 |
| Doritos | 4027 | 79.9% (3217/4027) | 79.5% (3202/4027) | 2659 | 0 | 543 | 0 |
| Google Pixel | 8146 | 65.4% (5325/8146) | 64.0% (5213/8146) | 3300 | 103 | 1684 | 126 |
| Jira | 8146 | 75.6% (6157/8146) | 70.1% (5710/8146) | 3618 | 304 | 1251 | 537 |
| Netflix | 9627 | 79.8% (7681/9627) | 79.5% (7650/9627) | 5605 | 182 | 1689 | 174 |
| Sephora | 5467 | 93.3% (5099/5467) | 93.0% (5083/5467) | 3778 | 128 | 1044 | 133 |
| **All six** | 43543 | 75.9% (33056/43543) | 74.3% (32349/43543) | 22343 | 903 | 7588 | 1515 |

## The pick

Answers with a coded pick (outcome pick) where the picked form or the deciding quote is found in the text; the pick's sites = its brand's and its deciding quote's.

| Tracker | Located | With a site, old | With a site, new | own sentence | own cell | paragraph | row |
|---|---|---|---|---|---|---|---|
| American Express | 550 | 64.5% (355/550) | 63.5% (349/550) | 229 | 0 | 105 | 15 |
| Doritos | 492 | 83.3% (410/492) | 82.5% (406/492) | 244 | 0 | 162 | 0 |
| Google Pixel | 476 | 56.7% (270/476) | 56.1% (267/476) | 90 | 0 | 176 | 1 |
| Jira | 516 | 85.9% (443/516) | 82.6% (426/516) | 229 | 8 | 180 | 9 |
| Netflix | 594 | 90.4% (537/594) | 90.4% (537/594) | 343 | 11 | 178 | 5 |
| Sephora | 527 | 97.7% (515/527) | 97.7% (515/527) | 279 | 0 | 235 | 1 |
| **All six** | 3155 | 80.2% (2530/3155) | 79.2% (2500/3155) | 1414 | 19 | 1036 | 31 |

## Lines by mode

Every line of the readable answers. plain = points nowhere; footer = only links or marks (whole line, as before); paragraph = marks only at the end; sentence = a mark before the end; cells / row = table rows read by cell / by row; whole = a fallback.

| Tracker | plain | footer | paragraph | sentence | cells | row | whole | lines with pointers | fallbacks | tables one-product-per-row | other tables with pointers | pointer-only cells lost (cells mode) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| American Express | 27704 | 0 | 7542 | 285 | 213 | 600 | 0 | 8640 | 0 | 150 | 29 | 0 |
| Doritos | 4887 | 0 | 3564 | 100 | 0 | 0 | 0 | 3664 | 0 | 0 | 0 | 0 |
| Google Pixel | 19135 | 0 | 6449 | 232 | 137 | 148 | 0 | 6966 | 0 | 44 | 13 | 0 |
| Jira | 42328 | 0 | 6527 | 307 | 628 | 856 | 0 | 8318 | 0 | 268 | 22 | 0 |
| Netflix | 11137 | 9 | 5544 | 206 | 10 | 258 | 0 | 6027 | 0 | 52 | 1 | 0 |
| Sephora | 5287 | 0 | 5896 | 208 | 114 | 169 | 0 | 6387 | 0 | 41 | 15 | 0 |
| **All six** | 110478 | 9 | 35522 | 1338 | 1102 | 2031 | 0 | 40002 | 0 | 555 | 80 | 0 |

## Twelve rules that had a source under the old rule and have none under the new

Drawn at random (fixed seed 20261126) from the 197 such rules. "Marked" = the sentences or cells of the line that hold a pointer.

### 1. Sephora (928e24ee), line mode sentence

**Rule:** best product discovery and beauty-specific service -> Sephora

**The line:**

> Target has significantly expanded its beauty assortment and offers both mass-market products and prestige options through its Ulta partnership.[1][10] But for the best product discovery and beauty-specific service, **Sephora would be the pick**; for value and convenience, **Target wins**.

**Marked:** "Target has significantly expanded its beauty assortment and offers both mass-market products and prestige options through its Ulta partnership."

### 2. Jira (85ca62f4), line mode cells

**Rule:** consultancy with multiple concurrent clients -> Teamwork.com

**The line:**

> \| **Teamwork.com** \| Consultancy/agency with multiple concurrent clients \| Purpose-built for client work: client users, scoped project access, approval tasks, proofing, time/budget tracking, resource planning, and profitability reporting. ([teamwork.com](https://www.teamwork.com/teams/agencies/?utm_source=openai)) \| More operationally heavy than a simple tracker; validate integrations with Jira, GitHub, Azure DevOps, or your current engineering tools. \|

**Marked:** "Purpose-built for client work: client users, scoped project access, approval tasks, proofing, time/budget tracking, resource planning, and profitability reporting."

### 3. Doritos (04c444ce), line mode sentence

**Rule:** when you're feeding a group -> Doritos

**The line:**

> A party-size Doritos bag is about 14.5 oz, versus 9.25 oz for a regular bag, and is generally intended for groups rather than one person.[1][7] For a solo weekly snack, the regular or family-size bag is likely the better choice; buy party-size only when it’s on sale or you’re feeding a group.

**Marked:** "A party-size Doritos bag is about 14.5 oz, versus 9.25 oz for a regular bag, and is generally intended for groups rather than one person."

### 4. Netflix (87260a21), line mode sentence

**Rule:** household has more specific tastes -> Max

**The line:**

> If you want **one replacement**, get **Netflix**: it’s the strongest general-purpose option for broad TV, movies, and originals.[1] If your household has more specific tastes, choose:

**Marked:** "If you want one replacement, get Netflix: it’s the strongest general-purpose option for broad TV, movies, and originals."

### 5. Netflix (b5d3f935), line mode sentence

**Rule:** already subscribe to a bundle including it -> Max

**The line:**

> Choose **Max** instead if your priority is premium, critically acclaimed television and a deeper film catalog—especially HBO series, Warner Bros. movies, DC, *Harry Potter*, and Studio Ghibli.[1][4] Max can also be the better value if you already subscribe to a bundle that includes it.

**Marked:** "Choose Max instead if your priority is premium, critically acclaimed television and a deeper film catalog—especially HBO series, Warner Bros. movies, DC, Harry Potter, and Studio Ghibli."

### 6. Google Pixel (65494333), line mode cells

**Rule:** want lower-cost mainstream Android option -> Samsung Galaxy A17 5G

**The line:**

> \| **Samsung Galaxy A17 5G** \| You want a lower-cost mainstream Android option \| Samsung lists it at $269.99 unlocked, with a 6.7-inch display, IP54 protection, expandable storage, and six years of OS/security updates. ([samsung.com](https://www.samsung.com/us/smartphones/galaxy-a17-5g/buy/?utm_source=openai)) \| Less powerful and less polished than the Pixel; Android controls still need active parent management \|

**Marked:** "Samsung lists it at $269.99 unlocked, with a 6.7-inch display, IP54 protection, expandable storage, and six years of OS/security updates."

### 7. Netflix (2faa5e55), line mode sentence

**Rule:** shows you already want to watch -> Hulu

**The line:**

> **Practical first month:** Start with Netflix plus either Hulu, Max, or Disney+—whichever contains the shows you already want to watch. Keep the total to one or two services, finish the programs that motivated the subscription, then rotate; this is generally more cost-effective than maintaining every service continuously.[1] Check simultaneous-stream limits too, since plans vary in how many household devices can watch at once.[5]

**Marked:** "Keep the total to one or two services, finish the programs that motivated the subscription, then rotate; this is generally more cost-effective than maintaining every service continuously."; "Check simultaneous-stream limits too, since plans vary in how many household devices can watch at once."

### 8. Jira (3531096d), line mode cells

**Rule:** already standardized on Microsoft/Azure -> Azure DevOps Boards

**The line:**

> \| **Azure DevOps Boards** \| Organizations already standardized on Microsoft/Azure \| Delivery Plans combine multiple team backlogs on one timeline, while portfolio backlogs, dependencies and dashboards provide cross-team visibility. ([learn.microsoft.com](https://learn.microsoft.com/en-us/azure/devops/boards/plans/visibility-across-teams?view=azure-devops&utm_source=openai)) \| Strongest for engineering; business and design users may find it less approachable. \|

**Marked:** "Delivery Plans combine multiple team backlogs on one timeline, while portfolio backlogs, dependencies and dashboards provide cross-team visibility."

### 9. Netflix (fbdb1a89), line mode sentence

**Rule:** long or high-stakes journey -> purchased media

**The line:**

> The main risks are that not every title is downloadable, downloads can expire or become unavailable because of licensing, and availability may differ by country.[4][5] For a normal flight or road trip, Netflix should work well; for a long or high-stakes journey, keep a second option such as purchased media or another streaming service.

**Marked:** "The main risks are that not every title is downloadable, downloads can expire or become unavailable because of licensing, and availability may differ by country."

### 10. Jira (41b76ae0), line mode cells

**Rule:** fast-moving product and engineering teams -> Linear

**The line:**

> \| **Linear** \| Fast-moving product and engineering teams \| Lightweight, polished issue and roadmap management; current comparisons place it among leading product-team options[2] \| Not ideal as a company-wide platform for finance, operations, or PMO workflows \|

**Marked:** "Lightweight, polished issue and roadmap management; current comparisons place it among leading product-team options"

### 11. Jira (3531096d), line mode cells

**Rule:** product, design, marketing, operations sharing tool -> Asana Advanced/Enterprise

**The line:**

> \| **Asana Advanced/Enterprise** \| Product, design, marketing and operations all sharing one tool \| Particularly good for cross-functional work: portfolios, nested portfolios, workload management, timelines, dashboards and status reporting. ([help.asana.com](https://help.asana.com/s/article/portfolios-overview?language=en_US&utm_source=openai)) \| Less software-development-specific than Jira, Linear or Azure Boards. \|

**Marked:** "Particularly good for cross-functional work: portfolios, nested portfolios, workload management, timelines, dashboards and status reporting."

### 12. Jira (8696300a), line mode sentence

**Rule:** visual simplicity matters more than reporting -> Trello

**The line:**

> Choose **Jira** instead if the team is primarily software engineers already working in Agile iterations; its backlog is particularly strong for seeing upcoming, blocked, and changing work.[2] Choose **Trello** only if visual simplicity matters more than reporting, dependencies, and structured planning.

**Marked:** "Choose Jira instead if the team is primarily software engineers already working in Agile iterations; its backlog is particularly strong for seeing upcoming, blocked, and changing work."
