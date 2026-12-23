# SMS Assistant Chrome Extension

For the paper that is open in the browser: is it in the study, and does it have its PDF? One click attaches the PDF, with your own access to the library, or adds the paper with its metadata. Web pages and blog posts can be added as well (grey literature), and so can a PDF that is open in the browser.

## Install

1. Open `chrome://extensions/` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and select this folder, `chrome-extension`.
3. Pin the extension: the puzzle icon in the toolbar, then the pin.

It needs Chrome 123 or later and the app at `http://localhost:3000`. After an update of the tool, click the refresh arrow of the extension on `chrome://extensions/`.

## Attach the PDFs that are missing

1. In the app, open **Sources → Needs PDF → Get the PDFs**. The list at the bottom has a link to the page of each paper.
2. Open a paper. Where it is not free, sign in through your library, or use its network or VPN.
3. Click the extension, then **Attach the PDF**. It remembers the study for the next paper.

The app checks that the title or DOI of the paper is on the first pages of the PDF. If not, the extension says what the PDF looks like, and attaches it only when you say so.

**When a site does not hand out the PDF**, open the PDF itself in the browser and click the extension there. It finds out which paper of the study the PDF is. And there is always the upload of many saved PDFs at once, on the same page of the app.

Take the papers one by one: libraries do not allow downloading in bulk, and some stop the access of a whole institution for it.

## Add what the study does not have

- **A paper or a web page:** click the extension on its page, then **Add to the study**. A paper comes with its PDF where the page leads to one, also when the page shows the PDF in itself; a web page comes with its text.
- **A PDF that is open in the browser:** click the extension on the PDF. If it is none of the study's papers, **Add to the study** adds it under the words it begins with. The app then reads title, authors and abstract from it: check them on the source's page. The address of the PDF need not end in `.pdf`.

The app itself reads public pages by their address (**Sources → Add Source → Add URL**). The extension is for what only your browser reaches: pages behind a sign-in, pages that scripts build, and sites that let no program in.

## Where it works

| Pages | Read by |
|-------|---------|
| ACM Digital Library, IEEE Xplore, arXiv, SpringerLink, ScienceDirect, Scopus, also through the proxy of a library | a reader of its own for each |
| Every other library or repository that describes its papers for Google Scholar (`citation_title` and the like) | `paper-extractor.js` |
| Any other web page | `website-extractor.js`, with the text of the page |
| A PDF in the browser's viewer | the app, by the DOI or title on its first pages |

The extension puts its scripts into a page when you click it, and never before.

## How it is built

No build step. `popup/popup.js` is the window and puts the scripts into the page; `content/content-script.js` reads the page with the first of the `extractors/` that knows it, and fetches the PDF as the page would; `background/service-worker.js` talks to the app, and fetches PDFs that lie on another site than their page.

**A reader for another site** is a class in `extractors/` with `canHandle()` and `extractMetadata()`; see `springer-extractor.js`. Add it to the list in `extractors/index.js`, before `PaperExtractor`, and to `PAGE_SCRIPTS` in `popup/popup.js`.

## Test

`frontend/e2e/extension.spec.ts` loads the extension into Chromium and uses it on pages built like those of IEEE, ACM and others, against an app in test mode:

```bash
cd frontend && npx playwright install chromium
E2E_BASE_URL=http://localhost:3000 npx playwright test e2e/extension.spec.ts
```

Real sites change, so before a study needs it, try one paper of each library by hand: does the window show the right title and DOI, and does **Attach the PDF** work once you are signed in? When it does not, the messages in the console of the window (right-click on it, **Inspect**) and of the background part (**service worker** on `chrome://extensions/`) say more.
