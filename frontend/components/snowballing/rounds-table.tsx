"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { liveRunsKey } from "@/components/screening/live-run";
import { sendJson } from "@/lib/client";
import type { SnowballingOverview } from "@/lib/services/snowballing/overview";
import { snowballingKey } from "./keys";

type Round = SnowballingOverview["rounds"][number];

const percent = (share: number | null) =>
  share === null ? "" : `${(share * 100).toFixed(share > 0 && share < 0.1 ? 1 : 0)}%`;
/** Whether every new paper of the round is in or out: only then do its shares say something */
const settled = (r: Round) => r.open === 0 && r.undecided === 0;
const direction = (r: Round) =>
  r.backward && r.forward ? "references and citations" : r.backward ? "references" : "citations";

/** Every round with what it found and what came of it, as the paper reports them. */
export function RoundsTable({
  studyId,
  overview,
}: {
  studyId: string;
  overview: SnowballingOverview;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const { rounds, running } = overview;
  const last = rounds.at(-1);
  const sum = (key: "found" | "known" | "examined" | "leftOut" | "taken" | "included") =>
    rounds.reduce((total, r) => total + r[key], 0);

  const send = async (method: "POST" | "DELETE", url: string, failed: string) => {
    try {
      await sendJson(method, `/api/studies/${studyId}/snowballing/${url}`);
      queryClient.invalidateQueries({ queryKey: liveRunsKey(studyId) });
      queryClient.invalidateQueries({ queryKey: snowballingKey(studyId) });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : failed);
    }
  };

  return (
    <div className="space-y-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Round</TableHead>
            <TableHead className="text-right">Found</TableHead>
            <TableHead className="text-right">In the study</TableHead>
            <TableHead className="text-right">New</TableHead>
            <TableHead className="text-right">Left out</TableHead>
            <TableHead className="text-right" title="Taken into the screening">
              Taken
            </TableHead>
            <TableHead className="text-right">Included</TableHead>
            <TableHead className="text-right" title="Included for each new paper examined">
              Efficiency
            </TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rounds.map((r) => {
            const waiting = r.seeds.total - r.seeds.done;
            return (
              <Fragment key={r.id}>
                <TableRow data-testid={`round-${r.number}`}>
                  <TableCell>
                    <span className="font-medium">Round {r.number}</span>
                    <span className="block text-xs text-muted-foreground">
                      from {r.seeds.total} {r.seeds.total === 1 ? "paper" : "papers"},{" "}
                      {direction(r)}
                      {(r.yearFrom || r.yearTo) &&
                        `, ${r.yearFrom ?? "any year"} to ${r.yearTo ?? "today"}`}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.found}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.known}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.examined}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.leftOut}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.taken}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {r.included}
                    {r.undecided > 0 && (
                      <span className="block text-xs font-normal text-muted-foreground">
                        {r.undecided} open
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {settled(r) ? (
                      percent(r.efficiency)
                    ) : (
                      <span className="text-xs text-muted-foreground">once decided</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-expanded={open === r.id}
                      onClick={() => setOpen(open === r.id ? null : r.id)}
                    >
                      {open === r.id ? "Less" : "More"}
                    </Button>
                  </TableCell>
                </TableRow>
                {open === r.id && (
                  <TableRow>
                    <TableCell
                      colSpan={9}
                      className="space-y-3 whitespace-normal bg-muted/30 text-sm"
                    >
                      <p>
                        In reference lists: {r.backwardFound.included} included of{" "}
                        {r.backwardFound.examined} new ones. Among citing papers:{" "}
                        {r.forwardFound.included} of {r.forwardFound.examined}.
                        {settled(r) &&
                          r.taken > 0 &&
                          ` Of those that were screened, ${percent(r.efficiencyOfRead)} were included.`}
                      </p>
                      {r.problems.length > 0 && (
                        <div>
                          <p className="font-medium">Lists that may not be complete</p>
                          <ul className="mt-1 space-y-1">
                            {r.problems.map((p) => (
                              <li key={p.sourceId}>
                                <Link
                                  href={`/studies/${studyId}/sources/${p.sourceId}`}
                                  className="underline-offset-2 hover:underline"
                                >
                                  {p.title}
                                </Link>
                                <span className="block text-muted-foreground">{p.text}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {r === last && r.taken === 0 && !running && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => send("DELETE", r.id, "The round was not taken back")}
                        >
                          Take this round back
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                )}
                {waiting > 0 && !running && (
                  <TableRow>
                    <TableCell colSpan={9} className="whitespace-normal bg-amber-50 text-amber-900">
                      <span className="mr-3">
                        {waiting} of its papers {waiting === 1 ? "was" : "were"} not looked up
                        {r.seeds.failed > 0 && `: ${r.problems.find((p) => p.failed)?.text}`}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          send("POST", `${r.id}/look-up`, "The look-up could not go on")
                        }
                      >
                        Look them up {r.seeds.failed > 0 ? "again" : "now"}
                      </Button>
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
          {rounds.length > 1 && (
            <TableRow className="font-medium">
              <TableCell>All rounds</TableCell>
              {(["found", "known", "examined", "leftOut", "taken", "included"] as const).map(
                (k) => (
                  <TableCell key={k} className="text-right tabular-nums">
                    {sum(k)}
                  </TableCell>
                ),
              )}
              <TableCell className="text-right tabular-nums">
                {percent(sum("examined") ? sum("included") / sum("examined") : null)}
              </TableCell>
              <TableCell />
            </TableRow>
          )}
        </TableBody>
      </Table>
      {rounds.length > 1 &&
        last!.undecided === 0 &&
        last!.included >= rounds.at(-2)!.included &&
        last!.included > 0 && (
          <p className="text-sm text-amber-800">
            The rounds do not bring fewer new papers yet. That may point to a group of papers the
            search has missed: consider another search with synonyms (Wohlin 2014, Section 4.9).
          </p>
        )}
    </div>
  );
}
