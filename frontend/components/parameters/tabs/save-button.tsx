"use client";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { AlertCircle, CheckCircle2, Save } from "lucide-react";
import type { TabSave } from "@/hooks/use-parameters-form";
import { TabKey, TAB_CONFIG } from "./tab-config";

/** Saves a tab, and says whether there is something to save. */
export function SaveButton({
  tab,
  save: { hasChanges, isSaving, showSuccess, onSave },
}: {
  tab: TabKey;
  save: TabSave;
}) {
  const config = TAB_CONFIG[tab];

  return (
    <div className="flex items-center gap-3">
      {hasChanges && !isSaving && !showSuccess && (
        <span className="text-sm text-amber-600 font-medium flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
          Unsaved changes
        </span>
      )}
      {showSuccess && (
        <span className="text-sm text-emerald-600 font-medium flex items-center gap-1.5">
          <CheckCircle2 className="h-4 w-4" />
          Saved!
        </span>
      )}
      <Button
        onClick={onSave}
        disabled={isSaving || !hasChanges}
        size="default"
        className={hasChanges ? config.color : ""}
      >
        <Save className="h-4 w-4 mr-2" />
        {isSaving ? "Saving..." : `Save ${config.label}`}
      </Button>
    </div>
  );
}

/** Under a tab that could not be saved: why. What was typed is still there. */
export function SaveError({ save }: { save: TabSave }) {
  if (!save.error) return null;
  return (
    <Alert variant="destructive" className="mt-4 max-w-6xl">
      <AlertCircle className="h-4 w-4" />
      <AlertDescription>Not saved. {save.error}</AlertDescription>
    </Alert>
  );
}
