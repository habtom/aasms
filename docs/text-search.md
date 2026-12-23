# Searching the Texts

Part of the [documentation](README.md) of the SMS Assistant. For researchers: how to search inside the papers of a study, in the text of every stored PDF and web page, what such a search finds and what it cannot find, and how the texts get there.

The search is a look into the papers. It decides nothing and changes nothing in the study.

## On the Sources Page

Beside the search box of the Sources page stands "In the full texts".

- **Off**, the box filters the list by title and author while you type, as it always did.
- **On**, the box searches inside the papers: in the text of every stored PDF, page by page, in the text of every stored web page, and in every record (title, abstract, venue, authors, keywords). The answer comes a moment after you stop typing.

The search looks at the papers of the tab you are on, and the filters for years and split votes work as before. So "Excluded" with a search shows the excluded papers that speak of something, and "Included" those that were kept.

## How to Write a Search

| You type | The search finds papers that have |
|----------|-----------------------------------|
| `plans` | the word in any of its forms: plan, plans, planned, planning |
| `hybrid planner` | both words, anywhere in the paper: one may stand on page 2 and the other on page 9, or one in the abstract |
| `"hybrid planner"` | the words next to each other in this order, each in any of its forms ("hybrid planners") |
| `planner OR scheduler` | one of the words, or both. OR is written in capitals |
| `plan*` | a word that begins like this: plan, planning, planner, plans |
| `planner -survey` | "planner", and not "survey" anywhere |
| `long-horizon` | the two halves next to each other, written with a hyphen or without: "long-horizon", "long horizon" |

These can be combined: `"task network" OR hierarch* robot -survey` finds the papers that have "task network" or a word beginning with "hierarch", and "robot", and not "survey". OR joins the words on its two sides and nothing more; brackets are not read. Capital and small letters are the same. A search takes up to 24 words and phrases.

## What It Finds, and What It Cannot

A search finds words, not meanings. A paper that never uses your word may still be about the thing.

- **Forms of a word, not other words.** `planning` finds "plans" and "planned", since they are forms of one word. A "planner" is another word: search `plan*`, or `planning OR planner`. The forms are those of English. In a text of another language a word is found as it is written.
- **No other spellings and no other names.** "behaviour" does not find "behavior", "nonlinear" does not find "non-linear", "LLM" does not find "large language model". Join them with OR.
- **Very common words are not searched**: the, of, and, to, and the like. Under the box the page says which words of your search it left out. Inside quotation marks such a word only holds its place: `"state of the art"` finds "state", two words, "art".
- **Only text.** What stands in a figure is a picture, and a scanned paper is nothing but pictures. Formulas come out of a PDF in pieces.
- **A word divided at the end of a line** is put together again: "plan-" and "ning" become "planning". Where the paper itself writes the two halves with a hyphen elsewhere and never as one word ("long-horizon"), the hyphen stays. Where the paper gives no such hint, the halves are joined, which is wrong now and then.
- **Letters with accents are letters of their own**: "Muller" does not find "Müller".

Because of all this, a search that finds nothing does not show that no paper speaks of a thing. It shows that no text the search can see has these words. What the search can see stands under the box.

## Where the Words Stand

The table lists the papers that were found, those with the words on most pages first until you sort by a column. Under each title:

- up to three pieces of the paper in which the words stand, each with its page ("p. 7"), taken from the pages that have the most of them and shown in the order of the paper. A web page has no pages; its text is kept in parts of about the length of a page ("part 2"). A piece of the abstract says "abstract"
- the words of your search, marked. Each word is marked by itself, also the words of a phrase
- where the words stand in all: "On 5 pages of its PDF, and in its record"

"Download what the search finds in the whole study" gives the same as a CSV file, for every paper of the study and not only those of the tab: one line for each piece, with the paper's title, authors, year, DOI and status, the page, and the piece itself. The first column holds the search, and the name of the file its date.

## How the Texts Get There

The search can only see a text that has been read from its file. That happens by itself: when you switch "In the full texts" on, the tool reads every stored PDF and page that it has not read yet. It shows how far it is, can be stopped, and goes on when you close the page. No model is asked, so it costs nothing, and reading the same file again gives the same text.

Under the box the page says what the search can see:

- **"The search reads the text of 412 papers"**: their PDF or page is read.
- **"30 papers have no PDF or page stored"**: only their record is searched. For a paper that was kept, [get its PDF](pdfs.md).
- **"12 texts are still being read"**, or "are not read yet": the search does not see them yet. A PDF that came in while the page was open is read with "Read them now".
- **"3 stored files hold no text that could be searched"**: click it for the papers and the reasons. A scan has pictures of pages instead of text; a PDF can be locked with a password, or damaged. The page of such a paper then says "Its PDF holds no text" and takes a copy with text in its place. Until then the full-text screening asks no model about the paper; one that still waits for it is screened on the new PDF at once, as with every upload. "Read these files again" tries the same files once more, after a file was put back, for example.
- **"1 file is longer than the search keeps"**: of a file with more than 5,000 pages or 20 million characters, the beginning is read.

A PDF that takes the place of another one is read the next time the search is switched on. Until then the search still sees the text of the file before.

## For a Study

The search does not screen and does not classify, and nothing it shows goes into the record of the study. It helps people to look:

- **Before the classification**, to see how the papers name a thing and where: `"task and motion planning" OR TAMP` on the "Included" tab. The pieces with their pages are places to read, for the definitions of the categories and for the keywording.
- **After a screening**, to look at what went out: the excluded papers that have a word which should have kept them in. The [check of the exclusions](screening.md#checking-the-exclusions) draws a random sample and is the measure; a search is a second, aimed look.
- **While reading**, to find the page on which a paper says what a model quoted.

If a search becomes part of your method, for example as a check that is reported, keep its downloaded file with the study: the tool does not log searches.

## On Record

The texts that are kept for the search go with a study when it is [exported and imported](installation.md#moving-a-study-export-and-import), so a moved study can be searched at once. They are never part of the replication package, which holds no texts of papers.
