# Tables: the case I can't settle by position

2026-11-26. Real answers from the test copy; tables shown as written. Read-only, no model calls.

## Where marks sit in tables

635 tables in search answers carry at least one mark. Their rows:

| Where the marks are in the row | Rows |
|---|---|
| Only in the last cell | 2,023 |
| In some cells, not only the last | 835 |
| In every cell after the label | 275 |
| In the row's label (first cell) | 4 |
| In a column heading | 0 |
| No marks | 587 |

Marks in a column heading never occur. Marks in a row label occur in 4 rows, all in tables that have no label column (table D). So the column and row-label cases are not real in our data. The open case is the first line: two rows in three that carry a mark.


---

## A. One product per row, marks only in the last cell

**Asked:** Which premium credit cards are worth looking into for someone who travels frequently and doesn't mind a big annual fee?

**Assistant:** sonar-pro

| Card | Best for | Annual fee | Why consider it |
|---|---|---:|---|
| **Capital One Venture X Rewards** | Best overall value and simplicity | **$395** | Airport-lounge access, a travel-credit-and-anniversary-bonus structure that can largely offset the fee, and flexible rewards earning. It is often the easiest premium card to justify financially.[1][4] |
| **Chase Sapphire Reserve** | Travel protections and Hyatt/Chase points | **$795** | Strong travel protections, premium travel benefits, and access to valuable Chase transfer partners, including Hyatt.[1] |
| **American Express Platinum** | Luxury lounges and premium lifestyle benefits | **$895** | Extensive lounge access and a broad collection of travel, entertainment, and lifestyle credits. It can repay the fee, but generally requires actively using many credits.[3][4] |
| **Citi Strata Elite** | Citi ThankYou points and a lower luxury-card fee | **$595** | A newer premium option worth comparing if Citi’s transfer partners and credits fit your travel patterns.[1][4] |

**What to look at:** Each row is one card. The mark is at the end of the "Why consider it" cell. "Best for" is where a coded rule would sit (best overall value and simplicity → Venture X), and it has no mark.

**The two readings:** **Cell only:** the rule in "Best for" gets no source. **Whole row:** it gets [1][4]. Nothing in the row is about another product, so the row reading credits no wrong brand.


---

## B. The same shape, two rows

**Asked:** If I'm choosing a streaming service, should I go with Max or Netflix? Why that one?

**Assistant:** sonar-pro

| Choose | Best for | Why |
|---|---|---|
| **Netflix** | Variety, frequent releases, family viewing, international shows | Broader library, binge-friendly releases, strong recommendations, games, and parental controls.[1][9] |
| **Max** | HBO dramas, blockbuster films, film enthusiasts | HBO’s acclaimed series plus Warner Bros., DC, and other premium film catalogs.[1][5] |

**What to look at:** Same as A.

**The two readings:** Same as A.


---

## C. One brand per column, marks only in the last cell on some rows

**Asked:** Jira vs Linear for project management: which one should I pick, and why?

**Assistant:** sonar

| Consideration | Linear | Jira |
|---|---|---|
| Best fit | Startups and small-to-midsize software teams | Larger or cross-functional organizations |
| User experience | Fast, clean, keyboard-friendly, minimal configuration[1][4] | More complex, with a steeper learning curve[6] |
| Workflow | Opinionated around issues, cycles, projects, and initiatives[1] | Highly configurable: custom fields, issue types, workflows, validators, and automation[1] |
| Administration | Usually little dedicated administration | Often benefits from a Jira admin or PMO |
| Reporting and governance | Good for straightforward product-development tracking | Stronger for complex reporting, permissions, compliance, and audit requirements[2][3] |
| Broader organization | Primarily product and engineering | Can support engineering, operations, business teams, and service management[8] |
| Ecosystem | Focused and streamlined | Large marketplace and strong Confluence/Jira Service Management integration[1][3] |

**What to look at:** This is the table in your picture. Each column is one brand. On the rows "Reporting and governance", "Broader organization" and "Ecosystem" only the last cell (Jira) has marks.

