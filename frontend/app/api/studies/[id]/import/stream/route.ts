import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/current-user";
import { prisma } from "@/lib/db";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import { readNdjsonLines } from "@/lib/ndjson";
import { resultForBrowser } from "@/lib/api-utils/analysis-persistence";
import { saveScreeningResult, type ScreeningResult } from "@/lib/api-utils/screening-persistence";
import {
  commonImportBatch,
  countRunOutcome,
  currentSetup,
  finishRunRecord,
  startRunRecord,
} from "@/lib/services/screening/run-record";
import { NO_CRITERIA } from "@/lib/services/screening/criteria";
import { estimateForRecord } from "@/lib/services/screening/estimate";
import { addUsage, type ModelUsage } from "@/lib/services/screening/usage";
import {
  endScreeningRun,
  liveScreeningRuns,
  recordScreeningEvent,
  startScreeningRun,
} from "@/lib/screening-runs";
import { publicationYear } from "@/lib/publication-year";

// Force dynamic needed to stream response?
export const dynamic = "force-dynamic";

const SERVICE_AWAY = "The python service does not answer. ./scripts/up.sh starts it.";
const SERVICE_GONE =
  "The python service ended in the middle of the screening. ./scripts/up.sh starts it again.";

type StreamEvent = {
  type?: string;
  index: number;
  total?: number;
  result?: ScreeningResult;
  /** Of an "error": why the paper was not judged, and what its calls used all the same */
  error?: string;
  usage?: unknown;
  /** Of "stopped": the provider that answers no more, and what to do */
  reason?: string;
};

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const { sourceIds, trigger } = await request.json();

    if (!sourceIds || !Array.isArray(sourceIds) || sourceIds.length === 0) {
      return NextResponse.json({ error: "No source IDs provided" }, { status: 400 });
    }

    // 1. Fetch Full Source Data
    const sources = await prisma.source.findMany({
      where: { id: { in: sourceIds }, studyId: studyId },
      include: {
        study: {
          include: {
            parameters: {
              include: {
                inclusionCriteria: { orderBy: { order: "asc" } },
                exclusionCriteria: { orderBy: { order: "asc" } },
              },
            },
            researchQuestions: { orderBy: { order: "asc" } },
          },
        },
      },
    });

    if (sources.length === 0) {
      return NextResponse.json({ error: "Sources not found" }, { status: 404 });
    }

    // Never screen a paper twice at the same time, e.g. when a screening goes on after
    // its browser tab was closed and someone asks to screen the waiting papers again
    const busy = new Set(
      liveScreeningRuns(studyId, Date.now(), "screening").flatMap((run) => run.sourceIds),
    );
    const alreadyRunning = sources.filter((s) => busy.has(s.id)).length;
    if (alreadyRunning > 0) {
      return NextResponse.json(
        {
          error: `${alreadyRunning} of these papers are being screened right now. Wait until that screening has finished.`,
        },
        { status: 409 },
      );
    }

    // Assume all sources belong to same study/params (batch)
    const firstSource = sources[0];
    const research_questions = firstSource.study.researchQuestions.map((rq) => rq.question);
    const inclusion_criteria =
      firstSource.study.parameters?.inclusionCriteria.map((ic) => ic.criterion) || [];
    const exclusion_criteria =
      firstSource.study.parameters?.exclusionCriteria.map((ic) => ic.criterion) || [];
    if (inclusion_criteria.length + exclusion_criteria.length === 0) {
      return NextResponse.json({ error: NO_CRITERIA }, { status: 409 });
    }

    // Map to Python payload
    // We map existing Ids to the index implicitly by order?
    // Or we pass the ID inside "database_specific" or similar?
    // Python's ImportOrchestrator._check_with_index calls check_relevance.
    // The result event sends back the INDEX and source title.
    // We need to map back to Source ID to update DB.
    // Let's create a map of index -> sourceId.
    const sourceMap: { [key: number]: any } = {};
    const pythonSourcesPayload = sources.map((s, idx) => {
      sourceMap[idx] = s;
      return {
        title: s.title,
        authors: s.authors,
        publication_date: publicationYear(s.publicationDate)?.toString(),
        year: publicationYear(s.publicationDate) ?? undefined, // legacy compat
        venue: s.venue,
        doi: s.doi,
        abstract: s.abstract,
        url: s.originalUrl,
        // Include existing ID in extra fields via database_specific if needed by Python?
        // Python routes.py uses ParsedSourceResult which has database_specific.
        // But orchestrator logic splits via index.
        // We rely on index.
      };
    });

    // The set-up the screening runs with, and what it should cost, just before it starts
    const [setup, estimate] = await Promise.all([
      currentSetup(),
      estimateForRecord(
        studyId,
        "SCREENING",
        sources.map((s) => s.id),
      ),
    ]);

    if (!setup.config) return NextResponse.json({ error: SERVICE_AWAY }, { status: 502 });

    // 2. Call Python Streaming Endpoint
    console.log(`[StreamProxy] Calling Python stream for ${sources.length} sources...`);
    const pythonRes = await fetch(`${PYTHON_SERVICE_URL}/api/import/process-batch-stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sources: pythonSourcesPayload,
        research_questions,
        inclusion_criteria,
        exclusion_criteria,
      }),
    }).catch(() => null);

    if (!pythonRes?.ok || !pythonRes.body) {
      const said = await pythonRes?.text().catch(() => "");
      const error = said ? `The python service answered: ${said.slice(0, 500)}` : SERVICE_AWAY;
      return NextResponse.json({ error }, { status: 502 });
    }

    // 3. Save each result as it arrives and pass the events on to the browser.
    //
    // Saving does not depend on the browser: if the tab is closed, the screening goes on
    // and every result is still stored. Only the progress display stops.
    const reader = pythonRes.body.getReader();
    const encoder = new TextEncoder();
    let clientConnected = true;
    const record = await startRunRecord({
      studyId,
      stage: "SCREENING",
      trigger: trigger === "resume" || trigger === "again" ? trigger : "import",
      paperCount: sources.length,
      importBatchId: commonImportBatch(sources),
      criteria: {
        researchQuestions: research_questions,
        inclusionCriteria: inclusion_criteria,
        exclusionCriteria: exclusion_criteria,
      },
      setup,
      startedBy: currentUser(request.headers)?.id ?? null,
      estimate,
    });
    const run = startScreeningRun(
      studyId,
      sources.map((s) => s.id),
      Date.now(),
      record.id,
    );
    let handled = 0;
    // What stopped the run, or why papers of it were not judged
    let problem: string | null = null;
    // Tokens per model so far, from the usage each paper's result reports
    let usage: ModelUsage[] = [];

    const stream = new ReadableStream({
      async start(controller) {
        const forward = (event: unknown) => {
          if (!clientConnected) return;
          try {
            controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
          } catch {
            clientConnected = false;
          }
        };

        try {
          for await (const line of readNdjsonLines(reader)) {
            let event: StreamEvent;
            try {
              event = JSON.parse(line);
            } catch (e) {
              console.error("[StreamProxy] unreadable event from the screening service", e);
              continue;
            }
            recordScreeningEvent(run.id, event.type === "progress" || event.type === "error");

            if (event.type === "stopped") {
              problem = event.reason ?? SERVICE_GONE;
              continue;
            }
            if (event.type === "progress" && event.result) {
              const source = sourceMap[event.index];
              if (source) {
                handled++;
                usage = addUsage(usage, event.result.usage);
                try {
                  const outcome = await saveScreeningResult(source, event.result, run.id);
                  await countRunOutcome(run.id, outcome, usage);
                } catch (e) {
                  // Report it as an error so the browser does not count the paper as
                  // screened; the paper keeps its "analyzing" status.
                  console.error("[StreamProxy] could not save a screening result", e);
                  problem = "A screening result could not be saved.";
                  await countRunOutcome(run.id, "failed", usage).catch(() => {});
                  forward({
                    type: "error",
                    index: event.index,
                    total: event.total,
                    error: problem,
                  });
                  continue;
                }
              }
            } else if (event.type === "error") {
              handled++;
              problem = event.error ?? null;
              usage = addUsage(usage, event.usage);
              await countRunOutcome(run.id, "failed", usage).catch(() => {});
            }

            // The replies are stored with the votes; the progress display has no use for them
            forward(
              event.type === "progress" && event.result
                ? { ...event, result: resultForBrowser(event.result) }
                : event,
            );
          }
          if (handled < sources.length) problem ??= SERVICE_GONE;
        } catch (err) {
          console.error("Stream error", err);
          problem = SERVICE_GONE;
        } finally {
          endScreeningRun(run.id);
          await finishRunRecord(run.id, handled, sources.length, problem).catch((e) =>
            console.error("[StreamProxy] could not close the run record", e),
          );
          // Told last, when the pages can already load the record
          const left = sources.length - handled;
          if (left > 0) forward({ type: "stopped", reason: problem, left });
          if (clientConnected) controller.close();
        }
      },
      cancel() {
        // The browser closed the connection. Keep reading and saving without it.
        clientConnected = false;
      },
    });

    return new NextResponse(stream, {
      headers: {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    console.error("Stream init error:", error);
    return NextResponse.json(
      { error: "Internal Error", details: error instanceof Error ? error.message : "Unknown" },
      { status: 500 },
    );
  }
}
