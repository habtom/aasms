"use client";

import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { DatabaseField } from "@/components/parameters/database-field";
import { NotLoaded } from "@/components/shared/not-loaded";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Plus, Edit2, Trash2, Search } from "lucide-react";
import { format } from "date-fns";
import { getData, sendJson } from "@/lib/client";

export interface SearchProtocolEntry {
  id: string;
  database: string;
  searchString: string;
  dateSearched: string | Date;
  dateRangeFrom?: string | Date | null;
  dateRangeTo?: string | Date | null;
  totalResults?: number | null;
  notes?: string | null;
  importBatchId?: string | null;
  importBatch?: {
    id: string;
    fileName: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

interface SearchProtocolEditorProps {
  studyId: string;
}

interface FormData {
  database: string;
  searchString: string;
  dateSearched: string;
  dateRangeFrom: string;
  dateRangeTo: string;
  totalResults: string;
  notes: string;
}

/** The form as the routes take it; an emptied field is cleared, not left as it was. */
const toEntry = (form: FormData) => ({
  database: form.database.trim(),
  searchString: form.searchString,
  dateSearched: form.dateSearched,
  dateRangeFrom: form.dateRangeFrom || null,
  dateRangeTo: form.dateRangeTo || null,
  totalResults: form.totalResults ? parseInt(form.totalResults, 10) : null,
  notes: form.notes.trim() || null,
});

export function SearchProtocolEditor({ studyId }: SearchProtocolEditorProps) {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [formData, setFormData] = useState<FormData>({
    database: "",
    searchString: "",
    dateSearched: new Date().toISOString().split("T")[0],
    dateRangeFrom: "",
    dateRangeTo: "",
    totalResults: "",
    notes: "",
  });

  const api = `/api/studies/${studyId}/search-protocol`;
  const {
    data: entries = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["searchProtocolEntries", studyId],
    queryFn: () => getData<SearchProtocolEntry[]>(api),
    meta: { shown: true },
  });
  const reload = () =>
    queryClient.invalidateQueries({ queryKey: ["searchProtocolEntries", studyId] });

  // A new entry, or a change of the one in the dialog
  const saveMutation = useMutation({
    mutationFn: (form: FormData) =>
      editingEntryId
        ? sendJson("PUT", `${api}/${editingEntryId}`, toEntry(form))
        : sendJson("POST", api, toEntry(form)),
    onSuccess: () => {
      reload();
      setDialogOpen(false);
      resetForm();
    },
  });
  const deleteMutation = useMutation({
    mutationFn: (entryId: string) => sendJson("DELETE", `${api}/${entryId}`),
    onSuccess: reload,
  });

  const resetForm = () => {
    setFormData({
      database: "",
      searchString: "",
      dateSearched: new Date().toISOString().split("T")[0],
      dateRangeFrom: "",
      dateRangeTo: "",
      totalResults: "",
      notes: "",
    });
    setEditingEntryId(null);
  };

  const handleOpenDialog = (entry?: SearchProtocolEntry) => {
    if (entry) {
      setEditingEntryId(entry.id);
      setFormData({
        database: entry.database,
        searchString: entry.searchString,
        dateSearched: new Date(entry.dateSearched).toISOString().split("T")[0],
        dateRangeFrom: entry.dateRangeFrom
          ? new Date(entry.dateRangeFrom).toISOString().split("T")[0]
          : "",
        dateRangeTo: entry.dateRangeTo
          ? new Date(entry.dateRangeTo).toISOString().split("T")[0]
          : "",
        totalResults: entry.totalResults?.toString() || "",
        notes: entry.notes || "",
      });
    } else {
      resetForm();
    }
    setDialogOpen(true);
  };

  const handleSave = () => {
    if (!formData.database || !formData.searchString || !formData.dateSearched) {
      return;
    }

    saveMutation.mutate(formData);
  };

  const handleDelete = (entryId: string) => {
    if (confirm("Are you sure you want to delete this search protocol entry?")) {
      deleteMutation.mutate(entryId);
    }
  };

  // Compute summary stats
  const stats = useMemo(() => {
    return {
      databaseCount: new Set(entries.map((e) => e.database)).size,
      totalResults: entries.reduce((sum, e) => sum + (e.totalResults || 0), 0),
      dateRange: entries.length
        ? {
            min: new Date(Math.min(...entries.map((e) => new Date(e.dateSearched).getTime()))),
            max: new Date(Math.max(...entries.map((e) => new Date(e.dateSearched).getTime()))),
          }
        : null,
    };
  }, [entries]);

  const isSaving = saveMutation.isPending;

  if (isError && entries.length === 0) {
    return <NotLoaded what="search log" error={error} onRetry={refetch} />;
  }

  return (
    <div className="space-y-6">
      {/* Summary Stats */}
      {entries.length > 0 && (
        <div className="grid grid-cols-3 gap-4">
          <Card>
            <CardContent className="pt-6">
              <div className="text-center">
                <p className="text-3xl font-bold">{stats.databaseCount}</p>
                <p className="text-sm text-muted-foreground mt-1">Databases Searched</p>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="text-center">
                <p className="text-3xl font-bold">{stats.totalResults.toLocaleString()}</p>
                <p className="text-sm text-muted-foreground mt-1">Total Results</p>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="text-center">
                {stats.dateRange ? (
                  <>
                    <p className="text-lg font-bold">
                      {format(stats.dateRange.min, "MMM dd, yyyy")}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      to {format(stats.dateRange.max, "MMM dd, yyyy")}
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">No date range</p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Entries Table */}
      {entries.length > 0 ? (
        <div className="border rounded-lg overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50">
                <TableHead>Database</TableHead>
                <TableHead>Search String</TableHead>
                <TableHead>Date Searched</TableHead>
                <TableHead className="text-right">Results</TableHead>
                <TableHead>Date Range</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="font-medium">
                    <Badge variant="outline">{entry.database}</Badge>
                  </TableCell>
                  <TableCell className="max-w-xs truncate text-sm">
                    <span title={entry.searchString}>{entry.searchString}</span>
                  </TableCell>
                  <TableCell className="text-sm">
                    {format(new Date(entry.dateSearched), "MMM dd, yyyy")}
                  </TableCell>
                  <TableCell className="text-right">
                    {entry.totalResults !== null && entry.totalResults !== undefined
                      ? entry.totalResults.toLocaleString()
                      : "-"}
                  </TableCell>
                  <TableCell className="text-sm">
                    {entry.dateRangeFrom && entry.dateRangeTo ? (
                      <span>
                        {format(new Date(entry.dateRangeFrom), "yyyy")} -{" "}
                        {format(new Date(entry.dateRangeTo), "yyyy")}
                      </span>
                    ) : entry.dateRangeFrom || entry.dateRangeTo ? (
                      <span>
                        {entry.dateRangeFrom ? format(new Date(entry.dateRangeFrom), "yyyy") : "-"}{" "}
                        - {entry.dateRangeTo ? format(new Date(entry.dateRangeTo), "yyyy") : "-"}
                      </span>
                    ) : (
                      "-"
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex gap-2 justify-end">
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleOpenDialog(entry)}
                        disabled={isSaving}
                      >
                        <Edit2 className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleDelete(entry.id)}
                        disabled={isSaving || deleteMutation.isPending}
                        className="text-red-500 hover:text-red-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : isLoading ? (
        <div className="text-center py-8">
          <p className="text-muted-foreground">Loading search protocol entries...</p>
        </div>
      ) : (
        <Card className="bg-muted/30 border-dashed">
          <CardContent className="pt-6">
            <div className="text-center">
              <Search className="h-8 w-8 mx-auto text-muted-foreground mb-2 opacity-50" />
              <p className="text-sm font-medium">No search protocol entries yet</p>
              <p className="text-xs text-muted-foreground mt-1">
                Document your search strategy to ensure reproducibility
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Add Entry Button */}
      <Button
        onClick={() => handleOpenDialog()}
        className="w-full"
        variant="outline"
        disabled={isSaving}
      >
        <Plus className="h-4 w-4 mr-2" />
        Add Search Protocol Entry
      </Button>

      {/* Form Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-[600px]">
          <DialogHeader>
            <DialogTitle>
              {editingEntryId ? "Edit Search Protocol Entry" : "Add Search Protocol Entry"}
            </DialogTitle>
            <DialogDescription>
              Document the search strategy for a database or source. Include the exact search string
              used, when it was searched, and how many results were returned.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {/* Database */}
            <div className="space-y-2">
              <Label htmlFor="database">Database *</Label>
              <DatabaseField
                id="database"
                value={formData.database}
                onChange={(database) => setFormData((now) => ({ ...now, database }))}
              />
            </div>

            {/* Search String */}
            <div className="space-y-2">
              <Label htmlFor="searchString">Search String *</Label>
              <Textarea
                id="searchString"
                placeholder="Enter the exact search query used (e.g., (systematic OR systematic mapping) AND (review OR map))"
                value={formData.searchString}
                onChange={(e) => setFormData({ ...formData, searchString: e.target.value })}
                rows={3}
                className="resize-none"
              />
            </div>

            {/* Date Searched */}
            <div className="space-y-2">
              <Label htmlFor="dateSearched">Date Searched *</Label>
              <Input
                id="dateSearched"
                type="date"
                value={formData.dateSearched}
                onChange={(e) => setFormData({ ...formData, dateSearched: e.target.value })}
              />
            </div>

            {/* Date Range */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="dateRangeFrom">Publication Date From</Label>
                <Input
                  id="dateRangeFrom"
                  type="date"
                  value={formData.dateRangeFrom}
                  onChange={(e) => setFormData({ ...formData, dateRangeFrom: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="dateRangeTo">Publication Date To</Label>
                <Input
                  id="dateRangeTo"
                  type="date"
                  value={formData.dateRangeTo}
                  onChange={(e) => setFormData({ ...formData, dateRangeTo: e.target.value })}
                />
              </div>
            </div>

            {/* Total Results */}
            <div className="space-y-2">
              <Label htmlFor="totalResults">Total Results</Label>
              <Input
                id="totalResults"
                type="number"
                placeholder="Number of search results"
                value={formData.totalResults}
                onChange={(e) => setFormData({ ...formData, totalResults: e.target.value })}
                min="0"
              />
            </div>

            {/* Notes */}
            <div className="space-y-2">
              <Label htmlFor="notes">Notes</Label>
              <Textarea
                id="notes"
                placeholder="Any additional notes about this search (e.g., filters applied, databases unavailable, etc.)"
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                rows={2}
                className="resize-none"
              />
            </div>
          </div>

          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleSave}
              disabled={
                isSaving || !formData.database || !formData.searchString || !formData.dateSearched
              }
            >
              {isSaving ? "Saving..." : editingEntryId ? "Update Entry" : "Create Entry"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
