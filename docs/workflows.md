# Platform Workflows & Gap Analysis

This document maps the SMS/MLR methodology phases (see [methodology.md](methodology.md)) to the platform's implemented features, and identifies gaps. How the screening works in detail (decision rule, runs, estimates, checks) is in [How Screening Works](screening.md).

---

## Workflow Mapping

### Phase 0: Setting Up

| Step | Platform Feature | Status | Location |
|------|-----------------|--------|----------|
| Run the whole app | Containers for database, files, python service and frontend; database migrations on every start | ✅ | `./scripts/up.sh` |
| Run it for a team | ORCID sign-in gate in front of the app, with a list of allowed ORCID iDs | ✅ | `./scripts/up.sh server` |
| Check the installation | Setup check: database, file store, python service, code versions, API keys, each model with its settings, price and rate limits | ✅ | Header → Setup check |
| Test the models | One small call to each screening model: answers, speed, the model version that answered, the account's rate limits | ✅ | Setup check → Test the models |
| Pace the calls | Rate limits per provider as settings, or read from the provider's answers; papers screened at once as a setting | ✅ | `python-service/.env` |

### Phase 1: Planning

| Step | Platform Feature | Status | Location |
|------|-----------------|--------|----------|
| Create study | Study creation form | ✅ | `/studies/new` |
| See what comes next | Every step from the plan to the report, how many papers it has dealt with, and a link to what is missing | ✅ | `/studies/[id]` |
| Define motivation | Overview tab editor | ✅ | `/studies/[id]/parameters` → Overview |
| Define research questions | Research Questions editor (reorderable) | ✅ | `/studies/[id]/parameters` → Research Questions |
| Define inclusion criteria | Criteria editor (ordered list) | ✅ | `/studies/[id]/parameters` → Criteria |
| Define exclusion criteria | Criteria editor (ordered list) | ✅ | `/studies/[id]/parameters` → Criteria |
| Define classification scheme | Facets with a question and defined categories; standard facets to start from | ✅ | `/studies/[id]/classification` |
| Configure analysis recipes | Recipe editor | ✅ | `/studies/[id]/parameters` → Recipes |

### Phase 2: Search

| Step | Platform Feature | Status | Location |
|------|-----------------|--------|----------|
| Document search protocol | Search Protocol editor | ✅ | `/studies/[id]/parameters` → Search Protocol |
| Record databases searched | Search protocol entries (database, string, date range, count) | ✅ | |
| Execute database searches | Manual (external) | ✅ By design | User searches databases outside the tool |
| Grey literature search | Manual (external) | ✅ By design | User searches Google etc. outside the tool |
| Snowballing (Wohlin 2014) | Backward and forward from included papers, one round after the other, from two citation indexes; basic criteria, titles, then the normal screening; efficiency of each round; when to stop; the most active authors | ✅ | Snowballing page |
| Citation matrix (Wohlin 2014) | Which included paper cites which, and groups without references between them; CSV and LaTeX | ✅ | Snowballing page → Who cites whom |
| Check the search against known papers | Search check: a quasi-gold standard (CSV of titles or DOIs) looked for among the study's papers; share found with 95% interval, and what the screening decided on them | ✅ | Screening page → Search check |

### Phase 3: Screening (Source Import & Selection)

