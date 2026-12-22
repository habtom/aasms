import { NextRequest, NextResponse } from "next/server";
import { AnswersError, draftAnswers, storedAnswers } from "@/lib/services/paper/rq-answers";

type Params = { params: Promise<{ id: string }> };

const failed = (error: unknown, message: string) => {
  if (error instanceof AnswersError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error(message, error);
  return NextResponse.json({ error: message }, { status: 500 });
};

/** The stored drafts of answers to the research questions, and whether they are outdated. */
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    return NextResponse.json(await storedAnswers((await params).id));
  } catch (error) {
    return failed(error, "The drafts could not be loaded");
  }
}

/** Has a model draft an answer to every question from the numbers of the map. */
export async function POST(_request: NextRequest, { params }: Params) {
  try {
    return NextResponse.json(await draftAnswers((await params).id));
  } catch (error) {
    return failed(error, "The drafts could not be written. Nothing was changed.");
  }
}
