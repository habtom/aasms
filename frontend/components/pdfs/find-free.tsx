"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { liveRunsKey } from "@/components/screening/live-run";
import { getJson, saidBy, sendJson } from "@/lib/client";
import type { PdfOverview } from "@/lib/services/pdfs/overview";
import type { PdfSearch } from "@/lib/services/pdfs/search";
import type { Check } from "@/lib/setup-check";
import { plural } from "@/lib/utils";
import { pdfsKey } from "./keys";

/** Starts the search for free copies, and says what would find more. */
export function FindFree({ studyId, overview }: { studyId: string; overview: PdfOverview }) {
  const queryClient = useQueryClient();
  const [waitingToo, setWaitingToo] = useState(false);
  const [starting, setStarting] = useState(false);
  const { data: setup } = useQuery({
    queryKey: ["setup-check"],
    queryFn: () => getJson<{ checks: Check[] }>("/api/setup-check"),
    staleTime: 60_000,
  });
  const hint = setup?.checks.find((check) => check.id === "pdf")?.fix;

  const waiting = overview.missing.filter((p) => p.stage === "waiting").length;
  const among = overview.missing.filter((p) => waitingToo || p.stage !== "waiting");
  const open = among.filter((p) => !p.search || p.search.later);
  const last = among
    .map((p) => p.search?.at)
    .filter(Boolean)
    .sort()
    .at(-1);

  const start = async (search: PdfSearch) => {
    setStarting(true);
    try {
      const { papers } = await sendJson<{ papers: number }>(
        "POST",
        `/api/studies/${studyId}/pdfs/search`,
        search,
      );
      if (papers === 0) toast.info("There is no paper to look for");
      queryClient.invalidateQueries({ queryKey: liveRunsKey(studyId) });
      queryClient.invalidateQueries({ queryKey: pdfsKey(studyId) });
    } catch (e) {
      toast.error(saidBy(e));
    } finally {
      setStarting(false);
    }
  };
  const busy = starting || overview.running;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Look for free copies</CardTitle>
        <CardDescription className="max-w-3xl">
          Asks arXiv, Unpaywall, OpenAlex and Semantic Scholar about each paper, and stores the PDFs
          that are free. The sites of ACM, IEEE, Elsevier and Wiley do not allow programs, so they
          are never asked: these papers stay in the list below, with a link.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {open.length > 0 && (
            <Button disabled={busy} onClick={() => start({ waiting: waitingToo })}>
              {busy ? <Loader2 className="animate-spin" /> : <FileDown />}
              Look for {plural(open.length, "PDF")}
            </Button>
          )}
          {open.length === 0 && among.length > 0 && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => start({ waiting: waitingToo, again: true })}
            >
              {busy && <Loader2 className="animate-spin" />}
              Look again
            </Button>
          )}
          {waiting > 0 && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={waitingToo}
                onChange={(e) => setWaitingToo(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              Also for {plural(waiting, "paper")} not decided on title and abstract yet
            </label>
          )}
        </div>
        {!overview.running && last && (
          <p className="text-muted-foreground">
            {open.length === 0
              ? `Nobody had a free copy of ${among.length === 1 ? "the missing paper" : `the ${among.length} missing papers`}`
              : `${plural(among.length - open.length, "paper")} without a free copy so far`}
            , last asked on {new Date(last).toLocaleDateString()}. New copies turn up over time.
          </p>
        )}
        {hint && (
          <p className="text-muted-foreground">
            {hint}{" "}
            <Link href="/setup" className="underline underline-offset-2">
              Setup check
            </Link>
          </p>
        )}
      </CardContent>
    </Card>
  );
}