| Step | Platform Feature | Status | Location |
|------|-----------------|--------|----------|
| Import from IEEE Xplore (CSV) | Bulk import with IEEE parser | ✅ | `/studies/[id]/sources/add` → Bulk |
| Import from ACM (BibTeX) | Bulk import with ACM parser | ✅ | `/studies/[id]/sources/add` → Bulk |
| Import from SCOPUS (CSV) | Bulk import with SCOPUS parser | ✅ | `/studies/[id]/sources/add` → Bulk |
| Import any CSV with a title column | Plain CSV import, e.g. a Semantic Scholar export | ✅ | `/studies/[id]/sources/add` → Bulk → Other source |
| Import single PDF | PDF upload with metadata extraction | ✅ | `/studies/[id]/sources/add` → PDF |
| Import URL/webpage | "Fetch Metadata" reads the one page at an address: what it says of itself in its tags, its text, or its PDF; keeps to robots.txt | ✅ | `/studies/[id]/sources/add` → URL |
| Chrome extension | Attaches the PDF of the paper that is open in a library, or adds a paper or web page with its metadata | ✅ | The extension's window |
| Duplicate detection | By DOI, or by title and year for records without a DOI, also within one file | ✅ | Import pipeline |
| Criteria, cost and time before each run | The criteria as they are saved, and an estimate by model from the rendered prompts and earlier runs; the run starts only once confirmed | ✅ | Import, resume, full texts, classification |
| AI screening (inclusion/exclusion) | LLM evaluates per criterion with confidence | ✅ | Source detail → Analysis panel |
| Multi-LLM voting | Yes, no or unclear from Claude, OpenAI and Gemini on every criterion; more than half decide, and a criterion left open sends the paper to Needs review, never out | ✅ | Automatic when 2+ providers configured |
| Evidence for every vote | The words of the paper each vote rests on, looked up in the title and abstract, marked there, and flagged when they are not in the text | ✅ | Source detail → Abstract, Analysis panel |
| The verdict in plain words | Which criteria excluded a paper or stayed undecided, and how the models voted on them | ✅ | Source detail → Analysis panel |
| Resume an interrupted screening | Papers a stopped screening left behind are found and offered for screening, with what stopped it | ✅ | Sources page banner |
| Never judge without one of the models | A provider without credit, quota or a valid key, or down for long, stops the run; the papers left wait, and the run keeps the reason | ✅ | All runs |
| Record of every run | Code versions, models and settings, prompt fingerprint, criteria, outcomes, tokens and cost of every run | ✅ | Screening page |
| Fixed set-up | The set-up of the run that was measured is fixed; a screening that would differ says so before it starts and on record, also when a provider answers with another version of a model | ✅ | Screening page → "Fix this set-up" |
| Free PDFs | Looked for on arXiv, Unpaywall, OpenAlex (with its archive) and Semantic Scholar, in the server; stored only when it is the right paper; the sites of ACM, IEEE, Elsevier and Wiley are never asked | ✅ | Sources → Get the PDFs |
| Many PDFs at once | Each matched with its paper by the DOI or title on its first pages, looked over by a person, then stored | ✅ | Sources → Get the PDFs |
| PDFs still missing | By library, with links, what is free to read, and why the search found none; CSV and RIS | ✅ | Sources → Get the PDFs |
| Full-text screening | Every kept paper whose text is stored, against the same criteria, in the server; papers without their text wait for it | ✅ | Sources → Pending → Screen the full texts |
| A look into the texts | A search inside the stored PDFs and pages and the records: word forms, phrases, OR, exclusion, beginnings of words; each find with its page and passage; what the search cannot see is named; CSV | ✅ | Sources → In the full texts |
| Manual decision | A person's decision is logged apart from the tool's verdict, with the criterion and a note as the reason | ✅ | Read papers; paper page → Decide |
| Papers the tool left open | Read one by one with what each model said and quoted; include, uncertain or excluded by a criterion, one key each | ✅ | Read papers |
| Two people on their own | The same random set for every reviewer, read without the tool's verdict or anyone else's decisions | ✅ | Read papers → Reviewers |
| Inter-rater agreement between two people | The cases A to F and Cohen's kappa; disagreements discussed on their own page; decision rules "most inclusive" and "discuss disagreements" (Petersen et al. 2015, Table 6) | ✅ | Read papers → Two reviewers compared |
| Check of the exclusions | Seeded 10% draw of the agreed exclusions per import, read by a person; all of the import when one should have been kept | ✅ | Sources → Exclusion check tab |
| Tool against a person | Recall, precision, agreement and Cohen's kappa with 95% intervals against a person's own decisions; every difference with the quotes, to note its cause | ✅ | Screening page |
| Pilot the wording of the criteria | Screen the same papers again after a change; every run's results stay and are compared with the same person; report for the protocol | ✅ | Screening page → Screen again, By run |
| Compare the models | Each model alone against the vote and a person, the votes that failed with what the provider said, and a table for the paper | ✅ | Screening page → By model; Analysis → For the Paper |
| Stability of the screening | A seeded sample (half passed on, half excluded) screened once more; agreement, weighted kappa, changes by criterion and by model | ✅ | Screening page → Stability check |
| PRISMA flow diagram | Counts per stage, the excluded papers by their first exclusion reason, PNG export | ✅ | Analysis → Overview |
| Every vote as data | One row per vote with model, quote, the reply of the model as it came, run, the person's decision and the exclusion check | ✅ | Sources → Export → Export Votes (CSV) |

