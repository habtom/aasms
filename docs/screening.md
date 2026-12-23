# How Screening Works

Part of the [documentation](README.md) of the SMS Assistant. For researchers: what the tool does when it screens, what it keeps, and how to measure it against people. The pages of the app that it names are the Sources page, the Screening page and "Read papers".

On this page:

- [Two passes](#two-passes)
- [Decision rule](#decision-rule)
- [Evidence](#evidence)
- [Status after the screenings](#status-after-the-screenings)
- [The tool's verdict and people's decisions](#the-tools-verdict-and-peoples-decisions)
- [Record of each run](#record-of-each-run)
- [Cost and time before each run](#cost-and-time-before-each-run)
- [Measuring the screening](#measuring-the-screening)
- [The fixed set-up](#the-fixed-set-up)
- [Screening again with another wording](#screening-again-with-another-wording)
- [Reading papers in the app](#reading-papers-in-the-app)
- [Two reviewers compared](#two-reviewers-compared)
- [Stability check](#stability-check)
- [Checking the search](#checking-the-search)
- [Checking the exclusions](#checking-the-exclusions)
- [What is kept](#what-is-kept)
- [The replies as they came](#the-replies-as-they-came)

## Two passes

Bulk Upload screens every new record on title and abstract once you confirm it ("Checking relevance...", five records at a time); see the cost and time estimate below. Once the screening has started, closing the browser tab does not stop it: the results are saved as long as both services keep running. If it stops before it has finished ([a provider answers no more](configuration.md#models-for-a-study), the computer slept, a service was restarted) or fails on a paper, the Sources page says how many papers were never screened, with the reason, and offers "Screen them now". Papers that a running screening is still working on are never screened a second time. Later, "Screen the full texts" on the Sources page (tab "Pending", or Batch Actions) screens the papers that passed again, on their text: the stored PDF or web page, three papers at a time (`FULL_TEXT_CONCURRENCY`), in the server, so that the page may be closed. A paper whose text is missing waits for it, since asking the abstract the same questions again would add nothing; see [Getting the PDFs](pdfs.md). So does a paper whose stored file holds no text, such as a scan: no model is asked about it, and it is marked "PDF without text". On its own page you can include it without its text, as your decision. A paper on which the models fail stays where it was, to be screened again.

## Decision rule

Each criterion is judged on its own. With two or more API keys, every configured provider votes with its small model (see the model settings under [Environment Variables](configuration.md)) and answers "yes", "no" or "unclear" (the text leaves it open); an answer that more than half of the valid votes give decides the criterion. A paper is kept when every inclusion criterion is met and no exclusion criterion is. A criterion without such a majority for yes or no, or with fewer than two valid votes, is undecided: if a decided criterion already rules the paper out, the paper is excluded; otherwise it goes to **Needs review** for a person to decide. With one API key that model decides alone; "unclear" or an answer that cannot be used leaves that criterion undecided, with the same consequence. (A provider that does not answer at all is another matter: the paper is then not judged.) A criterion may say itself how to answer when the text leaves it open; the models then follow it. The full-text screening follows the same rule, whether it runs for all papers or for one after its PDF was uploaded, and each is recorded as a screening run.

## Evidence

Before it answers, each model copies the words of the paper its answer rests on (at most 40, from one place); after the answer it explains it in one or two sentences. The app looks the quote up in the text the model was given; case, punctuation and typographic variants do not matter, and a long quote may differ in a word or two. The paper page marks the quotes in the abstract with the criteria they stand for. A quote that is not there is flagged, and the vote summary counts such quotes; the vote still counts, so read these papers with care. The models see the title, venue, date and abstract (and the text, for the full-text screening), but not the authors.

## Status after the screenings

| Status | On the Sources page | Meaning |
|--------|---------------------|---------|
| `PENDING` | Kept | Passed title and abstract: goes on to the full-text screening |
| `INCLUDED` | Included | Passed on its full text, or included by a person: part of the study |
| `EXCLUDED` | Excluded | Excluded by either screening, or by a person |
| `NEEDS_REVIEW` | Needs review | No decision: at least one criterion stayed open (unclear, no majority, or failed votes) |
| `ANALYZING_INCLUSION` | Not screened yet | Its screening was put off, or a stopped screening left it behind. The Sources page offers to screen it |

## The tool's verdict and people's decisions

The screening's verdict (`INCLUDE`, `EXCLUDE` or `REVIEW`) is stored in `screeningVerdict`, which people never change. The full-text screening's own verdict is stored apart as well (`fullTextVerdict`), and only where a text was read. (Before 24 December 2026 a scan was screened too, on its title and abstract. In a study with full-text verdicts from before, switch the [search in the texts](text-search.md) on: it names the files without text, and the verdicts of these papers are worth a look.) A person decides under "Read papers" or with "Decide" on the paper's page: include, exclude (with a criterion or a note), keep for the full text, or leave open. Each decision is logged as a `PersonDecision` and settles the final decision; moving a paper back to Kept lifts an earlier exclusion. The paper page shows both, with the verdict in plain words under it (which criteria excluded the paper or stayed undecided, and how the models voted on them), and so does the votes CSV (`screening_verdict`, `person_decision`, `person_decided_at`, and on a team server `person_decided_by`, the person's ORCID iD).

## Record of each run

Every screening, from an import, a resumed screening, a single paper or the full texts, is recorded when it starts: the commit of both services and whether either had uncommitted changes, the python service's set-up (one call per criterion or all criteria in one call, voting or one model, each model with its temperature and reasoning effort), a fingerprint of the screening prompts (a hash of the prompts rendered for a fixed made-up paper, which changes only when their wording or the form of the answers does), and the research questions and criteria exactly as sent to the models. It counts the outcomes as they come and is marked finished, or stopped when fewer papers came back than were sent, and keeps what stopped it or left papers unjudged (`problem`). The Screening page lists the runs, with the votes that failed by model and what the provider said, and downloads them as JSON; the votes CSV names each vote's run (`run_id`). The python service reports the same set-up at `GET /api/screening-config`.

## Cost and time before each run

Before a screening starts (after an import, for papers left unscreened, and for the full texts), the app shows the criteria every paper will be asked about, as they are saved, with what it should cost and how long it should take, by model, and starts only when you confirm (a study without criteria is not screened); after an import, "Later" leaves the papers unscreened for the Sources page. The python service renders the prompts the papers would get with the set-up of now and counts their tokens (no model is called). The tokens a model writes per call come from earlier finished runs with the same stage, mode and models; without them, from rough figures per provider, which the dialog says, because reasoning models bill their hidden reasoning as output and its length varies. The time is the larger of the rate limits in `python-service/src/core/rate_limiter.py` (counted as each provider counts them) and the papers at the screening's pace (five at once for the import screening, three for the full text, or the pace measured in earlier runs); the dialog names the limit that sets the pace. For the full text, a PDF not read yet counts as the longest text the analysis reads (100,000 characters), so that estimate is an upper bound. Every run records the tokens each model reported, paper by paper (`usage`), and the estimate made when it started (`estimate`); the Screening page shows the cost at the list prices of the run's start next to what was expected, and the progress card shows the cost so far. Prices are the providers' list prices in US dollars, dated in `python-service/src/core/pricing.py`; correct or add one with `MODEL_PRICES`. The python service also answers `POST /api/screening-estimate`.

## Measuring the screening

Under the runs, the Screening page compares the tool with one person's own decisions on the study's papers, made without the tool: read in the app ("Read papers"), or uploaded as a CSV with a DOI or Title column and a Decision column (include, uncertain or exclude; Reason and Note columns are optional). Against them the page shows recall (the share of the papers the person passed on that the tool passed on too), the share of the person's exclusions the tool passed on anyway, precision, agreement and Cohen's kappa, each with a 95% interval (Wilson for shares, large-sample standard error for kappa), and the full table. A paper sent to review, or that the person was uncertain about, counts as passed on, because a person reads it further. Every paper on which the two differ is listed, those the tool would have lost first; opened, it shows title and abstract with the quotes marked, each model's vote and the person's reason, and takes the cause of the difference (the wording of a criterion, an ambiguous paper, the tool or the person was wrong) with a note. "By model" shows what the same rule would have decided with the votes of each model alone, how often that model answered against the vote, and how many of its votes were unclear or failed: whether the majority is worth its price, and which model misleads it. "Per paper (CSV)" downloads the comparison, "Report for the protocol" the figures, the criteria and the noted differences as Markdown.

## The fixed set-up

What a calibration measured holds for later screenings only as far as they screen the same way. On the Screening page, "Fix this set-up" in the row of a run fixes the set-up of that run for the study: every model with its settings (temperature, reasoning effort, thinking level), whether the models vote, one call per criterion or all criteria in one call, the fingerprint of the prompts, and the research questions and criteria word for word. From then on:

- *Before a run.* The dialog with the cost and time says "The same set-up as fixed", or lists what the screening would do otherwise (for example another model because of a line in `python-service/.env`, a setting, a criterion with another wording, new prompts after an update of the tool). Such a screening starts only once "Screen with this other set-up all the same" is ticked. The card above the list of runs says the same for a screening started now.
- *On record.* Every screening of titles and abstracts is marked in the list of runs: "Fixed set-up" (the run itself), "Same set-up as fixed" or "Differs from the fixed set-up", with what differs. Runs from before the fix are compared with it too: they led up to it.
- *The version that answered.* A provider can change what a model name stands for. Each run records the model versions the providers named in their answers; a run in which a version answered that the fixed run never had says so, whatever the set-up.

*In another study.* A calibration often runs in a study of its own, apart from the study whose papers are then screened. That study takes the set-up over: its Screening page lists what other studies of the installation have fixed, with "Take it for this study", also before its first screening. The criteria of the calibration come along, so the study's own criteria are compared with them word for word: a slip in a copied criterion shows as a difference before anything is screened. On another computer, import the study of the calibration there first; its export carries what it fixed.

Fixing the set-up of another run puts it in the place of the earlier one, and "Lift" ends the comparison; both ask first, and every fix stays on record with the day it ended. The report for the protocol, `runs.json` (with `fixedSetup` for each run) and `fixed-setups.csv` in the replication package say which set-up was fixed and how each run stood to it. Not compared: the code of the tool apart from its prompts, which may change between runs (each run records its commits), and the full-text screening and the classification, which have no fixed set-up.

## Screening again with another wording

A pilot is there to improve the criteria. After a change under Parameters > Criteria, that tab and the Screening page say that the papers were screened with the earlier wording, and the Screening page offers "Screen again", which screens all or the chosen papers once more, after the usual cost estimate. The new verdicts replace the old ones on the papers, except where a person has decided; the votes of the earlier run are kept as superseded (Export > Export Votes (CSV) > "Every Run" on the Sources page includes them), and the result of every run on every paper stays. "By run" then shows recall, false alarms and kappa of each run against the same person, with the wording it was given and what changed, and "Show this run" opens the full comparison for it. No new study is needed for a new wording. When such a run stops early, the page says how many papers still have the verdict of an earlier wording and offers to screen them. A screening that stopped and was taken up again with the same models, prompts and criteria counts as one in the comparison, in the report and in the tables for the paper; the list of runs shows its parts.

## Reading papers in the app

"Read papers" in the sidebar shows one paper at a time with title, venue, year and abstract and saves each decision at once: `I` include, `U` uncertain, `1`, `2`, ... excluded because it does not meet an inclusion criterion or meets an exclusion criterion, `0` another reason, `N` a note, arrow keys to go back and forth. It serves three purposes:

- *Papers the tool left open* (Needs review), with what each model said and the words it quoted. Included and uncertain papers go on to the full text (`PENDING`), excluded ones are out, and the criterion given as the reason counts in the PRISMA diagram.
- *Reviewers on their own*: "Set of all papers" or "Random sample" makes a set that everyone reads in the same random order. A reviewer sees neither the tool's verdict nor anyone else's decisions, and the papers' status does not change. The decisions can then measure the tool on the Screening page.
- *Discussing disagreements* of two reviewers: both decisions side by side with their reasons, and the decision they agree on is stored apart, as "Consensus".

## Two reviewers compared

Below the sets, "Two reviewers compared" puts any two people who decided on the same papers into the table of Petersen, Vakkalanka and Kuzniarz (2015, Table 6): both include (A), one includes and one is uncertain (B), both uncertain (C), one includes and one excludes (D), one is uncertain and one excludes (E), both exclude (F), with Cohen's kappa on the three answers and on "goes on or excluded". Then choose the decision rule: *most inclusive* (A to E go on, only F is out) or *discuss disagreements* (A to C go on, D and E are discussed first, F is out). "Apply to the papers" sets the status by the rule and logs on each paper who said what. "Per paper (CSV)" downloads both decisions, the case and the outcome.

## Stability check

Language models do not always answer the same way, so the Screening page can screen a sample of papers twice. "Draw a sample" takes a seeded random sample of the papers screened at title and abstract whose screening analysis is still stored (no full-text analysis replaced it): half from those the screening passed on (kept or left for review) and half from those it excluded, or more from one group when the other has too few. A copy of each paper's stored verdict, criteria and votes is kept with the check. "Screen the sample again" (after the usual cost and time estimate) screens them once more the way the import screening does, recorded as a screening run of its own ("Stability check"); the papers, their status, analysis and votes are not changed. The page shows the share of the papers passed on that were passed on again and of the excluded ones that were excluded again (95% intervals), the same verdict in the sample, agreement and Cohen's kappa on passed on or excluded weighted back to all screened papers (each half by its share), the full table of first against second verdict, and by criterion and by model how often a decision or a vote changed, with every paper whose verdict changed. When the models, the screening mode or the prompt wording differ from those of the runs that cast the first votes, it says so, since a change may then come from the set-up rather than chance. A check stopped halfway (a service restarted) can screen the papers left.

## Checking the search

Below that, the Screening page takes a CSV of papers known to be relevant before the search (a quasi-gold standard: papers from earlier reviews, a seed set or experts), with a Title or DOI column, or both, and optionally Year and Note. Each is looked for among the study's papers: by DOI, then by title (accents, case and punctuation ignored), then by the start of the title when one title is the other with a subtitle (both at least 25 characters); a title that fits several papers counts as not found. The page shows the share the search found (with its 95% interval), what the title and abstract screening decided on the found papers (kept, to review, excluded) and where they stand now, and lists every known paper with the criteria that excluded it, if any. Papers not found point to gaps in the search string or the sources. A new upload replaces the list; "Per paper (CSV)" downloads the check.

## Checking the exclusions

The "Exclusion check" tab on the Sources page lists every import. Once its screening has finished, "Draw 10%" picks a random 10% (rounded up) of the exclusions the models agreed on; exclusions with split votes are never drawn, because those are read in full ("Split votes only" on the Excluded tab). On the page of each drawn paper, a person reads title and abstract and clicks "Exclusion is right" or "Should have been kept", with an optional note; keeping a paper moves it back to Pending, for the full-text step. If a drawn paper should have been kept, the tab offers to add all the other agreed exclusions of that import to the check (the batch rule). Each draw is stored with its seed, fraction, population, sample size and date. The draw is reproducible: the papers are sorted by id and a Fisher-Yates shuffle with the seeded mulberry32 generator picks them. The votes CSV has the columns `audit_draw` (`SAMPLE` or `FULL`), `audit_decision` (`EXCLUDE`: the exclusion was right, `INCLUDE`: it should have been kept), `audit_decided_at`, `audit_decided_by` (team server) and `audit_note`.

## What is kept

Each paper's analysis holds the verdict, the reasoning per criterion and a vote summary. Every single vote is stored as an `AnalysisVote` with its stage, so a full-text screening does not erase the votes of the import screening. The paper page shows each vote with its model, "Split votes only" on the Sources page lists the papers where the valid votes disagreed, and Export > Export Votes (CSV) downloads every vote, one row per vote, with its answer (`yes`, `no`, `unclear` or `failed`), its quote and whether the quote was found. When a paper is screened again, its earlier votes are marked as superseded, not deleted, and each run's result on each paper is stored apart.

## The replies as they came

What is stored of a vote was read from a reply of a model. The reply itself is kept beside it, exactly as the model wrote it, also one that was cut off or was no answer: so a reader sees what a model wrote and not only what the tool made of it, and the votes can be read again without asking the models again. On the paper page, "The reply as it came" under a vote shows it; the votes file has it in the column `reply`, with the model version that the provider named in its answer in `answered_by`, and the replication package has both in `votes.csv`. When a reply could not be used and the model was asked once more, the reply that is kept is the one the vote was read from. With all criteria in one call (`SCREENING_BATCH_CRITERIA`), every vote of a model on a paper carries its one reply. Replies are kept from the version of 23 December 2026 on, for the screening of titles and abstracts and of full texts by two or more models; votes from before have none. Not kept: the replies of one model that screens alone (it casts no votes), of the second screening of a stability check, and of the classification.
