# Getting the PDFs

Part of the [documentation](README.md) of the SMS Assistant. For researchers: how the papers that passed the first screening get their full texts.

The full-text screening and the classification read the papers' PDFs. "Get the PDFs" on the Sources page (tab "Needs PDF", or Batch Actions) shows how many of the papers that passed title and abstract have theirs, and brings in the others in three ways:

**1. The free ones, by themselves.** "Look for free copies" asks about each paper, until one has it: arXiv, Elsevier's interface (with a key), Unpaywall, OpenAlex, OpenAlex's own archive of open papers (with the free key), Semantic Scholar, and arXiv once more by the title. A PDF is stored only when the title or the DOI of the paper is on its first pages; only a scan, which has no text to compare, is taken as the service names it. The search runs in the server, so the page may be closed, and an import starts it for the papers that passed, unless you untick "Fetch PDFs automatically". A paper that nobody had is asked about again only with "Look again"; one that a service gave no answer on, for example because its free calls for the day were used up, already with the next search.

**2. Those you have saved, all at once.** Drop the PDFs on the page, whatever their names. Each one is matched with its paper by the DOI or the title on its first pages, without a model, and you see the matches before anything is stored. What rests on a similar title or on the file's name is marked, to be looked at; for a PDF that matches none you can name the paper.

**3. What is still missing, as a list** by library, with a link to the page of each paper and a note where it is free to read; also as a table (CSV) and as RIS, for a reference manager with access. With the [Chrome extension](../chrome-extension/README.md), one click on that page attaches the PDF.

**A PDF without text.** A scan holds pictures of pages, and a PDF can be locked or damaged: there is then nothing that the tool could read. The full-text screening asks no model about such a file, because the answer would rest on title and abstract and pass for a verdict on the full text. The paper waits instead. It is marked "PDF without text" on the Sources page, the page "PDFs of the papers" names it with the reason, and the record of the run says how many there were. Upload a copy with text, there or on the paper's own page: it takes the place of the file, and the paper can be screened. Or read the paper and decide yourself. What a library prints on every page it hands out, and the cover sheet of a repository, do not pass for the text of a paper. The classification of a scan rests on its abstract, and the [search in the texts](text-search.md) names every file in which it found no text.

**Libraries that let no program in.** The terms of ACM, IEEE, Elsevier and Wiley forbid downloads by programs, and ACM may stop them for the whole institution. The tool therefore never opens their sites, not even through a link that an index gives (`BY_HAND` in `python-service/src/services/pdf_retrieval_service.py`). Their papers stay on the list, for you to open one by one with your own access. ACM's have all been free to read since January 2026.

| Setting in `python-service/.env` | Where to get it | What it adds |
|----------------------------------|-----------------|--------------|
| `OA_CONTACT_EMAIL` | Your own email address | Unpaywall, which knows the free copies of papers with a DOI |
| `OPENALEX_API_KEY` | Free at https://openalex.org/settings/api | OpenAlex's own copies of open papers, about 100 a day for free, and more calls a day |
| `SEMANTIC_SCHOLAR_API_KEY` | Free at https://www.semanticscholar.org/product/api, after some days | Faster answers; its links are mostly those of the others |
| `ELSEVIER_API_KEY` | Free at https://dev.elsevier.com | The articles that Elsevier marks as open access, and the DOI of records without one from Scopus |
| `ELSEVIER_INST_TOKEN` | From your library | Elsevier's other articles, as far as your library has them |

The Setup check says which of the first two are missing. Restart the python service after a change (with containers: `./scripts/up.sh`). Earlier versions had the settings `IEEE_API_KEY`, `ACM_DL_COOKIE` and `ACM_DL_USER_AGENT`, which nothing reads any more: delete these lines from `.env`, above all the cookie, which is a login.
