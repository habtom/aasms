// Any other page about one paper that says so for search engines: nearly every library and
// repository carries the citation_* tags of Google Scholar.

class PaperExtractor extends BaseExtractor {
  canHandle() {
    return Boolean(this.getMeta('citation_title'));
  }

  extractMetadata() {
    const metadata = super.extractMetadata();
    metadata.title = this.cleanText(this.getMeta('citation_title'));
    metadata.authors = this.getMetas('citation_author');
    metadata.doi = this.paperDoi();
    metadata.publicationDate = this.getMeta('citation_publication_date') ||
      this.getMeta('citation_date') ||
      this.getMeta('citation_online_date');
    metadata.venue = this.getMeta('citation_journal_title') ||
      this.getMeta('citation_conference_title') ||
      this.getMeta('citation_inbook_title');
    metadata.abstract = this.getMeta('citation_abstract') || this.getMeta('og:description');
    metadata.keywords = this.getMetas('citation_keywords')
      .flatMap(words => words.split(/[;,]/))
      .map(word => word.trim())
      .filter(Boolean);
    const pdf = this.getMeta('citation_pdf_url');
    if (pdf) metadata.pdfUrl = new URL(pdf, this.url).href;
    metadata.bibtex = this.generateBibtex(metadata);
    return metadata;
  }
}

// Make available globally
if (typeof window !== 'undefined') {
  window.PaperExtractor = PaperExtractor;
}
