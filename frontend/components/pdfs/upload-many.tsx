"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saidBy, sendForm } from "@/lib/client";
import type { PdfMatch } from "@/lib/services/pdfs/match";
import type { MissingPdf } from "@/lib/services/pdfs/overview";
import { cn, plural } from "@/lib/utils";

/** One of the chosen files, and the paper it is taken for. */
interface Row {
  id: number;
  file: File;
  state: "reading" | "ready" | "unreadable" | "storing" | "stored";
  match: PdfMatch | null;
  /** Found by the match, or chosen by a person */
  paper: { id: string; title: string } | null;
  take: boolean;
  /** Why it could not be read or stored */
  problem?: string;
}

const HOW = {
  doi: "by its DOI",
  title: "by its title",
  similar: "by a similar title: please check",
  file: "by the name of the file: please check",
} as const;
// Files read at the same time
const READERS = 3;

const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);

/**
 * Many PDFs at once: each is matched with its paper by its first pages, a person looks over
 * the matches, and then they are stored.
 */
export function UploadMany({ studyId, missing }: { studyId: string; missing: MissingPdf[] }) {
  const queryClient = useQueryClient();
  const api = `/api/studies/${studyId}`;
  const [rows, setRows] = useState<Row[]>([]);
  const [over, setOver] = useState(false);
  const nextId = useRef(0);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  const change = (id: number, more: Partial<Row>) =>
    setRows((all) => all.map((row) => (row.id === id ? { ...row, ...more } : row)));
  /** Takes a file for a paper. A paper has one PDF, so another file for it is not taken. */
  const take = (id: number, more: Partial<Row> = {}) =>
    setRows((all) => {
      const paper = more.paper ?? all.find((row) => row.id === id)?.paper;
      return all.map((row) =>
        row.id === id
          ? { ...row, ...more, take: true }
          : row.paper?.id === paper?.id && row.state !== "stored"
            ? { ...row, take: false }
            : row,
      );
    });

  const read = async ({ id, file }: Row) => {
    const form = new FormData();
    form.append("file", file);
    try {
      const match = await sendForm<PdfMatch>(`${api}/pdfs/match`, form);
      const { paper } = match;
      setRows((all) =>
        all.map((row) =>
          row.id === id
            ? {
                ...row,
                state: "ready",
                match,
                paper,
                // Whatever needs a second look is not taken without one
                take:
                  match.sure &&
                  !!paper &&
                  (!paper.hasPdf || paper.withoutText) &&
                  !paper.excluded &&
                  !all.some((other) => other.take && other.paper?.id === paper.id),
              }
            : row,
        ),
      );
    } catch (e) {
      change(id, { state: "unreadable", problem: saidBy(e) });
    }
  };

  const add = async (files: File[]) => {
    const pdfs = files.filter(isPdf);
    if (pdfs.length < files.length) {
      toast.info(`${plural(files.length - pdfs.length, "file")} left out: not a PDF`);
    }
    const added: Row[] = pdfs.map((file) => ({
      id: nextId.current++,
      file,
      state: "reading",
      match: null,
      paper: null,
      take: false,
    }));
    setRows((all) => [...all, ...added]);
    const queue = [...added];
    const reader = async () => {
      for (let row = queue.shift(); row && !gone.current; row = queue.shift()) await read(row);
    };
    await Promise.all(Array.from({ length: READERS }, reader));
  };

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void add([...e.dataTransfer.files]);
  };

  const reading = rows.filter((row) => row.state === "reading").length;
  const storing = rows.some((row) => row.state === "storing");
  const chosen = rows.filter((row) => row.take && row.paper && row.state === "ready");
  const stored = rows.filter((row) => row.state === "stored").length;

  // It goes on when the person looks at another page of the app meanwhile
  const store = async () => {
    let failed = 0;
    for (const row of chosen) {
      change(row.id, { state: "storing", problem: undefined });
      const form = new FormData();
      form.append("file", row.file);
      try {
        // Looked over by a person. The full texts are screened later, all in one run
        await sendForm(`${api}/sources/${row.paper!.id}/upload-pdf?screen=0&sure=1`, form);
        change(row.id, { state: "stored", take: false });
      } catch (e) {
        failed++;
        change(row.id, { state: "ready", take: false, problem: saidBy(e) });
      }
    }
    queryClient.invalidateQueries({ predicate: (q) => q.queryKey.includes(studyId) });
    if (!gone.current) return;
    const said = `${plural(chosen.length - failed, "PDF")} stored`;
    if (failed > 0) toast.warning(`${said}, ${failed} could not be`);
    else toast.success(said);
  };

  return (
    <div className="space-y-4 text-sm">
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn(
          "flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors focus-within:border-primary",
          over ? "border-primary bg-primary/5" : "border-muted-foreground/25",
        )}
      >
        <Upload className="mb-1 h-6 w-6 text-muted-foreground" />
        <span className="font-medium">Drop PDFs here, or choose them</span>
        <span className="text-muted-foreground">
          As many as you like. Nothing is stored before you have seen which paper each one is.
        </span>
        <input
          type="file"
          multiple
          accept=".pdf,application/pdf"
          aria-label="PDFs of the papers"
          className="sr-only"
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            // The same file can be chosen again
            e.target.value = "";
          }}
        />
      </label>

      {rows.length > 0 && (
        <>
          <datalist id="missing-papers">
            {missing.map((paper) => (
              <option key={paper.id} value={paper.title}>
                {[paper.authors, paper.year].filter(Boolean).join(", ")}
              </option>
            ))}
          </datalist>
          <ul className="divide-y rounded-lg border">
            {rows.map((row) => (
              <UploadRow
                key={row.id}
                row={row}
                rival={rows.some(
                  (other) =>
                    other.id !== row.id &&
                    other.paper?.id === row.paper?.id &&
                    (other.take || other.state === "stored"),
                )}
                missing={missing}
                onTake={(on) => (on ? take(row.id) : change(row.id, { take: false }))}
                onChoose={(paper) =>
                  paper ? take(row.id, { paper }) : change(row.id, { paper: null, take: false })
                }
              />
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            {(reading > 0 || storing || rows.some((row) => row.state === "ready")) && (
              <Button onClick={store} disabled={reading > 0 || storing || chosen.length === 0}>
                {(reading > 0 || storing) && <Loader2 className="animate-spin" />}
                {reading > 0
                  ? `Reading, ${reading} to go`
                  : storing
                    ? "Storing"
                    : chosen.length > 0
                      ? `Store ${plural(chosen.length, "PDF")}`
                      : "None chosen to store"}
              </Button>
            )}
            {!storing && reading === 0 && (
              <Button variant="ghost" onClick={() => setRows([])}>
                Clear the list
              </Button>
            )}
            {stored > 0 && !storing && (
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-green-600" />
                {plural(stored, "PDF")} stored
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function UploadRow({
  row,
  rival,
  missing,
  onTake,
  onChoose,
}: {
  row: Row;
  /** Another of the files is taken for the same paper */
  rival: boolean;
  missing: MissingPdf[];
  onTake: (on: boolean) => void;
  onChoose: (paper: Row["paper"]) => void;
}) {
  const { match, paper, state } = row;
  const byHand = paper !== null && paper.id !== match?.paper?.id;
  const notes = [
    paper && !row.take && rival && "Another of these files is taken for this paper.",
    !byHand && match?.note,
    !byHand && match?.paper?.excluded && "This paper is excluded.",
    !byHand &&
      match?.paper?.hasPdf &&
      (match.paper.withoutText
        ? "The PDF that is stored holds no text: this one takes its place."
        : "It has a PDF already, which this one would replace."),
  ].filter(Boolean);
  return (
    <li className="flex items-start gap-3 px-3 py-2" data-testid="uploaded-pdf">
      <input
        type="checkbox"
        aria-label={`Store ${row.file.name}`}
        checked={row.take}
        disabled={state !== "ready" || !paper}
        onChange={(e) => onTake(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="truncate text-xs text-muted-foreground" title={row.file.name}>
          {row.file.name}
        </p>
        {state === "reading" && <p>Reading its first pages…</p>}
        {row.problem && <p className="text-destructive">{row.problem}</p>}
        {paper && (
          <p>
            <span className="font-medium">{paper.title}</span>{" "}
            <span className="text-muted-foreground">
              {byHand ? "chosen by you" : match?.by && HOW[match.by]}
            </span>
          </p>
        )}
        {notes.map((note) => (
          <p key={String(note)} className="text-amber-800 dark:text-amber-200">
            {note}
          </p>
        ))}
        {state === "ready" && !paper && (
          <>
            <p>
              None of the study&apos;s papers.
              {match?.heading && ` Its first page reads: “${match.heading}”`}
            </p>
            <Input
              list="missing-papers"
              placeholder="Which paper is it? Type a part of the title"
              aria-label={`Paper of ${row.file.name}`}
              className="h-8 max-w-xl"
              onChange={(e) => {
                const found = missing.find((p) => p.title === e.target.value);
                if (found) onChoose({ id: found.id, title: found.title });
              }}
            />
          </>
        )}
      </div>
      {state === "ready" && paper && (
        <Button size="sm" variant="ghost" onClick={() => onChoose(null)}>
          Another paper
        </Button>
      )}
      {state === "storing" && <Loader2 className="mt-0.5 h-4 w-4 animate-spin" />}
      {state === "stored" && (
        <CheckCircle2 aria-label="Stored" className="mt-0.5 h-4 w-4 text-green-600" />
      )}
    </li>
  );
}
