// The background part: talks to the app, and hands it the PDFs.

importScripts('../utils/schema.js');

const APP = 'http://localhost:3000';
const PYTHON_SERVICE = 'http://localhost:8000';

const actions = { studies, find, identify, attach, add, addPdf, isPdf, missing };

chrome.runtime.onMessage.addListener(({ action, ...asked }, _sender, sendResponse) => {
  if (!actions[action]) return false;
  actions[action](asked).then(
    (result) => sendResponse({ result }),
    (error) => sendResponse({ error: error.message, doubt: error.doubt }),
  );
  return true; // The answer comes later
});

/** Asks the app: with a body it is a POST. Its own words come back as the error. */
async function askApp(path, body) {
  const isForm = body instanceof FormData;
  let response;
  try {
    response = await fetch(APP + path, {
      method: body ? 'POST' : 'GET',
      body: isForm || !body ? body : JSON.stringify(body),
      headers: isForm || !body ? {} : { 'Content-Type': 'application/json' },
    });
  } catch {
    throw new Error(`The app does not answer at ${APP}. Is it running?`);
  }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(answer.error || `The app answered with the error ${response.status}.`);
    error.doubt = answer.doubt;
    throw error;
  }
  return answer;
}

async function studies() {
  return (await askApp('/api/studies')).data || [];
}

/** What the study has of the paper that a page is about. */
function find({ studyId, metadata }) {
  const { title, doi } = metadata;
  return askApp(`/api/studies/${studyId}/sources/check-duplicate`, { title, doi });
}

/** Which paper of the study a PDF is, by its first pages. */
async function identify({ studyId, tabId, url }) {
  return askApp(`/api/studies/${studyId}/pdfs/match`, await formWithPdf(tabId, url));
}

/**
 * Stores the PDF of a paper. The full text is screened later, with all the others: waiting
 * for it would take longer than Chrome lets an extension work in the background.
 */
async function attach({ studyId, sourceId, tabId, url, sure }) {
  const path = `/api/studies/${studyId}/sources/${sourceId}/upload-pdf?screen=0`;
  return askApp(sure ? `${path}&sure=1` : path, await formWithPdf(tabId, url));
}

/** How many PDFs the study still needs. */
async function missing({ studyId }) {
  const { missing: papers } = await askApp(`/api/studies/${studyId}/pdfs`);
  return papers.filter((paper) => paper.stage !== 'waiting').length;
}

/** Adds what a page is about, with its PDF where there is one to be had. */
async function add({ studyId, tabId, metadata }) {
  const pdf = metadata.pdfUrl ? await getPdf(tabId, metadata.pdfUrl).catch(() => null) : null;
  const known = Object.fromEntries(
    ALLOWED_METADATA_FIELDS.filter((field) => metadata[field] != null && field !== 'pdfUrl').map(
      (field) => [field, metadata[field]],
    ),
  );
  if (!known.authors?.length) known.authors = await authorsByModel(tabId, metadata);
  const form = new FormData();
  if (pdf) form.append('file', pdf, fileName(metadata.pdfUrl));
  form.append(
    'metadata',
    JSON.stringify({ sourceCategory: 'GREY', ...known, sourceType: pdf ? 'pdf' : 'url' }),
  );
  await askApp(`/api/studies/${studyId}/sources/add`, form);
  return { hadPdf: Boolean(pdf) };
}

/**
 * Adds the PDF that is open in the browser as a paper of its own. It goes in under the
 * words it begins with; the app reads title, authors and abstract from it, for a person to
 * check.
 */
async function addPdf({ studyId, tabId, url, title }) {
  const form = await formWithPdf(tabId, url);
  const named = (title || '').trim() || fileName(url).replace(/\.pdf$/i, '');
  form.append(
    'metadata',
    JSON.stringify({ sourceType: 'pdf', sourceCategory: 'FORMAL', title: named, url }),
  );
  await askApp(`/api/studies/${studyId}/sources/add`, form);
  return { hadPdf: true };
}

/** Whether an address holds a PDF, whatever it ends in. Asked with the person's own access. */
async function isPdf({ url }) {
  try {
    const response = await fetch(url, { credentials: 'include' });
    const type = (response.headers.get('Content-Type') || '').toLowerCase();
    // Only what may be a PDF is read: a server may also send one as "a file"
    if (type && !type.includes('pdf') && !type.includes('octet-stream')) {
      await response.body?.cancel();
      return false;
    }
    const blob = await response.blob();
    const holds = (await blob.slice(0, 1024).text()).includes('%PDF-');
    // Kept for the next step, so that the site is not asked a second time
    if (holds) last = { url, pdf: blob };
    return holds;
  } catch {
    return false;
  }
}

/** The authors as a model finds them in the text of the page; none when that does not work. */
async function authorsByModel(tabId, { url, title }) {
  try {
    const { text } = await chrome.tabs.sendMessage(tabId, { action: 'pageText' });
    const response = await fetch(`${PYTHON_SERVICE}/api/extract-authors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, title, page_content: text }),
    });
    return response.ok ? (await response.json()).authors || [] : [];
  } catch {
    return [];
  }
}

async function formWithPdf(tabId, url) {
  const form = new FormData();
  form.append('file', await getPdf(tabId, url), fileName(url));
  return form;
}

// The last PDF, so that "Attach it anyway" does not ask the library a second time
let last = { url: null, pdf: null };

/** The PDF at an address: through the page, where the person is signed in, or from here. */
async function getPdf(tabId, url) {
  if (last.url === url) return last.pdf;
  const reply = await chrome.tabs.sendMessage(tabId, { action: 'fetchPdf', url }).catch(() => null);
  let pdf = reply?.data ? await (await fetch(reply.data)).blob() : null;
  for (const address of reply?.elsewhere ?? [url]) pdf ??= await fetchFromHere(address);
  if (!pdf) {
    throw new Error(
      'This site sent a web page in place of the PDF. Sign in there through your library and try ' +
        'again, or open the PDF itself and click the extension there.',
    );
  }
  last = { url, pdf };
  return pdf;
}

async function fetchFromHere(url) {
  try {
    const response = await fetch(url, { credentials: 'include' });
    const blob = await response.blob();
    const start = await blob.slice(0, 1024).text();
    return start.includes('%PDF-') ? blob : null;
  } catch {
    return null;
  }
}

/** The app wants a name that ends in .pdf. */
function fileName(url) {
  const name = new URL(url).pathname.split('/').pop();
  return /\.pdf$/i.test(name) ? name : 'paper.pdf';
}
