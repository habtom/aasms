// Runs in the page that the person looks at, from the moment they click the extension. It
// reads what the page says about the paper, and fetches the PDF with the person's own access.

const answers = {
  readPage,
  pageText: () => ({ text: mainText() }),
  fetchPdf: ({ url }) => fetchPdf(url),
};

chrome.runtime.onMessage.addListener(({ action, ...asked }, _sender, sendResponse) => {
  if (!answers[action]) return false;
  Promise.resolve()
    .then(() => answers[action](asked))
    .then(sendResponse, (error) => sendResponse({ error: error.message }));
  return true; // The answer comes later
});

/** The page is the PDF itself, in the browser's viewer or in the frame IEEE puts around it. */
const isPdfPage = () =>
  document.contentType === 'application/pdf' ||
  Boolean(document.querySelector('iframe[src*="/stampPDF/"]'));

function readPage() {
  if (isPdfPage()) return { isPdf: true, url: location.href };
  const metadata = extractPageMetadata();
  // The PDFs that a web page with a text of its own links to are other works
  const isArticle =
    ['WEBPAGE', 'BLOG_POST'].includes(metadata.sourceType) &&
    (metadata.textContent || '').length > 500;
  if (!metadata.pdfUrl && !isArticle) metadata.pdfUrl = embeddedPdf() || linkedPdf();
  metadata.hasPDF = Boolean(metadata.pdfUrl);
  return { metadata };
}

/** A PDF that the page shows in itself: in a frame, or handed to a viewer in its address. */
function embeddedPdf() {
  for (const element of document.querySelectorAll('embed, object, iframe')) {
    const address = element.getAttribute('src') || element.getAttribute('data') || '';
    const type = (element.getAttribute('type') || '').toLowerCase();
    const inViewer = /[?&]file=([^&#]+\.pdf)/i.exec(address);
    try {
      if (inViewer) return new URL(decodeURIComponent(inViewer[1]), location.href).href;
      if (address && (type === 'application/pdf' || /\.pdf($|[?#])/i.test(address))) {
        return new URL(address, location.href).href;
      }
    } catch {
      // Not an address: the next one
    }
  }
  return null;
}

function linkedPdf() {
  const link = document.querySelector(
    'a[href$=".pdf"], a[href*=".pdf?"], a[href*="/pdf/"], a.pdf-link, a.download-pdf',
  );
  return link ? link.href : null;
}

/** The text of the page, for a model to find the authors in. */
function mainText() {
  const main = document.querySelector(
    'article, main, [role="main"], .post-content, .article-content, .entry-content, .content',
  );
  return (main || document.body).innerText.slice(0, 5000);
}

/**
 * Fetches a PDF as the page would. A library often answers with a page around the PDF, which
 * says where the PDF is. Files that lie on another site come back as addresses, since only
 * the background part of the extension may fetch those.
 */
async function fetchPdf(address) {
  const queue = [address];
  const seen = new Set();
  const elsewhere = [];
  while (queue.length > 0 && seen.size < 6) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    let response;
    try {
      response = await fetch(url, { credentials: 'include' });
    } catch {
      elsewhere.push(url);
      continue;
    }
    const content = await response.arrayBuffer();
    if (startsLikePdf(content)) return { data: await asDataUrl(content) };
    const type = response.headers.get('Content-Type') || '';
    if (type.includes('html')) {
      queue.push(...pdfsNamedIn(new TextDecoder().decode(content), response.url || url));
    }
  }
  return { elsewhere };
}

/** A PDF may have some bytes before its header, but not many. */
const startsLikePdf = (content) =>
  new TextDecoder('latin1').decode(content.slice(0, 1024)).includes('%PDF-');

const asDataUrl = (content) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('The PDF could not be read.'));
    reader.readAsDataURL(new Blob([content], { type: 'application/pdf' }));
  });

/** Where a page that came in place of a PDF says that the PDF is, the surest first. */
function pdfsNamedIn(html, base) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const attributes = (selector, name) =>
    [...page.querySelectorAll(selector)].map((element) => element.getAttribute(name));
  const refresh = attributes('meta[http-equiv="refresh" i]', 'content').map((content) =>
    (content || '').replace(/^.*?url\s*=\s*/i, '').replace(/^['"]|['"]$/g, ''),
  );
  const scripts = html.matchAll(
    /\blocation(?:\.href|\.replace|\.assign)?\s*[=(]\s*['"]([^'"]+)['"]/g,
  );
  return [
    ...attributes('iframe[src], frame[src], embed[src]', 'src'),
    ...attributes('object[data]', 'data'),
    ...attributes('meta[name="citation_pdf_url"]', 'content'),
    ...refresh,
    ...[...scripts].map((match) => match[1]),
  ]
    .filter((address) => /pdf/i.test(address || ''))
    .map((address) => {
      try {
        return new URL(address, base).href;
      } catch {
        return '';
      }
    })
    .filter((address) => /^https?:/.test(address));
}
