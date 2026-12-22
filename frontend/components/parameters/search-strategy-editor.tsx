"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Check, Copy, Edit2, Plus, Save, Trash2 } from "lucide-react";
import { DatabaseField } from "@/components/parameters/database-field";
import { NotLoaded } from "@/components/shared/not-loaded";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { getData, saidBy, sendJson } from "@/lib/client";

interface PlannedSearch {
  name: string;
  type: "ACADEMIC_DATABASE" | "JOURNAL" | "CONFERENCE_PROCEEDINGS";
  searchString: string | null;
  dateRange: { start?: string; end?: string } | null;
}

interface Strategy {
  picoPopulation: string | null;
  picoIntervention: string | null;
  picoComparison: string | null;
  picoOutcome: string | null;
  formalSources: PlannedSearch[];
}

const TERMS = [
  { key: "picoPopulation", label: "Population *", hint: "Autonomous AI agents, LLM-based agents" },
  { key: "picoIntervention", label: "Intervention *", hint: "Context management, memory" },
  { key: "picoComparison", label: "Comparison (optional)", hint: "Manual vs. automated handling" },
  { key: "picoOutcome", label: "Outcome (optional)", hint: "Task completion rate" },
] as const;

/** Only what is saved, in one form, so that two states can be compared */
const plain = (s: Strategy): Strategy => ({
  picoPopulation: s.picoPopulation || null,
  picoIntervention: s.picoIntervention || null,
  picoComparison: s.picoComparison || null,
  picoOutcome: s.picoOutcome || null,
  formalSources: s.formalSources.map(({ name, type, searchString, dateRange }) => ({
    name,
    type,
    searchString: searchString || null,
    dateRange:
      dateRange?.start || dateRange?.end
        ? { start: dateRange.start || "", end: dateRange.end || "" }
        : null,
  })),
});

interface SearchStrategyEditorProps {
  studyId: string;
  /** Told whenever there is input that is not saved, or no longer */
  onUnsaved: (unsaved: boolean) => void;
}

/** The plan of the search: its terms after PICO, and the string for each database. */
export function SearchStrategyEditor({ studyId, onUnsaved }: SearchStrategyEditorProps) {
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["search-strategy", studyId],
    queryFn: () => getData<Strategy>(`/api/studies/${studyId}/parameters/search-strategy`),
    meta: { shown: true },
  });
  // Opens once, with what is stored now: data loaded later never replace what was typed
  const [start, setStart] = useState<Strategy | null>(null);
  if (!start && data && !isFetching && !error) setStart(plain(data));

  return (
    <Card>
      {start ? (
        <StrategyForm studyId={studyId} start={start} onUnsaved={onUnsaved} />
      ) : (
        <CardContent>
          <NotLoaded what="search strategy" error={error} onRetry={refetch} />
        </CardContent>
      )}
    </Card>
  );
}

