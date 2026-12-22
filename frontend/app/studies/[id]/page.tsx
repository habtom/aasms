"use client";

import { useQuery } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { isExcluded, isIncluded } from "@/lib/source-groups";
import { StudyLayout } from "@/components/layout/study-layout";
import { CriteriaTable } from "@/components/study/criteria-table";
import { ClassificationSchemaTable } from "@/components/study/classification-schema-table";
import { NotLoaded } from "@/components/shared/not-loaded";
import type { SearchProtocolEntry } from "@/components/parameters/search-protocol-editor";
import { StudySummaryStats } from "@/components/shared/study-summary-stats";
import { StudySteps } from "@/components/study/study-steps";
import { ExportStudyCard } from "@/components/study/study-transfer";
import { getData, getJson } from "@/lib/client";
import type { SummaryStats } from "@/types/analysis";
import type { StudyStep } from "@/lib/services/study/progress-service";

interface Source {
  id: string;
  status: string;
  finalDecision?: string | null;
  hasPdf?: boolean;
  needsPdf?: boolean;
  publicationDate?: string | null;
  venue?: string | null;
}

interface StudyDetail {
  id: string;
  title: string;
  description: string | null;
  motivation: string | null;
  status: string;
  createdAt: string;
  researchQuestions: Array<{ id: string; question: string; order: number }>;
  parameters: {
    inclusionCriteria: Array<{ id: string; criterion: string; order: number }>;
    exclusionCriteria: Array<{ id: string; criterion: string; order: number }>;
    classificationSchema: any;
  } | null;
  sources: Source[];
}

interface FacetCategory {
  id: string;
  name: string;
  description?: string;
}

interface Facet {
  id: string;
  name: string;
  description?: string;
  type: "CLOSED" | "OPEN" | "OPEN_CODED";
  categories: FacetCategory[];
  researchQuestionIds?: string[];
}

export default function StudyDetailPage() {
  const params = useParams();
  const studyId = params.id as string;

  const api = `/api/studies/${studyId}`;
  const {
    data: study,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: ["study", studyId],
    queryFn: () => getData<StudyDetail>(api),
    meta: { shown: true },
  });

  const { data: parameters } = useQuery({
    queryKey: ["parameters", studyId],
    queryFn: () => getData<StudyDetail["parameters"]>(`${api}/parameters`),
    enabled: !!study,
  });

  const { data: facets } = useQuery({
    queryKey: ["facets", studyId],
    queryFn: () => getData<Facet[]>(`${api}/facets`),
    enabled: !!study,
  });

  const { data: summaryStats } = useQuery({
    queryKey: ["summary-stats", studyId],
    queryFn: () => getData<SummaryStats>(`${api}/analysis/summary`),
    enabled: !!study,
  });

  const { data: progress, isLoading: progressLoading } = useQuery({
    queryKey: ["progress", studyId],
    queryFn: () => getJson<{ steps: StudyStep[] }>(`${api}/progress`),
    enabled: !!study,
  });

  const { data: searchProtocolEntries } = useQuery({
    queryKey: ["searchProtocolEntries", studyId],
    queryFn: () => getData<SearchProtocolEntry[]>(`${api}/search-protocol`),
    enabled: !!study,
  });

  if (isLoading) {
    return (
      <StudyLayout studyId={studyId} studyTitle="Loading...">
        <div className="container mx-auto px-4 py-8">
          <div className="space-y-6">
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-24" />
              ))}
            </div>
            <Skeleton className="h-48" />
            <Skeleton className="h-32" />
          </div>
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

  // Compute stats from sources
  const sources = study.sources;
  const includedSources = sources.filter(isIncluded);
  const included = includedSources.length;
  const excluded = sources.filter(isExcluded).length;
  const pending = sources.length - included - excluded;

  // Compute year range from included sources
  const years = includedSources
    .map((s) => (s.publicationDate ? new Date(s.publicationDate).getUTCFullYear() : null))
    .filter((y): y is number => y !== null);

  const yearRange =
    years.length > 0
      ? { min: Math.min(...years), max: Math.max(...years) }
      : { min: null, max: null };

  // Get unique venues
  const uniqueVenues = new Set(includedSources.map((s) => s.venue).filter(Boolean)).size;

  const stats = {
    total: sources.length,
    included,
    excluded,
    pending,
    yearRange,
    uniqueVenues,
  };

  return (
    <StudyLayout studyId={studyId} studyTitle={study.title} studyStatus={study.status}>
      <div className="container mx-auto px-4 py-6">
        <div className="space-y-6">
          {progressLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-48" />
            </div>
          ) : progress ? (
            <StudySteps studyId={studyId} steps={progress.steps} />
          ) : null}

          {/* Source Statistics */}
          <section>
            <h2 className="text-lg font-semibold mb-4">Study Summary</h2>
            <StudySummaryStats stats={stats} isLoading={isLoading} variant="full" />
          </section>

          {/* Description and Motivation */}
          {(study.description || study.motivation) && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Overview</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {study.motivation && (
                  <div>
                    <p className="text-sm font-semibold text-muted-foreground mb-2">Motivation</p>
                    <p className="text-sm leading-relaxed">{study.motivation}</p>
                  </div>
                )}
                {study.description && (
                  <div>
                    <p className="text-sm font-semibold text-muted-foreground mb-2">Description</p>
                    <p className="text-sm leading-relaxed">{study.description}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Research Questions */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Research Questions</CardTitle>
            </CardHeader>
            <CardContent>
              {study.researchQuestions.length === 0 ? (
                <p className="text-muted-foreground text-sm text-center py-4">
                  No research questions defined yet.{" "}
                  <Link
                    href={`/studies/${studyId}/parameters`}
                    className="text-primary hover:underline"
                  >
                    Add them in Parameters
                  </Link>
                </p>
              ) : (
                <ol className="space-y-3">
                  {study.researchQuestions
                    .sort((a, b) => a.order - b.order)
                    .map((rq, index) => (
                      <li key={rq.id} className="flex gap-3 text-sm">
                        <Badge
                          variant="secondary"
                          className="h-6 w-6 shrink-0 rounded-full p-0 flex items-center justify-center text-xs font-bold"
                        >
                          {index + 1}
                        </Badge>
                        <span className="leading-relaxed">{rq.question}</span>
                      </li>
                    ))}
                </ol>
              )}
            </CardContent>
          </Card>

          {/* Inclusion & Exclusion Criteria */}
          {parameters && (
            <CriteriaTable
              inclusionCriteria={parameters.inclusionCriteria || []}
              exclusionCriteria={parameters.exclusionCriteria || []}
            />
          )}

          {/* Search Protocol Summary */}
          {searchProtocolEntries && searchProtocolEntries.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Search Protocol</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <p className="text-sm text-muted-foreground">Databases Searched</p>
                    <p className="text-2xl font-bold">
                      {new Set(searchProtocolEntries.map((e) => e.database)).size}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm text-muted-foreground">Total Results</p>
                    <p className="text-2xl font-bold">
                      {searchProtocolEntries
                        .reduce((sum, e) => sum + (e.totalResults || 0), 0)
                        .toLocaleString()}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm text-muted-foreground">Searches</p>
                    <p className="text-2xl font-bold">{searchProtocolEntries.length}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Classification Schema with Coverage */}
          <ClassificationSchemaTable
            classificationSchema={facets || []}
            researchQuestions={study.researchQuestions}
            facetCoverage={summaryStats?.facetCoverage}
          />

          <ExportStudyCard studyId={studyId} />
        </div>
      </div>
    </StudyLayout>
  );
}
