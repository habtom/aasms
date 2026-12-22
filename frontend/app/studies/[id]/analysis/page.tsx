"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  BarChart3,
  BookText,
  Download,
  Grid3X3,
  LayoutDashboard,
  Loader2,
  MessageSquareText,
  RefreshCw,
  SearchX,
  Table2,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";
import { SourceDrilldown } from "@/components/analysis/drilldown";
import { ReplicationCard } from "@/components/analysis/replication-card";
import {
  DataTableTab,
  FrequencyTab,
  GapAnalysisTab,
  OverviewTab,
  PaperTab,
  RqAnswersTab,
  SystematicMapTab,
  TrendsTab,
} from "@/components/analysis/tabs";
import { StudyLayout } from "@/components/layout/study-layout";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAnalysisStudy, useRecount } from "@/hooks/use-analysis-page";
import { saveFile } from "@/lib/client";

const TABS = [
  { key: "overview", label: "Overview", icon: LayoutDashboard },
  { key: "map", label: "Systematic Maps", icon: Grid3X3 },
  { key: "distributions", label: "Distributions", icon: BarChart3 },
  { key: "trends", label: "Trends", icon: TrendingUp },
  { key: "gaps", label: "Research Gaps", icon: SearchX },
  { key: "table", label: "Data Table", icon: Table2 },
  { key: "answers", label: "RQ Answers", icon: MessageSquareText },
  { key: "paper", label: "For the Paper", icon: BookText },
] as const;
type TabKey = (typeof TABS)[number]["key"];

export default function AnalysisPage() {
  const studyId = useParams().id as string;
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>("overview");
  const [countBy, setCountBy] = useState("");
  const [open, setOpen] = useState<{ title: string; sourceIds: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const { study, facets, options, ready } = useAnalysisStudy(studyId);
  const recount = useRecount(studyId);
  const show = (title: string, sourceIds: string[]) => setOpen({ title, sourceIds });
  // Until a person chooses, the first facet of the scheme
  const first = options.find((o) => o.group === "facet") ?? options[0];

  const exportAll = async () => {
    setSaving(true);
    try {
      await saveFile(`/api/studies/${studyId}/export/full`, { method: "POST" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The export failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <StudyLayout
      studyId={studyId}
      studyTitle={study?.title ?? "Loading..."}
      studyStatus={study?.status}
    >
      <div className="container mx-auto px-4 py-6">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Analysis Dashboard</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Every number here counts the papers included in the study, each once per category.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={recount}>
              <RefreshCw className="mr-1.5 h-4 w-4" />
              Refresh
            </Button>
            <Button size="sm" onClick={exportAll} disabled={saving}>
              {saving ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <Download className="mr-1.5 h-4 w-4" />
              )}
              Everything as Excel
            </Button>
          </div>
        </div>
        <Tabs value={tab} onValueChange={(v) => setTab(v as TabKey)}>
          <TabsList className="mb-6 h-auto flex-wrap justify-start">
            {TABS.map(({ key, label, icon: Icon }) => (
              <TabsTrigger key={key} value={key} className="gap-1.5 px-3 py-1.5">
                <Icon className="h-4 w-4" />
                {label}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="overview">
            <OverviewTab
              studyId={studyId}
              facets={facets}
              onFacetClick={(facet) => {
                if (facet.type === "OPEN") {
                  router.push(`/studies/${studyId}/classification/coding/${facet.id}`);
                } else {
                  setCountBy(`facet:${facet.id}`);
                  setTab("distributions");
                }
              }}
            />
          </TabsContent>
          {ready && (
            <>
              <TabsContent value="map">
                <SystematicMapTab
                  studyId={studyId}
                  facets={facets}
                  options={options}
                  onOpen={show}
                />
              </TabsContent>
              <TabsContent value="distributions">
                <FrequencyTab
                  studyId={studyId}
                  options={options}
                  value={countBy || first.value}
                  onValueChange={setCountBy}
                  onOpen={show}
                />
              </TabsContent>
              <TabsContent value="trends">
                <TrendsTab studyId={studyId} options={options} />
              </TabsContent>
              <TabsContent value="gaps">
                <GapAnalysisTab studyId={studyId} facets={facets} />
              </TabsContent>
              <TabsContent value="table">
                <DataTableTab studyId={studyId} facets={facets} />
              </TabsContent>
            </>
          )}
          <TabsContent value="answers">
            <RqAnswersTab studyId={studyId} />
          </TabsContent>
          <TabsContent value="paper" className="space-y-6">
            <PaperTab studyId={studyId} />
            <ReplicationCard studyId={studyId} />
          </TabsContent>
        </Tabs>
      </div>
      {open && <SourceDrilldown studyId={studyId} {...open} onClose={() => setOpen(null)} />}
    </StudyLayout>
  );
}
