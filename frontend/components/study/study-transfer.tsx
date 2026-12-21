"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** On a study's page: the whole study as one file, to move it to another installation. */
export function ExportStudyCard({ studyId }: { studyId: string }) {
  const [withFiles, setWithFiles] = useState(true);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Export the whole study</CardTitle>
        <CardDescription>
          One ZIP file with everything: parameters, papers, the screening&apos;s votes and runs,
          people&apos;s decisions, the exclusion check, classifications and analyses. Another
          installation of AASMS imports it with the same ids, for example to move the study from
          your computer to the team server. Export when no screening is running, so that every run
          in the file is complete.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <Checkbox
            id="export-with-files"
            checked={withFiles}
            onCheckedChange={(checked) => setWithFiles(!!checked)}
          />
          <Label htmlFor="export-with-files" className="cursor-pointer">
            With the PDFs and other stored files
          </Label>
        </div>
        <Button variant="outline" asChild>
          <a href={`/api/studies/${studyId}/export-study?files=${withFiles ? 1 : 0}`} download>
            <Download className="h-4 w-4 mr-2" />
            Export (ZIP)
          </a>
        </Button>
      </CardContent>
    </Card>
  );
}

interface ImportAnswer {
  studyId?: string;
  title?: string;
  files?: number;
  warnings?: string[];
  error?: string;
}

/** On the list of studies: imports a study exported from this or another installation. */
export function ImportStudyButton() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [asCopy, setAsCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetAndClose = () => {
    setOpen(false);
    setFile(null);
    setAsCopy(false);
    setError(null);
  };
  // Not closed while an import runs
  const onOpenChange = (next: boolean) => {
    if (busy) return;
    if (next) setOpen(true);
    else resetAndClose();
  };

  const importNow = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("asCopy", asCopy ? "true" : "false");
      const response = await fetch("/api/studies/import-study", { method: "POST", body: form });
      const answer: ImportAnswer = await response.json().catch(() => ({}));
      if (!response.ok || !answer.studyId) {
        setError(answer.error ?? "The import failed.");
        return;
      }
      toast.success("Study imported", {
        description:
          `${answer.title} with ${answer.files ?? 0} files.` +
          (answer.warnings?.length ? ` ${answer.warnings.join(" ")}` : ""),
      });
      await queryClient.invalidateQueries({ queryKey: ["studies"] });
      resetAndClose();
      router.push(`/studies/${answer.studyId}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Upload className="h-4 w-4 mr-2" />
        Import Study
      </Button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Import a study</DialogTitle>
            <DialogDescription>
              A ZIP file exported from a study&apos;s page, here or in another installation of
              AASMS. It keeps its ids, so it can be here only once; as a copy, every record gets a
              new id and the title ends in &quot;(copy)&quot;.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Input
              type="file"
              accept=".zip,application/zip"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              disabled={busy}
            />
            <div className="flex items-center gap-2">
              <Checkbox
                id="import-as-copy"
                checked={asCopy}
                onCheckedChange={(checked) => setAsCopy(!!checked)}
                disabled={busy}
              />
              <Label htmlFor="import-as-copy" className="cursor-pointer">
                Import as a copy, with new ids
              </Label>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={importNow} disabled={!file || busy}>
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Import
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
