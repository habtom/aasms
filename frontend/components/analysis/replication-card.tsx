"use client";

import { useState } from "react";
import { Loader2, PackageCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { saidBy, saveFile } from "@/lib/client";

/** Everything behind the numbers of the paper in one file, to publish beside it. */
export function ReplicationCard({ studyId }: { studyId: string }) {
  const [named, setNamed] = useState(false);
  const [making, setMaking] = useState(false);
  const save = async () => {
    setMaking(true);
    try {
      await saveFile(`/api/studies/${studyId}/replication-package${named ? "?names=1" : ""}`);
    } catch (error) {
      toast.error(saidBy(error));
    } finally {
      setMaking(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Replication package</CardTitle>
        <CardDescription className="max-w-2xl">
          What others need to check the study and to repeat it, in one file to publish beside the
          paper, for example on Zenodo: every paper with the step it came to and why, the decisions
          of people, every vote of a model with the words it rests on, the classification, the runs,
          the prompts, the references and all tables above.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start gap-2">
          <Checkbox
            id="package-names"
            checked={named}
            onCheckedChange={(checked) => setNamed(checked === true)}
            className="mt-0.5"
          />
          <Label htmlFor="package-names" className="block font-normal leading-snug">
            Name the people
            <span className="block text-[13px] text-muted-foreground">
              Otherwise they are Reviewer 1, Reviewer 2 and so on, as a paper under blind review
              needs it.
            </span>
          </Label>
        </div>
        <Button variant="outline" size="sm" onClick={save} disabled={making}>
          {making ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <PackageCheck className="mr-1.5 h-4 w-4" />
          )}
          Save the package
        </Button>
        <p className="max-w-2xl text-[13px] text-muted-foreground">
          PDFs, their texts and abstracts are not in it, because they belong to the publishers.
          Before you publish it, fill in the authors, the paper and the license in its README, and
          look through the notes: they are in it as they were written.
        </p>
      </CardContent>
    </Card>
  );
}
