"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { StudyLayout } from "@/components/layout/study-layout";
import { Input } from "@/components/ui/input";
import {
  Plus,
  Pencil,
  Trash2,
  CheckCircle2,
  Zap,
  Download,
  FileDown,
  FileSearch,
  ScanText,
  Search,
  Tags,
  Users,
  X,
} from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSourcesPage } from "@/hooks/use-sources-page";
import { isYearRangeActive } from "@/lib/source-year-filter";
import { SourceTable } from "@/components/source/source-table";
import {
  DeleteSourceDialog,
  BulkDeleteSourceDialog,
} from "@/components/source/delete-source-dialogs";
import { AuditPanel } from "@/components/source/audit/audit-panel";
import { ScreeningResumeBanner } from "@/components/source/screening-resume-banner";
import { TextSearchStatus } from "@/components/source/text-search-status";
import { LiveRuns, liveRunsKey } from "@/components/screening/live-run";
import { ConfirmScreeningDialog } from "@/components/screening/screening-estimate";
import { NotLoaded } from "@/components/shared/not-loaded";
import { saidBy, saveFile, sendJson } from "@/lib/client";
import { plural } from "@/lib/utils";
import { toast } from "sonner";

const ANY_YEAR = "__any__";

/** What to do next with the papers of a tab. */
function NextStep({ tone, says, children }: { tone: string; says: string; children: ReactNode }) {
  return (
    <div
      className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${tone}`}
    >
      <span>{says}</span>
      {children}
    </div>
  );
}

export default function SourcesPage() {
  const queryClient = useQueryClient();
  const {
    studyId,
    study,
    isLoading,
    error,
    refetch,
    tab,
    filteredSources,
    searchQuery,
    setSearchQuery,
    inTexts,
    setInTexts,
    textSearch,
    textCounts,
    passages,
    noteShown,
    contestedOnly,
    setContestedOnly,
    contestedCount,
    yearOptions,
    yearRange,
    setYearFrom,
    setYearTo,
    clearYearFilter,
    sorting,
    setSorting,
    counts,
    batchIdParam,
    isEditMode,
    setIsEditMode,
    selectedIds,
    toggleSelection,
    toggleSelectAll,
    deleteTarget,
    setDeleteTarget,
    deleteMutation,
    showBulkDeleteConfirm,
    setShowBulkDeleteConfirm,
    bulkDeleteMutation,
    handleTabChange,
    handleReparse,
    handleFetchPdf,
    applySuggestions,
    suggestions,
    loadingMap,
  } = useSourcesPage();

  // The full-text screening asks first, with what it should cost
  const [confirmFullText, setConfirmFullText] = useState(false);
  const startFullText = async () => {
    try {
      await sendJson("POST", `/api/studies/${studyId}/full-text-screening`);
      queryClient.invalidateQueries({ queryKey: liveRunsKey(studyId) });
    } catch (e) {
      toast.error(saidBy(e));
    }
  };

  const [isExporting, setIsExporting] = useState(false);
  const handleExport = async (format: "bibtex" | "ris", filter: "included" | "all") => {
    try {
      setIsExporting(true);
      await saveFile(`/api/studies/${studyId}/sources/export?format=${format}&filter=${filter}`);
      toast.success("Export successful", {
        description: `${format.toUpperCase()} file downloaded successfully`,
      });
    } catch (e) {
      toast.error("Export failed", { description: saidBy(e) });
    } finally {
      setIsExporting(false);
    }
  };

  const numericYearOptions = yearOptions.filter(
    (option): option is { year: number; count: number } => option.year !== null,
  );

  const getSourceUrl = (sourceId: string) => {
    const params = new URLSearchParams();
    if (tab !== "all") {
      params.set("filter", tab);
    }
    return `/studies/${studyId}/sources/${sourceId}?${params.toString()}`;
  };

  if (isLoading) {
    return (
      <StudyLayout studyId={studyId} studyTitle="Loading...">
        <div className="container mx-auto px-4 py-8">
          <p className="text-muted-foreground">Loading sources...</p>
        </div>
      </StudyLayout>
    );
  }

  if (!study) {
    return (
      <StudyLayout>
        <NotLoaded what="study" error={error} onRetry={refetch} />
      </StudyLayout>
    );
  }

  const isAllSelected = filteredSources.length > 0 && selectedIds.size === filteredSources.length;

  return (
    <StudyLayout studyId={studyId} studyTitle={study.title} studyStatus={study.status}>
      <div className="container mx-auto px-4 py-8">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-bold">Sources</h1>
          <div className="flex gap-2">
            {isEditMode ? (
              <>
                {selectedIds.size > 0 && (
                  <Button variant="destructive" onClick={() => setShowBulkDeleteConfirm(true)}>
                    <Trash2 className="h-4 w-4 mr-2" />
                    Delete Selected ({selectedIds.size})
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={() => {
                    setIsEditMode(false);
                    toggleSelectAll(false);
                  }}
                >
                  Done
                </Button>
              </>
            ) : (
              <>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline">
                      <Zap className="h-4 w-4 mr-2" />
                      Batch Actions
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem asChild>
                      <Link href={`/studies/${studyId}/sources/pdfs`}>
                        <FileDown className="h-4 w-4 mr-2" />
                        Get the PDFs ({counts.missing_pdf} missing)
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => setConfirmFullText(true)}
                      disabled={counts.full_text === 0}
                    >
                      <FileSearch className="h-4 w-4 mr-2" />
                      Screen the full texts ({counts.full_text})
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild disabled={counts.included === 0}>
                      <Link href={`/studies/${studyId}/classification`}>
                        <Tags className="h-4 w-4 mr-2" />
                        Classify the included papers ({counts.included})
                      </Link>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline">
                      <Download className="h-4 w-4 mr-2" />
                      Export
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuLabel>Export Bibliography</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => handleExport("bibtex", "included")}
                      disabled={isExporting || counts.included === 0}
                    >
                      BibTeX (Included Sources)
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => handleExport("bibtex", "all")}
                      disabled={isExporting || counts.all === 0}
                    >
                      BibTeX (All Sources)
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => handleExport("ris", "included")}
                      disabled={isExporting || counts.included === 0}
                    >
                      RIS (Included Sources)
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => handleExport("ris", "all")}
                      disabled={isExporting || counts.all === 0}
                    >
                      RIS (All Sources)
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel>Export Votes (CSV)</DropdownMenuLabel>
                    <DropdownMenuItem asChild disabled={counts.all === 0}>
                      <a href={`/api/studies/${studyId}/sources/export/votes?stage=SCREENING`}>
                        Title and Abstract Screening
                      </a>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild disabled={counts.all === 0}>
                      <a href={`/api/studies/${studyId}/sources/export/votes?stage=all`}>
                        All Stages
                      </a>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild disabled={counts.all === 0}>
                      <a href={`/api/studies/${studyId}/sources/export/votes?stage=all&runs=all`}>
                        Every Run, with Votes since Replaced
                      </a>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <Button variant="ghost" onClick={() => setIsEditMode(true)}>
                  <Pencil className="h-4 w-4 mr-2" />
                  Edit Sources
                </Button>
                <Button asChild>
                  <Link href={`/studies/${studyId}/sources/add`}>
                    <Plus className="h-4 w-4 mr-2" />
                    Add Source
                  </Link>
                </Button>
              </>
            )}
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Sources</CardTitle>
            <CardDescription>Research sources for this study</CardDescription>
          </CardHeader>
          <CardContent>
            <ScreeningResumeBanner studyId={studyId} />
            <LiveRuns studyId={studyId} kinds={["full_text", "classification", "pdfs", "texts"]} />
            <Tabs value={tab} onValueChange={handleTabChange}>
              <div className="flex justify-between items-center mb-4">
                <TabsList className="flex flex-wrap h-auto gap-1">
                  <TabsTrigger value="all" className="data-[state=active]:bg-background">
                    All <span className="ml-1 font-semibold">({counts.all})</span>
                  </TabsTrigger>
                  {batchIdParam && counts.new_import > 0 && (
                    <TabsTrigger
                      value="new_import"
                      className="data-[state=active]:bg-blue-50 data-[state=active]:text-blue-700 dark:data-[state=active]:bg-blue-950 dark:data-[state=active]:text-blue-300"
                    >
                      New Import <span className="ml-1 font-semibold">({counts.new_import})</span>
                    </TabsTrigger>
                  )}
                  {counts.review > 0 && (
                    <TabsTrigger
                      value="review"
                      title="The tool left these papers to you: at least one criterion stayed open"
                      className="text-amber-700 data-[state=active]:bg-amber-50 data-[state=active]:text-amber-800 dark:text-amber-400 dark:data-[state=active]:bg-amber-950 dark:data-[state=active]:text-amber-300"
                    >
                      Needs review <span className="ml-1 font-semibold">({counts.review})</span>
                    </TabsTrigger>
                  )}
                  <TabsTrigger
                    value="needs_pdf"
                    title="Kept on title and abstract; the full-text step wants their PDF"
                    className={`data-[state=active]:bg-orange-50 data-[state=active]:text-orange-700 dark:data-[state=active]:bg-orange-950 dark:data-[state=active]:text-orange-300 ${counts.needs_pdf > 0 ? "text-orange-600 dark:text-orange-400" : ""}`}
                  >
                    Needs PDF <span className="ml-1 font-semibold">({counts.needs_pdf})</span>
                  </TabsTrigger>
                  <TabsTrigger
                    value="pending"
                    title="Kept, and ready for the full-text screening"
                    className={`data-[state=active]:bg-blue-50 data-[state=active]:text-blue-700 dark:data-[state=active]:bg-blue-950 dark:data-[state=active]:text-blue-300 ${counts.pending > 0 ? "text-blue-600 dark:text-blue-400" : ""}`}
                  >
                    Pending <span className="ml-1 font-semibold">({counts.pending})</span>
                  </TabsTrigger>
                  <TabsTrigger
                    value="analyzing"
                    className={`data-[state=active]:bg-yellow-50 data-[state=active]:text-yellow-700 dark:data-[state=active]:bg-yellow-950 dark:data-[state=active]:text-yellow-300 ${counts.analyzing > 0 ? "text-yellow-600 dark:text-yellow-400" : ""}`}
                  >
                    Analyzing <span className="ml-1 font-semibold">({counts.analyzing})</span>
                  </TabsTrigger>
                  <TabsTrigger
                    value="included"
                    title="Decided: part of the study"
                    className={`data-[state=active]:bg-green-50 data-[state=active]:text-green-700 dark:data-[state=active]:bg-green-950 dark:data-[state=active]:text-green-300 ${counts.included > 0 ? "text-green-600 dark:text-green-400" : ""}`}
                  >
                    Included <span className="ml-1 font-semibold">({counts.included})</span>
                  </TabsTrigger>
                  <TabsTrigger
                    value="excluded"
                    className="data-[state=active]:bg-background text-muted-foreground"
                  >
                    Excluded <span className="ml-1 font-semibold">({counts.excluded})</span>
                  </TabsTrigger>
                  <TabsTrigger
                    value="audit"
                    title="Check a random share of the screening's exclusions by hand"
                    className={`data-[state=active]:bg-blue-50 data-[state=active]:text-blue-700 dark:data-[state=active]:bg-blue-950 dark:data-[state=active]:text-blue-300 ${counts.auditOpen > 0 ? "text-blue-600 dark:text-blue-400" : ""}`}
                  >
                    Exclusion check{" "}
                    <span className="ml-1 font-semibold">
                      ({counts.audit - counts.auditOpen}/{counts.audit})
                    </span>
                  </TabsTrigger>
                </TabsList>

                {isEditMode && filteredSources.length > 0 && (
                  <div className="flex items-center gap-2 px-3 animate-in fade-in duration-300">
                    <Checkbox
                      checked={isAllSelected}
                      onCheckedChange={(checked) => toggleSelectAll(!!checked)}
                      id="select-all"
                    />
                    <label
                      htmlFor="select-all"
                      className="text-sm text-muted-foreground cursor-pointer"
                    >
                      Select All
                    </label>
                  </div>
                )}
              </div>

              {tab === "review" && counts.review > 0 && (
                <NextStep
                  tone="border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
                  says="The tool left these papers to you: at least one criterion stayed open on each."
                >
                  <Button asChild size="sm">
                    <Link href={`/studies/${studyId}/read/papers?open=1`}>
                      Read them one by one
                    </Link>
                  </Button>
                </NextStep>
              )}
              {tab === "needs_pdf" && counts.needs_pdf > 0 && (
                <NextStep
                  tone="border-orange-200 bg-orange-50 text-orange-900 dark:border-orange-900 dark:bg-orange-950/30 dark:text-orange-200"
                  says="The tool finds the free ones, and takes many PDFs at once that you have saved yourself."
                >
                  <Button asChild size="sm">
                    <Link href={`/studies/${studyId}/sources/pdfs`}>Get the PDFs</Link>
                  </Button>
                </NextStep>
              )}
              {tab === "pending" && counts.full_text > 0 && (
                <NextStep
                  tone="border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200"
                  says="These papers passed title and abstract, and their full text is there to be read."
                >
                  <Button size="sm" onClick={() => setConfirmFullText(true)}>
                    Screen {plural(counts.full_text, "full text")}
                  </Button>
                </NextStep>
              )}
              {tab === "pending" && counts.without_text > 0 && (
                <NextStep
                  tone="border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
                  says={
                    counts.without_text === 1
                      ? "The PDF of 1 paper here holds no text. No model is asked about it: the paper waits for a copy with text, or for your decision."
                      : `The PDFs of ${counts.without_text} papers here hold no text. No model is asked about them: the papers wait for copies with text, or for your decision.`
                  }
                >
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/studies/${studyId}/sources/pdfs`}>
                      See {counts.without_text === 1 ? "it" : "them"}
                    </Link>
                  </Button>
                </NextStep>
              )}

              {/* Search + year range and split-vote filters */}
              <div className="flex flex-wrap gap-2 mb-4">
                <div className="relative flex-1 min-w-64">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    aria-label={inTexts ? "Search the texts" : "Search by title or author"}
                    placeholder={
                      inTexts
                        ? 'Search the texts: planner "task network" OR hierarch* -survey'
                        : "Search by title or author..."
                    }
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-9"
                  />
                </div>
                <Button
                  variant={inTexts ? "default" : "outline"}
                  aria-pressed={inTexts}
                  onClick={() => setInTexts(!inTexts)}
                  className="shrink-0"
                  title="Search inside the papers: the text of every stored PDF and web page, and every record"
                >
                  <ScanText className="h-4 w-4 mr-2" />
                  In the full texts
                </Button>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">Years</span>
                  <Select
                    value={yearRange.from === null ? ANY_YEAR : String(yearRange.from)}
                    onValueChange={(v) => setYearFrom(v === ANY_YEAR ? null : Number(v))}
                  >
                    <SelectTrigger className="w-[130px]">
                      <SelectValue placeholder="From" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ANY_YEAR}>Earliest</SelectItem>
                      {numericYearOptions.map((option) => (
                        <SelectItem key={option.year} value={String(option.year)}>
                          <span className="tabular-nums">{option.year}</span>
                          <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">
                            {option.count}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <span className="text-sm text-muted-foreground">–</span>
                  <Select
                    value={yearRange.to === null ? ANY_YEAR : String(yearRange.to)}
                    onValueChange={(v) => setYearTo(v === ANY_YEAR ? null : Number(v))}
                  >
                    <SelectTrigger className="w-[130px]">
                      <SelectValue placeholder="To" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ANY_YEAR}>Latest</SelectItem>
                      {numericYearOptions.map((option) => (
                        <SelectItem key={option.year} value={String(option.year)}>
                          <span className="tabular-nums">{option.year}</span>
                          <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">
                            {option.count}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {isYearRangeActive(yearRange) && (
                    <Button variant="ghost" size="sm" onClick={clearYearFilter}>
                      <X className="h-4 w-4 mr-1" />
                      Clear
                    </Button>
                  )}
                </div>
                <Button
                  variant={contestedOnly ? "default" : "outline"}
                  onClick={() => setContestedOnly(!contestedOnly)}
                  disabled={contestedCount === 0 && !contestedOnly}
                  className="shrink-0"
                  title="Show only sources where the LLMs disagreed on at least one criterion"
                >
                  <Users className="h-4 w-4 mr-2" />
                  Split votes only
                  <Badge variant="secondary" className="ml-2 tabular-nums">
                    {contestedCount}
                  </Badge>
                </Button>
              </div>

              {inTexts && (
                <TextSearchStatus
                  studyId={studyId}
                  search={textSearch}
                  shown={textCounts.found}
                  among={textCounts.among}
                  inOrder={sorting.length === 0}
                />
              )}

              {/* Import Review Mode Banner */}
              {tab === "new_import" && batchIdParam && (
                <div className="mb-4 p-4 bg-blue-50 dark:bg-blue-950/30 rounded-lg flex items-center justify-between border border-blue-100 dark:border-blue-900">
                  <div>
                    <h3 className="font-semibold text-blue-900 dark:text-blue-100 flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4" />
                      Import Successful
                    </h3>
                    <p className="text-sm text-blue-700 dark:text-blue-300">
                      Reviewing {counts.new_import} new sources from recent import.
                    </p>
                  </div>
                  <Button onClick={() => handleTabChange("all")} variant="default" size="sm">
                    Done Reviewing
                  </Button>
                </div>
              )}

              {tab === "audit" && <AuditPanel studyId={studyId} />}

              {[
                `all`,
                `new_import`,
                `review`,
                `needs_pdf`,
                `pending`,
                `analyzing`,
                `included`,
                `excluded`,
                `audit`,
              ].map((tabValue) => (
                <TabsContent key={tabValue} value={tabValue}>
                  <SourceTable
                    sources={filteredSources}
                    tab={tabValue}
                    isEditMode={isEditMode}
                    selectedIds={selectedIds}
                    onToggleSelection={toggleSelection}
                    onDelete={setDeleteTarget}
                    suggestions={suggestions}
                    loadingMap={loadingMap}
                    onReparse={handleReparse}
                    onFetchPdf={handleFetchPdf}
                    onApplySuggestions={applySuggestions}
                    getSourceUrl={getSourceUrl}
                    sorting={sorting}
                    onSortingChange={setSorting}
                    found={inTexts ? textSearch.found : undefined}
                    passages={passages}
                    onShown={noteShown}
                  />
                </TabsContent>
              ))}
            </Tabs>
          </CardContent>
        </Card>
      </div>

      <DeleteSourceDialog
        target={deleteTarget}
        isOpen={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
        isPending={deleteMutation.isPending}
      />

      <BulkDeleteSourceDialog
        count={selectedIds.size}
        isOpen={showBulkDeleteConfirm}
        onOpenChange={(open) => !open && setShowBulkDeleteConfirm(false)}
        onConfirm={() => bulkDeleteMutation.mutate(Array.from(selectedIds))}
        isPending={bulkDeleteMutation.isPending}
      />

      <ConfirmScreeningDialog
        open={confirmFullText}
        onOpenChange={setConfirmFullText}
        studyId={studyId}
        stage="FULL_TEXT"
        title={`Screen the full text of ${counts.full_text} ${counts.full_text === 1 ? "paper" : "papers"}`}
        description={
          "The criteria of now, against the stored text of every kept paper." +
          (counts.needs_pdf > 0 ? ` ${counts.needs_pdf} more wait for their PDF.` : "")
        }
        onConfirm={() => void startFullText()}
      />
    </StudyLayout>
  );
}