### Phase 4: Data Extraction & Classification

| Step | Platform Feature | Status | Location |
|------|-----------------|--------|----------|
| Classify the included papers | All facets in one call, by the definitions of the scheme, with one model or several that vote; each answer with its quote | ✅ | Classification → Classify the papers |
| Adaptive reading depth (Petersen et al. 2008) | Title and abstract first; introduction and conclusion, then the full text, only for what stays open | ✅ | Classification → How deep to read |
| Research type by rules (Petersen et al. 2015, Table 7) | Six yes or no questions, and the decision table gives the type | ✅ | Classification → Standard facets |
| Check the answers | What is open, rests on no words of the paper, or divides the models, one paper at a time; a person's word stays | ✅ | Classification → Check the answers |
| Keywording, step 1 | Concepts in the papers' own words, each with its quote | ✅ | Facet "Concepts, coded later" |
| Keywording, step 2 (open coding) | Concepts grouped into defined categories; merge, split, set aside, undo; suggestions by a model; saturation curve | ✅ | Classification → Group them into categories |
| Evolving scheme | Every change with its date and what it did to the papers; answers given under other words are marked and can be renewed | ✅ | Classification → How the scheme came about |
| Facets from the record | Year, venue and type of venue without a model | ✅ | Facet "From the record" |
| Reliability of the classification | A random sample classified again by another person, or later by the same one; kappa for each facet | ✅ | Classification → Classify a sample a second time |

### Phase 5: Analysis & Visualization

| Step | Platform Feature | Status | Location |
|------|-----------------|--------|----------|
| Flow of the papers | PRISMA 2020 diagram: databases and other routes, title and abstract and full text apart, reasons, what is still open | ✅ | `/studies/[id]/analysis` → Overview |
| Summary statistics | Counts, year range, venues, how far each facet is | ✅ | Analysis → Overview |
| Systematic map | Bubble plot with the topic in rows and a facet on each side (Petersen et al. 2008), or a heatmap, with the tables below | ✅ | Analysis → Systematic Maps |
| Frequency distributions | Bars, pie and table for each facet and field of the record | ✅ | Analysis → Distributions |
| Time-series trends | Papers per year, in all or by category; says when the last year is not complete | ✅ | Analysis → Trends |
| Gap analysis | Categories and pairs of categories with few papers or none | ✅ | Analysis → Research Gaps |
| Data table | Every included paper with its categories | ✅ | Analysis → Data Table |
| Papers behind a number | Click a bubble, a cell or a category | ✅ | Every tab |
| Answers to the questions | Drafts from the counts, with every number looked up in the tables | ✅ | Analysis → RQ Answers |

### Phase 6: Export & Reporting

| Step | Platform Feature | Status | Location |
|------|-----------------|--------|----------|
| Export sources (BibTeX) | Filtered export (included or all) | ✅ | Source list → Export |
| Export sources (RIS) | Filtered export (included or all) | ✅ | Source list → Export |
| Replication package | One ZIP file to publish: papers, decisions, votes, classification, runs, prompts, references and tables, with a README | ✅ | Analysis → For the Paper |
| Full dataset export (Excel) | Multi-sheet workbook (protocol, sources, classifications) | ✅ | Study export |
| Figures | SVG for the paper, PNG for slides | ✅ | Analysis tabs → Export |
| Tables | LaTeX, Markdown and CSV, one by one or all in one file, with the included and the borderline papers for the appendix | ✅ | Analysis → For the Paper |
| Codebook | Every category with its definition and an example, the words of an included paper that a person confirmed or the models are surest of | ✅ | Analysis → For the Paper → Classification scheme |
| Method checklist | The 26 actions and five rubrics of Petersen et al. (2015), from the study's data and people's notes | ✅ | Method checklist |
| Threats to validity | Five kinds, each with the study's figures to discuss it with | ✅ | Method checklist |
| Screening runs (JSON) | Every run with its set-up, outcomes and cost | ✅ | Screening page → Download |
| Move a whole study | One ZIP file with every record and file of the study; import as it is or as a copy, also on another installation | ✅ | Study page → Export study; Studies → Import study |

