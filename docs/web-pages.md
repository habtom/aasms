# Adding Web Pages

Part of the [documentation](README.md) of the SMS Assistant. For researchers: how a web page, a blog post, a report or a PDF on the web becomes a source of a study with its text, by its address or with the Chrome extension, and what the tool will not read.

A source needs a text to be screened on its full text and to be classified. For a paper that is its PDF (see [Getting the PDFs](pdfs.md)); for a web page it is the text of the page.

## By Its Address

On the Sources page, "Add Source" > "Add URL" takes the address of a page. "Fetch Metadata" reads the page and fills in what it says of itself: title, authors, date, the name of the site, a description, DOI and keywords. The form says what was read and where it stands, and how much text the page has. What you typed before stays; check the rest and correct it.

**One page.** The tool reads the page at the address you give and follows no link in it. It does not search a site or collect pages by itself.

**What the page says of itself** is read from its tags, in this order: the tags that libraries and repositories write for Google Scholar (`citation_title` and the like), Dublin Core, the page's description for search engines (schema.org as JSON-LD), and the tags for social sites (`og:title`). What no tag says is taken from the page as readers see it. No model is asked for this.

**The text** is the main part of the page: the article without menus, banners, comments and footers, as [Trafilatura](https://trafilatura.readthedocs.io) finds it. With "Store the text of the page with the source" ticked, it is stored when you add the source, as text for the screening and as clean HTML to show on the source's page ("Archived Content"). Nothing of the page runs there: scripts, forms and frames are left out when the page is stored, and it is shown in a frame of its own.

**A PDF instead.** When the address is a PDF, or the page names its PDF for search engines (as the pages of repositories and of arXiv do), the PDF is stored as the PDF of the source. A PDF that a page names is taken only when the title or the DOI of the page stands on its first pages.

**The page of a paper is not the paper.** A page that a library or repository writes about a paper holds its abstract, not its text. Such a page is recognised by its tags; when its PDF cannot be had, its text is not stored as the text of the paper, and the source waits for its PDF.

After a source is added, one model reads title, authors, date and a summary from the stored text, as it does for a page added with the extension. The source then stands as "Metadata to check": on its page you compare what the page said with what the model read, and choose.

## What the Tool Does Not Read

The tool asks for a page the way a polite program does: it says what is asking and whom to write to (`OA_CONTACT_EMAIL`), and it keeps to a pace, a size and a time. It refuses, with the reason:

| The form says | Why | What to do |
|---------------|-----|------------|
| "… asks programs not to read this page (its robots.txt)" | A site says in its `robots.txt` what programs may read, and the tool keeps to it | Open the page and add it with the Chrome extension |
| "ACM does not let programs read its site" (also IEEE, Elsevier, Wiley) | Their terms forbid it, see [Getting the PDFs](pdfs.md) | The Chrome extension, with your own access |
| "The site asks for a sign-in or turns programs away (403)" | The page is not public, or the site lets no program in | The Chrome extension, signed in |
| "A program finds only … words of text on this page" | Scripts build the page in the browser, so a program sees none of its text | The Chrome extension, which reads the page as you see it |
| "This address is inside a private network or on this computer" | The tool never reads there, so that it cannot be used to look around a server's own network | The Chrome extension |
| "There is no page at this address (404)", "… did not answer" | The address is wrong, or the site is down | Check the address, or try later |

In each case the source can still be added with what you type, without the text of its page. The page of such a source then offers "Read the page", to try again, and you can save the page as a PDF and upload that.

## With the Chrome Extension

The extension reads a page in your own browser: what you see, with your sign-in, at any site. Click it on a page and choose "Add to the study". For a web page it sends the text and what the page says of itself; for the page of a paper it sends the PDF where the page leads to one, also when the page shows the PDF in itself. Where a page names no author in its tags, one model looks for the authors in its text; only names that stand in the text are taken.

**A PDF that is open in the browser.** Click the extension on the PDF. If it is a paper of the study, "Attach the PDF" stores it there. If it is none of them, "Add to the study" adds it as a new source under the words it begins with; the app then reads title, authors and abstract from it, for you to check. An address need not end in `.pdf` for this.

The extension works with an installation on the same computer. See its [README](../chrome-extension/README.md).

## On Record

For every source with a text, the tool keeps how the text came to it: read by the tool, read in a browser with the extension, the service that had a free PDF, or uploaded. The replication package has this in `papers.csv` (`text_from`). The text itself is never part of the package.
