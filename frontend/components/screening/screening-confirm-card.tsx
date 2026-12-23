"use client";

import { Button } from "@/components/ui/button";
import {
  cannotStart,
  EstimateBody,
  useScreeningEstimate,
  useSetupConsent,
} from "@/components/screening/screening-estimate";
import { useImport } from "@/context/import-context";

/**
 * After an import: what screening the new papers should cost and take, with the
 * choice to screen them now or later. Shown on the import page and in the progress
 * card in the corner, while the import waits for the answer.
 */
export function ScreeningConfirmCard() {
  const { pendingScreening, confirmScreening, postponeScreening } = useImport();
  const query = useScreeningEstimate(
    pendingScreening?.studyId ?? "",
    "SCREENING",
    pendingScreening?.sourceIds,
    Boolean(pendingScreening),
  );
  const { consent, waits } = useSetupConsent(query);
  if (!pendingScreening) return null;

  const count = pendingScreening.sourceIds.length;
  return (
    <div className="space-y-3">
      <p className="text-sm">
        {count === 1 ? "1 new paper is" : `${count.toLocaleString("en-US")} new papers are`} in the
        study. Screen {count === 1 ? "its" : "their"} titles and abstracts now?
      </p>
      <EstimateBody query={query} consent={consent} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => postponeScreening()}>
          Later
        </Button>
        <Button
          size="sm"
          disabled={query.isLoading || cannotStart(query) || waits}
          onClick={() => confirmScreening(query.data ?? null)}
        >
          Screen now
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Later: the papers wait unscreened, and the Sources page offers to screen them.
      </p>
    </div>
  );
}
