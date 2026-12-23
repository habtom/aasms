// The window of the extension: the study, the paper on the page, and what can be done with it.

const APP = 'http://localhost:3000';

// What reads a page. It goes into a page when the person clicks the extension, not before.
const PAGE_SCRIPTS = [
  'utils/schema.js',
  'utils/readability.js',
  'utils/dompurify.js',
  'extractors/base-extractor.js',
  'extractors/acm-extractor.js',
  'extractors/ieee-extractor.js',
  'extractors/arxiv-extractor.js',
  'extractors/springer-extractor.js',
  'extractors/sciencedirect-extractor.js',
  'extractors/scopus-extractor.js',
  'extractors/paper-extractor.js',
  'extractors/website-extractor.js',
  'extractors/index.js',
  'content/content-script.js',
];

const $ = (id) => document.getElementById(id);
const study = $('study');

/** The tab that the person was looking at. */
let tab;
/**
 * What it holds: { metadata } of a page on a paper, or { isPdf, url } for the PDF itself,
 * with how the PDF begins (`heading`) once the app has read it.
 */
let page;
/** The paper of the study: { id, title } */
let paper = null;
/** Counts the looks into a study, since another one may be chosen before the answer is there. */
let looks = 0;

async function start() {
  tab = await lookedAt();
  const [read, studies] = await Promise.all([readPage(), ask('studies')]);
  page = read;
  if (studies.length === 0) throw new Error('There is no study yet: create one in the app first.');
  const { recentStudies: recent = [] } = await chrome.storage.local.get('recentStudies');
  const place = ({ id }) => (recent.findIndex((r) => r.id === id) + 1 || Infinity);
  studies.sort((a, b) => place(a) - place(b) || 0);
  const known = studies.length === 1 || place(studies[0]) < Infinity;
  study.replaceChildren(
    ...(known ? [] : [new Option('Choose a study', '')]),
    ...studies.map(({ id, title }) => new Option(title, id)),
  );
  showPage();
  $('loading').hidden = true;
  $('form').hidden = false;
  await look();
}

/** The active tab. A test opens this window in a tab of its own and names the other one. */
async function lookedAt() {
  const named = Number(new URLSearchParams(location.search).get('tab'));
  if (named) return chrome.tabs.get(named);
  return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
}

/** Asks the background part. What went wrong is thrown, in words for a person. */
async function ask(action, data) {
  const reply = await chrome.runtime.sendMessage({ action, ...data });
  if (!reply) throw new Error('The extension did not answer. Click it again.');
  if (reply.error) throw Object.assign(new Error(reply.error), { doubt: reply.doubt });
  return reply.result;
}

