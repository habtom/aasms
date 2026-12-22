"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { StudyLayout } from "@/components/layout/study-layout";
import {
  CriteriaTab,
  OverviewTab,
  ResearchQuestionsTab,
  SearchProtocolTab,
  TAB_CONFIG,
  type TabKey,
} from "@/components/parameters/tabs";
import { UnsavedChangesDialog } from "@/components/parameters/unsaved-changes-dialog";
import { NotLoaded } from "@/components/shared/not-loaded";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLeaveGuard } from "@/hooks/use-leave-guard";
import { useParametersForm, useStoredForm, type StudyForm } from "@/hooks/use-parameters-form";

/** What the study asks, which papers it takes, and how they were searched. */
export default function ParametersPage() {
  const studyId = useParams().id as string;
  const { study, stored, error, refetch } = useStoredForm(studyId);
  // The form opens once, with what is stored; what is loaded later never replaces its input
  const [start, setStart] = useState<StudyForm | null>(null);
  if (!start && stored) setStart(stored);

  return (
    <StudyLayout
      studyId={studyId}
      studyTitle={study?.title ?? "Loading..."}
      studyStatus={study?.status}
    >
      <div className="container mx-auto px-4 py-6">
        <div className="mb-6">
          <h1 className="text-2xl font-bold">Study Parameters</h1>
          <p className="text-muted-foreground text-sm mt-1">
            What the study asks, which papers it takes and how they were searched. The facets it
            sorts them by are on the{" "}
            <Link href={`/studies/${studyId}/classification`} className="underline">
              Classification
            </Link>{" "}
            page.
          </p>
        </div>
        {start ? (
          <ParametersForm studyId={studyId} start={start} />
        ) : (
          <NotLoaded what="study" error={error} onRetry={refetch} />
        )}
      </div>
    </StudyLayout>
  );
}

function ParametersForm({ studyId, start }: { studyId: string; start: StudyForm }) {
  // ?tab=criteria opens a tab directly, e.g. from the Screening page
  const asked = useSearchParams().get("tab");
  const [tab, setTab] = useState<TabKey>(
    asked && asked in TAB_CONFIG ? (asked as TabKey) : "overview",
  );
  const { form, change, changes, saveOf } = useParametersForm(studyId, start);
  const [strategyUnsaved, setStrategyUnsaved] = useState(false);
  const unsaved: Record<TabKey, boolean> = { ...changes, "search-protocol": strategyUnsaved };
  const { asking, stay, leave } = useLeaveGuard(Object.values(unsaved).some(Boolean));

  return (
    <>
      <Tabs value={tab} onValueChange={(v) => setTab(v as TabKey)} className="w-full">
        <TabsList className="mb-6 h-11">
          {(Object.keys(TAB_CONFIG) as TabKey[]).map((key) => {
            const { icon: Icon, label } = TAB_CONFIG[key];
            return (
              <TabsTrigger key={key} value={key} className="gap-2 px-4">
                <Icon className="h-4 w-4" />
                {label}
                {unsaved[key] && (
                  <span className="w-2 h-2 rounded-full bg-amber-500" title="Unsaved changes" />
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>

        <TabsContent value="overview" className="mt-0">
          <OverviewTab
            title={form.title}
            onTitleChange={(title) => change({ title })}
            description={form.description}
            onDescriptionChange={(description) => change({ description })}
            status={form.status}
            onStatusChange={(status) => change({ status })}
            motivation={form.motivation}
            onMotivationChange={(motivation) => change({ motivation })}
            save={saveOf("overview")}
          />
        </TabsContent>
        <TabsContent value="research-questions" className="mt-0">
          <ResearchQuestionsTab
            researchQuestions={form.researchQuestions}
            onResearchQuestionsChange={(researchQuestions) => change({ researchQuestions })}
            save={saveOf("research-questions")}
          />
        </TabsContent>
        <TabsContent value="criteria" className="mt-0">
          <CriteriaTab
            studyId={studyId}
            inclusionCriteria={form.inclusionCriteria}
            exclusionCriteria={form.exclusionCriteria}
            onInclusionChange={(inclusionCriteria) => change({ inclusionCriteria })}
            onExclusionChange={(exclusionCriteria) => change({ exclusionCriteria })}
            save={saveOf("criteria")}
          />
        </TabsContent>
        {/* Stays in the page behind the other tabs: the search strategy keeps its own input */}
        <TabsContent
          value="search-protocol"
          forceMount
          className="mt-0 data-[state=inactive]:hidden"
        >
          <SearchProtocolTab studyId={studyId} onUnsaved={setStrategyUnsaved} />
        </TabsContent>
      </Tabs>
      <UnsavedChangesDialog open={asking} onCancel={stay} onConfirm={leave} />
    </>
  );
}
