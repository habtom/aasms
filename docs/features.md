# Features

Part of the [documentation](README.md) of the SMS Assistant. Everything the tool does, by part. The pages on the [screening](screening.md), the [PDFs](pdfs.md), the [search in the texts](text-search.md), the [snowballing](snowballing.md), the [classification](classification.md) and the [analysis](analysis.md) say how each of these works.

## 📚 Study Management
- Create and manage multiple studies with research questions
- Define inclusion/exclusion criteria for systematic screening
- Set up a classification scheme of facets and categories, with standard facets ready to use
- **Search Protocol**: record each database search (query string, date, publication date range, number of hits, notes) and link it to its import
- Track study progress and status
- **Setup check** (header, and the foot of the sidebar): database, file store, python service, code versions, API keys, each model with its settings, price and rate limits, and the settings for free PDFs, with what to do where something is off. "Test the models" asks each model one real screening question about a made-up paper, shows the answer with its quote and which model version answered, and reads your account's rate limits
- **Export and import a whole study** as one ZIP file, for example to move it from your computer to a team server (see [Moving a Study](installation.md#moving-a-study-export-and-import))

## 📥 Source Management
- **Bulk Import**: Import exports from IEEE Xplore (CSV), ACM Digital Library (BibTeX), Scopus (CSV), and any other CSV with a title column, such as a Semantic Scholar export ("Other source (plain CSV)"). Duplicates are detected by DOI, or by title and year for records without a DOI, also within the same file. Every new record is screened during the import
- **Getting the PDFs** of the papers that passed: the free ones by themselves (arXiv, Unpaywall, OpenAlex with its archive, Semantic Scholar), many saved PDFs uploaded at once and matched with their papers, and a list of what is still missing with links to the libraries (see [Getting the PDFs](pdfs.md))
- **Chrome Extension**: Attach the PDF of the paper you have open in a library with one click, or add a paper with its metadata. A PDF that is open in the browser and is no paper of the study yet is added as one
- **PDF Upload**: Upload PDFs with automatic text extraction and metadata parsing
- **Web Sources**: Add web pages and grey literature (blogs, technical reports) by their address: the tool reads the one page, fills in what it says of itself (title, authors, date, site) and stores its text, or the PDF that the address holds or the page names. It keeps to the site's robots.txt and never reads where programs are not let in; such pages are added with the Chrome extension, which reads them in your browser (see [Adding Web Pages](web-pages.md))
- **Search in the texts**: "In the full texts" beside the search box of the Sources page searches inside the papers: the text of every stored PDF, page by page, of every stored web page, and every record. Words are found in all their forms; "words in quotation marks" next to each other; OR, a minus and a star (`plan*`) work as in a library's search. Each paper that is found shows the pieces of its pages with the words marked, and the page. The texts are read from the stored files once, without a model; the page says how many papers the search can see, and names the scans and other files without text, which the page of a paper then takes a better copy of. What a search finds downloads as CSV (see [Searching the Texts](text-search.md))
- **Snowballing** after Wohlin (2014): round by round, what the included papers cite and what cites them, from OpenAlex and Semantic Scholar together, with the sentences around a reference; what is found goes through the same screening, and the app counts the efficiency of each round, draws the citation matrix and says when it is done (see [How Snowballing Works](snowballing.md))

## 🤖 AI-Powered Analysis
- **Inclusion Evaluation**: LLMs judge each source against your inclusion/exclusion criteria, on title and abstract during the import and again on the full text later. A paper whose PDF holds no text, such as a scan, is not judged but waits for a copy with text or for a person (see [How Screening Works](screening.md))
- **Multi-LLM Voting**: With two or more API keys, Claude, OpenAI and Gemini models vote on every criterion with yes, no or unclear, and more than half of them decide. A paper left open (unclear, no majority, or failed votes) goes to **Needs review** instead of being excluded
- **Evidence for every vote**: Each vote quotes the words of the paper it rests on. The app looks them up in the title and abstract, marks them there with the criteria they stand for, and warns when they are not in the text
- **Vote Audit Trail**: Every vote is stored with its provider and exact model, and with the reply of the model as it came, before the tool read a vote from it. "Split votes only" on the Sources page lists the papers where the models disagreed, and Export > Export Votes (CSV) downloads all votes
- **Tool and people kept apart**: The screening's own verdict is stored apart from the decisions people make, and every status a person sets is logged with its time
- **Check of the exclusions**: The "Exclusion check" tab draws a random 10% of the exclusions the models agreed on, per import, for a person to read, and all the others of that import if one of them should have been kept. Each draw is logged with its seed
- **Resume**: Papers that a screening did not reach (the computer slept, a service was restarted, a provider's credit was used up) are shown on the Sources page, with the reason, and can be screened with one click. No paper is ever judged without one of the models because its provider did not answer
- **Record of every run**: The Screening page lists each screening with the code version of both services, the models and their settings, a fingerprint of the prompt wording, and the criteria as sent, and downloads the list as JSON. Every vote points to its run
- **Fixed set-up**: Once the screening has been measured against a person, the study fixes the set-up of that run: its models with their settings, the prompts and the criteria; a study whose papers are screened afterwards takes it over. Every screening of titles and abstracts then says before it starts whether it would screen the same way, and starts otherwise only after a yes; the list of runs marks each run, and names a provider that answered with another version of a model than in the fixed run
- **Measured against people**: Upload a person's own decisions (CSV), or let them read the papers in the app, and the Screening page shows recall, precision, Cohen's kappa with 95% intervals, and every paper on which the tool and the person differ, side by side with the quotes, to note why they differ (wording, ambiguous paper, tool or person wrong)
- **Screen again with another wording**: Change the criteria, screen the same papers once more, and compare the runs: the results of every run stay, with the wording it was given. The report for the protocol downloads as Markdown
- **Read papers in the app**: One paper at a time, decided with one key each (include, uncertain, or excluded because of a criterion), saved at once, with a note. For the papers the tool left open, and for reviewers who read the same random set on their own, without seeing the tool's verdict or each other's
- **Two reviewers**: Their table with the cases A to F of Petersen et al. (2015), Cohen's kappa, a page to discuss where they differ, and the decision rule that sends papers on or out
- **Stability check**: Screen a random sample of screened papers once more with the same set-up and see how often the verdicts, the criteria and each model's votes change; the papers themselves are not touched
- **Search check against known papers**: Upload papers known to be relevant before the search (a quasi-gold standard) and the Screening page shows how many the search found, and what the screening decided on them
- **Team server**: HTTPS and ORCID sign-in in front of the app, for the people you list; decisions and runs record who made them (see [Running on a Team Server](installation.md#running-on-a-team-server-orcid-sign-in))
- **Version in the app**: The sidebar shows the commit the installation runs, and warns when the two services run different versions or the code has uncommitted changes
- **Classification**: Every included paper is placed on the facets of your scheme by the definitions you wrote, each answer with the words of the paper it rests on, read as deep as needed (abstract, then introduction and conclusion, then the full text). What stays open, rests on words that are not in the paper, or divides the models waits for a person, and no later run changes what a person set or confirmed (see [How Classification Works](classification.md))
- **Standard facets**: Research type, settled by the decision table of Petersen et al. (2015) from six yes or no questions, contribution type, research method, and the topic
- **Keywording and open coding** after Petersen et al. (2008): the papers' own concepts are collected first, each with its quote; people group them into categories with definitions, with suggestions by a model that count only once accepted. Merge, split, set aside and undo; every step is on record
- **A second classification**: Another person, or the same one some weeks later, classifies a random sample without seeing any answer; Cohen's kappa for each facet
- **RQ Answers**: A draft per research question that puts the counts of its facets into words. Every number in a draft is looked up in the tables it was written from, and what is not there is marked (see [How the Analysis Works](analysis.md))
- Supports **Claude** (Anthropic), **OpenAI GPT**, and **Google Gemini** models.

## 📊 Analysis & Visualization
- **PRISMA flow diagram**: Databases on one side, snowballing and papers added by hand on the other; what was excluded on title and abstract and what on the full text, by the tool and by people, with the reasons; and what is not decided yet
- **Systematic map** as Petersen et al. (2008) draw it: the topic in rows, the contribution to the left and the research type to the right, or any facets you choose, as bubbles or as a heatmap. Click a bubble to see its papers
- **Distributions, trends and gaps**: Papers per category, per year, and where the map is empty. Each figure says how many papers it rests on and how many are included
- **Method checklist** after Petersen et al. (2015): their 26 actions and five scores, filled in from the study's data and by you, with the threats to validity
- **Tables for the paper**: Everything a mapping study reports, from the search strings to the included and the excluded borderline papers, as LaTeX, Markdown or CSV, with citations that match the BibTeX export
- **Replication package**: One ZIP file to publish beside the paper, with every paper, decision, vote, category, run and prompt, and a README that explains each file and column. Without abstracts and PDFs, and without the names of people unless you want them
- **Exports**: Figures as SVG or PNG, the full dataset as Excel, BibTeX and RIS, and every vote as CSV

## 🔌 Chrome Extension
- Says whether the paper you have open is in the study, and attaches its missing PDF with one click, with your own access to the library
- Knows the paper of a PDF that is open in the browser
- Adds papers and web pages (grey literature) with their title, authors, abstract, DOI and venue, and a PDF that is open in the browser, or that a page shows in itself, as a new source
- Reads ACM, IEEE, arXiv, Springer, ScienceDirect, Scopus and every library with the tags of Google Scholar, also through a library's proxy, and a page only when you click it
