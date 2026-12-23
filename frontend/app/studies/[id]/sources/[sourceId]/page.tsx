"use client";

import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { StudyLayout } from "@/components/layout/study-layout";
import { SourceAnalysisPanel } from "@/components/source/analysis/source-analysis-panel";
import { AnalysisData } from "@/components/source/analysis/types";
import { quoteMarks } from "@/components/source/analysis/evidence";
import { SourceMetadataView } from "@/components/source/common/source-metadata-display";
import { SourceWebsiteViewer } from "@/components/source/website/website-viewer";
import { SourceMetadataEditor } from "@/components/source/common/source-metadata-editor";
import { WebsiteMetadataEditor } from "@/components/source/website/website-metadata-editor";
import { useSourceDetails } from "@/hooks/use-source-details";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PdfUploadCard } from "@/components/source/pdf/pdf-upload-card";
import { PageTextCard } from "@/components/source/website/page-text-card";
import { SourceHeader } from "@/components/source/detail/source-header";
import { SourceMetadataReviewSection } from "@/components/source/detail/source-metadata-review-section";
import { useMetadataReview } from "@/hooks/use-metadata-review";
import { screeningProvenance } from "@/lib/screening-provenance";
import { hasText, isIncluded } from "@/lib/source-groups";
import { needsPdfAction, pdfPlace } from "@/lib/source-pdf-actions";
import { AuditDecisionCard } from "@/components/source/audit/audit-decision-card";
import { PaperClassification } from "@/components/classification/paper-classification";
import { NotLoaded } from "@/components/shared/not-loaded";
import { saidBy } from "@/lib/client";

