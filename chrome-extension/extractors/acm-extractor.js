// ACM Digital Library extractor

class ACMExtractor extends BaseExtractor {
  canHandle() {
    return this.isOn('dl.acm.org');
  }

  extractMetadata() {
    const metadata = super.extractMetadata();

    // Title
    metadata.title = this.getText('h1[property="name"]') ||
      this.getText('h1.citation__title') ||
      this.getMeta('citation_title') ||
      this.getText('title');

    // Authors
    // Try structured data on page first
    const authorItems = this.doc.querySelectorAll('span[property="author"]');
    if (authorItems.length > 0) {
      metadata.authors = Array.from(authorItems).map(item => {
        const givenElem = item.querySelector('[property="givenName"]');
        const familyElem = item.querySelector('[property="familyName"]');

        const given = givenElem ? this.cleanText(givenElem.textContent) : null;
        const family = familyElem ? this.cleanText(familyElem.textContent) : null;

        if (given && family) return `${given} ${family}`;

        // Fallback to title attribute or text content
        const link = item.querySelector('a');
        return (link && link.title) ? link.title : this.cleanText(item.textContent);
      }).filter(name => name);
    }

    // Fallback to old selectors if no structured authors found
    if (metadata.authors.length === 0) {
      const authorElems = this.doc.querySelectorAll('.author-name, .loa__author-name span[property="name"]');
      metadata.authors = Array.from(authorElems).map(el => this.cleanText(el.textContent));
    }

    // Fallback to meta tags
    if (metadata.authors.length === 0) {
      const authorMeta = this.doc.querySelectorAll('meta[name="citation_author"]');
      metadata.authors = Array.from(authorMeta).map(el => el.getAttribute('content'));
    }

    // DOI: that of the address, since the links on the page may lead to other papers
    metadata.doi = this.paperDoi();

    // Publication date
    metadata.publicationDate = this.getText('.core-date-published') ||
      this.getMeta('citation_publication_date') ||
      this.getMeta('citation_online_date') ||
      this.getText('.CitationCoverDate');

    // Venue (conference/journal)
    metadata.venue = this.getText('.core-self-citation [property="isPartOf"] [property="name"]') ||
      this.getMeta('citation_conference_title') ||
      this.getMeta('citation_journal_title') ||
      this.getText('.epub-section__title');

    // Abstract
    const abstractDiv = this.doc.querySelector('.abstractSection, .article__section--abstract, #abstract');
    if (abstractDiv) {
      const paragraphs = abstractDiv.querySelectorAll('p, [role="paragraph"]');
      if (paragraphs.length > 0) {
        const abstractText = Array.from(paragraphs)
          .map(p => p.textContent.trim())
          .join(' ');
        metadata.abstract = this.cleanText(abstractText);
      } else {
        metadata.abstract = this.cleanText(abstractDiv.textContent);
      }
    }

    // Keywords
    const keywordElems = this.doc.querySelectorAll('.tag-list__tag, .keyword');
    metadata.keywords = Array.from(keywordElems).map(el => this.cleanText(el.textContent));

    // PDF URL: the file. The button of the page leads to a reader around it (/doi/epdf/)
    const pdfLink = this.getAttr('a[href*="/doi/pdf/"]', 'href');
    if (metadata.doi) {
      metadata.pdfUrl = new URL(`/doi/pdf/${metadata.doi}`, this.url).href;
    } else if (pdfLink) {
      metadata.pdfUrl = new URL(pdfLink, this.url).href;
    }

    metadata.sourceCategory = 'FORMAL';
    metadata.sourceType = 'PDF';

    // Generate BibTeX
    metadata.bibtex = this.generateBibtex(metadata);

    return metadata;
  }
}

// Make available globally
if (typeof window !== 'undefined') {
  window.ACMExtractor = ACMExtractor;
}