**The two readings:** **Cell only:** the marks count for the Jira cell. **Whole row:** they would also count for the Linear cell, which is a claim about a different brand.


---

## D. No label column; every cell is its own claim

**Asked:** Which would you choose for a smartphone, Apple iPhone or Google Pixel? I'd like to know why.

**Assistant:** sonar

| Choose iPhone if you prioritize… | Choose Pixel if you prioritize… |
|---|---|
| Best video recording and gaming performance[9] | Strong still photography and AI editing[1][9] |
| Seamless Mac, iPad, Apple Watch, and AirPods integration[3][9] | Google apps, Gemini, and a more customizable interface[3][6] |
| Consistent app quality and long-term resale value[1][2] | Lower prices and better value[1][7] |
| A polished, controlled user experience[3] | A clean, flexible Android experience[3] |

**What to look at:** Each cell is a claim about one brand with its own marks.

**The two readings:** Cell only is the only reading that makes sense here.


---

## What separates A and B from C

Not the position of the mark: in all three it is alone in the last cell. What differs is what a row is. In A and B a row is one product. In C a row is one topic and each column is a product.

---

## E. One product per row, the only marks in a middle cell (added after the build)

**Asked:** As a dev consultancy working on several client projects, we need a shared tracker clients can use to review where things stand and approve work. What options should we examine first?

**Assistant:** gpt-5.6-luna-search

| Option | Best fit | Why shortlist it | Watch-outs |
|---|---|---|---|
| **Teamwork.com** | Consultancy/agency with multiple concurrent clients | Purpose-built for client work: client users, scoped project access, approval tasks, proofing, time/budget tracking, resource planning, and profitability reporting. ([teamwork.com](https://www.teamwork.com/teams/agencies/?utm_source=openai)) | More operationally heavy than a simple tracker; validate integrations with Jira, GitHub, Azure DevOps, or your current engineering tools. |
| **Asana Client Management** | Teams already using Asana or wanting polished project/status workflows | Offers a dedicated client portal for status, timelines, files, feedback, and approvals while keeping internal work private. Clients can comment, upload files, create tasks, and mark tasks complete; portal access does not consume a paid license, though clients need an Asana account. ([asana.com](https://asana.com/product/client-management?trk=article-ssr-frontend-pulse_little-text-block&utm_source=openai)) | The newer client-management offering may involve higher-tier plans or sales engagement; confirm availability and pricing for your account. |
| **Airtable + Portals** | You want a highly customized tracker and can define your own workflow | Excellent for building a tailored client dashboard around projects, milestones, deliverables, risks, requests, decisions, and approvals. Portals provide branded external access to selected interfaces and data subsets. ([support.airtable.com](https://support.airtable.com/articles/5415076460-using-airtable-portals-for-external-collaborators?utm_source=openai)) | You’ll need to design the workflow, permissions, notifications, and approval audit trail carefully. It can become a custom application that you must maintain. |
| **Basecamp** | Clients primarily need simple status, discussions, files, and to-dos | Very approachable for clients and supports selectively exposing project content to them. It’s a good “one shared project room” model. ([basecamp.com](https://basecamp.com/shapeup/3.2-chapter-11?utm_source=openai)) | Less suitable if you need structured approvals, version-specific sign-off, resource planning, engineering metrics, or detailed reporting. |
| **Approval-first tools such as Ancor or TryApprove** | The main pain is reviewing deliverables and getting explicit sign-off | These focus on version-specific review, feedback, approval records, and reducing email-based sign-off. Ancor, for example, ties approvals to a specific version and records who approved what and when. ([getancor.com](https://getancor.com/client-approval-software?utm_source=openai)) | They may not replace your project-management or engineering system. Treat them as a client-facing approval layer, not necessarily your system of record. |

**What to look at:** Each row is one tool, as in A and B. The only source in a row sits in "Why shortlist it", the third of four cells. "Watch-outs" after it has none.

**The two readings:** **Cell only (as built):** the source counts for "Why shortlist it" alone, so a rule in "Best fit" gets nothing. **Whole row:** it counts for the row, as in A. 806 table rows on the test copy have their only marks in one cell that is not the last.