function StrategyForm({
  studyId,
  start,
  onUnsaved,
}: SearchStrategyEditorProps & { start: Strategy }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(start);
  const [stored, setStored] = useState(start);
  // The search in the dialog: its place in the list, or null for a new one
  const [editing, setEditing] = useState<{ index: number | null; search: PlannedSearch } | null>(
    null,
  );
  const [copied, setCopied] = useState<number | null>(null);
  const change = (part: Partial<Strategy>) => setForm((now) => ({ ...now, ...part }));

  const unsaved = JSON.stringify(plain(form)) !== JSON.stringify(stored);
  useEffect(() => onUnsaved(unsaved), [unsaved, onUnsaved]);

  const save = useMutation({
    meta: { shown: true },
    mutationFn: async (sent: Strategy) => {
      await sendJson("PATCH", `/api/studies/${studyId}/parameters/search-strategy`, sent);
      return sent;
    },
    onSuccess: (sent) => {
      setStored(sent);
      queryClient.invalidateQueries({ queryKey: ["search-strategy", studyId] });
    },
  });

  const keep = ({ index, search }: NonNullable<typeof editing>) => {
    change({
      formalSources:
        index === null
          ? [...form.formalSources, search]
          : form.formalSources.map((s, i) => (i === index ? search : s)),
    });
    setEditing(null);
  };
  const copy = async (text: string, index: number) => {
    await navigator.clipboard.writeText(text);
    setCopied(index);
    setTimeout(() => setCopied(null), 2000);
  };

  return (
    <>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <BookOpen className="h-4 w-4" />
            Search Strategy
          </CardTitle>
          <CardDescription className="mt-1">
            Define your search approach using the PICO framework and database-specific queries.
          </CardDescription>
        </div>
        <div className="flex items-center gap-3">
          {unsaved && !save.isPending && (
            <span className="text-sm font-medium text-amber-600">Unsaved changes</span>
          )}
          {save.isSuccess && !unsaved && (
            <span className="text-sm text-green-600">Strategy saved.</span>
          )}
          <Button
            size="sm"
            disabled={save.isPending || !unsaved}
            onClick={() => save.mutate(plain(form))}
          >
            <Save className="mr-1 h-4 w-4" />
            {save.isPending ? "Saving..." : "Save Strategy"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {save.isError && (
          <p className="text-sm text-destructive">Not saved. {saidBy(save.error)}</p>
        )}
        <div>
          <h4 className="mb-3 text-sm font-medium">PICO Terms</h4>
          <div className="grid gap-4 sm:grid-cols-2">
            {TERMS.map(({ key, label, hint }) => (
              <div key={key} className="space-y-1.5">
                <Label htmlFor={key}>{label}</Label>
                <Input
                  id={key}
                  value={form[key] ?? ""}
                  onChange={(e) => change({ [key]: e.target.value })}
                  placeholder={`e.g., ${hint}`}
                />
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-3 flex items-center justify-between">
            <h4 className="text-sm font-medium">Database Search Definitions</h4>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setEditing({
                  index: null,
                  search: {
                    name: "",
                    type: "ACADEMIC_DATABASE",
                    searchString: null,
                    dateRange: null,
                  },
                })
              }
            >
              <Plus className="mr-1 h-4 w-4" />
              Add Database
            </Button>
          </div>
          {form.formalSources.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No databases defined yet. Add databases and their search strings to plan your search.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[160px]">Database</TableHead>
                  <TableHead>Search String</TableHead>
                  <TableHead className="w-[180px]">Date Range</TableHead>
                  <TableHead className="w-[120px]">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {form.formalSources.map((search, index) => (
                  <TableRow key={index}>
                    <TableCell>
                      <Badge variant="secondary">{search.name}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {search.searchString ? (
                        <code className="block max-h-24 overflow-y-auto rounded bg-muted px-2 py-1 text-xs break-words">
                          {search.searchString}
                        </code>
                      ) : (
                        <span className="text-muted-foreground">none yet</span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {[search.dateRange?.start, search.dateRange?.end]
                        .filter(Boolean)
                        .join(" to ")}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        {search.searchString && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => copy(search.searchString!, index)}
                            title="Copy search string"
                          >
                            {copied === index ? (
                              <Check className="h-4 w-4 text-green-500" />
                            ) : (
                              <Copy className="h-4 w-4" />
                            )}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Edit"
                          onClick={() => setEditing({ index, search })}
                        >
                          <Edit2 className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Remove"
                          onClick={() =>
                            change({
                              formalSources: form.formalSources.filter((_, i) => i !== index),
                            })
                          }
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </CardContent>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing?.index === null ? "Add Database Search" : "Edit Database Search"}
            </DialogTitle>
            <DialogDescription>Define the search string for a specific database.</DialogDescription>
          </DialogHeader>
          {editing && (
            <SearchFields
              search={editing.search}
              onChange={(part) =>
                setEditing({ ...editing, search: { ...editing.search, ...part } })
              }
            />
          )}
          <Button
            className="w-full"
            disabled={!editing?.search.name.trim()}
            onClick={() => editing && keep(editing)}
          >
            {editing?.index === null ? "Add" : "Update"} Database
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

function SearchFields({
  search,
  onChange,
}: {
  search: PlannedSearch;
  onChange: (part: Partial<PlannedSearch>) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="search-database">Database</Label>
        <DatabaseField
          id="search-database"
          value={search.name}
          onChange={(name) => onChange({ name })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="search-string">Search String</Label>
        <Textarea
          id="search-string"
          value={search.searchString ?? ""}
          onChange={(e) => onChange({ searchString: e.target.value })}
          placeholder='("context management" OR "memory management") AND ("AI agent" OR "LLM agent")'
          rows={4}
        />
      </div>
      <div className="grid grid-cols-2 gap-4">
        {(["start", "end"] as const).map((end) => (
          <div key={end} className="space-y-1.5">
            <Label htmlFor={`search-${end}`}>
              {end === "start" ? "Date Range From" : "Date Range To"}
            </Label>
            <Input
              id={`search-${end}`}
              type="month"
              value={search.dateRange?.[end] ?? ""}
              onChange={(e) =>
                onChange({ dateRange: { ...search.dateRange, [end]: e.target.value } })
              }
            />
          </div>
        ))}
      </div>
    </div>
  );
}
