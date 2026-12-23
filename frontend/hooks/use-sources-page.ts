"use client";

import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useParams, useSearchParams, useRouter } from "next/navigation";
import { useState, useEffect, useMemo, useCallback } from "react";
import { type SortingState } from "@tanstack/react-table";
import { toast } from "sonner";
import { Source } from "@/types/source";
import { getData, saidBy, sendJson } from "@/lib/client";
import { usePassages, useTextSearch } from "@/hooks/use-text-search";
import { getSourceConfidence, isContested } from "@/lib/source-confidence";
import {
  isAnalyzing,
  isExcluded,
  isIncluded,
  isPending,
  readyForFullText,
  waitsWithoutText,
  missesPdf,
  needsPdf,
  needsReview,
} from "@/lib/source-groups";
import {
  buildYearOptions,
  filterSourcesByYearRange,
  EMPTY_YEAR_RANGE,
  type YearRange,
} from "@/lib/source-year-filter";

interface Study {
  id: string;
  title: string;
  status: string;
  sources: Source[];
}

export function useSourcesPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const studyId = params.id as string;
  const api = `/api/studies/${studyId}`;
  const queryClient = useQueryClient();
  const filterParam = searchParams.get("filter");
  const batchIdParam = searchParams.get("batchId");
  const sourceIdParam = searchParams.get("sourceId");

  const [tab, setTab] = useState<string>(filterParam || "all");
  const [searchQuery, setSearchQuery] = useState("");
  // The search box looks at titles and authors as they are typed, or asks the server to
  // search the texts of the papers
  const [inTexts, setInTexts] = useState(false);
  const [shownIds, setShownIds] = useState<string[]>([]);
  const [contestedOnly, setContestedOnly] = useState(false);
  const [yearRange, setYearRange] = useState<YearRange>(EMPTY_YEAR_RANGE);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [suggestions, setSuggestions] = useState<Record<string, any>>({});
  const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<Source | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);

  // Fetch study data
  const {
    data: study,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: ["study", studyId],
    queryFn: () => getData<Study>(api),
    meta: { shown: true },
  });

  // Sync tab with URL parameter
  useEffect(() => {
    const targetTab = filterParam || "all";
    if (tab !== targetTab) {
      setTab(targetTab);
    }
  }, [filterParam, tab, setTab]);

  // Handle tab change
  const handleTabChange = (newTab: string) => {
    setTab(newTab);
    setIsEditMode(false);
    const newParams = new URLSearchParams(searchParams.toString());
    if (newTab === "all") {
      newParams.delete("filter");
    } else {
      newParams.set("filter", newTab);
    }
    newParams.delete("sourceId");
    router.push(`/studies/${studyId}/sources?${newParams.toString()}`, { scroll: false });
  };

  // Reset search and filters when tab changes
  useEffect(() => {
    setSearchQuery("");
    setContestedOnly(false);
    setYearRange(EMPTY_YEAR_RANGE);
  }, [tab]);

  // Filter logic
  const filterSources = (sources: Source[], activeTab: string) => {
    switch (activeTab) {
      case "new_import":
        return batchIdParam ? sources.filter((s) => s.importBatchId === batchIdParam) : sources;
      case "review":
        return sources.filter(needsReview);
      case "needs_pdf":
        return sources.filter(needsPdf);
      case "pending":
        return sources.filter(isPending);
      case "analyzing":
        return sources.filter(isAnalyzing);
      case "included":
        return sources.filter(isIncluded);
      case "excluded":
        return sources.filter(isExcluded);
      case "audit":
        // Papers drawn for the check of the screening's exclusions, those still to read first
        return sources
          .filter((s) => s.auditDrawId)
          .sort((a, b) => Number(!!a.auditDecision) - Number(!!b.auditDecision));
      default:
        return sources;
    }
  };

  const filteredSources = study ? filterSources(study.sources, tab) : [];

  const textSearch = useTextSearch(studyId, inTexts, searchQuery);
  const { found } = textSearch;

  // Search logic
  const searchedSources = useMemo(() => {
    if (inTexts) {
      // Until the first answer is there, and when nothing of the query is searched for: all
      if (!found) return filteredSources;
      // The papers with the words on most pages first; sorting by a column comes on top
      return filteredSources
        .filter((s) => found.has(s.id))
        .sort((a, b) => found.get(b.id)!.pages - found.get(a.id)!.pages);
    }
    if (!searchQuery.trim()) return filteredSources;
    const q = searchQuery.toLowerCase();
    return filteredSources.filter(
      (s) =>
        s.title.toLowerCase().includes(q) || s.authors?.some((a) => a.toLowerCase().includes(q)),
    );
  }, [filteredSources, searchQuery, inTexts, found]);

  // Where the words stand, for the papers on the page of the table that is shown
  const showPassages = inTexts && Boolean(found) && Boolean(textSearch.answer?.marks);
  const passages = usePassages(
    studyId,
    textSearch.q,
    useMemo(() => shownIds.filter((id) => found?.has(id)), [shownIds, found]),
    showPassages,
  );
  const noteShown = useCallback(
    (ids: string[]) => setShownIds((before) => (before.join() === ids.join() ? before : ids)),
    [],
  );

  // Per-year counts reflect the current tab + search, but not the year range
  // itself, so every year stays selectable while a range is applied.
  const yearOptions = useMemo(() => buildYearOptions(searchedSources), [searchedSources]);

  const yearFilteredSources = useMemo(
    () => filterSourcesByYearRange(searchedSources, yearRange),
    [searchedSources, yearRange],
  );

  // Sources where the LLMs split on at least one criterion — the ones the
  // ensemble could not settle on its own. Counted after the year range but
  // before the toggle, so the badge keeps showing how many there are while
  // filtering.
  const contestedSources = useMemo(
    () => yearFilteredSources.filter((s) => isContested(getSourceConfidence(s))),
    [yearFilteredSources],
  );

  const visibleSources = contestedOnly ? contestedSources : yearFilteredSources;

  const setYearFrom = (from: number | null) => setYearRange((prev) => ({ ...prev, from }));
  const setYearTo = (to: number | null) => setYearRange((prev) => ({ ...prev, to }));
  const clearYearFilter = () => setYearRange(EMPTY_YEAR_RANGE);

  // Store source IDs in sessionStorage for prev/next navigation
  const navKey = `sources-nav-${studyId}-${tab}`;
  useEffect(() => {
    if (visibleSources.length > 0) {
      try {
        sessionStorage.setItem(navKey, JSON.stringify(visibleSources.map((s) => s.id)));
      } catch {
        // sessionStorage might be full or unavailable
      }
    }
  }, [visibleSources, navKey]);

  // Mutations
  const deleteMutation = useMutation({
    mutationFn: (sourceId: string) => sendJson("DELETE", `${api}/sources/${sourceId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["study", studyId] });
      setDeleteTarget(null);
      toast.success("Source deleted");
    },
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: (ids: string[]) =>
      sendJson<{ count: number }>("DELETE", `${api}/sources/bulk-delete`, { ids }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["study", studyId] });
      setSelectedIds(new Set());
      setIsEditMode(false);
      setShowBulkDeleteConfirm(false);
      toast.success(`Deleted ${data.count} sources`);
    },
  });

  const handleReparse = async (sourceId: string) => {
    setLoadingMap((m) => ({ ...m, [sourceId]: true }));
    try {
      const { data } = await sendJson<{ data: unknown }>(
        "POST",
        `${api}/sources/${sourceId}/reparse`,
      );
      setSuggestions((s) => ({ ...s, [sourceId]: data }));
    } catch (e) {
      toast.error("The PDF could not be read again", { description: saidBy(e) });
    } finally {
      setLoadingMap((m) => ({ ...m, [sourceId]: false }));
    }
  };

  /** Looks for a free copy of one paper. */
  const handleFetchPdf = async (sourceId: string) => {
    setLoadingMap((m) => ({ ...m, [sourceId]: true }));
    try {
      const { status, message } = await sendJson<{ status: "found" | "none"; message: string }>(
        "POST",
        `${api}/sources/${sourceId}/fetch-pdf`,
      );
      // Also without a copy: the paper now says why, and where a person can get it
      queryClient.invalidateQueries({ queryKey: ["study", studyId] });
      if (status === "found") toast.success("The PDF is stored", { description: message });
      else toast.info("No PDF to download", { description: message });
    } catch (e) {
      toast.error("The search did not work", { description: saidBy(e) });
    } finally {
      setLoadingMap((m) => ({ ...m, [sourceId]: false }));
    }
  };

  const applySuggestions = async (sourceId: string) => {
    const suggestion = suggestions[sourceId];
    if (!suggestion) return;
    setLoadingMap((m) => ({ ...m, [sourceId]: true }));
    try {
      await sendJson("PATCH", `${api}/sources/${sourceId}`, {
        title: suggestion.title,
        authors: suggestion.authors,
        abstract: suggestion.abstract,
        venue: suggestion.venue,
        doi: suggestion.doi,
        publicationDate: suggestion.publicationDate,
      });
      setSuggestions((s) => {
        const next = { ...s };
        delete next[sourceId];
        return next;
      });
      queryClient.invalidateQueries({ queryKey: ["study", studyId] });
    } catch (e) {
      toast.error("The metadata were not saved", { description: saidBy(e) });
    } finally {
      setLoadingMap((m) => ({ ...m, [sourceId]: false }));
    }
  };

  const toggleSelection = (id: string, checked: boolean) => {
    const newSelected = new Set(selectedIds);
    if (checked) newSelected.add(id);
    else newSelected.delete(id);
    setSelectedIds(newSelected);
  };

  const toggleSelectAll = (checked: boolean) => {
    if (checked) {
      const ids = visibleSources.map((s) => s.id);
      setSelectedIds(new Set(ids));
    } else {
      setSelectedIds(new Set());
    }
  };

  return {
    studyId,
    study,
    isLoading,
    error,
    refetch,
    tab,
    filteredSources: visibleSources,
    searchQuery,
    setSearchQuery,
    inTexts,
    setInTexts,
    textSearch,
    /** How many papers the search found among those of the tab, before the other filters */
    textCounts: { found: searchedSources.length, among: filteredSources.length },
    passages: showPassages ? passages : undefined,
    noteShown,
    contestedOnly,
    setContestedOnly,
    contestedCount: contestedSources.length,
    yearOptions,
    yearRange,
    setYearFrom,
    setYearTo,
    clearYearFilter,
    sorting,
    setSorting,
    navKey,
    counts: study
      ? {
          all: study.sources.length,
          new_import: batchIdParam
            ? study.sources.filter((s) => s.importBatchId === batchIdParam).length
            : 0,
          review: study.sources.filter(needsReview).length,
          needs_pdf: study.sources.filter(needsPdf).length,
          missing_pdf: study.sources.filter(missesPdf).length,
          pending: study.sources.filter(isPending).length,
          full_text: study.sources.filter(readyForFullText).length,
          without_text: study.sources.filter((s) => waitsWithoutText(s) && s.hasPdf).length,
          analyzing: study.sources.filter(isAnalyzing).length,
          included: study.sources.filter(isIncluded).length,
          excluded: study.sources.filter(isExcluded).length,
          audit: study.sources.filter((s) => s.auditDrawId).length,
          auditOpen: study.sources.filter((s) => s.auditDrawId && !s.auditDecision).length,
        }
      : {
          all: 0,
          new_import: 0,
          review: 0,
          needs_pdf: 0,
          missing_pdf: 0,
          pending: 0,
          full_text: 0,
          without_text: 0,
          analyzing: 0,
          included: 0,
          excluded: 0,
          audit: 0,
          auditOpen: 0,
        },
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
  };
}