async function readPage() {
  const askPage = () => chrome.tabs.sendMessage(tab.id, { action: 'readPage' }).catch(() => null);
  let reply = await askPage();
  if (!reply) {
    const target = { tabId: tab.id };
    await chrome.scripting.executeScript({ target, files: PAGE_SCRIPTS }).catch(() => null);
    reply = await askPage();
  }
  if (reply?.error) throw new Error(`This page could not be read: ${reply.error}`);
  if (reply) return reply;
  // The browser's viewer may let no script in, but its PDF has an address
  if (/^https?:.*\.pdf($|[?#])/i.test(tab.url || '')) return { isPdf: true, url: tab.url };
  // An address need not end in .pdf to be one: arxiv.org/pdf/2401.01234
  const holdsPdf = /^https?:/.test(tab.url || '') && (await ask('isPdf', { url: tab.url }));
  if (holdsPdf) return { isPdf: true, url: tab.url };
  throw new Error('An extension cannot read this page. Open the page of a paper, or its PDF.');
}

function showPage() {
  const about = page.metadata;
  $('title').textContent = about ? about.title || 'A page without a title' : 'The PDF in this tab';
  if (!about) return;
  const authors = about.authors || [];
  $('byline').textContent = [
    authors.length > 3 ? `${authors[0]} and ${authors.length - 1} others` : authors.join(', '),
    about.venue,
    about.publicationDate,
  ]
    .filter(Boolean)
    .join(' · ');
  $('doi').textContent = about.doi ? `DOI ${about.doi}` : '';
  const facts = {
    Kind: `${about.sourceType || 'WEBPAGE'}, ${about.sourceCategory || 'GREY'}`,
    PDF: about.pdfUrl || 'no link to one',
    Authors: authors.join(', '),
    Keywords: (about.keywords || []).join(', '),
    Abstract: about.abstract,
  };
  for (const [name, value] of Object.entries(facts)) {
    if (!value) continue;
    const term = document.createElement('dt');
    const text = document.createElement('dd');
    term.textContent = name;
    text.textContent = value;
    $('facts').append(term, text);
  }
  $('more').hidden = false;
}

function say(text, tone = '') {
  $('status').textContent = text;
  $('status').dataset.tone = tone;
  $('status').hidden = !text;
}

/** What the study has of this paper, and what can be done about it. */
async function look() {
  const now = ++looks;
  const studyId = study.value;
  paper = null;
  for (const id of ['attach', 'add', 'links']) $(id).hidden = true;
  if (!studyId) return say('Choose the study that this belongs to.');
  say(page.isPdf ? 'Reading the PDF…' : 'Looking in the study…');
  try {
    const found = page.isPdf ? await identified(studyId) : await inStudy(studyId);
    if (now !== looks) return;
    paper = found.paper;
    say(found.says, found.tone);
    $('attach').textContent = 'Attach the PDF';
    $('attach').hidden = !found.attach;
    $('attach').dataset.sure = found.sure ? 'yes' : '';
    $('add').textContent = found.paper ? 'Add as another paper' : 'Add to the study';
    $('add').hidden = !found.add;
  } catch (error) {
    if (now === looks) say(error.message, 'bad');
  }
}

/** For the PDF itself: which paper of the study it is. */
async function identified(studyId) {
  const { url } = page;
  const match = await ask('identify', { studyId, tabId: tab.id, url });
  if (!match.paper) {
    page.heading = match.heading || '';
    const heading = match.heading ? ` It begins: “${match.heading}”` : '';
    // It can be added as a paper of its own; the app then reads its title and authors
    return { paper: null, says: `This PDF is none of the study's papers.${heading}`, add: true };
  }
  $('title').textContent = match.paper.title;
  const known = standing({ ...match.paper, needsPdf: !match.paper.hasPdf });
  if (known) return { paper: match.paper, ...known };
  const by = { doi: 'its DOI', title: 'its title', similar: 'a similar title', file: 'its name' };
  return {
    paper: match.paper,
    says: `This PDF is a paper of the study, by ${by[match.by]}.${match.note ? ` ${match.note}` : ''}`,
    tone: match.sure ? 'todo' : 'ask',
    attach: true,
    // The person sees which paper it is taken for
    sure: true,
  };
}

/** For a page about a paper. */
async function inStudy(studyId) {
  const { metadata } = page;
  if (!metadata.title) return { paper: null, says: 'This page names no paper.' };
  const found = await ask('find', { studyId, metadata });
  if (!found.exists) return { paper: null, says: 'Not in this study yet.', add: true };
  const { source, otherDoi } = found;
  // Found by a DOI on the page, which may be that of a paper it cites
  const as = letters(source.title) === letters(metadata.title) ? '' : ` as “${source.title}”`;
  const known = standing(found, as);
  if (known) return { paper: source, ...known };
  const other = otherDoi
    ? ` It has the same title but another DOI there (${otherDoi}), as a preprint and its published version have.`
    : '';
  if (!metadata.pdfUrl) {
    return {
      paper: source,
      says: `In this study${as}, without its PDF.${other} This page has no link to one: open the PDF itself, then click the extension there.`,
      tone: 'todo',
      add: Boolean(otherDoi),
    };
  }
  return {
    paper: source,
    says: `In this study${as}, without its PDF.${other}`,
    tone: otherDoi || as ? 'ask' : 'todo',
    attach: true,
    add: Boolean(otherDoi),
  };
}

const letters = (title) => title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Papers of the study that need nothing. */
function standing({ excluded, needsPdf }, as = '') {
  if (excluded) return { says: `In this study${as}, but excluded: it needs no PDF.` };
  if (!needsPdf) return { says: `In this study${as}, with its PDF.`, tone: 'good' };
  return null;
}

/** Does what a button says, with the button showing that it works. */
async function work(button, words, act) {
  const label = button.textContent;
  const buttons = [$('attach'), $('add'), study];
  for (const control of buttons) control.disabled = true;
  button.textContent = words;
  try {
    const says = await act(study.value);
    await remember(study.value);
    for (const id of ['attach', 'add']) $(id).hidden = true;
    say(says, 'good');
    await sayWhatIsLeft(study.value);
  } catch (error) {
    button.textContent = label;
    say(error.message, error.doubt ? 'ask' : 'bad');
    if (error.doubt) {
      button.textContent = 'Attach it anyway';
      button.dataset.sure = 'yes';
    }
  } finally {
    for (const control of buttons) control.disabled = false;
  }
}

$('attach').addEventListener('click', ({ currentTarget: button }) =>
  work(button, 'Fetching the PDF…', async (studyId) => {
    const url = page.isPdf ? page.url : page.metadata.pdfUrl;
    const sure = button.dataset.sure === 'yes';
    await ask('attach', { studyId, sourceId: paper.id, tabId: tab.id, url, sure });
    return 'The PDF is stored.';
  }),
);

$('add').addEventListener('click', ({ currentTarget: button }) =>
  work(button, 'Adding…', async (studyId) => {
    if (page.isPdf) {
      const { url, heading } = page;
      await ask('addPdf', { studyId, tabId: tab.id, url, title: heading });
      return 'Added, with its PDF. The app reads its title and authors from it: check them there.';
    }
    const { hadPdf } = await ask('add', { studyId, tabId: tab.id, metadata: page.metadata });
    return hadPdf ? 'Added, with its PDF.' : 'Added, without a PDF.';
  }),
);

/** The way to the next one. */
async function sayWhatIsLeft(studyId) {
  const papers = await ask('missing', { studyId }).catch(() => 0);
  if (papers === 0) return;
  $('missing').textContent = `${papers} ${papers === 1 ? 'PDF is' : 'PDFs are'} still missing: open the list`;
  $('missing').href = `${APP}/studies/${studyId}/sources/pdfs`;
  $('links').hidden = false;
}

$('missing').addEventListener('click', (event) => {
  event.preventDefault();
  chrome.tabs.create({ url: event.currentTarget.href });
});

/** The study is offered first the next time. */
async function remember(id) {
  const { recentStudies: recent = [] } = await chrome.storage.local.get('recentStudies');
  await chrome.storage.local.set({
    recentStudies: [{ id }, ...recent.filter((other) => other.id !== id)].slice(0, 10),
  });
}

study.addEventListener('change', look);

start().catch((error) => {
  $('loading').hidden = true;
  say(error.message, 'bad');
});