export default function SourceDetailPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const studyId = params.id as string;
  const sourceId = params.sourceId as string;
  const tabParam = searchParams.get("filter") || "all";

  // Prev/next navigation from sessionStorage
  const navKey = `sources-nav-${studyId}-${tabParam}`;
  const [navIds, setNavIds] = useState<string[]>([]);
  useEffect(() => {
    try {
      const stored = sessionStorage.getItem(navKey);
      if (stored) setNavIds(JSON.parse(stored));
    } catch {
      // sessionStorage unavailable
    }
  }, [navKey]);

  const currentIndex = navIds.indexOf(sourceId);
  const prevId = currentIndex > 0 ? navIds[currentIndex - 1] : null;
  const nextId =
    currentIndex >= 0 && currentIndex < navIds.length - 1 ? navIds[currentIndex + 1] : null;

  const makeNavUrl = useCallback(
    (id: string) => {
      const p = new URLSearchParams();
      if (tabParam !== "all") p.set("filter", tabParam);
      return `/studies/${studyId}/sources/${id}?${p.toString()}`;
    },
    [tabParam, studyId],
  );

  // Keyboard shortcuts for prev/next
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft" && prevId) {
        e.preventDefault();
        router.push(makeNavUrl(prevId));
      } else if (e.key === "ArrowRight" && nextId) {
        e.preventDefault();
        router.push(makeNavUrl(nextId));
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [prevId, nextId, router, makeNavUrl]);

  const [isMetadataEditing, setIsMetadataEditing] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);

  const {
    source,
    sourceLoading,
    sourceError,
    refetchSource,
    analysisData,
    analysisLoading,
    analysisIsError,
    analysisError,
    deleteMutation,
    reparseMutation,
    patchMutation,
    reparseLoading,
    autoAnalyzeError,
    loadingInclusionAnalysis,
  } = useSourceDetails(studyId, sourceId);

  const metadataReviewState = useMetadataReview({
    source,
    patchMutation,
    onApplySuccess: () => {
      // any additional logic if needed
    },
  });

  if (sourceLoading || analysisLoading) {
    return (
      <StudyLayout studyId={studyId} studyTitle="Loading...">
        <div className="container mx-auto px-4 py-8">
          <p className="text-muted-foreground">Loading source...</p>
        </div>
      </StudyLayout>
    );
  }

  if (!source) {
    return (
      <StudyLayout studyId={studyId}>
        <NotLoaded
          what="paper"
          error={sourceError}
          onRetry={refetchSource}
          back={{ href: `/studies/${studyId}/sources`, label: "Sources" }}
        />
      </StudyLayout>
    );
  }

  const provenance = screeningProvenance(source.screeningVerdict, source.personDecisions?.[0]);

  // While the paper is screened, the panel shows that it is
  const derivedAnalysis: AnalysisData | null =
    analysisData?.data ??
    (loadingInclusionAnalysis
      ? {
          inclusionRecommendation: false,
          inclusionReasoning: "",
          exclusionReasoning: "",
          confidenceScore: 0,
          inclusionCriteria: [],
          exclusionCriteria: [],
        }
      : null);

  // A web page that was added without its text: the tool can read the page
  const offersPageText =
    source.type !== "PDF" &&
    Boolean(source.originalUrl) &&
    !hasText(source) &&
    source.finalDecision !== "EXCLUDE" &&
    source.status !== "EXCLUDED";

  // Its stored PDF holds no text, as the search found when it read it: a scan, a locked file
  const pdfWithoutText =
    source.hasPdf && source.finalDecision !== "EXCLUDE" && source.status !== "EXCLUDED"
      ? (source.text?.problem ?? null)
      : null;
  // Its PDF is worth having once the paper has passed title and abstract
  const offersPdf =
    source.type === "PDF" &&
    needsPdfAction(source) &&
    (source.status === "PENDING" || isIncluded(source));
  const waitsForFullText = source.status === "PENDING" && !source.finalDecision;

  const batchId = searchParams.get("batchId");

  // Construct back URL
  const backUrl =
    `/studies/${studyId}/sources?` +
    new URLSearchParams({
      ...(tabParam !== "all" && { filter: tabParam }),
      ...(batchId && { batchId }),
    }).toString();

  return (
    <StudyLayout
      studyId={studyId}
      studyTitle={source.study?.title || "Source Details"}
      studyStatus={source.study?.status}
    >
      <div className="container mx-auto px-4 py-8">
        <div className="max-w-6xl mx-auto space-y-6">
          {provenance && <p className="text-sm text-muted-foreground">{provenance}</p>}

          {source.auditDrawId && (
            <AuditDecisionCard key={source.id} studyId={studyId} source={source} />
          )}

          {source.status === "NEEDS_REVIEW" && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              <span>
                The tool left this paper to you: at least one criterion stayed open (unclear, no
                majority, or failed).
              </span>
              <Button asChild size="sm">
                <Link href={`/studies/${studyId}/read/papers?open=1&paper=${sourceId}`}>
                  Read and decide
                </Link>
              </Button>
            </div>
          )}

          {/* Navigation */}
          <div className="flex items-center justify-between">
            <Button asChild variant="ghost" size="sm">
              <Link href={backUrl}>← Back to Sources</Link>
            </Button>
            {navIds.length > 1 && currentIndex >= 0 && (
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!prevId}
                  onClick={() => prevId && router.push(makeNavUrl(prevId))}
                >
                  <ChevronLeft className="h-4 w-4 mr-1" />
                  Prev
                </Button>
                <span className="text-sm text-muted-foreground tabular-nums">
                  {currentIndex + 1} of {navIds.length}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!nextId}
                  onClick={() => nextId && router.push(makeNavUrl(nextId))}
                >
                  Next
                  <ChevronRight className="h-4 w-4 ml-1" />
                </Button>
              </div>
            )}
          </div>
          <Card>
            {isMetadataEditing ? (
              source.type === "WEBPAGE" || source.type === "BLOG_POST" ? (
                <WebsiteMetadataEditor
                  source={source}
                  onCancel={() => setIsMetadataEditing(false)}
                  onSaveSuccess={() => setIsMetadataEditing(false)}
                />
              ) : (
                <SourceMetadataEditor
                  source={source}
                  onCancel={() => setIsMetadataEditing(false)}
                  onSaveSuccess={() => setIsMetadataEditing(false)}
                />
              )
            ) : (
              <>
                <SourceHeader
                  source={source}
                  studyId={studyId}
                  sourceId={sourceId}
                  onEdit={() => setIsMetadataEditing(true)}
                  onDeleteRequest={() => setShowDeleteDialog(true)}
                  reparseMutation={reparseMutation}
                  onReparseSuccess={(data) => {
                    metadataReviewState.setParsedSuggestion(data);
                    metadataReviewState.setSelectedFields({});
                    metadataReviewState.setApplyAll(false);
                  }}
                />

                {/* Separator for cleaner UI */}
                <div className="border-b" />

                {/* Content - Uses new Metadata component */}
                <SourceMetadataView source={source} marks={quoteMarks(analysisData?.data)} />

                {/* Content Viewer for Websites */}
                {(source.type === "WEBPAGE" || source.type === "BLOG_POST") &&
                  source.storagePath &&
                  (source.storagePath.endsWith(".html") || source.storagePath.endsWith(".txt")) && (
                    <div className="mt-8">
                      <SourceWebsiteViewer
                        contentUrl={`/api/studies/${studyId}/sources/${sourceId}/content`}
                        originalUrl={source.originalUrl}
                      />
                    </div>
                  )}
              </>
            )}
          </Card>

          <SourceMetadataReviewSection
            source={source}
            patchMutation={patchMutation}
            reparseLoading={reparseLoading}
            reviewState={metadataReviewState}
          />

          {offersPageText && (
            <PageTextCard
              studyId={studyId}
              sourceId={sourceId}
              url={source.originalUrl!}
              onDone={() => queryClient.invalidateQueries()}
            />
          )}

          {(offersPdf || pdfWithoutText) && (
            <PdfUploadCard
              studyId={studyId}
              sourceId={sourceId}
              included={isIncluded(source)}
              screens={waitsForFullText}
              withoutText={pdfWithoutText}
              place={pdfPlace(source)}
              onDone={() => queryClient.invalidateQueries()}
            />
          )}

          {autoAnalyzeError && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {autoAnalyzeError}
            </p>
          )}
          {analysisIsError && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              The screening result could not be loaded: {saidBy(analysisError)}
            </p>
          )}
          {!derivedAnalysis && source.status === "ANALYZING_INCLUSION" && (
            <p className="text-sm text-muted-foreground">
              Not screened yet. The{" "}
              <Link href={`/studies/${studyId}/sources`} className="underline underline-offset-2">
                Sources page
              </Link>{" "}
              screens the papers of an import that are left.
            </p>
          )}
          {derivedAnalysis && (
            <SourceAnalysisPanel
              studyId={studyId}
              sourceId={sourceId}
              analysis={derivedAnalysis}
              loadingInclusion={loadingInclusionAnalysis}
            />
          )}
          <PaperClassification studyId={studyId} sourceId={sourceId} />
        </div>

        {/* Delete Confirmation Dialog */}
        <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete Source?</AlertDialogTitle>
              <AlertDialogDescription>
                Are you sure you want to delete &quot;{source.title}&quot;? This action cannot be
                undone and will also delete all associated analysis data.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => deleteMutation.mutate()}
                disabled={deleteMutation.isPending}
                className="bg-destructive hover:bg-destructive/90"
              >
                {deleteMutation.isPending ? "Deleting..." : "Delete"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </StudyLayout>
  );
}