### Grey Literature (MLR Extensions)

| Step | Platform Feature | Status | Location |
|------|-----------------|--------|----------|
| URL/webpage import | URL source form + metadata extraction | ✅ | Sources → Add → URL |
| Web content | The text of a page is stored by the tool (public pages) or through the Chrome extension (pages behind a sign-in or built by scripts); a page added without its text can be read later | ✅ | Sources → Add → URL; the source's page |
| GL quality assessment | None | ❌ Gap | No quality tiers or scoring |
| GL-specific search | None | ❌ Gap (acceptable) | Same as academic: user searches externally |

---

## Identified Gaps

### 1. Grey Literature Quality Assessment
**Priority: Low.** The methodology recommends assessing GL quality using tiered criteria (authority, methodology, objectivity, date). This could be a simple quality score field on sources imported via URL, or an automated LLM-based assessment.

### 2. Accounts and Roles
**Priority: Low.** On a team server, every ORCID iD on the list can do everything. Roles (who may screen, who may change the criteria, who may not see another reviewer's decisions) would need accounts inside the app.

### 3. Local Models
**Priority: Low, planned.** Open models served on the team's own hardware (for example at the LRZ) as a fourth voter or in place of a provider. Also a prompt and model change, with the same timing rule.

---

## Key User Workflows (E2E Test Coverage)

These are the end-to-end workflows that the E2E tests verify:

1. **Study Lifecycle**: Create study → configure parameters → verify overview
2. **Source Import**: Import BibTeX file → review preview → confirm the cost and time → verify in list
3. **Screening**: View source → trigger AI analysis → see recommendation → override decision
4. **Calibration**: Write criteria → import and screen a pilot file → compare with a person → note why they differ → change the criteria, screen again, compare the runs → two reviewers read the papers, are compared, and a decision rule is applied
5. **Full text**: Keep a paper with its PDF → screen the full texts → leave the page → the paper is included
6. **PDFs**: Look for free copies → the others by library → several saved PDFs uploaded at once → the full texts can be screened → a scan among them is not judged, is named, and gives way to a copy with text; the PDF of another paper is asked about; the Chrome extension attaches PDFs at pages built like those of IEEE and ACM
7. **Snowballing**: Look up two included papers → leave out by language and title → screen the rest → a second round finds nothing new → citation matrix
8. **Classification**: Set up the scheme → classify → correct an answer, which stays → group concepts, undo, take suggestions → a second person classifies a sample
9. **Analysis**: Every tab before there are papers → the flow diagram follows a paper excluded on its full text → the map, the papers behind a bubble, figure and table saved → answers drafted, an unknown number marked → all tables as LaTeX with their references
10. **Web pages**: A page added by its address, with what it says of itself and its text → a page that programs may not read, added without its text and with the reason → the PDF that a page names → a page read later; the Chrome extension adds a PDF that is open in the browser, and one that a page shows in itself
11. **Search in the texts**: Switch it on → the texts are read by themselves → a word found inside a PDF with its page, a phrase, alternatives and an exclusion → a scan is named, and the page of the paper takes a copy with text
12. **Method checklist**: Tick an action done elsewhere, with a note → write about a threat to validity → the share of the actions follows

The CI starts the whole app in its containers, runs these workflows in a browser there, and checks the app end to end: the database migrations, the setup check, the search check, a study exported and imported again (as it is and as a copy), and the sign-in gate turning away anyone not signed in.
