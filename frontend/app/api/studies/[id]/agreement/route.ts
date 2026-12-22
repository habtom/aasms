import { NextRequest, NextResponse } from "next/server";
import { isRuleId } from "@/lib/agreement";
import { currentUser } from "@/lib/current-user";
import { toCsv } from "@/lib/services/export/csv";
import {
  applyReviewerDecisions,
  ReadingError,
  reviewerAgreement,
} from "@/lib/services/reading/reading-service";

/**
 * Two reviewers (?first=&second=) compared on the papers both decided on: the table of
 * their decisions, kappa, and every pair. With ?download=1, one CSV row per paper.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const query = request.nextUrl.searchParams;
    const [first, second] = [query.get("first"), query.get("second")];
    if (!first || !second || first === second) {
      return NextResponse.json({ error: "Name two different people" }, { status: 400 });
    }
    const data = await reviewerAgreement(studyId, first, second);
    if (query.get("download")) {
      const csv = toCsv(
        [
          "source_id",
          "title",
          "pair",
          "first",
          "first_decision",
          "first_reason",
          "first_note",
          "second",
          "second_decision",
          "second_reason",
          "second_note",
          "consensus",
          "consensus_note",
        ],
        data.pairs.map((p) => [
          p.sourceId,
          p.title,
          p.letter,
          first,
          p.first,
          p.firstReason,
          p.firstNote,
          second,
          p.second,
          p.secondReason,
          p.secondNote,
          p.consensus,
          p.consensusNote,
        ]),
      );
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="two-reviewers.csv"`,
        },
      });
    }
    return NextResponse.json(data);
  } catch (error) {
    console.error("Error comparing two reviewers:", error);
    return NextResponse.json({ error: "Failed to compare the two" }, { status: 500 });
  }
}

/** Applies a decision rule to the papers: { first, second, rule }. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const { first, second, rule } = await request.json().catch(() => ({}));
    if (typeof first !== "string" || typeof second !== "string" || !isRuleId(rule)) {
      return NextResponse.json({ error: "Name two people and a rule" }, { status: 400 });
    }
    const result = await applyReviewerDecisions(
      studyId,
      first,
      second,
      rule,
      currentUser(request.headers)?.id ?? null,
    );
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof ReadingError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error applying the reviewers' decisions:", error);
    return NextResponse.json({ error: "Failed to apply the decisions" }, { status: 500 });
  }
}
