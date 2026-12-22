"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, MessagesSquare } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CONSENSUS,
  DECISION_RULES,
  kappaWord,
  PAIR_LETTERS,
  PAIR_TEXT,
  type RuleId,
} from "@/lib/agreement";
import type { Kappa } from "@/lib/evaluation";
import type { reviewerAgreement } from "@/lib/services/reading/reading-service";
import { cn } from "@/lib/utils";

type Agreement = Awaited<ReturnType<typeof reviewerAgreement>>;

function KappaLine({ label, kappa }: { label: string; kappa: Kappa | null }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      {kappa ? (
        <p>
          <span className="text-xl font-semibold tabular-nums">{kappa.value.toFixed(2)}</span>{" "}
          <span className="text-sm text-muted-foreground">
            {kappaWord(kappa.value)} (95% CI {kappa.low.toFixed(2)} to {kappa.high.toFixed(2)})
          </span>
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Not defined: both always said the same</p>
      )}
    </div>
  );
}

const HEAD = ["Include", "Uncertain", "Exclude"];
// The letters of Petersen et al. (2015), Table 6, for each cell of the table
const CELL_LETTER = [
  ["A", "B", "D"],
  ["B", "C", "E"],
  ["D", "E", "F"],
];

/**
 * Two people who decided on the same papers: the table of their decisions with the
 * letters of Petersen et al. (2015), kappa, and the rule that says what goes on.
 */
