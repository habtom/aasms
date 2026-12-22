"use client";

import { useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { liveRunsKey } from "@/components/screening/live-run";
import { sendJson } from "@/lib/client";
import type { SnowballingOverview } from "@/lib/services/snowballing/overview";
import { snowballingKey } from "./keys";

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const yearOf = (text: string) => (/^\d{4}$/.test(text.trim()) ? Number(text) : null);

/** The papers a round goes out from: the start set, or what the round before has added. */
export function StartRound({
  studyId,
  overview,
}: {
  studyId: string;
  overview: SnowballingOverview;
}) {
  const queryClient = useQueryClient();
  const { starts, diversity, rounds } = overview;
  const last = rounds.at(-1);
  const [left, setLeft] = useState<Set<string>>(new Set());
  const [backward, setBackward] = useState(true);
  const [forward, setForward] = useState(true);
  const [from, setFrom] = useState(last?.yearFrom ? String(last.yearFrom) : "");
  const [to, setTo] = useState(last?.yearTo ? String(last.yearTo) : "");
  const [starting, setStarting] = useState(false);
  const chosen = starts.filter((p) => !left.has(p.id));
  const number = (last?.number ?? 0) + 1;

  const start = async () => {
    setStarting(true);
    try {
      await sendJson("POST", `/api/studies/${studyId}/snowballing`, {
        sourceIds: chosen.map((p) => p.id),
        backward,
        forward,
        yearFrom: yearOf(from),
        yearTo: yearOf(to),
      });
      queryClient.invalidateQueries({ queryKey: liveRunsKey(studyId) });
      queryClient.invalidateQueries({ queryKey: snowballingKey(studyId) });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The round could not be started");
    } finally {
      setStarting(false);
    }
  };

  if (starts.length === 0) {
    if (last) return null;
    return (
      <Card>
        <CardHeader>
          <CardTitle>No paper to start from yet</CardTitle>
          <CardDescription>
            Snowballing goes out from papers that are included for good, after their full text was
            read. Papers found through one that goes out later would have to go out with it.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{number === 1 ? "The start set" : `Round ${number}`}</CardTitle>
        <CardDescription>
          {number === 1
            ? "The included papers whose references and citations are looked up first. A good start set is diverse: other groups, venues and years lead to papers that do not cite each other."
            : `${plural(starts.length, "included paper")} that no round has gone out from yet.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {last && last.undecided > 0 && (
          <p className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {plural(last.undecided, "paper")} of round {last.number}{" "}
              {last.undecided === 1 ? "is" : "are"} neither included nor excluded yet.{" "}
              <Link href={`/studies/${studyId}/sources`} className="underline underline-offset-2">
                Decide them first
              </Link>
              , so that this round goes out from all of them.
            </span>
          </p>
        )}
        {number === 1 && (
          <p className="text-sm" data-testid="start-diversity">
            {plural(overview.included, "included paper")} from {plural(diversity.venues, "venue")}
            {diversity.years &&
              (diversity.years[0] === diversity.years[1]
                ? `, all of ${diversity.years[0]}`
                : `, ${diversity.years[0]} to ${diversity.years[1]}`)}
            , by {plural(diversity.authors, "author")}.
          </p>
        )}
        <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border text-sm">
          {starts.map((p) => (
            <li key={p.id}>
              <label className="flex cursor-pointer items-start gap-2 px-3 py-2 hover:bg-muted/50">
                <input
                  type="checkbox"
                  checked={!left.has(p.id)}
                  onChange={() =>
                    setLeft((l) => {
                      const next = new Set(l);
                      if (!next.delete(p.id)) next.add(p.id);
                      return next;
                    })
                  }
                  className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                />
                <span>
                  {p.title}
                  <span className="block text-xs text-muted-foreground">
                    {[p.venue, p.year, !p.doi && "no DOI: looked up by its title"]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-end gap-x-8 gap-y-4 text-sm">
          <fieldset className="space-y-1.5">
            <legend className="mb-1 font-medium">Look up</legend>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={backward}
                onChange={(e) => setBackward(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              What they cite (backward)
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={forward}
                onChange={(e) => setForward(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              What cites them (forward)
            </label>
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="year-from">Only papers from</Label>
            <div className="flex items-center gap-2">
              <Input
                id="year-from"
                inputMode="numeric"
                placeholder="any year"
                className="w-24"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
              to
              <Input
                aria-label="Last year"
                inputMode="numeric"
                placeholder="today"
                className="w-24"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </div>
          </div>
          <Button
            onClick={start}
            disabled={starting || chosen.length === 0 || (!backward && !forward)}
          >
            {starting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Look up {plural(chosen.length, "paper")}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          OpenAlex and Semantic Scholar are asked, and their lists put together. The{" "}
          <Link href="/setup" className="underline underline-offset-2">
            setup check
          </Link>{" "}
          tests both. Neither is complete: what they miss of a reference list is said below each
          round.
        </p>
      </CardContent>
    </Card>
  );
}
