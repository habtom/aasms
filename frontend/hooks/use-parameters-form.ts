"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Criterion } from "@/components/parameters/criteria-editor";
import type { ResearchQuestion } from "@/components/parameters/research-questions-editor";
import type { TabKey } from "@/components/parameters/tabs/tab-config";
import { getData, saidBy, sendJson } from "@/lib/client";

export interface StudyForm {
  title: string;
  description: string;
  status: string;
  motivation: string;
  researchQuestions: ResearchQuestion[];
  inclusionCriteria: Criterion[];
  exclusionCriteria: Criterion[];
}

interface StoredStudy {
  title: string;
  description: string | null;
  status: string;
  motivation: string | null;
  researchQuestions: ResearchQuestion[];
}
type StoredCriteria = Pick<StudyForm, "inclusionCriteria" | "exclusionCriteria">;

/** The tabs saved with their own button, and what each of them saves */
const FIELDS = {
  overview: ["title", "description", "status", "motivation"],
  "research-questions": ["researchQuestions"],
  criteria: ["inclusionCriteria", "exclusionCriteria"],
} as const satisfies Partial<Record<TabKey, readonly (keyof StudyForm)[]>>;
export type SavedTab = keyof typeof FIELDS;

const questions = (list: ResearchQuestion[]) =>
  list.map(({ id, question, order }) => ({ id, question, order }));
const criteria = (list: Criterion[] = []) =>
  list.map(({ criterion, order }) => ({ criterion, order }));
/** Without empty lines, numbered as they stand */
const written = <T extends { order: number }>(list: T[], text: (item: T) => string) =>
  list.filter((item) => text(item).trim() !== "").map((item, order) => ({ ...item, order }));

const same = (tab: SavedTab, a: StudyForm, b: StudyForm) =>
  FIELDS[tab].every((field) => JSON.stringify(a[field]) === JSON.stringify(b[field]));

/**
 * What is stored for the study's form: null until all of it has just been loaded. A form opened
 * on less could be saved over what is stored.
 */
export function useStoredForm(studyId: string) {
  const api = `/api/studies/${studyId}`;
  const meta = { shown: true };
  const study = useQuery({
    queryKey: ["study", studyId],
    queryFn: () => getData<StoredStudy>(api),
    meta,
  });
  const parameters = useQuery({
    queryKey: ["parameters", studyId],
    queryFn: () => getData<StoredCriteria | null>(`${api}/parameters`),
    meta,
  });
  const error = study.error ?? parameters.error;
  const loaded = !error && !study.isFetching && !parameters.isFetching;
  const stored: StudyForm | null =
    loaded && study.data && parameters.data !== undefined
      ? {
          title: study.data.title,
          description: study.data.description ?? "",
          status: study.data.status,
          motivation: study.data.motivation ?? "",
          researchQuestions: questions(study.data.researchQuestions),
          inclusionCriteria: criteria(parameters.data?.inclusionCriteria),
          exclusionCriteria: criteria(parameters.data?.exclusionCriteria),
        }
      : null;
  const refetch = () => {
    void study.refetch();
    void parameters.refetch();
  };
  return { study: study.data, stored, error, refetch };
}

/**
 * The form of a study, from what was stored when it opened. What a person typed stays: data
 * loaded later never replace it, and what was typed during a save is still unsaved after it.
 */
export function useParametersForm(studyId: string, start: StudyForm) {
  const api = `/api/studies/${studyId}`;
  const queryClient = useQueryClient();
  const [form, setForm] = useState(start);
  const [stored, setStored] = useState(start);
  const [justSaved, setJustSaved] = useState<SavedTab | null>(null);

  const saving = useMutation({
    meta: { shown: true },
    mutationFn: async ({
      tab,
      sent,
    }: {
      tab: SavedTab;
      sent: StudyForm;
    }): Promise<Partial<StudyForm>> => {
      if (tab === "overview") {
        const { title, description, status, motivation } = sent;
        const part = { title: title.trim(), description, status, motivation };
        await sendJson("PATCH", api, part);
        return part;
      }
      if (tab === "research-questions") {
        const list = written(sent.researchQuestions, (q) => q.question);
        const { data } = await sendJson<{ data: ResearchQuestion[] }>(
          "PUT",
          `${api}/research-questions`,
          { researchQuestions: list },
        );
        return { researchQuestions: questions(data) };
      }
      const { data } = await sendJson<{ data: StoredCriteria }>("POST", `${api}/parameters`, {
        inclusionCriteria: written(sent.inclusionCriteria, (c) => c.criterion),
        exclusionCriteria: written(sent.exclusionCriteria, (c) => c.criterion),
      });
      return {
        inclusionCriteria: criteria(data.inclusionCriteria),
        exclusionCriteria: criteria(data.exclusionCriteria),
      };
    },
    onSuccess: (saved, { tab, sent }) => {
      setStored((before) => ({ ...before, ...saved }));
      setForm((now) => (same(tab, now, sent) ? { ...now, ...saved } : now));
      setJustSaved(tab);
      setTimeout(() => setJustSaved((now) => (now === tab ? null : now)), 2000);
      // The criteria may now differ from those the papers were screened with
      const changed =
        tab === "criteria"
          ? [
              ["parameters", studyId],
              ["screening-runs", studyId],
            ]
          : [["study", studyId], ["studies"]];
      for (const queryKey of [...changed, ["progress", studyId]]) {
        queryClient.invalidateQueries({ queryKey });
      }
    },
  });

  const changes = {
    overview: !same("overview", form, stored),
    "research-questions": !same("research-questions", form, stored),
    criteria: !same("criteria", form, stored),
  } satisfies Record<SavedTab, boolean>;

  return {
    form,
    change: (part: Partial<StudyForm>) => setForm((now) => ({ ...now, ...part })),
    changes,
    /** What the save button of a tab needs */
    saveOf: (tab: SavedTab) => ({
      hasChanges: changes[tab],
      isSaving: saving.isPending && saving.variables.tab === tab,
      showSuccess: justSaved === tab,
      error: saving.isError && saving.variables.tab === tab ? saidBy(saving.error) : null,
      onSave: () => saving.mutate({ tab, sent: form }),
    }),
  };
}

export type TabSave = ReturnType<ReturnType<typeof useParametersForm>["saveOf"]>;