export function TwoReviewers({
  studyId,
  raters,
}: {
  studyId: string;
  raters: { rater: string; decisions: number }[];
}) {
  const queryClient = useQueryClient();
  const people = raters.filter((r) => r.rater !== CONSENSUS);
  const [first, setFirst] = useState<string | null>(null);
  const [second, setSecond] = useState<string | null>(null);
  const [rule, setRule] = useState<RuleId>("inclusive");
  const [showEarly, setShowEarly] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const a = first ?? people[0]?.rater ?? null;
  const b = second ?? people.find((p) => p.rater !== a)?.rater ?? null;

  const query = `first=${encodeURIComponent(a ?? "")}&second=${encodeURIComponent(b ?? "")}`;
  const { data, isLoading } = useQuery<Agreement>({
    queryKey: ["agreement", studyId, a, b],
    enabled: Boolean(a && b && a !== b),
    queryFn: async () => {
      const res = await fetch(`/api/studies/${studyId}/agreement?${query}`);
      if (!res.ok) throw new Error("Failed to compare the two");
      return res.json();
    },
  });

  const apply = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/studies/${studyId}/agreement`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ first: a, second: b, rule }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Failed to apply the rule");
      return body as { on: number; out: number; discuss: number };
    },
    onSuccess: (result) => {
      toast.success(`${result.on} papers go on, ${result.out} are out`, {
        description: result.discuss > 0 ? `${result.discuss} are still to discuss.` : undefined,
      });
      for (const key of ["study", "reading", "agreement"]) {
        queryClient.invalidateQueries({ queryKey: [key, studyId] });
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const hidden = (data?.unfinished.length ?? 0) > 0 && !showEarly;
  const toDiscuss =
    data?.pairs.filter((p) => (p.letter === "D" || p.letter === "E") && !p.consensus).length ?? 0;
  const disagreements = data?.pairs.filter((p) => p.letter === "D" || p.letter === "E").length ?? 0;
  const counts = data?.rules[rule];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Two reviewers compared</CardTitle>
        <CardDescription className="max-w-3xl">
          How far two people agree on the papers both have decided on, read here or uploaded on the
          Screening page, and which papers go on, after the decision rules of Petersen, Vakkalanka
          and Kuzniarz (2015).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {people.length < 2 || !a || !b ? (
          <p className="text-sm text-muted-foreground">
            Appears once two people have decided on the same papers.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {[
                { value: a, set: setFirst, other: b },
                { value: b, set: setSecond, other: a },
              ].map(({ value, set, other }, i) => (
                <div key={i} className="flex items-center gap-2">
                  {i === 1 && "and"}
                  <Select value={value} onValueChange={set}>
                    <SelectTrigger
                      className="h-8 w-44"
                      aria-label={i === 0 ? "First person" : "Second person"}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {people
                        .filter((p) => p.rater !== other)
                        .map((p) => (
                          <SelectItem key={p.rater} value={p.rater}>
                            {p.rater} ({p.decisions})
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>

            {isLoading || !data ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            ) : data.agreement.papers === 0 ? (
              <p className="text-sm text-muted-foreground">They have no paper in common yet.</p>
            ) : hidden ? (
              <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-900 dark:bg-amber-950/30">
                <p>
                  {data.unfinished
                    .map((u) => `${u.rater} has read ${u.done} of ${u.size} papers of "${u.set}"`)
                    .join("; ")}
                  . Looking at the differences now could sway the rest of the reading.
                </p>
                <Button size="sm" variant="outline" onClick={() => setShowEarly(true)}>
                  Show them anyway
                </Button>
              </div>
            ) : (
              <>
                <div className="grid gap-6 lg:grid-cols-[auto_minmax(0,1fr)]">
                  <table className="text-sm">
                    <thead>
                      <tr>
                        <th className="p-2 text-left font-normal text-muted-foreground">
                          {a} (rows), {b} (columns)
                        </th>
                        {HEAD.map((h) => (
                          <th key={h} className="p-2 text-center font-medium">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.agreement.table.map((row, i) => (
                        <tr key={HEAD[i]}>
                          <th className="p-2 text-left font-medium">{HEAD[i]}</th>
                          {row.map((count, j) => (
                            <td key={j} className="p-1">
                              <div
                                className={cn(
                                  "flex h-14 w-24 flex-col items-center justify-center rounded-md border",
                                  i === j
                                    ? "bg-green-50 dark:bg-green-950/30"
                                    : (i === 2) !== (j === 2)
                                      ? "bg-amber-50 dark:bg-amber-950/30"
                                      : "",
                                )}
                              >
                                <span className="text-lg font-semibold tabular-nums">{count}</span>
                                <span className="text-[11px] text-muted-foreground">
                                  {CELL_LETTER[i][j]}
                                </span>
                              </div>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="space-y-3">
                    <p className="text-sm">
                      {data.agreement.papers} papers, the same answer on {data.agreement.same} (
                      {((data.agreement.same / data.agreement.papers) * 100).toFixed(1)}%).
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <KappaLine
                        label="Cohen's kappa: include, uncertain or exclude"
                        kappa={data.agreement.kappa}
                      />
                      <KappaLine
                        label="Cohen's kappa: goes on or excluded"
                        kappa={data.agreement.kappaPassedOn}
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {PAIR_LETTERS.map((l) => `${l}: ${PAIR_TEXT[l]}`).join("; ")}.
                    </p>
                  </div>
                </div>

                <div className="space-y-3 border-t pt-4">
                  <p className="text-sm font-medium">What goes on</p>
                  <div className="grid gap-3 md:grid-cols-2">
                    {(Object.keys(DECISION_RULES) as RuleId[]).map((id) => (
                      <label
                        key={id}
                        className={cn(
                          "flex cursor-pointer gap-3 rounded-lg border p-3 text-sm",
                          rule === id && "border-primary bg-muted/40",
                        )}
                      >
                        <input
                          type="radio"
                          name="rule"
                          className="mt-1"
                          checked={rule === id}
                          onChange={() => setRule(id)}
                        />
                        <span>
                          <span className="font-medium">{DECISION_RULES[id].label}</span>
                          <span className="block text-muted-foreground">
                            {DECISION_RULES[id].text}
                          </span>
                          <span className="mt-1 block tabular-nums">
                            {data.rules[id].on} go on, {data.rules[id].out} out
                            {data.rules[id].discuss > 0 && `, ${data.rules[id].discuss} to discuss`}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {disagreements > 0 && (
                      <Button variant="outline" size="sm" asChild>
                        <Link href={`/studies/${studyId}/read/papers?discuss=1&${query}`}>
                          <MessagesSquare className="mr-1 h-4 w-4" />
                          Discuss D and E ({toDiscuss} of {disagreements} open)
                        </Link>
                      </Button>
                    )}
                    <Button size="sm" onClick={() => setConfirming(true)}>
                      Apply to the papers
                    </Button>
                    <Button variant="outline" size="sm" asChild>
                      <a href={`/api/studies/${studyId}/agreement?${query}&download=1`}>
                        <Download className="mr-1 h-4 w-4" />
                        Per paper (CSV)
                      </a>
                    </Button>
                  </div>
                </div>

                <AlertDialog open={confirming} onOpenChange={setConfirming}>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>
                        Apply the decisions of {a} and {b}?
                      </AlertDialogTitle>
                      <AlertDialogDescription>
                        {counts?.on} papers go on to the full text and {counts?.out} are excluded,
                        whatever the tool said about them.
                        {counts?.discuss
                          ? ` ${counts.discuss} papers still to discuss stay as they are.`
                          : ""}{" "}
                        Each change is logged with the paper.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction onClick={() => apply.mutate()}>Apply</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
