"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { liveRunsKey } from "@/components/screening/live-run";
import { getJson, sendJson } from "@/lib/client";
import {
  PAPERS_AT_A_TIME,
  type FoundPaper,
  type Passage,
  type SearchAnswer,
} from "@/lib/services/texts/found";
import type { TextsOverview } from "@/lib/services/texts/overview";

/** A value once it has stood still for a moment: not every letter typed is a search. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

const textsKey = (studyId: string) => ["texts", studyId];

/**
 * The search in the texts of a study, while it is switched on: which papers hold the words
 * that were typed, how much of the texts the search can see, and the reading of those it
 * cannot see yet, which starts by itself.
 */
export function useTextSearch(studyId: string, on: boolean, typed: string) {
  const queryClient = useQueryClient();
  const api = `/api/studies/${studyId}/texts`;
  const q = useSettled(typed.trim(), 300);

  const overview = useQuery({
    queryKey: textsKey(studyId),
    queryFn: () => getJson<TextsOverview>(api),
    enabled: on,
    // While texts are read, the numbers move
    refetchInterval: (query) => (query.state.data?.running ? 1500 : false),
    meta: { shown: true },
  });

  const search = useQuery({
    queryKey: ["texts-search", studyId, q],
    queryFn: () => getJson<SearchAnswer>(`${api}/search?q=${encodeURIComponent(q)}`),
    enabled: on && q !== "",
    // The papers of the search before stay until those of this one are there
    placeholderData: keepPreviousData,
    meta: { shown: true },
  });

  const read = useMutation({
    mutationFn: (again: boolean) => sendJson<{ papers: number }>("POST", `${api}/read`, { again }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: textsKey(studyId) });
      queryClient.invalidateQueries({ queryKey: liveRunsKey(studyId) });
    },
    meta: { shown: true },
  });

  // Whoever searches the texts wants all of them searched: what is stored and not read
  // yet is read now, once per visit. It asks no model.
  const { mutate: startReading } = read;
  const started = useRef(false);
  const toRead = overview.data?.toRead ?? 0;
  const running = overview.data?.running ?? false;
  useEffect(() => {
    if (!on || started.current || toRead === 0 || running) return;
    started.current = true;
    startReading(false);
  }, [on, toRead, running, startReading]);

  // More texts read: a search may now find more
  const readSoFar = overview.data?.read;
  const readBefore = useRef(readSoFar);
  useEffect(() => {
    if (readBefore.current !== undefined && readSoFar !== readBefore.current) {
      queryClient.invalidateQueries({ queryKey: ["texts-search", studyId] });
      queryClient.invalidateQueries({ queryKey: ["texts-passages", studyId] });
    }
    readBefore.current = readSoFar;
  }, [readSoFar, queryClient, studyId]);

  const active = on && q !== "" && typed.trim() !== "";
  const answer = active ? search.data : undefined;
  const papers = answer?.papers;
  const found = useMemo(
    () =>
      papers ? new Map<string, FoundPaper>(papers.map((paper) => [paper.id, paper])) : undefined,
    [papers],
  );
  return {
    /** The query that is searched: what was typed, a moment after the last letter */
    q,
    /** A query is typed, whether its answer is there or not */
    active,
    /** The papers that hold the words; undefined while there is no answer, or nothing to search for */
    found,
    answer,
    /** The answer shown belongs to an earlier query, or none is there yet */
    searching: active && (search.isFetching || q !== typed.trim()),
    error: active ? search.error : null,
    overview: overview.data,
    overviewError: overview.error,
    read: {
      start: (again = false) => startReading(again),
      pending: read.isPending,
      error: read.error,
    },
  };
}

export type TextSearch = ReturnType<typeof useTextSearch>;

/** Where the words stand in the papers that the table shows right now. */
export function usePassages(studyId: string, q: string, ids: string[], on: boolean) {
  const asked = ids.slice(0, PAPERS_AT_A_TIME);
  return useQuery({
    queryKey: ["texts-passages", studyId, q, asked],
    queryFn: () =>
      sendJson<{ passages: Record<string, Passage[]> }>(
        "POST",
        `/api/studies/${studyId}/texts/passages`,
        { q, ids: asked },
      ),
    enabled: on && q !== "" && asked.length > 0,
    placeholderData: keepPreviousData,
  }).data?.passages;
}
