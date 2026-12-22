"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { kappaFigure, kappaWord } from "@/lib/agreement";
import { getJson, sendJson } from "@/lib/client";
import { readerName, setReaderName, subscribeReaderName } from "@/lib/reader-name";
import type { ClassificationOverview } from "@/lib/services/classification/overview";
import type { FacetAgreement } from "@/lib/services/classification/reference";
import { classificationKey } from "./run-panel";

const STUDY = "__study__";
const nameOf = (who: string) => (who === STUDY ? "The study's classification" : who);

/**
 * A random sample classified a second time, by another person or later by the same one,
 * without seeing any answer; and how far two classifications agree on each facet.
 */
export function SecondPerson({
  studyId,
  overview,
}: {
  studyId: string;
  overview: ClassificationOverview;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const stored = useSyncExternalStore(subscribeReaderName, readerName, () => "");
  const [typed, setTyped] = useState<string | null>(null);
  const [size, setSize] = useState("20");
  const { sets, raters, groups } = overview;
  const name = (typed ?? stored).trim();
  const reload = () => queryClient.invalidateQueries({ queryKey: classificationKey(studyId) });

  const draw = async () => {
    try {
      await sendJson("POST", `/api/studies/${studyId}/classification/sets`, {
        size: Math.max(1, Number(size) || 20),
      });
      reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The sample could not be drawn");
    }
  };
  const remove = async (id: string) => {
    try {
      await sendJson("DELETE", `/api/studies/${studyId}/classification/sets/${id}`);
      reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The sample was not removed");
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Classify a sample a second time</CardTitle>
        <CardDescription>
          A second person, or you again some weeks later, places a random sample of the papers
          without seeing any answer. How far the two agree is what a reviewer will ask about.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="classifier-name">Your name</Label>
            <Input
              id="classifier-name"
              className="w-52"
              value={typed ?? stored}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sample-size">Papers in a new sample</Label>
            <div className="flex gap-2">
              <Input
                id="sample-size"
                type="number"
                min={1}
                className="w-24"
                value={size}
                onChange={(e) => setSize(e.target.value)}
              />
              <Button variant="outline" onClick={draw} disabled={groups.included.papers === 0}>
                Draw
              </Button>
            </div>
          </div>
          {groups.included.papers === 0 && (
            <p className="pb-2 text-sm text-muted-foreground">
              It is drawn from the included papers. There are none yet.
            </p>
          )}
        </div>
        {sets.length > 0 && (
          <ul className="divide-y rounded-lg border">
            {sets.map((set) => {
              const own = set.progress.find((p) => p.rater === name)?.done ?? 0;
              return (
                <li key={set.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <div className="min-w-48 flex-1">
                    <p className="font-medium">{set.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {set.size} of {set.population} included papers, drawn at random (seed{" "}
                      {set.seed})
                      {set.progress.map((p) => `, ${p.rater} ${p.done} of ${set.size}`).join("")}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={!name}
                    title={name ? undefined : "Type your name first"}
                    onClick={() => {
                      setReaderName(name);
                      router.push(
                        `/studies/${studyId}/classification/again?set=${set.id}&as=${encodeURIComponent(name)}`,
                      );
                    }}
                  >
                    {own === 0 ? "Start" : own < set.size ? "Go on" : "Look at your answers"}
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    aria-label={`Remove ${set.name}`}
                    onClick={() => remove(set.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {raters.length > 0 && <Agreement studyId={studyId} raters={raters.map((r) => r.rater)} />}
      </CardContent>
    </Card>
  );
}

function Agreement({ studyId, raters }: { studyId: string; raters: string[] }) {
  const [first, setFirst] = useState(raters[0]);
  const [second, setSecond] = useState(STUDY);
  const [open, setOpen] = useState<string | null>(null);
  const { data } = useQuery({
    queryKey: ["classification", studyId, "agreement", first, second],
    queryFn: () =>
      getJson<{ facets: FacetAgreement[] }>(
        `/api/studies/${studyId}/classification/agreement?first=${encodeURIComponent(first)}&second=${encodeURIComponent(second)}`,
      ),
    enabled: first !== second,
  });
  const facets = (data?.facets ?? []).filter((f) => f.papers > 0);
  const choose = (value: string, onChange: (value: string) => void, label: string) => (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-9 rounded-md border bg-background px-3 text-sm"
    >
      {[...raters, STUDY].map((r) => (
        <option key={r} value={r}>
          {nameOf(r)}
        </option>
      ))}
    </select>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Agreement of</span>
        {choose(first, setFirst, "First classification")}
        <span>and</span>
        {choose(second, setSecond, "Second classification")}
      </div>
      {first === second ? (
        <p className="text-sm text-muted-foreground">Choose two different ones.</p>
      ) : !data ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : facets.length === 0 ? (
        <p className="text-sm text-muted-foreground">They have no paper in common yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Facet</TableHead>
              <TableHead className="text-right">Papers</TableHead>
              <TableHead className="text-right">Same answer</TableHead>
              <TableHead>Kappa</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {facets.map((f) => (
              <Row
                key={f.facetId}
                studyId={studyId}
                facet={f}
                names={[nameOf(first), nameOf(second)]}
                open={open === f.facetId}
                onToggle={() => setOpen(open === f.facetId ? null : f.facetId)}
              />
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

function Row({
  studyId,
  facet,
  names,
  open,
  onToggle,
}: {
  studyId: string;
  facet: FacetAgreement;
  names: [string, string];
  open: boolean;
  onToggle: () => void;
}) {
  const value = facet.multiple ? facet.pooled : (facet.kappa?.value ?? null);
  return (
    <>
      <TableRow>
        <TableCell className="font-medium">{facet.name}</TableCell>
        <TableCell className="text-right tabular-nums">{facet.papers}</TableCell>
        <TableCell className="text-right tabular-nums">
          {facet.same} ({Math.round((facet.same / facet.papers) * 100)}%)
        </TableCell>
        <TableCell>
          {value === null ? (
            <span className="text-muted-foreground">not defined: always the same answer</span>
          ) : (
            <>
              <span className="tabular-nums">{kappaFigure(value)}</span>{" "}
              <span className="text-muted-foreground">
                {kappaWord(value)}
                {facet.multiple
                  ? ", pooled over the categories"
                  : facet.kappa &&
                    ` (95% CI ${kappaFigure(facet.kappa.low)} to ${kappaFigure(facet.kappa.high)})`}
              </span>
            </>
          )}
        </TableCell>
        <TableCell className="text-right">
          {facet.differences.length > 0 && (
            <Button size="sm" variant="ghost" onClick={onToggle} aria-expanded={open}>
              {open ? "Hide" : `${facet.differences.length} differ`}
            </Button>
          )}
        </TableCell>
      </TableRow>
      {open && (
        <TableRow>
          <TableCell colSpan={5} className="whitespace-normal bg-muted/30">
            <ul className="space-y-2 py-1 text-sm">
              {facet.differences.map((d) => (
                <li key={d.sourceId}>
                  <Link
                    href={`/studies/${studyId}/sources/${d.sourceId}`}
                    className="underline-offset-2 hover:underline"
                  >
                    {d.title}
                  </Link>
                  <span className="block text-muted-foreground">
                    {names[0]}: {d.first}. {names[1]}: {d.second}.
                  </span>
                </li>
              ))}
            </ul>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}
