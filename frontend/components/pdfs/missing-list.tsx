"use client";

import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { MissingPdf } from "@/lib/services/pdfs/overview";
import { plural } from "@/lib/utils";

/** The papers by where to get them, the library with the most papers first. */
export function byLibrary(papers: MissingPdf[]): [string, MissingPdf[]][] {
  const groups = new Map<string, MissingPdf[]>();
  for (const paper of papers) {
    groups.set(paper.place.name, [...(groups.get(paper.place.name) ?? []), paper]);
  }
  return [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
}

/** What is missing, with the page on which a person gets it. */
export function MissingList({ studyId, papers }: { studyId: string; papers: MissingPdf[] }) {
  return (
    <div className="space-y-5">
      {byLibrary(papers).map(([library, group]) => (
        <section key={library} aria-label={library}>
          <h3 className="mb-1 text-sm font-semibold">
            {library}{" "}
            <span className="font-normal text-muted-foreground">
              {plural(group.length, "paper")}
            </span>
          </h3>
          <ul className="divide-y rounded-lg border text-sm">
            {group.map((paper) => (
              <li key={paper.id} className="flex items-start gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/studies/${studyId}/sources/${paper.id}`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {paper.title}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {[paper.authors, paper.year, paper.venue].filter(Boolean).join(", ")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {paper.search?.reason ?? "Not looked for yet."}
                    {paper.search?.later && " Look again later."}
                  </p>
                </div>
                {paper.place.free && (
                  <Badge variant="secondary" className="mt-0.5 shrink-0">
                    Free to read
                  </Badge>
                )}
                <Button asChild size="sm" variant="outline" className="shrink-0">
                  <a href={paper.place.url} target="_blank" rel="noopener noreferrer">
                    Open
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
