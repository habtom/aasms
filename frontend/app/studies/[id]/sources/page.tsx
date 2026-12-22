"use client";

import Link from "next/link";
import { useState } from "react";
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
  Search,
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
import { BatchProgressModal } from "@/components/source/batch-progress-modal";
import { AuditPanel } from "@/components/source/audit/audit-panel";
import { ScreeningResumeBanner } from "@/components/source/screening-resume-banner";
import { ConfirmScreeningDialog } from "@/components/screening/screening-estimate";
import { toast } from "sonner";

const ANY_YEAR = "__any__";

export default function SourcesPage() {
  const queryClient = useQueryClient();
  const {
    studyId,
    study,
    isLoading,
    error,
    tab,
    filteredSources,
    searchQuery,
    setSearchQuery,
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

  type BatchActionType = "analyze" | "classify" | "fetch-pdfs";

  const [batchModalState, setBatchModalState] = useState<{
    isOpen: boolean;
    type: BatchActionType | null;
  }>({ isOpen: false, type: null });
  // "Screen All Pending" asks first, with what the full-text screening should cost
  const [confirmFullText, setConfirmFullText] = useState(false);

  const BATCH_ACTIONS: Record<BatchActionType, { title: string; url: string }> = {
    analyze: {
      title: "Screening Sources...",
      url: `/api/studies/${studyId}/sources/batch-analyze`,
    },
    classify: {
      title: "Classifying Sources...",
      url: `/api/studies/${studyId}/sources/batch-classify`,
    },
    "fetch-pdfs": {
      title: "Fetching PDFs...",
      url: `/api/studies/${studyId}/sources/batch-fetch-pdfs`,
    },
  };

  const [isExporting, setIsExporting] = useState(false);
  const handleExport = async (format: "bibtex" | "ris", filter: "included" | "all") => {
    try {
      setIsExporting(true);
      const response = await fetch(
        `/api/studies/${studyId}/sources/export?format=${format}&filter=${filter}`,
      );

      if (!response.ok) {
        const error = await response.json();
        toast.error("Export failed", {
          description: error.error || "Failed to export sources",
        });
        return;
      }

      // Get the filename from the Content-Disposition header
      const contentDisposition = response.headers.get("content-disposition");
      let filename = `sources-${filter}.${format === "bibtex" ? "bib" : "ris"}`;
      if (contentDisposition) {
        const match = contentDisposition.match(/filename="?([^"]+)"?/);
        if (match) filename = match[1];
      }

      // Create blob and download
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      toast.success("Export successful", {
        description: `${format.toUpperCase()} file downloaded successfully`,
      });
    } catch (error) {
      console.error("Export error:", error);
      toast.error("Export failed", {
        description: error instanceof Error ? error.message : "An error occurred during export",
      });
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

  if (error || !study) {
    return (
      <StudyLayout>
        <div className="container mx-auto px-4 py-8 text-center">
          <h2 className="text-2xl font-bold mb-2">Study not found</h2>
          <Button asChild>
            <Link href="/studies">Back to Studies</Link>
          </Button>
        </div>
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
                    <DropdownMenuItem
                      onClick={() => setConfirmFullText(true)}
                      disabled={counts.pending === 0}
                    >
                      <span>Screen All Pending ({counts.pending})</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() =>
                        setBatchModalState({
                          isOpen: true,
                          type: "classify",
                        })
                      }
                      disabled={counts.included === 0}
                    >
                      <span>Classify All Included ({counts.included})</span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() =>
                        setBatchModalState({
                          isOpen: true,
                          type: "fetch-pdfs",
                        })
                      }
                      disabled={counts.missing_pdf === 0}
                    >
                      <FileDown className="h-4 w-4 mr-2" />
                      <span>Fetch PDFs ({counts.missing_pdf})</span>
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
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                  <span>
                    The tool left these papers to you: at least one criterion stayed open on each.
                  </span>
                  <Button asChild size="sm">
                    <Link href={`/studies/${studyId}/read/papers?open=1`}>
                      Read them one by one
                    </Link>
                  </Button>
                </div>
              )}

              {/* Search + year range and split-vote filters */}
              <div className="flex flex-wrap gap-2 mb-4">
                <div className="relative flex-1 min-w-64">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Search by title or author..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-9"
                  />
                </div>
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
        title={`Screen ${counts.pending} pending ${counts.pending === 1 ? "paper" : "papers"}`}
        description="The full-text screening of every pending paper, with the models and criteria of now."
        onConfirm={() => setBatchModalState({ isOpen: true, type: "analyze" })}
      />
      <BatchProgressModal
        isOpen={batchModalState.isOpen}
        onOpenChange={(open) =>
          setBatchModalState({
            isOpen: open,
            type: open ? batchModalState.type : null,
          })
        }
        title={batchModalState.type ? BATCH_ACTIONS[batchModalState.type].title : ""}
        apiUrl={batchModalState.type ? BATCH_ACTIONS[batchModalState.type].url : ""}
        onComplete={() => {
          // Leave the dialog open so the run's summary is actually readable —
          // closing on completion made a no-op batch look like a crash.
          queryClient.invalidateQueries({ queryKey: ["study", studyId] });
        }}
      />
    </StudyLayout>
  );
}
