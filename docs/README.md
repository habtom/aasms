# Documentation

The [README](../README.md) of the repository is the short guide for researchers: what the tool does, how to start it, and a study step by step. These pages hold the details.

## For Researchers

How each step of a study works in the tool, and what it keeps on record.

- [Features](features.md): everything the tool does, by part
- [How Screening Works](screening.md): the decision rule, the evidence for every vote, the record of every run, measuring the tool against people, the fixed set-up
- [Getting the PDFs](pdfs.md): free copies, your saved PDFs, the list of what is missing, and the libraries that let no program in
- [Adding Web Pages](web-pages.md): a page, a report or a PDF by its address or with the Chrome extension, and what the tool does not read
- [Searching the Texts](text-search.md): how to write a search, what it finds and what it cannot, the page of each find, and how the texts are read
- [How Snowballing Works](snowballing.md): the start set, a round, the citation matrix
- [How Classification Works](classification.md): the scheme, a run, keywording and open coding, a second classification
- [How the Analysis Works](analysis.md): what is counted, the figures, the tables for the paper, the replication package
- [Methodology Reference](methodology.md): SMS/MLR process summary (Petersen et al. 2008 and 2015, Wohlin 2014, Garousi et al. 2019)
- [Platform Workflows & Gap Analysis](workflows.md): maps methodology phases to platform features

## For Whoever Installs and Runs It

- [Installing and Running](installation.md): start and update, when something goes wrong, a team server with ORCID sign-in, backups, moving a study
- [Configuration](configuration.md): every setting of the three `.env` files, and the models for a study

## For Developers and Architects

- [Architecture](architecture.md): the parts and how they talk, the rules the code keeps, the folders, the data model
- [Development](development.md): running it without containers, the tests, changes of the database schema
- [Extending the Tool](extending.md): where to add an import format, a table, a setting, a source of PDFs, a model provider
- [CLAUDE.md](../CLAUDE.md): the conventions of the code, with the file that holds each rule
- The READMEs of the [python service](../python-service/README.md) (its endpoints) and of the [Chrome extension](../chrome-extension/README.md) (installing it, attaching PDFs, how it is built)
